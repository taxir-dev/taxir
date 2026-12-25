# TaxIR Test Infrastructure & Verification Strategy (`TEST_INFRA.md`)

**Repository:** `taxir-monorepo` (`2026.0.0-rc.1`)  
**Primary Verification Target:** Tax Year 2025 (`TY 2025`, Final IRS Authorities)  
**Authoritative Governance Reference:** `docs/authority-and-verification.md`

---

## 1. Test Philosophy & TY 2025 Scope

TaxIR verifies tax calculation correctness across **orthogonal, independent verification layers** so confirmation bias in a single implementation or unit test cannot mask statutory errors or cross-form interaction bugs.

### Current Verification Focus (TY 2025)
- Establish complete, `$0`-exact confidence across **Tax Year 2025** using sealed, cryptographically pinned final IRS publications, revenue procedures, notices, statutes, and instructions (`sources/2025/manifest.json` & `sources/archive/sha256/`).
- Once TY 2025 verification converges cleanly across all Phase 2 tracks (Tracks A–D) and Phase 3 hardening, clone and execute the identical test strategy against **Tax Year 2026** when the IRS publishes final TY 2026 publications and instructions in Jan/Feb.

### Explicit Out-of-Scope Boundaries
- **Commercial Tax Software Spot-Checks:** Explicitly deferred to a separate follow-on effort.
- **Promoting Unpublished TY 2026 `IRS_DRAFT` Documents:** Explicitly deferred until the IRS publishes final TY 2026 instructions and forms (`status: 'IRS_DRAFT'` remains enforced by the CI release gate).

---

## 2. Workspace Package DAG & Test Inventory

### Acyclic 6-Package Dependency DAG
```text
@taxir/core (zod ^4, 0 internal deps; schemas, branded money/ref types, TY 2025 & TY 2026 rulesets, capability manifests)
   │
   ├──▶ @taxir/calc (@taxir/core; pure BigInt/rational IRS form calculation engine & DAG trace)
   │       │
   │       ├──▶ @taxir/lint (@taxir/core, @taxir/calc; closed-world scope gates, IRS reject explainers, cross-form lint rules)
   │       │       │
   │       │       └──▶ @taxir/intake (@taxir/core, @taxir/lint; box catalogs, branch-pruned missing-input planner, intake manifests)
   │       │
   │       └──▶ @taxir/pdf (@taxir/core, @taxir/calc, pdf-lib; XFA-safe TY 2025 Form 1040 & supporting statement renderers)
   │
   └──▶ @taxir/fixtures (private; depends on all 5 packages; golden strata, TY 2025 IRS Pub & E2E suites, fast-check invariants, mutation audits, Python oracle adapters)
```

### Package Test Inventory (Post-Phase 1 Baseline + Track A Additions)

