# Tax Year 2026 Federal Calculation & Validation Specification

> **Primary Authorities:** **IRS Rev. Proc. 2025-32**, **Public Law 119-21 (OBBBA, enacted July 4, 2025)**, **SSA TY 2026 OASDI Wage Base**, and **IRS Draft TY 2026 Form 1040 / Schedule 1-A**
> **Draft-Pinning Notice:** Line numbers marked *(Draft TY 2026)* carry `AuthorityRef.status = 'IRS_DRAFT'` and MUST be reconciled against final IRS TY 2026 instructions and XSDs before stable `2026.0.0` release.

---

## 1. Standard Deduction & Additional Age 65+ / Blind Deductions

| Filing Status | Base Standard Deduction | Additional Deduction (Age 65+ or Blind, per condition) |
| :--- | :---: | :---: |
| **Single** | **$16,100** | **$2,050** |
| **Married Filing Jointly (MFJ)** | **$32,200** | **$1,650** (per qualifying spouse/condition) |
| **Qualifying Surviving Spouse (QSS)** | **$32,200** | **$1,650** (per condition) |
| **Married Filing Separately (MFS)** | **$16,100** | **$1,650** (per condition) |
| **Head of Household (HOH)** | **$24,150** | **$2,050** |
| **Dependent Standard Deduction** | Greater of **$1,350** or `(earnedIncome + $450)`, capped at filing-status base | Same additional amount if 65+/blind |

* **MFS Itemizing Rule:** If `filingStatus === 'MFS'` and `spouseItemizes === true`, standard deduction is **`$0`**.

---

## 2. Tax Brackets (Rev. Proc. 2025-32)

### 2.1 Ordinary Income Tax Brackets (TY 2026)

| Rate | Single | MFJ / QSS | MFS | HOH |
| :---: | :--- | :--- | :--- | :--- |
| **10%** | $0 – $12,400 | $0 – $24,800 | $0 – $12,400 | $0 – $17,700 |
| **12%** | $12,400 – $50,400 | $24,800 – $100,800 | $12,400 – $50,400 | $17,700 – $67,450 |
| **22%** | $50,400 – $105,700 | $100,800 – $211,400 | $50,400 – $105,700 | $67,450 – $105,700 |
| **24%** | $105,700 – $201,775 | $211,400 – $403,550 | $105,700 – $201,775 | $105,700 – $201,750 |
| **32%** | $201,775 – $256,225 | $403,550 – $512,450 | $201,775 – $256,225 | $201,750 – $256,200 |
| **35%** | $256,225 – $640,600 | $512,450 – $768,700 | $256,225 – $384,350 | $256,200 – $640,600 |
| **37%** | Over **$640,600** | Over **$768,700** | Over **$384,350** | Over **$640,600** |

### 2.2 Long-Term Capital Gains & Qualified Dividends Brackets (TY 2026)

| Rate | Single | MFJ / QSS | MFS | HOH |
| :---: | :--- | :--- | :--- | :--- |
| **0%** | Up to $49,450 | Up to $98,900 | Up to $49,450 | Up to $66,200 |
| **15%** | $49,450 – $545,500 | $98,900 – $613,700 | $49,450 – $306,850 | $66,200 – $579,600 |
| **20%** | Over $545,500 | Over $613,700 | Over $306,850 | Over $579,600 |

