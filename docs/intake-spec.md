# TaxIR — Authoritative Intake, Form Discovery & Missing-Fact Specification

> **Scope:** Public Open-Source Specification for `@taxir/intake` (`taxir-dev/taxir`).
> **Zero-Identity & Zero-Prompt Invariant:** Every intake signal, document box mapping, missing-input plan, and statutory fact card in `@taxir/intake` is 100% identity-free (opaque `*_ref` IDs only; zero SSN/ITIN/EIN, legal names, street addresses, DOBs, or bank fields) and contains zero conversational prose, LLM prompts, or commercial upsells.

---

## 1. Purpose & Strict Boundaries

AI agents and automated tax prep workflows fail on two predictable axes when deciding what forms and facts to gather:

1. **LLM Hallucination on Tax Law & Box Mappings:** General-purpose language models rely on stale training weights that conflate prior tax years, miss TY 2026 P.L. 119-21 (OBBBA) thresholds (`$40,400` SALT cap, `$6,000` Senior Deduction, `Form 8959` vs. `Form 8960` QSS asymmetry, `$132,900` FEIE), or misread IRS form box semantics. `@taxir/intake` derives all filing triggers, box catalogs, and thresholds directly from `@taxir/core`'s Tier-1 `AuthorityRef` + `TaxYearRuleset`.
2. **Prompt Bloat & Wasted Tokens:** Embedding full IRS instructions and edge-case matrices inside agent system prompts wastes thousands of context tokens per turn. `@taxir/intake` delivers compact, branch-pruned missing-fact plans at runtime and a minimal static manifest at build time.

### Explicit Non-Goals
* **Zero Taxpayer Identity / PII:** Never models, validates, or requests SSNs, ITINs, legal names, dates of birth, street addresses, employer EINs/addresses, or bank routing/account numbers; source records are referenced exclusively via opaque `*_ref` IDs (`w2_ref`, `payer_ref`, `lot_ref`, `biz_ref`, `rental_ref`, `dep_ref`, `asset_ref`).
* **Zero Conversational Prompts:** Emits structured, machine-readable JSON objects and Tier-1 `AuthorityRef` citations only—calling applications own user-facing wording and interview orchestration.
* **Zero Commercial Routing or Upsells:** Contains no pricing tiers, preparer/advisory routing, or product branding.
* **Zero Network or Database Dependencies:** Executes as pure, deterministic, synchronous TypeScript in memory.

---

## 2. Dependency Graph & Single Source of Truth

`@taxir/intake` sits downstream of `@taxir/core` and `@taxir/lint`, keeping calculation schemas, closed-world lint gates, and intake discovery locked to a single authoritative source:

```mermaid
flowchart LR
    CORE["@taxir/core<br/>(Schemas, Rulesets, AuthorityRef, CapabilityManifest)"] --> CALC["@taxir/calc<br/>(Pass 0-7 DAG Engine)"]
    CORE --> LINT["@taxir/lint<br/>(Closed-World Gate & Reject Catalog)"]
    CALC --> LINT
    CORE --> PDF["@taxir/pdf<br/>(AcroForm Draft Renderer)"]
    CALC --> PDF
    CORE --> INTAKE["@taxir/intake<br/>(Form Discovery, Box Catalog, Missing-Fact Graph)"]
    LINT --> INTAKE
    CORE --> FIX["@taxir/fixtures (private)<br/>(Oracle, Invariant & Parity Harness)"]
    CALC --> FIX
    LINT --> FIX
    INTAKE --> FIX
    PDF --> FIX
```

* **Single Source of Truth:** `@taxir/intake` reads `TaxYearRuleset`, `CapabilityManifest`, and `AuthorityRef` metadata from `@taxir/core`, and reuses `@taxir/lint`'s closed-world scope predicates (`ERR_*` hard-stops and `WARN_*` advisories) so calculation, linting, and intake discovery never drift across form promotions or tax-year rollovers.
* **Decoupled Filing Backends:** Applications that only compile, validate, or render already-assembled `TaxIR` payloads consume `@taxir/core`, `@taxir/calc`, `@taxir/lint`, and `@taxir/pdf` with **zero** dependency on `@taxir/intake`.