| Package | Internal Deps | Post-M2 Baseline Files / Active Tests | Primary Test Responsibilities | Phase 2 / 3 Extensions |
|---|---|---:|---|---|
| `@taxir/core` | none | 6 files / 35 tests | Zero-PII boundary (`boundary.test.ts`), RFC 8785 canonical SHA-256 hashing (`hash.test.ts`), Draft 2020-12 JSON Schema export (`json-schema-export.test.ts`), exact integer money arithmetic rejecting floats (`money.test.ts`), TY 2025 & TY 2026 rulesets & `AuthorityRef` manifest seal (`rulesets.test.ts`), Zod schemas & opaque refs (`schemas.test.ts`) | M7 ruleset fixes (3 QSS TY 2025 constants flagged in §6.4) |
| `@taxir/calc` | `@taxir/core` | 21 files / 140 tests | Pure BigInt/rational form engines across Tier 0–3 + ESPP: `espp`, `f1040`, `f1116`, `f2555-and-feitw`, `f6251-and-f4868`, `f8889-and-f1099r`, `f8938-and-f8606`, `f8949-sch-d`, `f8959-and-f8960`, `f8995`, `fixed-point`, `obbba-itemized`, `properties` (`fast-check`), `qdcgtw`, `rounding-and-dag`, `sch-8812`, `sch-c-and-se`, `sch-d-worksheet`, `sch-e-and-f8582`, `schedule3`, `tax-table` | Stable post-M2 (Phase 1 P0 accuracy fixes complete) |
| `@taxir/lint` | `@taxir/core`, `@taxir/calc` | 12 files / 68 tests | Closed-world scope gates (`scope-gate`), FBAR & W-2/1099 anomalies (`fbar-and-anomalies`), MeF reject explainers (`rejects`), Tier 1–3 & ESPP rules (`capital-assets`, `espp`, `obbba-itemized`, `tier1-se-qbi-credits`, `tier2-rentals-pal`, `tier2-surtaxes-amt`, `tier3-8938-8606`, `tier3-feie-2555`, `tier3-ftc-1116`) | Stable post-M1/M2 (includes F4952 gate & 1099-R/8606 reconciliation guards) |
| `@taxir/intake` | `@taxir/core`, `@taxir/lint` | 14 files / 54 tests | RFC 8785 static manifest byte-parity (`manifest-parity`), zero-PII box catalogs (`box-catalog`, `espp-intake`, `f1099-b-and-investments`), branch-pruned `getMissingInputs`, `getRuleFacts`, Tier 0–3 intake triggers & 14/14 Schedule A leaf lock | Stable post-M1 (364-leaf lock preserved) |
| `@taxir/pdf` | `@taxir/core`, `@taxir/calc`, `pdf-lib` | 6 files / 20 active (1 pre-M6 skip) | Pinned TY 2025 `f1040.pdf` SHA-256 & 199-widget discovery (`template-integrity`), XFA-safe Form 1040 rendering (`render-f1040`), `PdfAssembler` pagination (`assembler`), Form 8949 Exception 2 & Tier 1/ESPP statements (`f8949-and-tier1-statements`), Schedule E >3-property overflow (`schedule-e-statement`), `pdftoppm` visual regression (`visual-regression`) | Track D (M6, parallel): dual-widget filing-status checkbox fix + `poppler-utils` & committed TY 2025 golden PNGs |
| `@taxir/fixtures` | all 5 packages | 16 baseline + **2 Track A (M3)** = 18+ files | Stratified golden suites (`stratum-1..7`), `fast-check` invariants & Layer 5 schema parity, Explainable Delta Registry, mutation audits, cross-package Wave 1–4 E2E convergence, **plus Track A (M3): `ty2025-irs-pub-examples.test.ts` (37 cases / 39 test cases) & `ty2025-e2e-households.test.ts` (7 clean households + 4 negative/robustness cases / 13 test cases)** | Track B (M4, parallel): hardcode Strata 5/7 + `55/55` Tier 0–1 mutation kill; Track C (M5, parallel): unified TY 2025 `fast-check` + Tier 2/3/ESPP mutation audit; Track D (M6, parallel): live Python oracles CI; Phase 3 (M7, planned): barrel integration, convergence gate, Tier 5 hardening |

---

## 3. Four-Tier Testing Architecture (Mapped to the 7-Layer Correctness Framework)