### 2.3 IRS Tax Table (`< $100,000`) vs. Tax Computation Worksheet (`>= $100,000`)
Under **IRC § 3** and IRS Form 1040 Line 16 instructions, regular ordinary income tax computation splits strictly at **`$100,000`** taxable income:
* **Taxable Income `< $100,000` (IRS Tax Table Required):** `@taxir/calc` MUST compute regular tax via the stepped IRS Tax Table midpoint rule—not continuous bracket algebra (`ti * rate - const`). Interval granularity follows official IRS Form 1040 Tax Table methodology: **`$0–$4 → $0`**, **`$5–$14` (midpoint `$10`)**, **`$15–$24` (midpoint `$20`)**, **`$25` steps from `$25` to `$2,999`**, and **`$50` steps from `$3,000` to `$99,999`**, evaluating ordinary tax at each interval's exact midpoint `(low + high) / 2` and rounding `HALF_UP` to whole dollars. Omitting the Tax Table causes legitimate **`$1–$12`** mismatches vs. IRS calculations (`F1040-035`).
* **Taxable Income `>= $100,000` (Tax Computation Worksheet Required):** Evaluate `(taxableIncome * marginalRate) - bracketSubtraction` using exact integer/rational intermediate arithmetic and apply IRS `HALF_UP` whole-dollar rounding once at the final worksheet output line.
* **Special Worksheets (`QDCGTW` / `Schedule D` / `FEITW`):** Whenever preferential-rate or `Form 2555` worksheets invoke regular-tax lookup on a sub-amount `< $100,000`, follow the worksheet's exact instruction (Tax Table for `< $100,000`, Tax Computation Worksheet for `>= $100,000`).

---

## 3. P.L. 119-21 (OBBBA) TY 2026 Legislative Rules

### 3.1 Draft TY 2026 Form 1040 Deduction Line Ordering
* **Draft `Form 1040 Line 12f`:** Non-itemizer charitable contribution deduction (`IRC § 170(p)`).
* **Draft `Form 1040 Line 13a`:** Additional deductions from **`Schedule 1-A`** (swapped from prior-year QBI slot).
* **Draft `Form 1040 Line 13b`:** Qualified Business Income (QBI) deduction (`Form 8995` / `Form 8995-A`).

### 3.2 Expanded SALT Cap (`$40,400`) & MAGI Phaseout (`Schedule A`)
* **Base Cap:** **$40,400** (`Single, MFJ, HOH, QSS`); **$20,200** (`MFS`).
* **Phaseout Threshold (`MAGI_SALT` = `AGI + Form 2555/931/933 exclusions`):** **$505,000** (`Single, MFJ, HOH, QSS`); **$252,500** (`MFS`).
* **Phaseout Rate:** **30%** of excess `MAGI_SALT` above threshold.
* **Statutory Floor:** **$10,000** (`Single, MFJ, HOH, QSS`); **$5,000** (`MFS`)—floor reached at **$606,333.33** (`Single/MFJ/HOH/QSS`) and **$303,166.67** (`MFS`).

```ts
const isMFS = filingStatus === 'MFS';
const baseSaltCap = isMFS ? 20_200 : 40_400;
const saltFloor   = isMFS ?  5_000 : 10_000;
const magiThresh  = isMFS ? 252_500 : 505_000;
const magiSalt = agi + form2555ExcludedIncomeAndHousing;
const effectiveSaltCap = Math.max(saltFloor, baseSaltCap - 0.30 * Math.max(0, magiSalt - magiThresh));
const deductibleSalt = Math.min(totalQualifyingSaltPaid, effectiveSaltCap);
```

### 3.3 IRC § 68 Top-Bracket 35% Itemized Deduction Cap (`2/37` Haircut)
Replaces the prior Pease limitation permanently starting TY 2026. Applied **after** line-level caps/floors (SALT cap, medical 7.5% floor, mortgage cap, charitable 0.5% floor + percentage ceilings):
* Compute `taxableIncomeBeforeItemized`: taxable income determined **without regard to itemized deductions**.
* Let `bracket37Threshold` be `$640,600` (`Single/HOH`), `$768,700` (`MFJ/QSS`), or `$384,350` (`MFS`).
* Exact rational reduction:
  ```ts
  const excessOver37 = Math.max(0, taxableIncomeBeforeItemized - bracket37Threshold);
  const sec68Reduction = (2 / 37) * Math.min(otherwiseAllowableItemized, excessOver37);
  const finalItemizedDeductions = Math.max(0, otherwiseAllowableItemized - sec68Reduction);
  ```
