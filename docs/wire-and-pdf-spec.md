# TaxIR — Canonical Wire Format, Provenance & Draft PDF Architecture

> **Scope:** Public Open-Source Specification for `@taxir/core` serialization/provenance contracts and `@taxir/pdf` AcroForm rendering (`taxir-dev/taxir`).
> **Zero-Identity Invariant:** Every schema, hash, provenance map, and PDF interface in `taxir` is 100% identity-free (zero SSN/ITIN/EIN, legal names, street addresses, or bank account fields).

---

## 1. Canonical Serialization (RFC 8785) & Three-Tier `draft_hash` (`@taxir/core`)

Standard `JSON.stringify()` is non-deterministic across object key insertion order, `-0`, Unicode normalization forms, and unsorted source-document arrays. `@taxir/core` guarantees bit-identical hashing across all JavaScript/TypeScript runtimes:

### 1.1 Canonical Normalization Pipeline
1. **Array Order Canonicalization (Order-Invariance):** Before hashing or calculation, Pass 0 sorts all logically unordered collections deterministically by their opaque `*_ref` identifier (`w2_ref`, `payer_ref`, `lot_ref`, `biz_ref`, `rental_ref`, `dep_ref`, `asset_ref`).
2. **RFC 8785 (JCS) Serialization (`packages/core/src/hash/rfc8785.ts`):**
   * Normalize all strings to Unicode NFC (`str.normalize('NFC')`).
   * Strip properties whose value is `undefined`.
   * Sort object keys lexicographically by UTF-16 code units.
   * Normalize `-0` to `0` and reject `NaN` / `Infinity`.

### 1.2 Three-Tier Hash Contract (`packages/core/src/hash/draft-hash.ts`)
Separating tax-affecting inputs from mutable extraction/verification metadata prevents spurious hash invalidation when downstream tools confirm a field's accuracy without changing any financial number:

| Hash | Domain Prefix & Payload | Mutates When |
| :--- | :--- | :--- |
| **`input_hash`** | `sha256("taxir:input:2026.0:" + jcs(canonicalTaxAffectingInput))` | Any tax-affecting Tier 3 scalar, filing flag, or opaque `*_ref` linkage changes (excludes mutable `provenance` confidence/status). |
| **`output_hash`** | `sha256("taxir:output:2026.0:" + jcs(computedReturn.forms))` | Any computed Form 1040 or schedule output line changes. |
| **`draft_hash`** | `sha256("taxir:draft:2026.0:" + jcs({ schemaVersion, calcVersion, input_hash, output_hash }))` | Either canonical tax inputs or computed outputs change; serves as the immutable integrity commitment for downstream consumers. |

---

## 2. Sidecar JSON-Pointer Provenance & JSON Schema Export (`@taxir/core`)

### 2.1 Why Sidecar RFC 6901 JSON Pointers Beat Inline Field Wrappers
Wrapping every scalar field in `{ value, source_doc_id, box_ref, confidence }` bloats JSON payloads by ~60% and increases schema errors for tool-calling clients. Instead, `@taxir/core` keeps financial inputs flat and attaches field-level provenance via an optional sidecar map keyed by **RFC 6901 JSON Pointer**:

```ts
export const FieldProvenanceSchema = z.object({
  source_doc_id: z.string().min(1).max(64),
  box_ref: z.string().min(1).max(64),                  // e.g. "W-2 Box 1", "1099-INT Box 1"
  confidence: z.number().min(0).max(1),                // extractor confidence 0.00–1.00
  extractor_id: z.string().min(1).max(64).optional(),  // e.g. "csv-schwab-v1"
  page: z.number().int().positive().optional(),
  bbox: z.tuple([z.number(), z.number(), z.number(), z.number()]).optional(), // [x, y, w, h]
  snippet_hash: z.string().regex(/^[a-f0-9]{64}$/).optional(), // SHA-256 of redacted source crop/text
  verification_status: z.enum(['extracted', 'user_confirmed', 'reviewer_verified']).default('extracted'),
});

// Keyed by RFC 6901 JSON Pointer into TaxIRReturnInput, e.g. "/income/w2/0/box1WagesCents"
export const ProvenanceMapSchema = z.record(
  z.string().regex(/^\/.*/, 'Must be an RFC 6901 JSON Pointer'),
  FieldProvenanceSchema
);
```

* `.superRefine()` verifies that every JSON Pointer in `provenance` targets a valid leaf path in the payload.
* Because `provenance` is excluded from `input_hash`, upgrading `verification_status` from `'extracted'` → `'user_confirmed'` or `'reviewer_verified'` preserves `draft_hash` stability while maintaining an auditable field-level trail.

### 2.2 Native Zod v4 JSON Schema Export
* `@taxir/core` uses **Zod v4** native `z.toJSONSchema(TaxIRReturnInputSchema, { target: 'draft-2020-12' })` (zero external `zod-to-json-schema` dependency) in a build-time script (`packages/core/scripts/export-json-schema.ts`) emitting `schemas/taxir-input-2026.0.schema.json`.
* Schemas strictly avoid complex untagged `anyOf`/`oneOf` unions in favor of flat, tagged discriminated unions (`z.discriminatedUnion(...)`) and `additionalProperties: false` (`.strict()`) for universal compatibility with strict JSON Schema tool-calling hosts.

