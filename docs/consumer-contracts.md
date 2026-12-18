# TaxIR — Downstream Consumer Archetypes & Integration Contracts

> **Scope:** Public Open-Source Specification (`taxir-dev/taxir`)
> **Design Principle:** `taxir` has **zero** runtime, build, or branding dependency on any downstream consumer repository. Instead, `@taxir/*` exposes clean, stable primitives designed around four real-world consumer archetypes.

---

## 1. Archetype Matrix

| Consumer Archetype | Consumed Packages | Key Integration Guarantees |
| :--- | :--- | :--- |
| **1. Conversational AI Agents & Multi-Turn Tool Hosts (MCP / Skills)** | `@taxir/core`, `@taxir/calc`, `@taxir/lint`, `@taxir/intake` *(or static manifest)* | Flat Draft 2020-12 JSON Schema, section-addressable `*_ref` tree, stable `draft_hash`, token-efficient `taxir-intake-2026.0.json` |
| **2. Decoupled E-File / MeF Transmitters & External Signing Gateways** | `@taxir/core`, `@taxir/calc`, `@taxir/lint`, `@taxir/pdf` *(zero `@taxir/intake` dependency)* | Opaque `*_ref` hydration anchors, info-return withholding flags, Exception 1/2 PDFs, `explainIrsReject`, `AcroFormSlotOverlay` |
| **3. Professional Preparer / Reviewer Workpaper Portals (Circular 230 / CPA / EA)** | `@taxir/core`, `@taxir/calc`, `@taxir/lint`, `@taxir/pdf`, *(optional)* `@taxir/intake` | Sidecar RFC 6901 `ProvenanceMap` decoupled from `draft_hash`, DAG `AuditTrace`, pre-review anomaly & due-diligence lint codes |
| **4. Opt-In State-Tax Plugins & Research / OSS Applications** | `@taxir/core`, `@taxir/calc` | Immutable `ComputedFederalReturn`, state-handoff totals, deterministic `BigInt`/cents math, zero network/DB |

---

## 2. Archetype 1: Conversational AI Agents & Multi-Turn Tool Hosts

AI agents gathering tax facts over 15–30+ conversational turns suffer from context bloat, schema parser failures on complex unions, and silent row drops when re-sending entire return payloads. `@taxir/*` eliminates these failure modes at the contract level:

1. **Host-Compatible Draft 2020-12 JSON Schema (`@taxir/core`):**
   * Exported via Zod v4 `z.toJSONSchema(..., { target: 'draft-2020-12' })` (`schemas/taxir-input-2026.0.schema.json`).
   * Uses flat `.strict()` objects (`additionalProperties: false`) and tagged `z.discriminatedUnion(...)` instead of untagged `anyOf`/`oneOf` unions that fail strict tool-calling client codegen.
2. **Section-Addressable Return Tree (`TaxIRReturnInput`):**
   * Top-level return payloads partition cleanly into independent sections (`header`, `dependents`, `income.w2`, `income.interest1099`, `income.dividends1099`, `income.retirement1099R`, `income.capitalAssets`, `income.scheduleC`, `income.scheduleE`, `adjustments`, `deductions`, `credits`, `crossBorder`, `payments`).
   * Multi-item collections use deterministic `*_ref` keys (`w2_ref`, `payer_ref`, `lot_ref`, `biz_ref`, `rental_ref`, `dep_ref`, `asset_ref`), enabling stateful MCP or CLI hosts to implement section-level upsert/patch/get operations without re-transmitting unchanged lots.
3. **Three-Tier `draft_hash` Anti-Drift Commitment (`@taxir/core`):**
   * `input_hash` hashes canonicalized tax-affecting Tier 3 scalars only.
   * `output_hash` hashes `computedReturn.forms`.
   * `draft_hash` binds `{ schemaVersion, calcVersion, input_hash, output_hash }` so external signing or checkout gateways can verify that a multi-turn draft matches the exact figures reviewed by the user (`409` mismatch check).
4. **Dual `@taxir/intake` Consumption Paths:**
   * **Path A — Static Build-Time Manifest (`manifests/taxir-intake-2026.0.json`):** Compact RFC 8785 JSON bundle containing the Capability Manifest, declarative `formTriggers`, `boxCatalog`, and `ruleFacts` for hosted chat skills without Node.js execution.
   * **Path B — Runtime Execution:** Local CLIs, MCP servers, and Node/TypeScript runtimes call `assessIntake()`, `getMissingInputs()`, and `getRuleFacts()` directly for dynamic branch-pruned completeness checks.

---

## 3. Archetype 2: Decoupled E-File / MeF Transmitters & External Signing Gateways

External transmission backends merge validated `TaxIR` payloads with Tier 1/Tier 2 identity strictly inside their own compliance boundary before compiling IRS MeF XML and collecting signatures.

1. **Zero Forced Intake Dependency:**
   * `@taxir/core`, `@taxir/calc`, `@taxir/lint`, and `@taxir/pdf` carry **zero** dependency on `@taxir/intake`. Transmission backends never bundle intake catalogs or discovery graphs.