* **Draft Reconciliation Guard (`IRS_DRAFT`):** Tag the statutory ordering between `IRC § 68` `taxableIncomeBeforeItemized` and `Form 8995/8995-A` QBI deduction (`Draft Line 13b`) with `AuthorityRef.status = 'IRS_DRAFT'`. Reconcile against final TY 2026 Schedule A / Form 8995 instructions before `2026.0.0` stable release to confirm whether `§ 68` executes strictly prior to QBI or couples inside the Pass 3 fixed-point solver when QBI hits its `20%` taxable-income cap.

### 3.4 Charitable Contributions (`IRC § 170(b)(1)(I)`, `§ 170(d)(1)(C)`, `§ 170(p)`)
* **Itemizers (`Schedule A`):**
  * **Pre-2026 Carryovers:** Track separately; exempt from the 0.5% AGI floor.
  * **Current-Year 0.5% AGI Floor:** `floor = 0.005 * agi`. Current-year contributions are deductible only to the extent they exceed `floor`.
  * **Permanent 60% Cash Limit & Carryover Add-Back (`§ 170(d)(1)(C)`):** If current-year gifts do **not** exceed upper AGI percentage limits (60%/50%/30%/20%), the `0.5% * agi` disallowed slice is permanently lost. If gifts **do** exceed upper AGI caps, the disallowed 0.5% slice is added back into the 5-year carryover pool.
* **Non-Itemizers (`Draft Form 1040 Line 12f`):** Up to **$1,000** (`Single, HOH, MFS, QSS`) or **$2,000** (`MFJ`) for **cash gifts to qualifying § 170(b)(1)(A) public charities** (excludes non-cash gifts, carryovers, Donor-Advised Funds, and § 509(a)(3) supporting orgs). Reduces taxable income without reducing AGI.

### 3.5 Additional `$6,000` Senior Deduction (`Schedule 1-A Part V`, TY 2025–2028)
* **Amount:** **$6,000** per qualifying individual age **65+** by Dec 31, 2026 (**$12,000** MFJ if both 65+).
* **Eligibility:** Valid SSN required; **MFS ineligible** (`0`). Available to both standard-deduction and itemizing filers (stacks on top of regular `$2,050`/`$1,650` 65+ additional standard deduction).
* **Phaseout:** Reduced by **6% (`$60 per $1,000`)** of MAGI (`AGI + Form 2555/931/933 exclusions`) exceeding **$75,000** (`Single/HOH`, zero at `$175,000`) or **$150,000** (`MFJ/QSS`, zero at `$250,000`).
* **Form 1116 Add-Back:** Must be added back to the `Form 1116 Line 18` worldwide taxable income denominator when claiming Foreign Tax Credits.

### 3.6 OBBBA Worker & Auto Deductions (`Schedule 1-A Parts II–IV`) — **V1 Status: HARD-STOPPED**
V1 does **not** implement `IRC § 224` (Qualified Tips / W-2 Box 12 `TP` + Box 14b TTOC), `IRC § 225` (Qualified FLSA Overtime / W-2 Box 12 `TT`), or `IRC § 163(h)(4)` (New U.S.-assembled Passenger Vehicle Loan Interest / VIN verification). `@taxir/lint` **hard-stops** returns containing these inputs so no filer silently forfeits a valid deduction.
* *Deferred Post-V1 Parameters:* Tips cap `$25,000` & Overtime cap `$12,500`/`$25,000` (`$100/$1,000` or fraction thereof over `$150k/$300k` MAGI, MFS ineligible); Auto Loan Interest cap `$10,000` (`$200/$1,000` or fraction thereof over `$100k/$200k` MAGI).

---

## 4. Key Ancillary TY 2026 Parameters