| Test Tier | 7-Layer Mapping | Scope & Primary Modules | Verification Mechanisms | Target Quality Gates |
|---|---|---|---|---|
| **Tier 1 — Unit, Schema, Form & Renderer Tests** | Layers 4, 5, 6 | `@taxir/core`, `@taxir/calc`, `@taxir/lint`, `@taxir/intake`, `@taxir/pdf` | Per-form BigInt/rational calculators, DAG unique `lineId` enforcement, bounded fixed-point convergence (max 10 iterations), static zero-float-literal check, Zod `.strict()` & JSON Schema Draft 2020-12 export, RFC 8785 manifest parity, scope-gate & reject catalog tests, XFA-safe template integrity & statement overflow renderers. | `0` float literals in `packages/calc/src/forms/*.ts`; `0` PII/boundary errors (`pnpm check:boundary`); `100%` SHA-256 verification of all 26 archived source entries (21 unique SHA-256 PDFs); `totalSchemaLeaves === 364`; `ScheduleAItemizedSchema === 14`. |
| **Tier 2 — Golden Strata, Property-Based (`fast-check`), Mutation Audits & External Oracles** | Layers 1, 2, 3, 7 | `@taxir/fixtures/src/{golden,invariants,suites,oracles}/` | Stratified golden strata (`stratum-1..7`, hardcoded after Track B M4), Tier 0/2/3 & Unified Cross-Tier TY 2025 `fast-check` suites (Track C M5), compiled-`dist/` + ruleset mutation audits (`mutation-audit.ts`, `mutation-audit-tier23-espp.ts`), live Python differential oracles (`policyengine-us`, `policyengine-taxsim` via Track D M6) + closed-form `explainable-deltas.ts`. | **`$0` exact equality** on all golden snapshots; **`100%` (`55/55`)** Tier 0–1 mutation kill (M4/M7); **`>= 90%`** Tier 2/3/ESPP mutation kill (M5); **`$0` unexplained deltas** on live TY 2025 Python oracles (M6). |
| **Tier 3 — Cross-Form & Cross-Package Integration** | Layers 2, 5, 6 | `@taxir/fixtures/test/wave{1,2,3,4}-e2e.test.ts`, `@taxir/pdf/test/visual-regression.test.ts` | End-to-end orchestration across `TaxIRReturnInputSchema.parse` → `calculateReturn` → `lintReturn` → `getMissingInputs` / `assessIntake` → `toForm1040Tier0PdfInput` → `@taxir/pdf` primary + supporting statement PDFs; Layer 5 exhaustive 364-leaf schema classification; `pdftoppm` visual regression against committed TY 2025 golden PNGs (Track D M6). | `100%` cross-package pipeline convergence; `364/364` schema leaf classification; CI enforces `TAXIR_REQUIRE_ORACLES=1` & `TAXIR_REQUIRE_PDF_VISUAL=1` (M6). |
| **Tier 4 — TY 2025 Authoritative IRS Publication Worked Examples & Multi-Form Tech-Household E2E Suite** | Layers 2, 5, 6 | `@taxir/fixtures`: `src/golden/ty2025-irs-pub-examples.ts`, `src/golden/ty2025-e2e-households.ts`, `test/ty2025-irs-pub-examples.test.ts`, `test/ty2025-e2e-households.test.ts` (Track A M3) | 37 hardcoded worked numerical examples transcribed directly from final TY 2025 IRS Publications & Instructions + Direct File Fact Graph edge cases; 7 hardcoded multi-form TY 2025 tech households spanning all 5 filing statuses (`SINGLE`, `MFJ`, `MFS`, `HOH`, `QSS`) with full calc/lint/intake/non-pixel PDF verification; 4 negative/robustness guardrail cases. Zero runtime self-computation. | **`$0` exact equality** on all 44 Form 1040 lines + every attached/exercised sub-form + `attachedForms`; exact sorted lint codes; exact intake completeness; valid flattened XFA-stripped `%PDF-` primary + ESPP + Schedule E overflow PDFs; exact array order invariance. |
| **Tier 5 — Adversarial Coverage Hardening & Whole-Project Forensic Audit** *(Phase 3, M7)* | All 7 Layers | Whole workspace (`@taxir/*`, CI workflows, documentation) | Challenger-initiated adversarial probes targeting boundary interactions, ruleset edge cases, mutation escape hatches, and convergence across Tracks A–D. | Zero unexplained deltas, zero unhardcoded snapshots, zero integrity findings at M7 convergence gate. |

---

## 4. Canonical Build, Test & Verification Commands

### 4.1 VM-Safe Workspace Sequence (Required in This Environment)
> **Important VM Note:** `turbo run` hits `Exec format error (os error 8)` spawning child processes in this Linux VM. Always execute workspace commands via `pnpm -r --workspace-concurrency=1` instead of `turbo run`. Always run **build before test** so generated artifacts (`packages/core/schemas/taxir-input-2026.0.schema.json`, `packages/intake/manifests/taxir-intake-2026.0.json`, and `packages/*/dist/` read by mutation audits) stay fresh.

```bash
# 1. Full ordered workspace build (generates JSON Schema, Intake Manifest, and dist/)
pnpm -r --workspace-concurrency=1 build

# 2. Full strict TypeScript check across all 6 packages
pnpm -r --workspace-concurrency=1 typecheck

# 3. Zero-PII static scan, forbidden import scan, secret scan, and 26-entry (21 unique PDF) archive SHA-256 verification
pnpm check:boundary

# 4. Full workspace test suite across all 6 packages
pnpm -r --workspace-concurrency=1 test
```