---

## 3. Core Pure Functional APIs

`@taxir/intake` exposes three pure functions keyed by `TaxYear` (defaulting to the active ruleset year `2026`).

### 3.1 `assessIntake(signals, taxYear?)` — Form Discovery & Scope Triage
Determines which Federal forms/schedules are required, conditionally optional, or out-of-scope (`HARD_BLOCK`) from coarse zero-PII taxpayer signals before document extraction begins:

```ts
export interface IntakeSignals {
  filingStatus?: FilingStatus;
  ageBand?: 'under_19' | '19_to_23' | '24_to_54' | '55_to_64' | '65_or_older';
  spouseAgeBand?: 'under_19' | '19_to_23' | '24_to_54' | '55_to_64' | '65_or_older';
  isFullTimeStudent?: boolean;
  spouseIsFullTimeStudent?: boolean;
  isBlind?: boolean;
  spouseIsBlind?: boolean;
  canBeClaimedAsDependent?: boolean;
  hasW2Wages?: boolean;
  hasW2Box12Codes?: readonly string[];      // e.g. ['W', 'D', 'TP', 'TT']
  hasInterestOrDividends?: boolean;
  hasCapitalAssetSales?: boolean;
  hasSelfEmploymentIncome?: boolean;
  hasRentalRealEstate?: boolean;
  hasRetirementDistributions?: boolean;     // 1099-R
  hasHsaActivity?: boolean;                 // Form 8889 / W-2 Box 12 W
  hasQualifyingChildrenOrDependents?: boolean;
  hasForeignEarnedIncomeOrPresence?: boolean;
  hasForeignTaxesPaid?: boolean;
  hasForeignFinancialAccounts?: boolean;
  maxForeignAccountAggregateUsd?: number;
  hasMarketplaceCoverage1095A?: boolean;
  hasScheduleK1OrForeignEntity?: boolean;
  residencyStatus?: 'US_CITIZEN_OR_RESIDENT' | 'DUAL_STATUS' | 'NRA';
  approximateIncomeBand?: 'under_100k' | '100k_to_250k' | '250k_to_500k' | 'over_500k';
}

export interface IntakeAssessment {
  taxYear: TaxYear;
  supported: boolean;                       // false if any blockedForms entry exists
  requiredForms: FormRequirement[];
  optionalForms: FormRequirement[];
  blockedForms: BlockedFormNotice[];        // Maps 1:1 to @taxir/lint ERR_* codes
  warnings: IntakeWarning[];                // e.g. WARN_FBAR_REQUIRED (> $10,000)
  requiredDocuments: SourceDocumentRequirement[];
  authorityRefs: AuthorityRef[];
}
```

> **Units Note:** `IntakeSignals` accepts coarse pre-extraction whole-dollar signals (`maxForeignAccountAggregateUsd`) for discovery triage, whereas `TaxIRReturnInput` strictly stores integer `Cents` (`*Cents`).

### 3.2 `getMissingInputs(partialReturn, signals?)` — Branch-Pruned Fact Graph
Performs deterministic completeness analysis over a partial `TaxIRReturnInput`, inspired by the IRS Direct File Fact Graph. Instead of dumping every field in the JSON Schema, it **prunes inactive branches** based on verified facts and ruleset thresholds (for example, omitting `Form 8995-A` W-2/UBIA fields when taxable income is below the `$201,750` / `$403,500` threshold, omitting `Form 2555` housing questions when domestic, and skipping `Schedule A` itemization details unless itemizing exceeds the standard deduction or is explicitly elected):