* **Section 199A QBI (`Form 8995` / `8995-A`):**
  * Thresholds: **$201,750** (`Single/HOH`), **$201,775** (`MFS`), **$403,500** (`MFJ/QSS`).
  * OBBBA Phase-In Range: **$75,000** (`Single/HOH/MFS` → `$276,750`/`$276,775`); **$150,000** (`MFJ/QSS` → `$553,500`).
  * OBBBA Active Minimum (`IRC § 199A(i)`): **$400** minimum deduction if taxpayer has **≥ $1,000** of active QBI from a material-participation trade/business.
  * *V1 Scope:* Single-trade Schedule C (SSTB flag + W-2/UBIA + loss netting); hard-stop `8995-A Schedule B` aggregation & `Schedule D` agricultural co-ops.
* **Child Tax Credit (`Schedule 8812`):** **$2,200** per qualifying child under 17 (**$1,700** refundable ACTC cap; `$2,500` earned income threshold); **$500** ODC; phaseout `$50/$1,000` over **$200,000** / **$400,000** (`MFJ`). OBBBA requires work-eligible **SSN for BOTH child AND taxpayer** (at least one spouse if MFJ). Claiming `Form 2555` bars refundable ACTC.
* **HSA (`Form 8889`):** **$4,400** self / **$8,750** family (+ **$1,000** age 55+ catch-up). Effective Jan 1, 2026 under OBBBA: Bronze/Catastrophic ACA plans and Direct Primary Care (DPC) arrangements up to **$150/mo** (self) or **$300/mo** (family) qualify. Enforce double-count guard preventing W-2 Box 12 `W` re-entry on Line 2.
* **Passive Rental Real Estate (`Form 8582`):** `$25,000` active-participation allowance phased out at 50% between **$100,000** and **$150,000** MAGI (`$50,000–$75,000` if MFS living apart; `$0` if MFS lived together). At MAGI ≥ `$150,000`, 100% of current-year rental loss suspends to carryforward.
* **AMT (`Form 6251` — Core AMT Supported; ISOs Hard-Stopped):**
  * Exemptions: **$90,100** (`Single/HOH`), **$140,200** (`MFJ/QSS`), **$70,100** (`MFS`).
  * OBBBA Phaseout: Starts at **$500,000** (`Single/HOH/MFS`) / **$1,000,000** (`MFJ/QSS`) at **50%** (`50¢/$1`, vanishing at `$680,200` Single / `$640,200` MFS / `$1,280,400` MFJ).
  * 26% / 28% Breakpoint: **$244,500** (`Single/HOH/MFJ/QSS`); **$122,250** (`MFS`).
  * Always add back Schedule A SALT (`Line 2a`) — essential in TY 2026 due to the `$40,400` SALT cap combined with accelerated 50% AMT exemption phaseout.
* **Additional Medicare Tax (`Form 8959`, 0.9%) vs. NIIT (`Form 8960`, 3.8%):**
  * **QSS Parity Asymmetry:** `QSS` threshold is **$200,000** on `Form 8959` (`Single/HOH/QSS = $200k`, `MFJ = $250k`, `MFS = $125k`), but **$250,000** on `Form 8960` (`Single/HOH = $200k`, `MFJ/QSS = $250k`, `MFS = $125k`).
  * `Form 8960 Line 13` MAGI MUST add back `Form 2555` excluded foreign earned income & housing (`IRC § 1411(d)`).
* **Schedule B Threshold & Part III:** Attached when aggregate ordinary interest or ordinary dividends exceed **$1,500**, or when the taxpayer holds foreign financial accounts / foreign trusts (`Lines 7a/7b/8`).
* **Excess Social Security Tax Withheld (`Schedule 3 Line 11`):** TY 2026 maximum OASDI withholding is **$11,439.00** (`6.2% × $184,500`) per taxpayer. Excess withholding is refundable on `Schedule 3 Line 11` **only** when summed across **2+ distinct `employer_ref`s** (single-employer over-withholding emits a `@taxir/lint` advisory to reclaim directly from the employer).
* **Form 8938 (FATCA) Reporting Thresholds:**
  * Residing in the U.S.: `Single/HOH/MFS` **> $50,000** year-end or **> $75,000** any day; `MFJ` **> $100,000** year-end or **> $150,000** any day.
  * Residing Abroad (`Form 2555` / qualifying foreign residence): `Single/HOH/MFS` **> $200,000** year-end or **> $300,000** any day; `MFJ` **> $400,000** year-end or **> $600,000** any day.
