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
   Every constant in `@taxir/core/src/rulesets/<year>/`, every calculation node in `@taxir/calc`, and every validation rule in `@taxir/lint` MUST embed a typed `AuthorityRef`:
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
| **1** | **Automated Multi-Oracle Differential Testing (N-Version)** | Run 1,000–10,000 synthetic returns through `@taxir/calc` AND independent open tax engines (**PolicyEngine US / `policyengine-taxsim`**, **NBER TAXSIM**, **PSLmodels `Tax-Calculator`**, **IRS Direct File Fact Graph**). Any discrepancy `≥ $1` on AGI, Taxable Income, Regular Tax, SE Tax, NIIT, Additional Medicare Tax, QBI, CTC, or AMT fails CI. | **Every PR & Nightly CI** (`@taxir/fixtures`) |
| **2** | **Commercial & IRS ATS Ground-Truth Golden Suite** | Cross-verify 50–100 complex returns covering forms omitted by academic models (`Form 2555` stacking, `Form 1116` multi-basket carryovers, `Form 8949` Exception 2, `Form 8582`, `Form 8889`, TY 2026 OBBBA rules) against commercial tax engines and official **IRS Pub 1436 ATS Test Scenarios**. | **Every Milestone & Release Freeze** |
| **3** | **Property-Based & Statutory Boundary Fuzzing (`fast-check`)** | Generate 50,000+ randomized valid TaxIR inputs to assert algebraic & statutory invariants (see §2.1), plus explicit `threshold - $1`, `threshold`, `threshold + $1` probes around every bracket, cliff, and phaseout knee. | **Every PR (1k) & Nightly (50k)** |
| **4** | **Exact Integer-Cents Arithmetic & Branded Types** | Ban raw IEEE-754 floating-point dollars in `@taxir/calc`. Compute in integer `Cents` / exact rational fractions (e.g., `2n / 37n` for IRC § 68, `9235n / 10000n` for Schedule SE) with explicit **IRS whole-dollar `HALF_UP` rounding** at statutory line boundaries. Compile-time branded types (`Cents`, `WholeDollars`, `RateBps`, `ForeignAmount`) prevent unit/currency mixups. | **Compile-Time (`tsc --strict`) + ESLint** |
| **5** | **Exhaustive Input Consumption & Closed-World Scope Gate** | Automated CI test asserting every schema field in `@taxir/core` is either (a) consumed by `@taxir/calc`, (b) marked pure metadata, or (c) actively blocked by `@taxir/lint`. Guarantees zero silently-ignored input fields. | **Every PR** |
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