```ts
export interface MissingInputItem {
  pointer: string;                          // RFC 6901 JSON Pointer, e.g. "/income/w2/0/box1WagesCents"
  formId: FormId;                           // e.g. "F1040", "SCH_A", "F8995"
  sourceDocType?: SourceDocumentType;       // e.g. "W2", "1099_INT", "1099_DIV", "1099_B"
  boxRef?: string;                          // e.g. "W-2 Box 1", "1099-DIV Box 1b"
  required: boolean;                        // true = blocks calculation; false = conditionally optional
  reason: string;                           // Compact statutory trigger reason (not conversational prose)
  dependsOnPointers?: readonly string[];    // Upstream pointers that triggered this requirement
  authorityRef: AuthorityRef;
}

export interface MissingInputPlan {
  taxYear: TaxYear;
  isCompleteForCalculation: boolean;
  activeBlockedCodes: readonly string[];    // Active @taxir/lint ERR_* hard-stops detected so far
  missingInputs: readonly MissingInputItem[];
  resolvedForms: readonly FormId[];
  prunedBranches: readonly PrunedBranchNote[];
}
```

### 3.3 `getRuleFacts(query, taxYear?)` — Compact Authoritative Fact Lookup
Returns token-efficient threshold, phaseout, and rule records directly from `TaxYearRuleset` with embedded `AuthorityRef` provenance, allowing agents to answer factual tax-year questions without hallucination:

```ts
export interface RuleFactQuery {
  topic?: 'standard_deduction' | 'brackets' | 'salt_cap' | 'sec68' | 'charitable' | 'senior_deduction' | 'qbi' | 'ctc' | 'hsa' | 'amt' | 'niit' | 'medicare_surtax' | 'feie' | 'ftc' | 'fbar';
  formId?: FormId;
  filingStatus?: FilingStatus;
}

export interface RuleFactCard {
  factId: string;
  taxYear: TaxYear;
  formId?: FormId;
  title: string;
  parameters: Readonly<Record<string, number | string | boolean>>;
  summary: string;                          // Concise, deterministic specification statement
  authorityRef: AuthorityRef;
}
```

---

## 4. Authoritative Source-Document Box Catalog

`@taxir/intake` maintains a canonical mapping from official IRS information-return boxes to RFC 6901 leaf pointers inside `TaxIRReturnInput`, complete with unit semantics (`Cents`, `WholeDollars`, `RateBps`, boolean flags) and immediate scope-guardrail triggers:

| Source Document | Authoritative Boxes Mapped | Target TaxIR Subtree / Pointer Pattern | Special Intake / Guardrail Rules |
| :--- | :--- | :--- | :--- |
| **`Form W-2`** | Boxes `1` (wages), `2` (fed tax withheld), `3` (SS wages), `4` (SS tax), `5` (Medicare wages), `6` (Medicare tax), `12` (`W`, `D`/`E`/`G`/`S`), `12` (`TP`/`TT`), `14b` (`TTOC`) | `/income/w2/{i}/*` (`w2_ref`, `employer_ref`) | Box `12` code `W` maps to `Form 8889` employer contribution guard; **Box `12` `TP`/`TT` or Box `14b` TTOC immediately triggers `ERR_OBBBA_SCH1A_UNSUPPORTED` (`HARD_BLOCK`)**. |
| **`Form 1099-INT`** | Boxes `1` (interest), `3` (U.S. Savings Bonds/Treasury), `4` (fed tax withheld), `6` (foreign tax paid), `8` (tax-exempt interest) | `/income/interest1099/{i}/*` (`payer_ref`) | Aggregate `> $1,500` activates `Schedule B`; Box `6 > $0` activates `Form 1116` / `§ 904(j)` bypass checks. |
| **`Form 1099-DIV`** | Boxes `1a` (ordinary dividends), `1b` (qualified dividends), `2a` (total cap gain distr.), `4` (fed tax withheld), `7` (foreign tax paid), `12` (exempt-interest dividends) | `/income/dividends1099/{i}/*` (`payer_ref`) | Box `1b > $0` or `2a > $0` routes regular tax calculation through **QDCGTW**; Box `7 > $0` triggers FTC eligibility check. |
| **`Form 1099-B`** | Checkboxes **`A`–`F`**, proceeds, cost basis, wash-sale / adjustment codes, short-term vs. long-term classification | `/income/capitalAssets/lots/{i}/*` (`lot_ref`) | Covered clean Boxes `A`/`D` route to **IRS Exception 1** (`Schedule D Lines 1a/8a`); adjusted/non-covered lots route to `Form 8949` (`> 25` lots via **IRS Exception 2** statement). |
| **`Form 1099-NEC` / `MISC`** | Box `1` nonemployee comp (`NEC`), Box `4` fed tax withheld, rents/royalties (`MISC`) | `/income/scheduleC/{i}/*` or `/income/scheduleE/{i}/*` | Box `4 > $0` marks payer TIN/Name Control completeness mandatory for downstream info-return filing. |
| **`Form 1099-R`** | Boxes `1` (gross distr.), `2a` (taxable amt), `2b` (taxable not determined), `4` (fed tax withheld), `7` (distribution codes) | `/income/retirement1099R/{i}/*` (`payer_ref`) | Early-distribution or penalty codes flag `Form 5329` scope check (`ERR_UNSUPPORTED_COMPLEX_FORM` if penalty applies). |
| **`Form 1098` / `1098-SA` / `5498-SA`** | Mortgage interest / points (`1098`), HSA distributions & contributions (`1098-SA`/`5498-SA`) | `/deductions/itemized/*`, `/adjustments/hsa/*` | Enforces W-2 Box `12` code `W` double-count guard on `Form 8889`. |
| **`Form 1095-A`** | Marketplace coverage & Advance PTC indicator | *Guardrail Predicate Only* | Immediately triggers **`ERR_ACA_8962_UNSUPPORTED` (`HARD_BLOCK`)** in V1. |

---

## 5. Build-Time Static Manifest Export

To support AI skill runtimes, prompt compilers, and static clients that cannot execute Node.js directly on every turn, `packages/intake/scripts/export-intake-manifest.ts` serializes a compact, deterministic **RFC 8785 (JCS)** JSON manifest at build time (`manifests/taxir-intake-2026.0.json`) containing:

1. **`capabilityManifest`:** Supported vs. hard-stopped forms and filing modes per tax year.
2. **`formTriggers`:** Declarative signal-to-form predicates matching `assessIntake()`.
3. **`boxCatalog`:** Authoritative source-document box-to-JSON-Pointer mappings and guardrail flags.
4. **`ruleFacts`:** Token-optimized TY 2026 threshold/phaseout cards with Tier-1 `AuthorityRef` citations.

---

## 6. Verification & Alignment Guarantees (`@taxir/fixtures`)

`@taxir/fixtures` enforces continuous CI parity across `@taxir/core`, `@taxir/calc`, `@taxir/lint`, and `@taxir/intake`:

1. **Capability Manifest Parity:** Every form marked `SUPPORTED` in `@taxir/core`'s `CapabilityManifest` has intake triggers, box mappings, and `AuthorityRef` records in `@taxir/intake`.
2. **Lint Hard-Stop Reachability:** Every `@taxir/lint` `HARD_BLOCK` code (`ERR_*`) is deterministically reachable from `assessIntake()` and `getMissingInputs()`.
3. **Required Calc Field Coverage (Layer 5 Extension):** Every required input leaf consumed by `@taxir/calc` appears in `@taxir/intake`'s box/pointer catalog and is surfaced by `getMissingInputs()` when omitted from a return that exercises that branch.
4. **Golden Corpus Completeness & Determinism:** Every valid golden return in `@taxir/fixtures` resolves to `{ isCompleteForCalculation: true, activeBlockedCodes: [] }`, and removing any required leaf deterministically surfaces its exact RFC 6901 pointer in `missingInputs`.