* **Form 8606 Parts I–II (Nondeductible Traditional IRA / Backdoor Roth Pro-Rata):** Compute `nontaxableRatio = totalNondeductibleBasis / (yearEndTradSepSimpleIraValue + totalDistributions + totalRothConversions)` in exact `BigInt` rationals, rounding to 5 decimal places per IRS Form 8606 Line 10 instructions before multiplying distributions/conversions.
* **EITC Scope-Gate Ceiling Parameters (`@taxir/lint`):** `rulesets/2026/` pins Rev. Proc. 2025-32 EITC maximum AGI ceilings by qualifying-children count (`0 / 1 / 2 / 3+` × Single/HOH/QSS vs. MFJ) alongside the **$12,200** investment-income limit so `ERR_EIC_ELIGIBLE_UNSUPPORTED` evaluates deterministically.

---

## 5. Core Worksheets & Form 8949 Compilation Rules

### 5.1 Form 8949 & High-Volume 1099-B Strategy (100–500 Trades)
1. **Deterministic Ingestion:** Multi-trade brokerage data MUST enter `@taxir/core` via structured brokerage CSV/OFX parsing or 1099-B summary tables—never token-by-token LLM transcription.
2. **IRS Exception 1 (No Form 8949):** Covered transactions (Boxes **A** & **D**) with **zero adjustments** aggregate directly onto `Schedule D Lines 1a / 8a`.
3. **Direct Form 8949 Rows (≤ 25 adjusted/non-covered trades):** Emit individual `Form 8949` rows.
4. **IRS Exception 2 (> 25 Form 8949 trades):** Emit one summary row per box (`A–F`) with `"See Attached Statement"`, `"VARIOUS"` dates, adjustment code **`M`** in column `(f)`, and generate an IRS-compliant transaction ledger PDF via `@taxir/pdf` (`Form8949ExceptionReportingStatement.pdf`) for electronic attachment.

### 5.2 Qualified Dividends & Capital Gain Tax Worksheet (QDCGTW)
* Stack preferential income (`qualifiedDividends + max(0, netLongTermCapitalGain)`) on top of ordinary taxable income (`ordinaryPortion = max(0, taxableIncome - prefIncome)`).
* Fill the 0% bracket up to `max(0, cap0pct - ordinaryPortion)`, the 15% bracket up to `max(0, cap15pct - ordinaryPortion - taxedAt0)`, and tax remaining preferential income at 20%. Route through the Schedule D Tax Worksheet when 25% unrecaptured § 1250 gain or 28% collectibles gain is present.

### 5.3 Foreign Earned Income Tax Worksheet (`Form 2555` Stacking Rule — `IRC § 911(f)`)
* **TY 2026 Limits:** Max FEIE = **$132,900** per qualifying spouse; Housing Base (16%) = **$21,264** (`$58.26/day`); Standard Housing Cap (30%) = **$39,870** (`$109.23/day`, higher in IRS Notice high-cost locations).
* **Stacking Algorithm:**
  1. `netExcluded = feie + housingExclusion - disallowedAllocableDeductions`.
  2. `stackedTotal = form1040TaxableIncome + netExcluded` (Line 3).
  3. Compute `taxLine4` on `stackedTotal` via QDCGTW (if `QD > 0 || netLTCG > 0`) or ordinary brackets—applying the **`IRC § 911(f)(2)` capital gain excess adjustment** whenever `(QD + max(0, netLTCG)) > form1040TaxableIncome`.
  4. Compute `taxLine5` on `netExcluded` alone (using the same modified worksheet if capital gain excess applies).
  5. `regularTax = max(0, taxLine4 - taxLine5)`.