---

## 3. `@taxir/pdf` AcroForm Rendering, XFA Safety & Overflow Architecture

`@taxir/pdf` uses `pdf-lib` for fast (<50ms) pure-TypeScript in-memory PDF generation with zero headless browser dependency.

### 3.1 Official IRS PDF Hybrid XFA + AcroForm Handling
Official IRS Form 1040 PDFs (`f1040.pdf`) embed Adobe **XFA** XML subforms (`topmostSubform[0].Page1[0].f1_02[0]`) alongside standard AcroForm fields. Failing to strip XFA causes filled fields to render completely blank in Adobe Acrobat and several browser PDF viewers.

Every `@taxir/pdf` fill pipeline enforces:
1. **Load & Strip XFA:**
   ```ts
   const pdfDoc = await PDFDocument.load(templateBytes, { ignoreEncryption: true });
   const form = pdfDoc.getForm();
   if (form.hasXFA()) {
     form.deleteXFA();
   }
   ```
2. **Explicit Appearance Update & Flatten:** Embed a standard monospace/sans font (`StandardFonts.Courier` / `Helvetica`), format monetary values as right-aligned whole dollars (`"85,432"`), toggle checkboxes via `.check()` / `.uncheck()`, call `form.updateFieldAppearances(font)`, and call `form.flatten()` so values bake irreversibly into static page streams.
3. **Asset Pinning Across Tax-Year Drops:** Pin SHA-256-verified official IRS PDF templates under `packages/pdf/assets/irs/<year>/` (bootstrapping against latest published TY 2025 `f1040.pdf` until final TY 2026 IRS PDFs publish).

### 3.2 Automated Field-Name Discovery (`scripts/discover-pdf-fields.ts`)
Opaque IRS widget names (e.g., `f1_02[0]`, `f1_32[0]`) shift whenever lines are added or swapped (such as TY 2026 Draft `Line 12f / 13a / 13b`). Rather than hand-guessing names:
* `discover-pdf-fields.ts` strips XFA, enumerates every widget (`index`, `fieldName`, `fieldType`, `pageIndex`, bounding box `[x, y, width, height]`), sorts top-to-bottom / left-to-right, and writes `<form>.fields.discovered.json`.
* Simultaneously renders an **annotated visual debug PDF** stamping `[#idx]` directly over each widget bounding box so engineers map or diff a new IRS tax-year PDF into typed `src/templates/<form>-field-map.ts` files in minutes.

### 3.3 Zero-Identity Opaque `AcroFormSlotOverlay` Seam
To preserve the 100% identity-free invariant of `taxir` while letting downstream applications render full previews without duplicating coordinate maps:

```ts
export type AcroFormBoxId = string; // Typed union of non-PII slot keys (e.g. "f1040.header.slot_primary_name")

export interface RenderPdfOptions {
  mode: 'draft_watermarked' | 'clean_flattened';
  watermarkText?: string; // Default in draft mode: "DRAFT — DO NOT FILE"
  /**
   * Optional opaque text overlay for header/identity boxes.
   * Defaults to "[ENTER AT FILING]" when omitted. Zero PII types exist in @taxir/pdf.
   */
  slotOverlay?: Readonly<Record<AcroFormBoxId, string>>;
}
```

### 3.4 Watermarking & CI Visual Regression Harness
* **Watermarking (`src/render/watermark.ts`):** Draws a diagonal semi-transparent `"DRAFT — DO NOT FILE"` watermark across every page *after* `form.flatten()` whenever `mode === 'draft_watermarked'`.
* **CI Visual Regression Gate:** Fills and flattens canonical Tier 0–3 fixtures, verifies zero text-width overflow against widget bounding boxes prior to flattening, rasterizes every PDF page to PNG at 150 DPI (`pdftoppm` / Node renderer), and asserts `< 0.05%` pixel diff against committed golden PNG snapshots under `packages/pdf/test/visual/golden/`.

### 3.5 Multi-Page `PdfAssembler` & Generic Overflow Statements
Fixed IRS AcroForm templates have hard row limits (e.g., Form 8949: 14 rows/page; Schedule B: ~14 payers; Schedule C Part V: 5 "Other Expenses" lines; Schedule E Part I: 3 properties). `PdfAssembler` handles overflow uniformly:
1. Each form filler returns `{ primaryPdfBytes, overflowStatements: OverflowTableSpec[] }`.
2. When line items exceed the template row limit, the AcroForm writes `"See Attached Statement"` with aggregated totals, and `renderOverflowStatements()` generates paginated, vector-drawn `pdf-lib` continuation tables (`"Form 1040 — Supporting Statement: <Form>"`, `"Statement 1 of N"`) appended in IRS attachment order—powering `Form8949ExceptionReportingStatement.pdf` (Exception 2) as well as Schedule B, Schedule C, and Schedule E continuations.