### 4.2 Shared Build-Lock Protocol (Concurrent Phase 2 Tracks)
When multiple verification tracks run concurrently against the same checkout, serialize builds with an exclusive lock (`flock -x`) and guard read-only typecheck/boundary/test runs with a shared lock (`flock -s`) so `dist/` emission never races:

```bash
# Exclusive lock around workspace builds
flock -x /tmp/taxir-build.lock -c "pnpm -r --workspace-concurrency=1 build"

# Shared lock around read-only checks and Vitest runs
flock -s /tmp/taxir-build.lock -c "pnpm -r --workspace-concurrency=1 typecheck"
flock -s /tmp/taxir-build.lock -c "pnpm check:boundary"
flock -s /tmp/taxir-build.lock -c "pnpm --filter @taxir/fixtures exec vitest run test/ty2025-irs-pub-examples.test.ts test/ty2025-e2e-households.test.ts"
```

### 4.3 Targeted Suite & CI Environment Flags
```bash
# Run Track A (M3) TY 2025 IRS Pub Worked Examples + Multi-Form E2E Households
pnpm --filter @taxir/fixtures exec vitest run test/ty2025-irs-pub-examples.test.ts test/ty2025-e2e-households.test.ts

# Run Tier 0–1 Mutation Audit
pnpm --filter @taxir/fixtures exec vitest run test/mutation-audit.test.ts

# Run Single Package Tests
pnpm --filter @taxir/calc test
pnpm --filter @taxir/lint test
pnpm --filter @taxir/intake test
pnpm --filter @taxir/pdf test

# CI Enforcement Flags (Track D / M6 & Phase 3 Convergence)
# TAXIR_REQUIRE_ORACLES=1      — fail rather than skip if Python oracles are unavailable
# TAXIR_ORACLE_PYTHON=<path>   — path to isolated Python venv with policyengine-us / policyengine-taxsim
# TAXIR_REQUIRE_PDF_VISUAL=1   — fail rather than skip if pdftoppm (poppler-utils) is unavailable
```

---

## 5. Non-Negotiable Quality Thresholds & Structural Invariants

| Gate / Invariant | Enforcement Point | Required Threshold |
|---|---|---|
| **Exact Whole-Dollar Accuracy** | All golden strata, Track A IRS Pub & E2E suites | **`$0` exact equality** (`toEqual`) on every Form 1040 and schedule line; zero blanket `±$N` tolerances |
| **Zero Self-Computed Golden Snapshots** | `packages/fixtures/src/golden/ty2025-*.ts` (M3) & `stratum-*.ts` (M4) | `0` calls to `calculateReturn` or `evaluateTier*ReferenceReturn` inside golden dataset definitions |
| **Zero Floating-Point Arithmetic** | `packages/calc/src/forms/*.ts` static regex test | `0` floating-point literals (`/\b\d+\.\d+\b/`); exact `BigInt` / integer `Cents` & rational `HALF_UP` rounding |
| **Unique DAG Audit Trace `lineId`** | `packages/calc/src/engine/dag.ts` + E2E tests | Every `AuditTraceEntry.lineId` emitted at most once per return; non-empty trace |
| **Zero-PII & Offline Source Archive Seal** | `pnpm check:boundary` (`scripts/check-boundary.mjs`) | `0` forbidden PII identifiers (code + string literals), `0` banned imports, `0` secrets, `26/26` archived source entries (21 unique SHA-256 PDFs) verified |
| **Schema & Manifest Parity Locks** | `json-schema-export.test.ts`, `manifest-parity.test.ts`, `wave4-e2e.test.ts` | `totalSchemaLeaves === 364`; `ScheduleAItemizedSchema === 14`; byte-identical JSON Schema & RFC 8785 Intake Manifest |
| **Accounting Conservation & Order Invariance** | `fast-check` + Track A/B/C suites | Exact AGI/TI/refund conservation; reversing multi-item arrays produces identical `forms` and `hashes.returnHash` |
| **Mutation Kill Scores** | `mutation-audit.ts` (M4/M7) & `mutation-audit-tier23-espp.ts` (M5) | Tier 0–1: **`100%` (`55/55`)**; Tier 2/3/ESPP: **`>= 90%`** |
| **External Python Oracle Parity** | `ty2025-python-oracles.test.ts` (M6) & `explainable-deltas.ts` | **`$0` unexplained deltas** against `policyengine-us` & `policyengine-taxsim` (closed-form Tax Table midpoint reconciliation `< $100k` only) |
| **PDF Visual Regression** | `packages/pdf/test/visual-regression.test.ts` (M6) | `pdftoppm` exact pixel match against committed TY 2025 golden PNGs (`packages/pdf/test/visual/goldens/2025/`) |

