# TaxIR — Authoritative Source Governance & Correctness Architecture

Two non-negotiable engineering requirements determine whether `TaxIR` can be trusted as open-source tax infrastructure:

1. **Authority of Information Sources:** Every threshold, formula, and reject rule must trace verbatim to binding primary government authority—never secondary blogs, forums, or unverified summaries.
2. **Computational Correctness:** Broad unit tests alone cannot catch misunderstood statutes or unexpected cross-form interactions. Correctness must be enforced structurally through layered, independent verification mechanisms.

---

## 1. Authoritative Source Governance (4-Tier Hierarchy)

### 1.1 Permitted vs. Prohibited Sources

| Tier | Classification | Permitted Sources | Machine-Readable Interface |
| :---: | :--- | :--- | :--- |
| **Tier 1** | **Binding Primary Authority** *(ONLY valid citation for `@taxir/*` rules & constants)* | 1. **Internal Revenue Code (Title 26 U.S.C.)** & Enrolled Public Laws (e.g., P.L. 119-21 OBBBA)<br>2. **Treasury Regulations (Title 26 C.F.R.)**<br>3. **IRS Revenue Procedures & Notices** (e.g., **Rev. Proc. 2025-32**, Form 2555 housing notices, SSA OASDI announcements)<br>4. **Official IRS Forms, Instructions, Worksheets & Publications** (Form 1040, QDCGTW, FEITW, Pub 17/54/514)<br>5. **IRS MeF XSD Schemas, MeF Business Rules & Pub 1436 ATS Scenarios** | • `uscode.house.gov` (**USLM XML**)<br>• `ecfr.gov` (**JSON/XML API**)<br>• `irs.gov/pub/irs-drop`, `irs-pdf`, `irs-dft` (versioned PDFs)<br>• Official IRS MeF schema & business-rule packages |
| **Tier 2** | **Government Reference Cross-Check** | **IRS Direct File & Fact Graph** (`IRS-Public/direct-file`, `IRS-Public/fact-graph`), co-developed with IRS Office of Chief Counsel | Open-source Scala / XML fact definitions (reference for overlapping core 1040 rules) |
| **Tier 3** | **Independent Differential Oracles** *(Verification ONLY — never primary rule source)* | **NBER TAXSIM**, **PolicyEngine US (`policyengine-us`)**, **PSLmodels `Tax-Calculator`**, commercial tax preparation engines | Automated batch/CLI test runners inside private `@taxir/fixtures` |
| **Tier 4** | **Prohibited** | Consumer tax blogs, forums, social posts, unverified LLM summaries | **Strictly banned** from PR citations and `AuthorityRef` records |

### 1.2 Enforcing Source Authority in Code & CI

1. **Typed `AuthorityRef` Provenance (Catala-Inspired Literate Citations):**
   Every constant in `@taxir/core/src/rulesets/<year>/`, every calculation node in `@taxir/calc`, every validation rule in `@taxir/lint`, and every form trigger, box mapping, and fact card in `@taxir/intake` MUST embed a typed `AuthorityRef`:
   ```ts
   export interface AuthorityRef {
     citation: string;                 // e.g. "Rev. Proc. 2025-32 § 3.01; IRC § 1(j)"
     sourceId: string;                 // Key in sources/<year>/manifest.json
     effectiveTaxYear: number;         // e.g. 2026
     irsFormLine?: string;             // e.g. "Form 1040 (2026 Draft) Line 12f"
     status: 'STATUTORY_FINAL' | 'IRS_DRAFT' | 'IRS_FINAL';
     verifiedBy: { engineer: string; taxReviewer: string };
     verifiedAt: string;               // ISO-8601 date
   }
   ```
   * **CI Draft Release Gate:** CI automatically **blocks cutting a stable (non-alpha/non-rc) release** if any active rule or form line still carries `status: 'IRS_DRAFT'`. This guarantees draft IRS lines (such as TY 2026 Draft Form 1040 `Line 12f / 13a / 13b`) cannot accidentally ship to production unverified.

