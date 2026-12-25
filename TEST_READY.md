# TaxIR TY 2025 Verification Readiness Report (`TEST_READY.md`)

**Repository:** `taxir-monorepo` (`2026.0.0-rc.1`)  
**Target:** Tax Year 2025 (`TY 2025`, Final IRS Authorities)  
**Verified At:** `2026-12-25`  
**Status:** **READY FOR TY 2025 RELEASE & TY 2026 CUTOVER TEMPLATE**

---

## 1. Convergence Gate Scorecard

| Gate | Command / Mode | Result | Exact Verified Metrics |
|---|---|---|---|
| **Workspace Build** | `pnpm -r --workspace-concurrency=1 build` | **PASS** | `6/6` packages compiled cleanly; Draft 2020-12 JSON Schema & RFC 8785 Intake Manifest regenerated |
| **TypeScript Strict Check** | `pnpm -r --workspace-concurrency=1 typecheck` | **PASS** | `6/6` packages (`tsc -p tsconfig.json --noEmit`), `0` errors |
| **Zero-PII & Archive Seal** | `pnpm check:boundary` | **PASS** | `172` package source files, `554` repo files scanned, `26/26` archived source entries (`21` unique SHA-256 PDFs) verified |
| **Offline Developer Test Suite** | `TAXIR_REQUIRE_PDF_VISUAL=1 pnpm -r --workspace-concurrency=1 test` | **PASS** | `80/80` test files, `462/462` tests passed (`0` failed) |
| **Strict CI Test Suite** | `TAXIR_ORACLE_PYTHON=... TAXIR_REQUIRE_ORACLES=1 TAXIR_REQUIRE_PDF_VISUAL=1 pnpm -r --workspace-concurrency=1 test` *(+ 180s Wave 1 timeout re-run)* | **PASS** | `80/80` test files, `462/462` tests passed (`0` failed, `0` skipped in oracle/visual gates) |
| **Tier 0–1 Mutation Audit** | `packages/fixtures/test/mutation-audit.test.ts` (`minKillScore: 1.0`) | **PASS** | **`55/55 (100.0%)`** killed, `survived=[]`, `355–780 ms` |
| **Tier 2/3/ESPP Mutation Audit** | `packages/fixtures/test/mutation-audit-tier23-espp.test.ts` | **PASS** | **`86/86 (100.0%)`** killed, `survived=[]`, `720–1226 ms` |
| **Negative Fail-Loudly Gate** | `TAXIR_REQUIRE_ORACLES=1 TAXIR_ORACLE_PYTHON=/nonexistent/python` | **PASS** | Exits non-zero (`exit 1`) as required when oracles are missing |
| **PDF Visual Asset Hygiene** | `packages/pdf/assets/` vs. `packages/pdf/test/visual/goldens/2025/` | **PASS** | `0` PNGs in `packages/pdf/assets/`; `12` committed 150 DPI golden PNGs in `packages/pdf/test/visual/goldens/2025/` |

---

## 2. Package-by-Package Test Inventory