---

## 6. Lint, Intake & PDF E2E Contract Reference

### 6.1 `@taxir/lint` (`lintReturn(input, computed)`) Semantics
- Always pass `computed` (`lintReturn(input, computed)`) in E2E tests so scope gates, SALT-driven AMT counterfactuals, Form 2555 FEITW/ACTC, Form 1116 scale-down/carryover, Form 8938/8606, and Form 8889 use live calculated values.
- **`lint.passed === true`** requires zero `HARD_BLOCK` and zero `ERROR` findings; **`INFO` and `WARNING` findings are permitted** on clean returns (e.g., `WARN_FORM_8867_DUE_DILIGENCE_REQUIRED` naturally fires on all `HOH` returns and all returns with dependents; `WARN_FORM_8606_PRO_RATA_TAXABLE_CONVERSION` naturally fires on pro-rata Roth conversions; `WARN_FBAR_REQUIRED` naturally fires when Form 8938 / Schedule B Part III foreign account thresholds apply).
- **`lint.hardBlocked === true`** fires exclusively on the 8 `HARD_STOP_LINT_CODES` (`ERR_1040NR_OR_DUAL_STATUS`, `ERR_PFIC_8621_REQUIRED`, `ERR_INTL_ENTITY_OR_GIFT`, `ERR_KIDDIE_TAX_UNSUPPORTED`, `ERR_EIC_ELIGIBLE_UNSUPPORTED`, `ERR_ACA_8962_UNSUPPORTED`, `ERR_OBBBA_SCH1A_UNSUPPORTED`, `ERR_UNSUPPORTED_COMPLEX_FORM`).
- **Form 4952 Conservative Gate Policy:** `sch-a.ts` enforces the basic IRC § 163(d) NII cap (`min(investmentInterest, taxableInterest + nonQualifiedOrdinaryDividends)`), while `scope-gate.ts` emits `ERR_UNSUPPORTED_COMPLEX_FORM` (`blockedFormIds: ['F4952']`) whenever `investmentInterestCents > 0` AND (`investmentInterestDollars >= basicNiiDollars`, or `niit.investmentExpensesAllocableToNiiCents > 0`, or any 1099-INT `box9SpecifiedPrivateActivityBondInterestCents > 0`).
- **Form 8889 Line 17b 20% Penalty Scope Note:** In Tier 1, non-qualified HSA distributions (`Form 8889` Line 16) flow into `Schedule 1 Line 8f` (included in AGI, MAGI, and regular tax), while the Form 8889 Line 17b / Form 5329 20% additional tax is outside Tier 1 Schedule 2 scope (gated via `scopeTriggers.hasForm5329AdditionalTax` or `ERR_HSA_EXCESS_CONTRIBUTION`).

### 6.2 `@taxir/intake` (`getMissingInputs(partialReturn)`) Completeness Rules
- **`isCompleteForCalculation === true`** iff zero items in `missingInputs` have `required: true` AND `activeBlockedCodes.length === 0`.
- Valid, calculation-complete returns may still include **`required: false`** advisory entries (e.g., optional `age50OrOlderInd`, `seniorDeduction`, `niit`, or `amt` hints). Always assert `missingInputs.filter((m) => m.required).toEqual([])` rather than `missingInputs.toEqual([])`.