2. **Cryptographically Pinned Source Manifest (`sources/<year>/manifest.json`):**
   Every Tier-1 PDF, Revenue Procedure, USLM XML excerpt, and instruction revision is recorded with its canonical URL, IRS revision date, and **SHA-256 digest**. A scheduled GitHub Action watches `irs.gov/pub/irs-dft` → `irs.gov/pub/irs-pdf` transitions, Internal Revenue Bulletins, and eCFR Title 26 updates, opening an automated issue whenever a pinned authority changes.

   **Archived source seal (`sources/archive/sha256/`):** A digest alone only proves integrity while upstream keeps serving identical bytes—IRS drafts are removed once finals publish, `irs-pdf/*.pdf` files are revised in place, and web pages drift. The exact pinned bytes of every manifest entry are therefore committed to a content-addressed store (`sources/archive/sha256/<sha256>.<ext>`, deduplicated across tax years; U.S. government works are public domain under 17 U.S.C. § 105) and referenced by each entry's `archivePath`. `pnpm check:boundary` re-hashes every archived file offline on every CI and release run and fails on a missing archive, a misnamed file, or a digest mismatch. Maintainers add or update sources with `node scripts/archive-sources.mjs`, which refuses to change an existing pin unless the reviewed source is passed via `--repin <sourceId>`. Cite stable primary documents (Federal Register / govinfo PDFs, IRS publication PDFs) rather than mutable web pages.

3. **Machine-Derived MeF Rule Catalog:**
   `@taxir/lint` reject codes (`F1040-*`, `F8959-*`, `F8960-*`, `F8889-*`, `F8962-070`, `1099R-502-02`, etc.) are synchronized programmatically from official IRS MeF Business Rules documentation to eliminate manual transcription drift across tax years.

4. **Two-Key Review Governance (`CODEOWNERS`):**
   Every PR touching `rulesets/` or `packages/calc/` requires dual approval:
   * **Systems Engineer:** Verifies determinism, exact integer-cents arithmetic, DAG purity, property invariants, and zero-PII compliance.
   * **Tax Domain Reviewer (EA / CPA):** Verifies formula fidelity line-by-line against the cited Tier-1 statute or IRS instruction.

---

## 2. Seven-Layer Correctness Enforcement Framework

Hand-written unit tests are vulnerable to confirmation bias: if an author misinterprets a statutory interaction, both the implementation and its unit test encode the same mistake. `TaxIR` enforces correctness across **7 orthogonal verification layers** beyond standard unit testing:

| Layer | Enforcement Mechanism | Defect Class Eliminated | Cadence |
| :---: | :--- | :--- | :--- |
| **1** | **Automated Multi-Oracle Differential Testing (N-Version)** | Run 1,000–10,000 synthetic returns through `@taxir/calc` AND independent open tax engines (**PolicyEngine US / `policyengine-taxsim`**, **NBER TAXSIM**, **PSLmodels `Tax-Calculator`**, **IRS Direct File Fact Graph**). Enforce **`$0` discrepancy** on AGI, Deductions, Taxable Income, SE Tax, NIIT, Additional Medicare Tax, QBI, CTC, AMT, and Regular Tax `>= $100k`, plus **exact closed-form reconciliation** via the Explainable Delta Registry (see §2.3) for IRS `< $100k` Tax Table midpoint differences. | **Every PR & Nightly CI** (`@taxir/fixtures`) |
| **2** | **Commercial & IRS ATS Ground-Truth Golden Suite** | Cross-verify 50–100 complex returns covering forms omitted by academic models (`Form 2555` stacking, `Form 1116` multi-basket carryovers, `Form 8949` Exception 2, `Form 8582`, `Form 8889`, TY 2026 OBBBA rules) against commercial tax engines and official **IRS Pub 1436 ATS Test Scenarios**. | **Every Milestone & Release Freeze** |
| **3** | **Property-Based & Statutory Boundary Fuzzing (`fast-check`)** | Generate 50,000+ randomized valid TaxIR inputs to assert algebraic & statutory invariants (see §2.1), plus explicit `threshold - $1`, `threshold`, `threshold + $1` probes around every bracket, cliff, and phaseout knee. | **Every PR (1k) & Nightly (50k)** |
| **4** | **Exact Integer-Cents Arithmetic & Branded Types** | Ban raw IEEE-754 floating-point dollars in `@taxir/calc`. Compute in integer `Cents` / exact rational fractions (e.g., `2n / 37n` for IRC § 68, `9235n / 10000n` for Schedule SE) with explicit **IRS whole-dollar `HALF_UP` rounding** at statutory line boundaries. Compile-time branded types (`Cents`, `WholeDollars`, `RateBps`, `ForeignAmount`) prevent unit/currency mixups. | **Compile-Time (`tsc --strict`) + ESLint** |
| **5** | **Exhaustive Input Consumption, Intake Parity & Closed-World Gate** | Automated CI test asserting every schema field in `@taxir/core` is either (a) consumed by `@taxir/calc`, (b) marked pure metadata, or (c) actively blocked by `@taxir/lint`, AND verifying `@taxir/intake` parity (every required calc field is mapped and surfaced by `getMissingInputs`, and every `lint` hard-stop is surfaced by `assessIntake`). Guarantees zero silently-ignored input fields or intake drift. | **Every PR** |
| **6** | **Executable DAG Audit Trace & Bounded Fixed-Point Solver** | `@taxir/calc` executes a topological DAG with a **bounded fixed-point solver** (max 10 iterations, `$0.01` convergence tolerance) for legitimate statutory circularities (`1/2 SE` ↔ `SEHI` ↔ `Solo 401k` ↔ `QBI` ↔ `Form 2555 Housing`). Every computed line emits `{ lineId, value, inputs, formulaId, authorityRef }` so any oracle discrepancy pinpoints the exact worksheet line immediately. | **Always On (Runtime)** |
| **7** | **Mutation Testing (`Stryker`) & Reject Regression Loop** | Mutate relational and arithmetic operators (`>`/`>=`, `<`/`<=`, `+`/`-`, rates) across `@taxir/calc` and `@taxir/lint` to expose weak tests (target **≥ 90% mutation score** on calc passes). Every real-world IRS reject code discovered downstream becomes a permanent regression fixture. | **Weekly CI & Continuous Regression** |

### 2.1 Mandatory Property-Based Invariants (`@taxir/fixtures`)

Every fuzzed return MUST satisfy:

1. **Accounting Conservation:**
   * `totalIncome - aboveTheLineAdjustments === agi`
   * `Math.max(0, agi - totalDeductions) === taxableIncome`
   * `sum(sourceFederalWithholdings) === form1040.totalWithholding`
   * `refund === 0 || amountOwed === 0` (mutually exclusive)
2. **Statutory Bounds:**
   * `0 <= deductibleSalt <= effectiveSaltCap` (and `effectiveSaltCap >= saltFloor`)
   * `0 <= feieExcluded <= ruleset.feieMax * qualifyingSpouses`
   * `0 <= ftcAllowed <= totalUsTaxBeforeCredits`
   * `0 <= seSocialSecurityTax <= 0.124 * ruleset.oasdiWageBase`
3. **Piecewise Monotonicity:** Increasing ordinary W-2 wages by `$1` never reduces gross income tax before credits and never causes an undocumented `>100%` marginal tax spike outside known statutory cliffs.
4. **Cross-Form Trigger Completeness:**
   * `qbi > 0 && taxableIncomeBeforeQbi > qbiThreshold` ⇒ `Form 8995-A` emitted (never `Form 8995`)
   * `medicareWages + netSE > form8959Threshold` ⇒ `Form 8959` emitted
   * `magiWith2555AddBack > form8960Threshold && nii > 0` ⇒ `Form 8960` emitted
   * `scheduleERentalNet < 0` ⇒ `Form 8582` emitted
5. **Order-Invariance & Determinism:** Shuffling unordered arrays (W-2s, 1099-INT/DIV/B entries, Form 8949 trades) produces bit-identical computed outputs and an identical canonical SHA-256 `draft_hash`.

---

### 2.2 Multi-Document Aggregation & IRS Rounding Policy