| Package | Test Files | Tests | Key Verification Coverage |
|---|---:|---:|---|
| `@taxir/core` | 6 | 35 | Zero-PII boundary, canonical hashing, JSON Schema export (`364` leaves), exact money arithmetic, TY 2025/2026 rulesets (incl. corrected TY 2025 QSS thresholds) |
| `@taxir/calc` | 21 | 141 | BigInt/rational Tier 0–3 + ESPP engines, `0` float literals in `packages/calc/src/forms/`, DAG uniqueness, Form 1116 regular/AMT Line 3a charitable exclusion & TY 2025 QSS `§ 904(j)` `$300` cap |
| `@taxir/lint` | 12 | 68 | Closed-world scope gates (incl. `F4952`), FBAR & W-2/1099 anomalies, MeF reject explainers, 1099-R/8606 reconciliation guards, ESPP & Tier 1–3 rules |
| `@taxir/pdf` | 6 | 32 | Template SHA-256 & 199-widget discovery, dual-widget-safe Form 1040 checkboxes, `pdftoppm 24.02.0` visual regression on `12` golden PNGs, `GOLDEN_MAX_HIGH_CONTRAST_PIXELS = 20` catching single checkbox flip (`SINGLE` vs `HOH`) & `+$1` Line 1a edit |
| `@taxir/intake` | 14 | 54 | RFC 8785 manifest byte-parity, zero-PII box catalogs, branch-pruned `getMissingInputs`, `14/14` Schedule A leaf lock |
| `@taxir/fixtures` | 21 | 132 | Strata 1–7 (`80` primary / `147` total hardcoded), Track A (`37` IRS Pub + `7` clean E2E + `4` negative cases, `0` self-computation, strict attached-subform completeness), unified TY 2025 `fast-check`, both mutation audits (`100%`), Wave 1–4 E2E, live Python dual-oracle suites |
| **Total** | **80** | **462** | **All 6 packages green across offline & strict CI modes** |

---

## 3. External Python Dual-Oracle Parity (`$0` Unexplained Deltas)

Pinned isolated Python 3.12 environment (`/home/antigravity/.venv-taxir-oracles`, outside repo):
- `policyengine-core==3.50.1`
- `policyengine-us==2.273.0`
- `policyengine-taxsim==3.8.2` (bundled NBER TAXSIM-35 build `cd2026120313`)

| Differential Suite (`ty2025-python-oracles.test.ts`) | `policyengine-us` | NBER `TAXSIM-35` | Result |
|---|---:|---:|---|
| TY 2025 Corpus + Stratum 1 Paired Returns | `32 + 7 = 39` returns | `25 + 6 = 31` returns | **`$0` unexplained deltas** |
| Track A IRS Pub & Direct File Examples | `9` returns | `6` returns | **`$0` unexplained deltas** |
| Wave 1 Live Oracle Integration (`invariants-and-parity` / `wave1-e2e`) | Batch live pass | Batch live pass | **`0` failures** |

All non-zero raw deltas are closed-form algebraic reconciliations (IRC § 3 Tax Table midpoint `< $100k`, exact BigInt intermediate rounding, or version-pinned source-verified upstream oracle gaps). Known input-schema exclusions are documented inline in `packages/fixtures/test/ty2025-python-oracles.test.ts`:
- `TY25-I6251-01` excluded from both engines (neither exposes a generic ISO `otherAmtAdjustmentsCents` column).
- `TAXSIM-35` excludes blind add-ons (`isBlind`/`spouseIsBlind`), `QSS` (`TY25-08`), MFS `spouseItemizes` (`TY25-20`, `TY25-DF-STDDED-01B`), Form 8889 HSA (`TY25-28`, `TY25-29`, `TY25-PUB-969-02`), 1099-INT Box 9 PAB (`TY25-27`), gross medical `7.5%` floor (`TY25-19`), and SSTB/W-2 wage-capped QBI (`TY25-15`, `TY25-I8959-01`).

---

## 4. Key TY 2025 Accuracy & Verification Fixes Completed

1. **Cross-Form Accuracy (Phases 1A & 1B):**
   - Fixed 11 `Rev. Proc.` section citation typos across rulesets & golden fixtures and regenerated the intake manifest.
   - Added per-owner Form 1099-R + Form 8606 reconciliation (eliminating double-counting and duplicate DAG traces) with scoped lint guards.
   - Enforced basic IRC § 163(d) NII cap in Schedule A Line 9, wired Form 8960 Line 9a, and added the closed-world `F4952` hard-block while preserving the `364`-leaf schema lock.
   - Extracted single-source `pass1-baseline.ts` for Form 8582 / Form 8960 / Form 8606 MAGI parity.
   - Fixed Form 1116 Line 20 regular-tax cap (excluding AMT), added `computeAmtForeignTaxCreditDollars`, implemented IRS Form 6251 Line 7 AMT FEITW + Senior Deduction AMTI add-back (`IRC § 56(b)(5)(D)`), and aligned Form 8960 Line 13 Form 2555 add-back (`IRC § 1411(d)(1)`).