### 6.3 Non-Pixel vs. Pixel `@taxir/pdf` E2E Separation
- **Track A (M3) Non-Pixel Structural E2E (`ty2025-e2e-households.test.ts`):** Verifies `renderForm1040Pdf` (both `draft_watermarked` and `clean_flattened`), `loadXfaSafePdf` post-render round-trip (`hadXfa === false`, `pageCount === 2`, flattened `0` AcroForm fields), `%PDF-` header & `%%EOF` trailer, `buildEsppReconciliationSpecs` exact rows + `renderTier1SupportingStatementsPdf` assembled statement pagination, and `renderScheduleEStatementPdf` (`> 3` property overflow statement + non-overflow check). Deliberately avoids `pdftoppm`, pixel diffs, checkbox widget-state assertions, exact brittle `filledFieldCount` equality, and direct `pdf-lib` imports inside `@taxir/fixtures`.
- **Track D (M6) Pixel Visual Regression (`packages/pdf/test/visual-regression.test.ts`):** Owns the Form 1040 dual-widget filing-status checkbox fix, `poppler-utils` (`pdftoppm`) rasterization, and committed TY 2025 golden PNGs under `packages/pdf/test/visual/goldens/2025/`.

### 6.4 TY 2025 Statutory Ruleset & Form 1116 Fixes Remediated in Phase 3 (M7)
All three TY 2025 `QSS` ruleset constants identified during Track A IRS archive verification, plus the Form 1116 Line 3a charitable contribution exclusion (`Treas. Reg. § 1.861-8(e)(12)(i)`), were **remediated and regression-locked in Phase 3 (M7)**:

| Finding (`TY 2025`) | Prior Value | Remediated Value | Authoritative Authority |
|---|---:|---:|---|
| `SENIOR_DEDUCTION_2025.magiThresholdByStatus.QSS` (`tier1.ts:89`) | `$150,000` | **`$75,000`** | `PLAW-119publ21.pdf` § 70103; `i1040gi.pdf` (2025 Final) p. 110 |
| `QBI_2025.thresholdByStatus.QSS` / `phaseInRangeByStatus.QSS` (`tier1.ts:159,166`) | `$394,600` / `$100,000` | **`$197,300` / `$50,000`** | `rp-24-40.pdf` § 2.27 p. 15 |
| `FOREIGN_TAX_CREDIT_2025.sec904jDirectCreditCapByStatus.QSS` (`tier3.ts:131`) | `$600` | **`$300`** | `i1040gi.pdf` (2025 Final) p. 115 |
| Form 1116 Line 3a regular & AMT charitable deductions (`f1116.ts:720–730,1400–1412`) | Ratably apportioned | **Excluded (100% U.S.-source)** | `Treas. Reg. § 1.861-8(e)(12)(i)`; Form 1116 (2025) Line 3a Instructions |

`TY25-E2E-05-QSS-TECH-MANAGER` (`QSS`, age `24_to_54`) continues to exercise QSS `$200k` Form 8959 vs. `$250k` Form 8960 asymmetry, while Senior Deduction + Form 6251 AMTI add-back coverage sits on `TY25-I6251-01` (`SINGLE`, 65+) and `TY25-E2E-07-MFJ-SENIOR-ADVISORS` (`MFJ`, both 65+).

---

## 7. Tier 4 Scenario Matrix (48 Track A TY 2025 Cases) & TY 2026 Extension Checklist

### 7.1 Track A F7 — `TY2025_IRS_PUB_EXAMPLES` (37 Worked Examples Across 8 Groups)

