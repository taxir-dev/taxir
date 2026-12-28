# TaxIR (`@taxir/*`) — 2026 Coverage Audit & Expansion Plan (`~31% → 80% → 90%+`)

> **Baseline Version:** `@taxir/*` `2026.0.0-rc.1` (TY 2026 primary ruleset, TY 2025 verification ruleset)
> **Scope:** U.S. Federal Form 1040 calculation, closed-world linting, intake discovery, verification fixtures, and printable PDF parity
> **Related Docs:** [roadmap.md](./roadmap.md) · [ty2026-spec.md](./ty2026-spec.md) · [intake-spec.md](./intake-spec.md) · [authority-and-verification.md](./authority-and-verification.md)

---

## 1. Executive Summary

Grounded in 2026 IRS, Treasury, TIGTA, and CRS statistics, the `2026.0.0-rc.1` calculation engine accurately covers an estimated **~31%–33% (range: ~26%–37%, or ~50M–55M of ~165.7M projected TY 2026 U.S. individual returns)** end-to-end under Tax Year 2026 federal law.

Four findings shape the expansion strategy:

1. **Gap between explicit hard-blocks and true coverage (~48% vs. ~31%–33%):** Counting *only* `@taxir/lint`'s explicit `HARD_BLOCK` gates leaves ~45%–55% of filers unblocked. Real coverage drops by ~15–20 percentage points due to **silent, unmodeled lines** neither computed in `@taxir/calc` nor hard-stopped in `@taxir/lint`—most notably **Social Security benefits (`Form 1040` Lines 6a/6b, `32.10M` returns / `20.0%` of all filers)**, which also neutralizes the already-built `Schedule 1-A` Part V Senior Deduction for ~80%–90% of retirees.
2. **Bimodal demographic fit:** `taxir` already implements Tiers 0–3 (including OBBBA's `$40,400` SALT cap, `Schedule C/D/E Part I`, `Form 8949`, `Form 3922` ESPP, `Form 8960` NIIT, `Form 8959` Addl Medicare, `Form 6251` Core AMT, `Form 1116` FTC, `Form 2555` FEIE, `Form 8938` FATCA, and `Form 8606` Backdoor Roth). That covers **~70%–80%** of non-senior, non-K-1 filers earning `$150k+`, versus **~14%–24%** of seniors and lower-income workers—the mirror image of IRS Direct File 2025 (`29.4%` overall).
3. **PDF output lags the calculation engine:** `@taxir/pdf` currently fills only a **2025 Form 1040** AcroForm (`f1040-2025-field-map.ts`) plus overflow statements (Form 8949 Exception 2, Tier 1 & Schedule E tables). A dedicated parallel PDF track is required so calculation coverage translates into filing coverage.
4. **Federal-only scope:** Per IRS Pub. 6187 (Rev. 12-2026) Table 7A, **22.5%** of U.S. individual e-filers live in the 9 states with no broad individual income tax (AK, FL, NV, NH, SD, TN, TX, WA, WY); the remaining **77.5%** also need a state return.

---

## 2. 2026 Data Sources & Methodology

Because IRS SOI public tables publish *marginal* return frequencies rather than joint cross-tabulations across every form pair, this plan anchors on authoritative 2026 releases and models overlap via cohort stratification:

* **Total individual return denominator (IRS Pub. 6187, Rev. 12-2026):**
  * **CY 2026 (TY 2025 returns filed in 2026):** `163.13M` Forms 1040/1040-SR + `985k` Form 1040-NR (`0.60%`) + `366k` Forms 1040-PR/SS (`0.22%`) = **`164.49M` total individual returns**.
  * **CY 2027 (TY 2026 returns, `taxir`'s primary target):** `164.31M` Forms 1040/1040-SR + `1.02M` Form 1040-NR (`0.62%`) + `369k` Forms 1040-PR/SS (`0.22%`) = **`165.70M` total individual returns**.
* **Line-item baseline:** **IRS Pub. 4801 (Rev. 6-2026)** (`160,602,107` TY 2023 Form 1040/1040-SR returns—latest full line-item census), **IRS Pub. 1304 (Rev. 1-2025)**, **IRS Pub. 1136 (Rev. 11-2026)** (`4.7M` partnerships / `32.5M` partner K-1s), and **IRS EITC Statistics (Nov. 2026)**.
* **Post-OBBBA (P.L. 119-21) live 2026 adjustments:** **U.S. Treasury Press Release `sb0517` (June 2, 2026)** (Schedule 1-A deductions, Trump Accounts, CTC), **TIGTA Report `2027-300-001` (Oct. 15, 2026)** (Auto Loan Interest), **IRS Mid-July 2026 Filing Season Data / Tax Foundation (Nov. 17, 2026)** (itemizer jump `8.7% → 11.0%`, projected by Pub. 6187 to `20.0M` in CY 2026 and `21.4M` / `13.0%` in CY 2027), and **CRS Report `R49020` (July 2, 2026)** (ACA PTC post-2025).
* **Overlap & calibration:** Raw marginal exclusion rates sum to >115%. Under statistical independence (`∏ (1 - p_i)`), joint survival is **~23%–31% (mid ~27%)**. Accounting for positive co-occurrence within cohorts (Seniors ↔ Social Security; EITC ↔ Saver's Credit ↔ ACA PTC ↔ Overtime/Tips ↔ Unemployment; K-1 ↔ Forms 4562/4797/4952) raises true coverage to **~26%–37% (central ~31%–33%)**, consistent with the May 2026 Economic Security Project / IRS RAAS microdata benchmark showing IRS Direct File 2025 at **29.4%**.
* **TY 2026 OBBBA tailwinds already in `taxir`'s favor:** `Schedule A` coverage gains value as itemizers grow toward `21.4M` (`13.0%`), and OBBBA's repeal of residential energy credits (`Form 5695`, `4.16M` in TY 2023) after Dec. 31, 2025 and clean vehicle credits (`Form 8936`, `574k`) after Sept. 30, 2025 eliminates ~3% of prior-law exclusions for TY 2026.

---

## 3. Baseline Gap Inventory (`2026.0.0-rc.1`)

### 3.1 Explicit `HARD_BLOCK` / `ERROR` Scope Gates

| Blocked Feature / Form | Lint Code | Est. 2026 Volume | % of Filers | Source / Notes |
|---|---|---:|---:|---|
| **Sch 1-A Part III — Overtime (`TT`)** | `ERR_OBBBA_SCH1A_UNSUPPORTED` | `17M–29M+` | **10.5%–17.8%** | Treasury `sb0517` (`29M+` CY 2026); TPC `~17M` steady-state with TY 2026 W-2 Box 12 `TT` |
| **Earned Income Credit (`SCH_EIC`)** | `ERR_EIC_ELIGIBLE_UNSUPPORTED` | `24.1M` claimed (`~28–30M` eligible) | **14.8%–18.0%** | IRS EITC Stats (Nov. 2026); gate blocks all eligible filers |
| **Form 8962 — ACA PTC (`1095-A`)** | `ERR_ACA_8962_UNSUPPORTED` | `~10M–12M` | **6.0%–7.5%** | Pub. 4801 (`10.07M` TY 2023); post-2025 cliff per CRS `R49020` |
| **Schedule K-1 (Sch E Parts II–III)** | `ERR_UNSUPPORTED_COMPLEX_FORM` | `~9.2M–10.5M` | **5.6%–6.5%** | Pub. 4801 (`20.16M` total Sch E vs. `9.22M` rental net); Pub. 1136 |
| **Form 8863 — Education Credits** | `ERR_UNSUPPORTED_COMPLEX_FORM` | `~8.4M` | **5.2%** | Pub. 4801 (`8.37M` TY 2023) |
| **Sch 1-A Part II — Qualified Tips (`TP`/`TTOC`)** | `ERR_OBBBA_SCH1A_UNSUPPORTED` | `~7.5M+` | **~4.5%** | Treasury `sb0517` (June 2026) |
| **Form 2441 — Child/Dependent Care** | `ERR_UNSUPPORTED_COMPLEX_FORM` | `~6.5M` | **4.1%** | Pub. 4801 (`6.54M`); auto-blocks any W-2 Box 10 > 0 |
| **Form 4562 — New Depreciation** | `ERR_UNSUPPORTED_COMPLEX_FORM` | `~4M–6.5M` net | **2.5%–4.0%** | `10.76M` (`6.7%`) total filed; continuing rental depr. already allowed |
| **Form 5329 / 1099-R Penalty Codes** | `ERR_UNSUPPORTED_COMPLEX_FORM` / `ERR_1099R_PENALTY_FORM5329_REQUIRED` | `~2.9M–4.8M` | **1.8%–3.0%** | `2.94M` Form 5329; `4.79M` Sch 2 Line 8; includes HSA excess |
| **Form 8829 — Actual Home Office** | `ERR_UNSUPPORTED_COMPLEX_FORM` | `~3.5M` | **2.2%** | Pub. 4801 (`3.49M`; simplified `≤300 sq ft` already supported) |
| **Sch 1-A Part IV — Auto Loan Int.** | `ERR_OBBBA_SCH1A_UNSUPPORTED` | `1.45M → ~2.5M–3.5M` | **0.9%–2.1%** | TIGTA `2027-300-001` (`1,448,258` TY 2025); grows as model years stack |
| **Schedule F — Farming** | `ERR_UNSUPPORTED_COMPLEX_FORM` | `~1.8M` | **1.1%** | Pub. 4801 (`1.83M`) |
| **Form 4952 — Investment Interest** | `ERR_UNSUPPORTED_COMPLEX_FORM` | `~0.8M–1.3M` | **0.5%–0.8%** | Pub. 4801 (`1.33M`; gated when filing exception unmet) |
| **Form 1040-NR / Dual-Status** | `ERR_1040NR_OR_DUAL_STATUS` | `~0.99M–1.02M` | **0.6%** | Pub. 6187 (Rev. 12-2026) Table 1B |
| **Tail Hard-Blocks** (`Sch H`, `8615/8814`, `3921`, `8801`, `8621`, `5471/8865/3520`, `8833`) | Various | `~1.0M–1.5M` | **0.6%–1.0%** | Pub. 4801 (`8615`: `281k`, `Sch H`: `227k`, `8801`: `225k`, `8814`: `96k`) |

### 3.2 Silent / Unmodeled Gaps (Addressed by Wave 0 & Waves 1–5)

| Missing Line / Form | Est. 2026 Volume | % of Filers | Impact & 2026 Context |
|---|---:|---:|---|
| **Social Security (`1040` Lines 6a/6b, `SSA-1099`)** | **`32.10M+`** (`25.72M` taxable) | **20.0%–21.0%** | **#1 coverage killer.** Fixed in **Wave 1**; unlocks `Sch 1-A` Part V for retirees |
| **Student Loan Interest (`Sch 1` Line 21, `1098-E`)** | **`~10M–12.5M`** | **6.0%–7.5%** | Rebounding from `3.98M` (TY 2022 pause) toward `12.72M` pre-pause (Pub. 1304 / Pub. 6961) |
| **Form 8880 — Saver's Credit (`Sch 3` Line 4)** | **`10.35M`** | **6.4%** | Pub. 4801 (`10,351,949`); final year in TY 2026 before TY 2027 Saver's Match |
| **Other Income (`Sch 1` Line 8z)** | **`7.93M`** (`13.97M` all Line 8) | **4.9%–6.5%** | `1099-MISC` non-SE, prizes, jury duty, Alaska PFD, scholarships not on W-2 |
| **Unemployment Comp (`Sch 1` Line 7, `1099-G`)** | **`~5M–6M`** | **3.0%–3.7%** | `4.73M` (TY 2022 historic low unemployment) |
| **Educator Expenses (`Sch 1` Line 11)** | **`3.73M`** | **2.3%** | Pub. 1304; `$350` TY 2026 (incl. pre-K / early childhood per H.R. 5334) |
| **State/Local Tax Refunds (`Sch 1` Line 1, `1099-G`)** | **`~3.0M–4.0M`** | **1.9%–2.5%** | Rising in TY 2026 after TY 2025 OBBBA itemizer surge |
| **Form 4797 — Sales of Business Property (`Sch 1` Line 4)** | **`2.95M`** | **1.8%** | Pub. 4801; rental/business asset dispositions |
| **Form 8283 — Noncash Charity > `$500`** | **`2.81M`** | **1.7%** | Pub. 4801; `Sch A` currently takes a scalar without Form 8283 donee schedules |
| **Deductible Traditional IRA (`Sch 1` Line 20)** | **`2.43M`** | **1.5%** | Pub. 1304; `Form 8606` currently covers nondeductible IRAs only |
| **Gambling Winnings (`Sch 1` Line 8b, `W-2G`)** | **`2.28M`** | **1.4%** | Pub. 1304 |
| **Non-W-2 Earned Income (`1040` Lines 1b, 1c, 1h)** | **`~1.7M`** | **1.0%** | Pub. 4801 (`1h`: `1.27M`, `1b`: `405k`, `1c`: `107k`) |
| **Other Silent Tail (`3800`, `6781`, `6252`, `NOL`, `8839`, `2210`)** | **`~2.5M–4M`** | **1.5%–2.5%** | `Form 3800` (`753k`), `6781` (`562k`), `6252` (`461k`), `NOL` (`1.02M`), Line 38 penalty |
| *(Optional election)* **Form 4547 — Trump Accounts** | `5.5M+` opened | *~3.4%+* | Treasury `sb0517`; optional election attached to 1040, non-tax-distorting if omitted |

### 3.3 Baseline Coverage by Taxpayer Cohort (TY 2026, `165.7M` Returns)

| Taxpayer Cohort | Share of Filers | Baseline Coverage | Weighted Contribution | Primary Drivers |
|---|---:|---:|---:|---|
| **High-Income W-2 & Investors** (`$150k+`, non-K-1, `<65`) | `9.5%` | **68%–82% (mid 75%)** | **7.1%** | Core sweet spot; phased out of EITC/ACA/Saver's/SLI/Sch 1-A |
| **Middle-Income W-2 / Families** (`$50k–$150k`, `<65`) | `28.0%` | **38%–54% (mid 46%)** | **12.9%** | Hit by Sch 1-A Overtime/Tips/Auto, SLI, 2441, 8863, 8880, Unemp |
| **Lower-Income Workers** (`<$50k`, `<65`) | `34.5%` | **18%–30% (mid 24%)** | **8.3%** | Hit by EIC gate, Overtime/Tips, ACA 8962, 8880, 8863, Unemp |
| **Seniors / Retirees (`65+`)** | `21.0%` | **10%–18% (mid 14%)** | **2.9%** | ~82%–88% receive Social Security (`Line 6a/6b` gap) |
| **Pass-Through / Farm / Complex Bus.** (K-1, Sch F, `<65`) | `6.2%` | **0%–5% (mid 2%)** | **0.1%** | Blocked by `SCH_K1`, `SCH_F`, `F4562`, `F4797` |
| **Nonresident / Territory Filers** (`1040-NR`, `PR/SS`) | `0.8%` | **0%** | **0.0%** | Blocked by `ERR_1040NR_OR_DUAL_STATUS` |
| **Total U.S. Individual Universe** | **100.0%** | **25.4%–37.4% (mid 31.3%)** | **~31.3%** (~51.9M) | Strict Federal calculation coverage |

---

## 4. Staged Expansion Roadmap (Waves 0–7)

| Wave | Scope | Est. Federal Coverage | Marginal Lift | Complexity | Target Release | Recommended Mode |
|---|---|---:|---:|---|---|---|
| **0** | **Closed-World Safety Patch** (gate all silent gaps) | ~31% *(safe)* | 0 pts *(risk fix)* | Low | `2026.1.1` | `/goal` (Stage 1) |
| **1** | **Social Security (`1040` Lines 6a/6b, `SSA-1099` / `RRB-1099`)** | **~42%** (~70M) | **+11 pts** | Low | `2026.1.2` | `/goal` (Stage 1) |
| **2** | **`Schedule 1-A` Parts II–IV** (Tips, Overtime, Auto Loan Interest) | **~50%** (~82M) | **+7–8 pts** | Low–Med | `2026.1.3` | `/goal` (Stage 1) |
| **3** | **Common `Schedule 1` Lines + `Form 8880` + `Schedule EIC`** | **~72%** (~120M) | **+22 pts** | Medium | `2026.1.4` | `/teamwork` (Stage 2) |
| **4** | **`Form 2441` + `Form 8863` + `Form 8962` (ACA) + `Form 5329`** | **~83%** (~138M) | **+11 pts** | Med–High | **`2026.2.0` (80%+)** | `/teamwork` (Stage 2) |
| **5** | **`Form 4562` (MACRS/179/Bonus) + `Form 4797` + `Form 8829`** | **~87%** (~144M) | **+4 pts** | High | `2026.2.5` | `/teamwork` (Stage 3) |
| **6** | **`Schedule K-1` (`1065`/`1120-S`/`1041`) → `Sch E` Pt II–III + Multi-Trade QBI** | **~93%** (~154M) | **+6 pts** | Very High | **`2026.3.0` (90%+)** | `/teamwork` (Stage 3) |
| **7** | *(Optional Polish)* `Form 3921/8801`, `Form 8283`, `Form 4952`, `Form 4547` | **~95%** (~157M) | **+2 pts** | Low–Med | `2026.3.1` | Follow-on |

### 4.1 Repeatable 6-Package Promotion Standard

Every wave promotes a feature from `HARD_BLOCK` → `SUPPORTED` across all six packages:

1. **`@taxir/core`:** Add zero-PII Zod slice in `packages/core/src/schemas/slices/`, year-parameterized constants & `AuthorityRef`s in **both** `rulesets/2025/` and `rulesets/2026/` (pinned in `sources/{2025,2026}/manifest.json`), and update `CAPABILITY_MANIFEST_{2025,2026}`.
2. **`@taxir/calc`:** Add pure form module + wire into `f1040.ts` DAG passes with full `AuditTrace` entries and exact integer-cents / BigInt rational rounding.
3. **`@taxir/lint`:** Promote the hard-stop in `scope-gate.ts` and add intra-form validation/anomaly checks.
4. **`@taxir/intake`:** Add box catalogs (`packages/intake/src/boxes/`), triggers (`packages/intake/src/triggers/`), `getMissingInputs` Fact-Graph rules, and re-run `pnpm --filter @taxir/intake export:manifest`.
5. **`@taxir/fixtures`:** Classify every new JSON Schema leaf in `layer5-parity.ts`, pass differential checks (`PolicyEngine US` / `TAXSIM`), `fast-check` boundary invariants, Stratum 6 guardrails, and ≥90% mutation score.
6. **`@taxir/pdf`:** Wire new lines/schedules into the TY 2026 AcroForm renderer track.

---

## 5. Wave-by-Wave Technical Specification

### Wave 0 — Restore Closed-World Safety (`2026.1.1`)
- Register `F8880`, `F4797`, `F8283`, and `F3800` in `FORM_IDS` and both `2025`/`2026` capability manifests as `HARD_BLOCK` (`ERR_UNSUPPORTED_COMPLEX_FORM`).
- Add explicit `ScopeTriggersSchema` flags for all silent gaps (`hasStudentLoanInterest1098E`, `hasUnemployment1099G`, `hasEducatorExpenses`, `hasDeductibleTraditionalIra`, `hasStateTaxRefund1099G`, `hasGamblingW2G`, `hasOtherIncomeSch1Line8z`, `claimsSaversCredit8880`, `hasForm4797BusinessPropertySale`, `hasNoncashCharityOver500Form8283`, `hasForm3800GeneralBusinessCredit`, `hasSocialSecurityLumpSumElection`).
- Surface every flag deterministically across `@taxir/lint`, `@taxir/intake` (`assessIntake`, `getMissingInputs`, declarative triggers), and Layer 5 parity tests.
- Keep the canonical 8-code `HARD_STOP_LINT_CODES` contract stable by routing new out-of-scope triggers through `ERR_UNSUPPORTED_COMPLEX_FORM`.

### Wave 1 — Social Security Benefits (`1040` Lines 6a/6b, `SSA-1099` / `RRB-1099`) (`2026.1.2`, **~31% → ~42%**)
- **Core schema:** Add branded `Ssa1099Ref` (`CANONICAL_REF_KEYS`), `income.ssa1099[]` (`box5NetBenefitsCents` signed `Cents` to allow repayments, `box6FedTaxWithheldCents`, `benefitSource: 'SSA_1099' | 'RRB_1099'`, `electsLumpSumPriorYearInd`), and optional `header.mfsLivedApartAllYearInd`.
- **Calc (`packages/calc/src/forms/social-security.ts`):** Exact IRC § 86 Form 1040 Social Security Benefits Worksheet + Pub. 915 Worksheet 1:
  - 0% / 50% / 85% tiers (`$25k/$34k` Single/HOH/QSS/MFS-apart; `$32k/$44k` MFJ; `$0` MFS-lived-together).
  - Add back `line2aTaxExemptInterest` and `Form 2555` Line 45 exclusion; exclude `Schedule 1` Line 24j foreign housing deduction from worksheet Line 6 adjustments.
  - Run inside `pass1_income` **after** `computeScheduleETier2` and `computeForm8582Tier2` (zero circularity: IRC § 469(i)(3)(F) excludes Line 6b from Form 8582 PAL MAGI, while Line 3 of the SS worksheet includes final Schedule E Line 5).
  - Flow `line6b` into `line9TotalIncome` (and `Schedule 1-A` Part V Senior Deduction MAGI), and `Box 6` withholding into `line25bWithheld1099`.
- **Narrow hard-block:** Keep Pub. 915 prior-year lump-sum election (`electsLumpSumPriorYearInd`) gated with `ERR_UNSUPPORTED_COMPLEX_FORM`.
- **Exit gate:** 0 deltas (`≥ $1`) vs. PolicyEngine US / TAXSIM across 2,000+ fuzzed senior profiles (including MFS-apart, muni bonds, `Form 2555`, and `Schedule 1-A` Part V).

### Wave 2 — Complete `Schedule 1-A` Parts II–IV (`2026.1.3`, **~42% → ~50%**)
- Generalize `sch-1a-part5.ts` into `sch-1a.ts` with shared OBBBA MAGI (`AGI + Form 2555` add-backs) and Part VI → `Form 1040` Line 13b:
  - **Part II — Qualified Tips (`§ 224`):** `$25,000` cap, `$150k/$300k` phaseout (`$100/$1,000`), `$0` MFS, SSTB disqualification, Sch C net profit cap; W-2 Box 12 `TP` + `TTOC`.
  - **Part III — Qualified Overtime (`§ 225`):** `$12,500` (`$25,000` MFJ) cap, `$150k/$300k` phaseout, `$0` MFS, FLSA § 7 premium-only validation; W-2 Box 12 `TT`.
  - **Part IV — Passenger Vehicle Loan Interest (`§ 163(h)(4)`):** `$10,000` cap, `$100k/$200k` phaseout (`$200` per `$1,000` *or part thereof*), **allowed for MFS**; `1098-VLI` slice.
  - **Part V — Senior Deduction (`§ 151(d)(5)`):** Already supported; consolidate into Part VI total.
- Promote `SCH_1A` from `HARD_BLOCK` → `SUPPORTED`.

### Wave 3 — Common `Schedule 1` Lines + `Form 8880` + `Schedule EIC` (`2026.1.4`, **~50% → ~72%**)
- **Track 3A (`+12 pts`):**
  - `Sch 1` Lines `1` (state tax refunds), `7` (unemployment `1099-G`), `8b` (gambling `W-2G`, coordinating TY 2026 `§ 165(d)` 90% loss cap), `8z` (other income), `1040` Lines `1b`/`1c`/`1h`.
  - `Sch 1` Adjustments with exact IRS ordering: `Line 11` Educator (`$350`/`$700` TY 2026 incl. H.R. 5334 pre-K), `Line 20` Deductible Traditional IRA (Notice 2025-67 phaseouts + **Pub. 590-A Appendix B** 2-step SSA ↔ IRA sequence, coordinated with `Form 8606` `$7,500`/`$8,600` cap), `Line 21` Student Loan Interest (`$2,500`, `$85k–$100k` / `$175k–$205k` TY 2026, after final Line 6b & Line 20).
  - `Form 8880` Saver's Credit (`Sch 3` Line 4, 50%/20%/10%, Notice 2025-67; year-gated for final TY 2026 before TY 2027 Saver's Match).
- **Track 3B (`+10 pts`):** `Schedule EIC` (`1040` Line 27) — Rev. Proc. 2025-32 TY 2026 (max `$8,231` 3+ children, `$12,200` investment income cap) & Rev. Proc. 2024-40 TY 2025; childless 25–64 check; `§ 32(d)` separated-spouse MFS rule; keep prior disallowance `Form 8862` narrowly gated.

### Wave 4 — Mainstream Credits & Penalties (**Milestone A: `2026.2.0`, ~72% → ~83%**)
- **`Form 2441` (`Sch 3` Line 2):** TY 2026 OBBBA **50% → 35% → 20%** rate schedule (`AGI ≤ $15k / $15k–$43k / $43k–$75k`) vs. TY 2025 35% → 20%; Part III `W-2` Box 10 DCAP exclusion **`$7,500` (`$3,750` MFS)** in TY 2026 vs. `$5,000`/`$2,500` in TY 2025.
- **`Form 8863` (`Sch 3` Line 3 & `1040` Line 29):** `1098-T` box catalog, AOTC (`$2,500`, 40% / `$1,000` refundable) vs. LLC (`$2,000` nonrefundable), `$80k–$90k` / `$160k–$180k` MAGI phaseout.
- **Unified `pass5_credits_and_other_taxes` Credit Limit Worksheet B:** `Form 1116` → `Form 2441` → `Form 8863` nonref. → `Form 8880` → `Schedule 8812` CTC/ODC.
- **`Form 8962` (ACA PTC, `1095-A`):**
  - `rulesets/2025/`: Enhanced percentages (no 400% FPL cliff) + Table 5 repayment caps.
  - `rulesets/2026/`: **400% FPL cliff restored** + **excess APTC repayment caps eliminated** (OBBBA § 71305 / IRS Fact Sheet FS-2025-10).
  - Extend `sch-se.ts` bounded fixed-point loop for **Rev. Proc. 2014-41 SEHI ↔ PTC** circularity; keep Part IV shared-policy allocation narrowly gated initially.
- **`Form 5329` (`Sch 2` Line 8):** Parts I, III/IV, VII, IX (removes `ERR_1099R_PENALTY_FORM5329_REQUIRED` and `ERR_HSA_EXCESS_CONTRIBUTION`).
- **Exit gate:** ~83% Federal calculation coverage (`~138M` returns), 0 oracle deltas (`≥ $1`), Pub. 1436 ATS parity, ≥90% mutation score.

### Wave 5 — Depreciation, Dispositions & Actual Home Office (`2026.2.5`, **~83% → ~87%**)
- **`Form 4562`:** Asset ledger (`3/5/7/15/27.5/39-yr` MACRS HY/MQ/MM, OBBBA permanent **100% bonus `§ 168(k)`**, **`§ 179`** `$2.5M`/`$4.0M` indexed, `§ 280F` auto limits, `Form 6251` Line 2l AMT adj.).
- **`Form 8829`:** Actual home office (square-footage ratio, `Sch A` mortgage/tax split, home depr. via `Form 4562`, carryforwards).
- **`Form 4797`:** Part III `§ 1245`/`§ 1250` recapture, Part I `§ 1231` netting + 5-yr lookback, Part II ordinary sales, Unrecaptured § 1250 → `sch-d-worksheet.ts`.

### Wave 6 — Pass-Through Entities & Multi-Trade QBI (**Milestone B: `2026.3.0`, ~87% → ~93%**)
- **`Schedule K-1` (`1065` / `1120-S` / `1041`) → `Schedule E` Parts II–III** with fan-out to `Sch B`, `Sch D`, `Form 4797`, `Sch A`, `Form 4562`, `Sch SE`, `Form 8582`, `Form 8960`, `Form 6251`, and `Form 1116`.
- Upgrade `f8995.ts` for multi-trade netting, Statement A W-2/UBIA/SSTB, PTP QBI, and optional `Form 8995-A` Schedule B aggregation.
- Strict 4-layer loss stack: (1) Tax basis (`Form 7203`), (2) At-risk (`§ 465`), (3) PAL (`Form 8582`), (4) Excess Business Loss (`Form 461`, permanent under OBBBA).
- Keep exotic edge cases (`§ 754`, complex `Form 6198`, `K-3` GILTI/Subpart F, `Form 8865`) gated.

### Wave 7 — Optional High-ROI Polish (`2026.3.1`, **~93% → ~95%**)
- `Form 3921` (ISO AMT) + `Form 8801` (MTC), `Form 8283` (noncash charity > `$500`), `Form 4952` (investment interest expense), and optional `Form 4547` (Trump Accounts).
- Intentionally retained `HARD_BLOCK` tail (~5%): `Form 1040-NR`, `Schedule F`, `Form 3800`, `Form 8615`/`8814`, `Schedule H`, `Form 8621`, `5471/8865/3520`, `Form 8833`.

---

## 6. Parallel `@taxir/pdf` Parity Track

1. **PDF Phase 1 (Waves 0–2):** Pin official TY 2026 `f1040.pdf` under `packages/pdf/assets/irs/2026/` (`f1040-2026-field-map.ts` covering `Line 6a/6b`, `12f`, `13a/13b`, `27`, `29`), plus AcroForm fillers for `Sch 1`, `Sch 1-A`, `Sch 2`, `Sch 3`, `Sch A`, `Sch B`, `Sch C`, `Sch D`, `Sch SE`, and `Sch 8812`.
2. **PDF Phase 2 (Waves 3–4 — 80% PDF parity):** `Sch EIC`, `Form 8889`, `Form 8995/A`, `Form 8880`, `Form 8962`, `Form 8863`, `Form 2441`, `Form 5329`.
3. **PDF Phase 3 (Waves 5–6 — 90% PDF parity):** `Sch E` (Parts I–III), `Form 8582`, `Form 8959`, `Form 8960`, `Form 6251`, `Form 1116`, `Form 2555`, `Form 8938`, `Form 8606`, `Form 4562`, `Form 4797`, `Form 8829`, `Form 8283`.

---

## 7. Key Risks & Execution Protocol

* **Pass 1 MAGI / Circularity Ordering:** Centralize every MAGI projection (`IRC § 86`, `§ 219` IRA, `§ 221` SLI, `§ 469` PAL, `§ 151(d)(5)` / `Schedule 1-A`, `§ 36B` PTC) in `pass1-baseline.ts` with explicit statutory unit tests—never reuse raw AGI across rules.
* **TY 2025 vs. TY 2026 Structural Divergence:** Parameterize `Form 2441`, `Form 8962`, `Form 8880`, and `Schedule 1-A` strictly through `TaxYearRuleset` flags so `rulesets/2025` and `rulesets/2026` remain green simultaneously.
* **Oracle Lag on OBBBA Features:** Pin authoritative IRS constants (`Rev. Proc. 2025-32`, `Notice 2025-67`, Draft/Final 2026 IRS Instructions, `FS-2025-10`, Pub. 1436 ATS) in `sources/2026/manifest.json` before coding OBBBA-only rules; pair open-source oracles (`PolicyEngine US` / `TAXSIM`) with curated multi-engine golden fixtures where oracles lag.
* **Staged Automation Cadence:** Execute Waves 0–2 sequentially with `/goal` (tightly coupled to `pass1-baseline.ts` and `f1040.ts`), Waves 3–4 via `/teamwork` after locking interfaces, pause for human schema review of `depreciation-assets` and `schedule-k1`, then execute Waves 5–6 via `/teamwork`.