2. **TY 2025 QSS Rulesets & Form 1116 Line 3a Remediation (Phase 3):**
   - `SENIOR_DEDUCTION_2025.magiThresholdByStatus.QSS`: `$150,000 → $75,000` (`i1040gi.pdf` p. 110).
   - `QBI_2025.thresholdByStatus.QSS` / `phaseInRangeByStatus.QSS`: `$394,600 / $100,000 → $197,300 / $50,000` (`rp-24-40.pdf` § 2.27 p. 15).
   - `FOREIGN_TAX_CREDIT_2025.sec904jDirectCreditCapByStatus.QSS`: `$600 → $300` (`i1040gi.pdf` p. 115).
   - Excluded IRC § 170 charitable deductions from regular and AMT Form 1116 Line 3a ratable apportionment (`Treas. Reg. § 1.861-8(e)(12)(i)`).
3. **Golden, Property, Mutation, PDF & CI Hardening (Phases 2 & 3):**
   - Hardcoded all self-computed golden snapshots across Strata 5 & 7 and fixed `S5-14-2025` TY 2025 OASDI cap; added 4 boundary cases killing `55/55 (100.0%)` Tier 0–1 mutants (`minKillScore: 1.0`).
   - Added 48 hardcoded Track A TY 2025 cases (`37` IRS Pub/Direct File + `7` clean multi-form households spanning all 5 filing statuses + `4` negative cases) with mandatory attached-subform/`form1099R`/`form8949` snapshot completeness, all `14` Form 1040 accounting identities, unconditional `blockedFormIds`, `form1116.baskets` order invariance, and non-pixel PDF round-trips.
   - Added unified cross-tier TY 2025 `fast-check` suite (`1,000/1,000` fresh-seed `lintClean` runs: `0` blocking/`F4952` hits, `306` non-determined 1099-R hits, `154` refundable ACTC hits; awaited `fc.assert` calls; zero circular `@taxir/calc` oracle helpers) and Tier 2/3/ESPP mutation audit (`86/86 = 100.0%`).
   - Hardened Form 1040 checkbox rendering (`F1040_2025_FILING_STATUS_ON_VALUES`, runtime `onValue` validation, multi-widget safe `setCheckboxValue`), committed 12 TY 2025 golden PNGs, enforced `GOLDEN_MAX_HIGH_CONTRAST_PIXELS = 20`, and wired `.github/workflows/ci.yml` + `.github/workflows/ty2025-oracles.yml`.

---

## 5. Explicit Out-of-Scope Boundaries & TY 2026 Cutover Checklist

**Intentionally Out of Scope:**
- Commercial tax software spot-checks (separate follow-on effort).
- Promoting unpublished TY 2026 `IRS_DRAFT` documents (deferred until Jan/Feb IRS final releases).

**TY 2026 Cutover (Once Final IRS PDFs Publish):**
1. Pin final TY 2026 IRS PDFs in `sources/2026/manifest.json` via `node scripts/archive-sources.mjs`.
2. Promote `packages/core/src/rulesets/2026/*.ts` from `IRS_DRAFT` to `IRS_FINAL` (and verify TY 2026 QSS thresholds, § 68 `2/37` cap, Line 12f charity, `$400` active QBI minimum, and Form 8582 half-SE treatment).
3. Clone Track A (`ty2026-irs-pub-examples.ts`, `ty2026-e2e-households.ts`), pin TY 2026 `f1040.pdf` & golden PNGs in `@taxir/pdf`, and enable TY 2026 live Python oracle runs when upstream `policyengine-us` releases final TY 2026 parameters.