| Group (`Ty2025IrsPubSourceGroup`) | Count | Case IDs | Authoritative TY 2025 IRS Sources & Focus |
|---|---:|---|---|
| `PUB_525_I8949_ESPP` | 6 | `TY25-PUB-ESPP-01..05`, `TY25-PUB-I8949-01` | `Pub. 525`, `f3922`/`i3921` Box 8, sealed `i8949.pdf` p. 11 Examples 1–4 verbatim, qualifying/disqualifying/actual-gain cap/Codes B+W wash sale |
| `PUB_550_INVESTMENTS` | 5 | `TY25-PUB-550-01`, `-02`, `-03A`, `-03B`, `-04` | `Pub. 550`, Baker Corp wash sale + `$3k` cap/carryover, Schedule D Tax Worksheet 25%/28% + 8959/8960, IRC § 163(d) exempt vs F4952 capped/hard-block, Form 8960 Line 9a |
| `PUB_925_PAL_8582` | 5 | `TY25-PUB-925-01..05` | `Pub. 925`, `$25k` active allowance, `$120k` MAGI phaseout, TY 2025 half-SE exclusion from PAL MAGI, Form 8606 Roth MAGI parity, MFS lived-together `$0` cap |
| `PUB_527_RENTALS_SCH_E` | 4 | `TY25-PUB-527-01..04` | `Pub. 527`, standard rental + depreciation, § 280A 14-day/10% vacation home cap, § 280A(g) `<15`-day Masters exclusion, 4-property Schedule E overflow PDF trigger |
| `PUB_514_FTC_1116` | 4 | `TY25-PUB-514-01..04` | `Pub. 514` Ex 1 (`$89,900` MFJ / `$10,314`) & Ex 2 (`$5,150` Single / `$518` + carryforward), § 904(j) `$600` MFJ bypass, Form 1116 Line 20 regular-tax cap + Form 6251 Line 8 AMTFTC |
| `PUB_590_IRA_8606` | 2 | `TY25-PUB-590-01`, `-02` | `Pub. 590-A/B`, Notice 2024-80 (`$7k`/`$8k`), clean dual-spouse Backdoor Roth + Pro-Rata Form 8606 reconciled against custodian 1099-Rs (`0` double-count) |
| `PUB_969_HSA_8889` | 2 | `TY25-PUB-969-01`, `-02` | `Pub. 969`, `rp-24-25.pdf` (`$4,300` self + Box 12 W + Line 8f taxable distribution; `$8,550` family + dual `$1k` age 55+ catch-up = `$10,550`) |
| `PUB_54_I6251_I8959_DIRECT_FILE` | 9 | `TY25-PUB-54-01`, `TY25-I6251-01`, `TY25-I8959-01`, `TY25-DF-TAXTABLE-01A/B/C`, `TY25-DF-STDDED-01A/B`, `TY25-DF-CTC-01` | `Pub. 54` 140/365 FEIE + London housing + AMT FEITW, `i6251` ISO + Senior Deduction AMTI add-back, `i8959` Ex 4 MFS Wages+SE, Direct File Tax Table (`$50,049`, `$99,999`, `$100,000`), dependent & MFS spouse-itemizes std deduction, OBBBA `$2,200` CTC ceiling phaseout |

### 7.2 Track A F8 — `TY2025_E2E_HOUSEHOLDS` (7 Clean + 4 Negative/Robustness Cases)