2. **Opaque `*_ref` Hydration Anchors:**
   * Every external entity/asset/dependent carries its `*_ref` alongside non-identifying financial anchors (e.g., W-2 `box1WagesCents` / `box2FedTaxWithheldCents`, Schedule E `propertyTypeCd` / gross rent, Form 8938 `institutionCountryCd` / `maxValueCents`, Dependent `relationshipCd` / `ageTierTaxYearEnd`) so an external signing UI can render contextual hydration prompts (`"W-2 #1 — Wages $142,500"`) and verify uploaded PDF headers against `TaxIR`.
3. **Info-Return XML Preconditions & Rounding Diagnostics:**
   * `IRSW2`: Every W-2 contributing to Form 1040 Line 1a preserves per-slip fields; `@taxir/calc` exposes a diagnostic `perDocumentRounding` mode alongside default `'irs_whole_dollar'` aggregation so transmitters can test MeF `F1040-112` summation tolerances.
   * `IRS1099R` / `IRS1099NEC` / `IRS1099MISC`: Whenever `box4FedTaxWithheldCents > 0`, `@taxir/lint` flags that downstream Payer TIN / Name Control hydration is mandatory to avoid IRS MeF reject `1099R-502-02`.
4. **Form 8949 Exception 1 & Exception 2 Attachment Contract:**
   * `@taxir/calc` partitions 1099-B lots into **Exception 1** (covered clean Boxes `A`/`D` routed directly to `Schedule D Lines 1a/8a`), **direct Form 8949 rows** (≤ 25 adjusted/non-covered lots), and **Exception 2** (> 25 lots collapsed into one code `M` summary row per box paired with `@taxir/pdf`'s `Form8949ExceptionReportingStatement.pdf` for MeF `BinaryAttachment`).
5. **In-Memory PDF Overlay & Reject Remediation:**
   * `@taxir/pdf` exposes `AcroFormSlotOverlay` (`Record<AcroFormBoxId, string>`) so signing portals can inject hydrated header/identity strings strictly in RAM without duplicating IRS PDF coordinate maps.
   * `@taxir/lint` exports `explainIrsReject(irsErrorCode)` mapping IRS ack codes (`IND-*`, `F1040-*`, `F8962-070`, `1099R-502-02`, `R0000-904-03`) to deterministic remediation hints.

---

## 4. Archetype 3: Professional Reviewer / Preparer Workpaper Portals

Licensed tax preparers (EAs / CPAs) reviewing AI-extracted drafts under Circular 230 and IRC § 6694/6695 require source traceability and deterministic pre-review anomaly checks without coupling `@taxir/*` to any review workflow:

1. **Extensible Sidecar RFC 6901 `ProvenanceMap`:**
   * Keyed by RFC 6901 JSON Pointer (e.g. `"/income/w2/0/box1WagesCents"`), storing `source_doc_id`, `box_ref`, `confidence`, `extractor_id`, optional `page`, `bbox` (`[x, y, w, h]`), `snippet_hash`, and `verification_status` (`'extracted' | 'user_confirmed' | 'reviewer_verified'`).
   * Excluded from `input_hash` and `draft_hash` so reviewer verification upgrades preserve financial hash commitments.
2. **Line-by-Line DAG `AuditTrace`:**
   * Every computed line in `@taxir/calc` records `{ lineId, rawValueCents, outputDollars, inputs, formulaId, authorityRef }` so reviewers can trace any Form 1040 / Schedule line back to source inputs and Tier-1 statute citations.
3. **Deterministic Due-Diligence & Anomaly Signals (`@taxir/lint`):**
   * Pre-review checks flag: W-2 Box 1/3/5/4/6 consistency, W-2 Box 12 `W` vs. Form 8889 double-count collisions, `Form 8867` due-diligence triggers (`HOH` and `Schedule 8812` CTC/ACTC/ODC), `Form 2555` midnight-to-midnight 330-day rolling windows and U.S. workday allocations, `Form 1116` § 911(d)(6) scale-downs, `Form 8938` peak/EOY threshold checks, and `WARN_FBAR_REQUIRED` (`>$10,000` aggregate foreign accounts).
4. **Post-Signature Materiality Diffing:**
   * Because `ComputedReturn` emits deterministic whole-dollar lines, downstream portals can diff any two snapshots against statutory re-signing thresholds (e.g., IRS Pub 1345 `>$50` income/AGI or `>$14` tax/withholding/refund change).

---

## 5. Archetype 4: Opt-In State-Tax Plugins & Standalone OSS Consumers

1. **Immutable `ComputedFederalReturn` Output:**
   * Designed as a read-only input for future separate `@taxir/state-*` packages (`@taxir/state-core`, `@taxir/state-ca`, etc.) and post-filing state handoff summaries.
   * Exposes non-identifying state-relevant totals: Federal AGI, Taxable Income, Schedule A SALT paid, Schedule C net profit, and per-state-code (`US-CA`, `US-NY`, etc.) W-2 Box 15–17 / 1099 state wages and withholding totals.
2. **Pure Runtime Portability:**
   * Strict ESM (`Node >= 22`), TypeScript `--strict`, zero network calls, zero filesystem state at runtime, and zero database dependencies—usable identically in serverless functions, CLI tools, browser WebWorkers, and CI harnesses.