### 5.4 Form 1116 Multi-Basket Foreign Tax Credit & Carryovers
* **Separate Baskets:** Compute separate `Form 1116` instances for **General**, **Passive**, and **Foreign Branch** categories; carryovers never cross baskets.
* **IRC § 904(j) De Minimis Bypass:** Skip Form 1116 and take credit directly on `Schedule 3 Line 1` if all foreign income is passive on payee statements and creditable taxes ≤ **$300** (`Single/HOH/MFS`) or **$600** (`MFJ/QSS`)—only when no FTC carryover exists or is desired.
* **Form 2555 Scale-Down (`Line 12`):** Disallow foreign taxes proportionally attributable to excluded foreign earned income: `disallowed = foreignTax * (excludedForeignEarned / totalForeignEarned)`.
* **Limitation & Carryover:**
  * `worldwideDenominator (Line 18) = form1040TaxableIncome + schedule1ASeniorDeductionAddBack` *(plus QDCGTW rate-differential adjustment when required)*.
  * `ftcLimit = totalUsTaxBeforeCredits * min(1, max(0, foreignTaxableBasket / worldwideDenominator))`.
  * Track excess credits per basket for **1-year carryback** (informational) and **10-year FIFO carryforward** (`Schedule B` / `Schedule C`).

### 5.5 Schedule SE & Bounded Fixed-Point Circularity Solver
* `netSE = 0.9235 * totalScheduleCNetProfit` (**Form 2555 FEIE does NOT reduce `netSE`**).
* `remainingOASDI = max(0, 184_500 - w2Box3SSWagesAndTips)`.
* `seTax = 0.124 * min(netSE, remainingOASDI) + 0.029 * netSE`; `halfSEDeduction = 0.5 * seTax` (`Schedule 1 Line 15`, excluding Form 8959).
* Support **Totalization Agreement** override (`exemptTotalization = true` with Certificate of Coverage statement).
* Resolve downstream circularity (`1/2 SE` ↔ `SEHI` ↔ `Solo 401k/SEP` ↔ `QBI` ↔ `Form 2555 Housing Deduction`) via `@taxir/calc`'s deterministic **bounded fixed-point solver** (max 10 iterations, `$0.01` / `$0` whole-dollar convergence).

### 5.6 Deterministic Pass 0–7 Calculation DAG & Credit Ordering

`@taxir/calc` executes every return through an explicit 8-stage topological pipeline so cross-form dependencies and statutory credit ordering never drift across tax years:

```mermaid
flowchart TD
    P0["Pass 0: Normalize Inputs & Canonicalize Ref Arrays"] --> P1["Pass 1: Gross Income (W-2, 1099-INT/DIV/R, Sched B/C/D/E, 8949, 8582)"]
    P1 --> P1B["Pass 1B: Form 2555 FEIE/Housing Exclusion & Sched SE Tax"]
    P1B --> P2["Pass 2: Above-the-Line Adjustments (1/2 SE, Form 8889 HSA, Form 7206 SEHI, Pub 560 SEP) -> AGI & MAGI"]
    P2 --> P3["Pass 3: Bounded Fixed-Point Loop (Max 10 iters)"]
    subgraph P3LOOP["Pass 3 Fixed-Point Convergence"]
        direction TB
        S1A["Schedule 1-A Part V (Senior $6k/$12k)"] --> SA["Schedule A (SALT $40.4k, 0.5% Charity, 7.5% Med, Sec 68 2/37)"]
        SA --> OPT["Std vs Itemized Selector + Draft Line 12f Charity ($1k/$2k)"]
        OPT --> QBI["Form 8995 / 8995-A QBI Deduction"]
        QBI --> CONV{"Converged?"}
        CONV -- "No" --> SA
    end
    P3 --> P4["Pass 4: Regular Tax & Core AMT (Tax Table <$100k | Worksheet >=$100k | QDCGTW | Sched D | FEITW | Form 6251)"]
    P4 --> P5["Pass 5: Nonrefundable Credits (Form 1116 FTC BEFORE Sched 8812 Credit Limit Worksheet A)"]
    P5 --> P6["Pass 6: Other Taxes (SE Tax, Form 8959 Addl Medicare, Form 8960 NIIT w/ 2555 Add-Back)"]
    P6 --> P7["Pass 7: Withholding, Refundable Credits (ACTC barred if 2555, Excess SS via employer_ref), Refund / Owed"]
```