IRS Form 1040 instructions and MeF `USAmountType` schemas require whole-dollar integers on return lines, while source slips (`W-2`, `1099-INT`, `1099-DIV`, `1099-B`) carry cents. To eliminate `$1` drift:

1. **Aggregate Exact Cents Before Rounding (Default `'irs_whole_dollar'` Mode):**
   * Sum all multi-document inputs targeting a single Form 1040 / Schedule line in exact integer `Cents` *first*, then apply IRS `HALF_UP` rounding (`Math.sign(c) * Math.floor((Math.abs(c) + 50) / 100)`) **once** at the form line boundary.
   * *Example:* Two W-2s of `$40,000.40` (`4_000_040` cents each) sum to `$80,000.80` → **`$80,001`** on Form 1040 Line 1a (per IRS Form 1040 rounding instructions—not `$40,000 + $40,000 = $80,000`).
2. **Worksheet Intermediate Precision:** Keep exact integer cents or `BigInt` rationals (e.g., `2n / 37n`, `9235n / 10000n`) across intermediate worksheet formulas, rounding `HALF_UP` only at explicit IRS worksheet output lines.
3. **Trace Visibility & MeF Diagnostics:** Every `AuditTrace` entry records both `rawValueCents` and `outputDollars`. `@taxir/calc` also exposes a diagnostic `perDocumentRounding` mode solely for `@taxir/fixtures` to diagnose per-document vs. aggregate rounding deltas against commercial engines and verify MeF `F1040-112` whole-dollar `IRSW2` summation tolerances.

---

### 2.3 Strict CI Tolerance Gates & Explainable Delta Registry

Blanket tolerances (e.g., *"allow ±$5"*) hide real tax bugs and are **strictly forbidden** in `@taxir/fixtures`:

1. **IRS Pub 1436 ATS & Commercial Golden Snapshots (Layer 2):** **Strict `$0` exact equality (`actualDollars === expectedDollars`)** on every Form 1040 and schedule line. Any `$1` discrepancy fails CI immediately.
2. **Open Microsimulation Oracles (`policyengine-us`, `policyengine-taxsim`, `Tax-Calculator` — Layer 1):**
   * **`$0` exact equality** on AGI, Standard/Itemized Deductions, Taxable Income, SE Tax, NIIT, Additional Medicare Tax, QBI, CTC, AMT, and Regular Tax when `taxableIncome >= $100,000`.
   * **Explainable Delta Registry (`explainable-deltas.ts`):** Below `$100,000` taxable income, academic microsimulation engines evaluate continuous bracket formulas instead of the statutory **IRC § 3 IRS `$25`/`$50` Tax Table midpoint lookup** (`$1–$12` legal difference). CI permits a non-zero delta against Layer 1 *only* when a registered closed-form formula proves `actualTax - oracleTax === taxTableMidpointDelta(taxableIncome)` (or explicitly tags an unimplemented upstream OBBBA/cross-border provision tracked to a pinned upstream issue). Any unexplained `$1` diff fails CI.

---

### 2.4 Stratified 80-Return Golden Synthetic Test Matrix (`@taxir/fixtures`)

Beyond randomized `fast-check` fuzzing, `@taxir/fixtures` maintains **80 curated golden synthetic returns** verified against Tier-1 IRS rules, automated Layer 1 oracles, and Layer 2 commercial/ATS ground-truth snapshots:

| Stratum | Count | Key Edge Cases & Boundary Probes |
| :--- | :---: | :--- |
| **1. Tier 0 Golden Path & Rounding Cliffs** | **12** | `$0.49 / $0.50 / $0.51` half-up edges; two W-2s at `$40,000.40` (aggregate-first `$80,001`); `$99,975 / $99,999` (Tax Table) vs. `$100,000 / $100,050` (Tax Computation Worksheet) cliff; Single/MFJ/HOH/QSS/MFS age 65+/blind; `1099-DIV` QDCGTW `0%→15%→20%`; Draft `Line 12f` `$1k/$2k` charitable; Excess SS across 2 distinct `employer_ref`s (`>$184,500`) vs. 1 `employer_ref`. |
| **2. OBBBA TY 2026 Rules (`Sch 1-A V`, `SALT`, `§ 68`, `170`)** | **12** | Senior `$6k` / `$12k` at `$74,999`, `$75,000`, `$150,000`, `$175,000`, and `$250,000` (MFJ both-65+ zero-point) + MFS ineligibility; SALT `$40,400` (`$20,200` MFS) across `$505k`, `$545k` (`$28,400`), and `$606,334` (`$10k` floor); `0.5%` AGI charitable floor + pre-2026 exempt carryover + `§ 170(d)(1)(C)` carryover add-back; `IRC § 68` `2/37` cap across `$640,600` (Single) / `$768,700` (MFJ) / `$384,350` (MFS) + hard-stop verification for `Box 12 TP/TT` & auto loan interest. |
| **3. Self-Employment, QBI & Credits (`C`, `SE`, `8995/A`, `8812`, `8889`)** | **12** | Combined W-2 (`$160k`) + Sched C (`$50k`) hitting `$184,500` OASDI cap; `1/2 SE` + `SEHI` (`7206`) + `Pub 560` SEP fixed-point convergence; `Form 8995` vs. `8995-A` transition at `$201,750 / $201,775 / $403,500` + `$75k/$150k` SSTB phase-in + `$400` active minimum; `Schedule 8812` `$2,200` CTC / `$1,700` ACTC / `$500` ODC across `$200k/$400k`; `Form 8889` `$4,400/$8,750` + `$1k` catch-up + Box 12 `W` double-count guard. |
| **4. Investments, Rentals, Surtaxes & Core AMT (`8949`, `D`, `E`, `8582`, `8959`, `8960`, `6251`)** | **14** | `Form 8949` Exception 1 (Boxes A/D clean) vs. ≤25 rows vs. Exception 2 (`100+` lots, code `M` + PDF ledger); `$3,000` (`$1,500` MFS) cap loss limit; 25% § 1250 & 28% collectibles Schedule D Tax Worksheet; `Schedule E` Part I + `Form 8582` `$25k` allowance across `$100k–$150k` MAGI; **`Form 8959` vs. `Form 8960` QSS parity asymmetry (`$200k` vs. `$250k`)**; **`Form 6251` SALT-driven AMT** (`$40,400` add-back + 50% exemption phaseout at `$500k/$1M`) + hard-stop on `Form 3921` ISOs. |
| **5. Cross-Border & Backdoor Roth (`2555`, `1116`, `8938`, `8606`)** | **14** | Full-year & partial-year (280/365) `$132,900` FEIE + `$21,264/$39,870` & high-cost housing; `FEITW` + `IRC § 911(f)(2)` cap-gain excess stacking; Totalization SE override; `Form 1116` General/Passive/Branch baskets + `§ 904(j)` `$300/$600` bypass + `Form 2555` Line 12 tax scale-down + Senior Line 18 add-back + 10-yr carryover; **`Form 1116` before `8812` Worksheet A**; `Form 2555` ACTC bar & `Form 8960` Line 13 add-back (FTC non-creditable vs. NIIT); `Form 8938` abroad vs. domestic thresholds + FBAR warning; `Form 8606` Part I–II pro-rata Backdoor Roth. |
| **6. Closed-World Guardrails (`@taxir/lint` Negative Matrix)** | **8** | Deterministic `HARD_BLOCK` verification for `1040-NR`/dual-status, PFIC `8621` (`>$25k/$50k` or sale), `5471/8865/3520`, Kiddie Tax `8615` (`>$2,700`), eligible `EIC` (`≤$12,200` inv. income), ACA `8962/1095-A`, `Schedule K-1`, and `Form 4562/5329/8833`. |
| **7. Official IRS Pub 1436 ATS Scenarios** | **8** | Mapped directly from IRS MeF ATS core domestic + cross-border test packets (reconciled against final TY 2026 ATS packets prior to `2026.0.0` / `2026.1.0`). |
| **Total** | **80** | **100% `$0` exact parity on ATS & commercial snapshots; closed-form reconciled on open oracles.** |