| Case ID | Status | Key Multi-Form & PDF / Guardrail Coverage |
|---|---|---|
| `TY25-E2E-01-MFJ-PRINCIPAL-ENG` | `MFJ` | ESPP (Qual Line 8k + Disq W-2), 4-property Schedule E overflow PDF, OBBBA SALT phaseout (`$11,065`), ISO AMT Part III (`$35,885`), 8959/8960, Backdoor Roth, Family HSA, Form 1040 + ESPP + Sch E PDFs |
| `TY25-E2E-02-SINGLE-LONDON-EXPAT` | `SINGLE` | Form 2555 FEIE + London housing (`$176,200`), Multi-Basket 1116 (GENERAL scale-down + PASSIVE), AMT FEITW + AMTFTC (`$11,580`), Form 8938 abroad + FBAR, Form 8960 Line-42-only NIIT (`$809`), ESPP, Form 1040 + ESPP PDFs |
| `TY25-E2E-03-HOH-ENG-MANAGER` | `HOH` | ESPP Box 8 lookback, Code W wash sale, Form 8582 `$100k–$150k` phaseout, OBBBA `$2,200` CTC ×2 + `$500` ODC, Sch A medical 7.5% floor & charity, Family HSA, Form 1040 + ESPP PDFs |
| `TY25-E2E-04-MFS-TECH-CONSULTANT` | `MFS` | MFS lived-together `$0` PAL, MFS `$125k` 8959/8960, MFS `$20k/$250k` SALT phaseout, Sch C/SE OASDI coordination, Form 8995-A QBI (`$19,533`), § 163(d) exempt margin interest + Form 8960 Line 9a, Form 1040 PDF |
| `TY25-E2E-05-QSS-TECH-MANAGER` | `QSS` | QSS `$200k` Form 8959 (`$135`) vs `$250k` Form 8960 (`$0`, unattached) asymmetry, Pro-Rata 8606 + reconciled 1099-R, Sch D Tax Worksheet 25%/28%, QSS `$200k` CTC phaseout, Form 1040 PDF |
| `TY25-E2E-06-MFJ-REPRO-FOUNDER` | `MFJ` | Spouse RE Pro `-$50k` non-passive rental loss, Refundable ACTC `$3,400`, ESPP actual-gain cap, § 904(j) `$600` bypass capped at `$313` tax, clean EITC investment-income disqualification, Form 1040 + ESPP PDFs |
| `TY25-E2E-07-MFJ-SENIOR-ADVISORS` | `MFJ` (65+) | Sch 1-A Part V Senior Deduction (`$10,176`) + Form 6251 Line 1a/1b Senior AMTI add-back + Part III ISO AMT (`$27,153`), Dual age-55+ Family HSA (`$10,550`), age-50+ Pro-Rata 8606, Sch D 25%/28%, Form 1040 PDF |
| `TY25-NEG-01-F4952-HARD-BLOCK` | `SINGLE` | Negative: F4952 `HARD_BLOCK` (`ERR_UNSUPPORTED_COMPLEX_FORM`, `['F4952']`) while calc caps cleanly at `$6,000` NII + `$152` NIIT |
| `TY25-NEG-02-EXCESS-IRA-8606` | `SINGLE` | Negative: Excess Form 8606 IRA contribution (`$8,500 > $7,000` → `ERR_FORM_8606_EXCESS_IRA_CONTRIBUTION`, `$1,500` excess) |
| `TY25-NEG-03-1099R-8606-MISMATCH` | `SINGLE` | Negative: Partial 1099-R / Form 8606 mismatch (`L4a=$10k`, `L4b=$3k`, `ERR_1099R_TAXABLE_NOT_DETERMINED` + `WARN_FORM_8606_1099R_MISMATCH` + `INFO_FORM_8606_1099R_RECONCILED`) |
| `TY25-NEG-04-ESPP-DISC-HSA-EXCESS` | `SINGLE` | Negative: ESPP 20% discount (`WARN_ESPP_DISCOUNT_EXCEEDS_15_PCT`) + Self HSA excess `$5,000 > $4,300` (`ERR_HSA_EXCESS_CONTRIBUTION`, `['F8889','F5329']`) |

### 7.3 Extending the TY 2025 Test Strategy to TY 2026 (Jan/Feb Final IRS Release Checklist)
1. **Archive Final TY 2026 IRS Authorities:** Download final TY 2026 IRS PDFs (`f1040`, `i1040gi`, `i8949`, `i6251`, `i8959`, `n-26-*`, Pubs `525/550/925/527/514/590/969/54`) and pin digests in `sources/2026/manifest.json` via `node scripts/archive-sources.mjs` (`pnpm check:boundary` must verify all SHA-256 hashes offline).
2. **Promote `IRS_DRAFT` → `IRS_FINAL`:** Audit TY 2026 ruleset constants (`packages/core/src/rulesets/2026/*.ts`) line-by-line against the sealed finals (including TY 2026-only provisions: Line 12f non-itemizer charity, 0.5% charitable AGI floor, IRC § 68 `2/37` cap, `$400` active QBI minimum, ACA Bronze/Catastrophic & DPC HSA eligibility, and Form 8582 half-SE MAGI treatment).
3. **Clone Tier 4 & Differential Suites to TY 2026:** Re-verify worked examples and multi-form households under TY 2026 final tables into `ty2026-irs-pub-examples.ts` / `ty2026-e2e-households.ts` (zero self-computed snapshots), pin TY 2026 `f1040.pdf` + golden PNGs in `@taxir/pdf`, and add TY 2026 Python oracle runs once upstream `policyengine-us` publishes TY 2026 parameters.