**Mandatory Cross-Form Ordering Invariants:**
1. **`Form 1116` Applies Before `Schedule 8812`:** Nonrefundable Foreign Tax Credit (`Schedule 3 Line 1`) reduces regular tax liability *first* inside `Schedule 8812 Credit Limit Worksheet A` before computing allowable nonrefundable Child Tax Credit / ODC.
2. **No FTC Against `Form 8960` NIIT or `Form 8959`:** Standard `IRC § 901` Foreign Tax Credits on `Form 1116` offset regular income tax only—never the `3.8%` NIIT (`Form 8960`) or `0.9%` Additional Medicare Tax (`Form 8959`).
3. **`Form 2555` Disqualifies ACTC & Adds Back to MAGI:** Claiming `Form 2555` sets refundable `ACTC = $0` on `Schedule 8812` and adds excluded foreign earned income & housing back to MAGI for `Schedule A` SALT, `Schedule 1-A`, and `Form 8960 Line 13`.

---

## 6. Deterministic `@taxir/lint` Scope Boundaries & Reject Remediation Catalog

### 6.1 Pre-Filing Guardrails (Closed-World Scope Gate)

| Trigger Condition | Severity | `@taxir/lint` Code | Deterministic Predicate |
| :--- | :---: | :--- | :--- |
| **FinCEN Form 114 (FBAR)** | `WARNING` | `WARN_FBAR_REQUIRED` | `scheduleB.hasForeignAccounts \|\| sum(foreignAccounts.maxValueUsd) > 10_000 \|\| form8938.isAttached` *(non-blocking; auto-sets `Schedule B Lines 7a/7b = Yes`)* |
| **`Form 1040-NR` / Dual-Status Alien** | `HARD_BLOCK` | `ERR_1040NR_OR_DUAL_STATUS` | `residencyStatus === 'NRA' \|\| isDualStatusYear \|\| hasForm8840_8843_8854` *(dual-status returns are paper-only per IRS rules)* |
| **PFIC (`Form 8621`)** | `HARD_BLOCK` | `ERR_PFIC_8621_REQUIRED` | `ownsForeignPooledFund && (aggregatePficValue > (MFJ ? 50_000 : 25_000) \|\| hasPficSaleOrDistribution \|\| hasActiveQefOrMtmElection)` |
| **Foreign Entity / Trust / Gift (`5471` / `8865` / `3520`)** | `HARD_BLOCK` | `ERR_INTL_ENTITY_OR_GIFT` | `ownsForeignCorp10PctPlus \|\| ownsForeignPartnership10PctOr100k \|\| scheduleB.hasForeignTrust \|\| foreignGiftExceedsThreshold` (`>$100k` individual/estate or statutory corp/partnership threshold) |
| **Kiddie Tax (`Form 8615` / `8814`)** | `HARD_BLOCK` | `ERR_KIDDIE_TAX_UNSUPPORTED` | `(age < 19 \|\| (isFullTimeStudent && age < 24 && earnedIncome <= support / 2)) && hasLivingParent && filingStatus !== 'MFJ' && netUnearnedIncome > 2_700 \|\| electsForm8814` |
| **Earned Income Credit (`Schedule EIC`)** | `HARD_BLOCK` | `ERR_EIC_ELIGIBLE_UNSUPPORTED` | `!claimsForm2555 && filingStatus !== 'MFS' && investmentIncome <= 12_200 && earnedIncome > 0 && agi <= eitcMaxAgiForChildrenCount` |
| **ACA PTC (`Form 8962` / `1095-A`)** | `HARD_BLOCK` | `ERR_ACA_8962_UNSUPPORTED` | `hasForm1095A \|\| receivedMarketplaceAPTC \|\| claimsPremiumTaxCredit` *(TY 2026 eliminates APTC repayment cap & restores 400% FPL cliff; omission triggers `F8962-070`)* |
| **OBBBA Worker / Auto Deductions (`Sch 1-A` II–IV)** | `HARD_BLOCK` | `ERR_OBBBA_SCH1A_UNSUPPORTED` | `w2HasBox12Code('TP' \| 'TT') \|\| w2HasBox14bTTOC \|\| claimsSelfEmployedTips \|\| claimsVehicleLoanInterest` |
| **Other Complex Out-of-Scope Forms** | `HARD_BLOCK` | `ERR_UNSUPPORTED_COMPLEX_FORM` | Presence of `Schedule K-1`, `Form 3921` (ISO), `Form 8801` (MTC), `Form 4562` (2026 new assets), `Form 8829` (actual home office), `Form 5329` (penalties/excess HSA/IRA), `Form 8833` (treaty), `Form 8863`, `Schedule F/H`, or `Form 8606` (prior to Tier 3) |

### 6.2 Post-Submission IRS Reject Remediation Catalog (`explainIrsReject`)

In addition to pre-filing validation (`lintReturn`), `@taxir/lint` exports a pure, zero-PII lookup function `explainIrsReject(irsErrorCode: string): RejectRemediation | null` that maps official IRS MeF acknowledgment reject codes to structured categories and deterministic remediation guidance:

| IRS Reject Code | Category | Root Cause | Structured Remediation Hint |
| :--- | :--- | :--- | :--- |
| `IND-031-04` / `IND-032-04` | Identity / Auth | Primary (`031`) or Spouse (`032`) prior-year AGI or Self-Select PIN mismatch with IRS database | Verify Line 11 of the *originally filed* prior-year Form 1040 (not Form 1040-X); use `$0` if non-filer or prior return remains unprocessed. |
| `IND-181-01` / `IND-182-01` | Identity / IP PIN | Missing or invalid 6-digit IRS Identity Protection PIN for Primary (`181`) or Spouse (`182`) | Retrieve the current calendar year's 6-digit IP PIN (IRS Letter CP01A or IRS Online Account) and supply it at filing signature time. |
| `IND-517-01` / `IND-517-02` | Dependent Conflict | Dependent TIN already claimed as primary/spouse on another return without "can be claimed" checked | Confirm whether the dependent filed independently; requires dependent Form 1040-X, dependent IP PIN override (where eligible), or paper filing. |
| `IND-901-01` | Identity Lock | Primary TIN locked or marked deceased in IRS Master File | Electronic transmission blocked; taxpayer must resolve lock directly with IRS or submit a paper return. |
| `F1040-035` | Tax Computation | Form 1040 Line 16 tax mismatches IRS Tax Table (`< $100k`) or Tax Computation Worksheet (`>= $100k`) | Clear manual overrides and recompute Line 16 deterministically through `@taxir/calc`. |
| `F1040-112` | W-2 Reconciliation | Form 1040 Line 1a wages diverge from summed `IRSW2` `<WagesAmt>` beyond MeF rounding tolerance | Verify all W-2 records are included and no duplicate or omitted W-2 rows exist. |
| `F8962-070` | Missing ACA Reconciliation | IRS records indicate Marketplace Form 1095-A / APTC exists without `Form 8962` attached | Confirm whether any tax-family member had Marketplace coverage (`Form 8962` is out of V1 scope); if false positive, follow IRS ACA Explanation statement path. |
| `1099R-502-02` | Info-Return Mismatch | `IRS1099R` Payer TIN / Name Control mismatch on a return with Box 4 withholding `> $0` | Re-verify Payer EIN and legal name spelling directly against the source Form 1099-R PDF. |
| `R0000-904-03` | Software Certification | Return contains a form family/tax year not certified on the transmitting Software ID | Route only forms certified for the target tax year on the active Software ID. |
