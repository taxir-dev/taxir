# TaxIR (`@taxir/*`) — Engineering Roadmap & Expandable Coverage Plan

> **Scope:** Public Open-Source U.S. Federal Tax Compiler (`taxir-dev/taxir`, Apache-2.0 / MIT)
> **Packages:** `@taxir/core`, `@taxir/calc`, `@taxir/lint`, `@taxir/intake`, `@taxir/pdf`, and private workspace harness `@taxir/fixtures`

---

## 1. Foundational Architecture Rules

Five architectural invariants govern every package and release in `taxir`:

1. **Federal-Only V1 (Clean State-Plugin Boundary):** V1 implements **U.S. Federal Form 1040** exclusively. Future state calculators will ship as separate opt-in packages (e.g., `@taxir/state-core`, `@taxir/state-ca`) that consume `@taxir/calc`'s immutable `ComputedFederalReturn` output as a read-only input—zero state logic enters federal packages.
2. **Expandable Across Forms and Tax Years:**
   * **Year-Parameterized Rulesets:** Calculation passes never embed hardcoded dollar thresholds, rates, or phaseout points. Every pass reads from a typed `TaxYearRuleset` (`rulesets/2026/`, plus future `rulesets/2025/`, `rulesets/2027/`, ...).
   * **Composable Form Slices:** Each IRS form/schedule is an isolated Zod schema slice (`@taxir/core`), pure DAG pass (`@taxir/calc`), rule pack (`@taxir/lint`), and intake trigger/box pack (`@taxir/intake`), registered in a central **Capability Manifest**.
   * **Closed-World Safety:** Any form, deduction, or tax regime *not yet implemented* MUST be deterministically detected and **hard-stopped** by `@taxir/lint` (and flagged prior to extraction by `@taxir/intake`). Expanding TaxIR converts a feature from `HARD_BLOCK` → `SUPPORTED`, ensuring TaxIR never silently omits a tax or credit.
3. **Strict Zero-PII & Pure-Functional Invariant:** `taxir` contains zero taxpayer PII types (no SSN, ITIN, legal name, street address, DOB, or bank routing/account fields), zero network calls, and zero database dependencies. Identical `TaxIR` JSON yields bit-identical computed outputs and canonical SHA-256 `draft_hash`.
4. **Primary-Source Authority:** Every constant, formula, and business rule requires machine-checked legal provenance pointing to a Tier-1 government source (see [authority-and-verification.md](./authority-and-verification.md)).
5. **Defense-in-Depth Correctness:** Every expansion tier must pass automated multi-oracle differential checks, property-based algebraic invariants, exact integer-cents rounding rules, and mutation testing before promotion.

---

## 2. IRS-Statistics-Driven Expandable Coverage Ladder

TaxIR expands **breadth-first by empirical IRS filing frequency**—grounded in **IRS Publication 4801** (*Individual Income Tax Returns Line Item Estimates*, TY 2023 June 2026 revision) and **IRS Publication 1304** across **~160.6 million** annual individual returns (`142.7M` Form 1040 + `17.9M` Form 1040-SR)—while grouping companion schedules that IRS business rules require together.

| Tier | Scope & Forms Included | Empirical IRS Volume (Pub 4801 / Pub 1304) | Exit Gate |
| :--- | :--- | :--- | :--- |
| **Milestone 0**<br>*(Foundation)* | `TaxYearRuleset` registry (`2026` + optional `2025` verification ruleset), branded `Cents` math & IRS rounding, `AuthorityRef` metadata, DAG + audit trace runtime, `@taxir/lint` closed-world scope gate, `@taxir/intake` Fact-Graph & box-catalog runtime, `@taxir/fixtures` differential harness (`PolicyEngine`/`TAXSIM` + `fast-check`) | Core compiler & verifier runtime | CI passing with zero-PII enforcement, deterministic hashing, intake parity, and live differential harness. |
| **Tier 0**<br>*(Vertical Slice)* | `Form 1040` core, W-2 wages, `1099-INT`, `1099-DIV`, `Schedule B`, **Standard Deduction** (+65+/blind), TY 2026 ordinary brackets, **Qualified Dividends & Capital Gain Tax Worksheet (QDCGTW)**, Draft `Line 12f` non-itemizer charitable (`$1k/$2k`), `@taxir/intake` Tier 0 discovery + box map + `taxir-intake-2026.0.json`, `@taxir/pdf` Form 1040 draft filler | • **160.6M** Form 1040 / 1040-SR<br>• **~88–90%** Standard Deduction (~140M+)<br>• **~80%+** W-2 wages | End-to-end slice across all packages; **0 discrepancies (`≥ $1`)** vs. open differential oracles across 1,000+ synthetic returns (`2026.0.0-alpha.2`). |
| **Tier 1**<br>*(Broadest Federal Schedules)* | • **`Schedule 8812`** (CTC `$2,200` / ACTC `$1,700` / ODC `$500` + OBBBA SSN rules)<br>• **`Schedule C` + `Schedule SE`** (`$184,500` OASDI, 1/2 SE bounded fixed-point loop)<br>• **`Form 8995` & `8995-A`** (single-trade QBI: `$201,750/$403,500`, `$75k/$150k` phase-in, `$400` min)<br>• **`Schedule D` + `Form 8949`** (deterministic CSV ingestion + IRS Exception 1 & Exception 2 PDF statement)<br>• **`Schedule A`** (`$40,400` SALT cap w/ `$505k–$606.3k` phaseout, `0.5%` AGI charitable floor, § 68 `2/37` cap)<br>• **`Schedule 1-A` Part V** (`$6,000` Senior Deduction)<br>• **`Form 8889`** (HSA `$4,400/$8,750` + `$1k`) & `1099-R` income/withholding | • **47.8M** (`Sch 8812`, ~30%)<br>• **~25–31M** (`Sch C`, ~17–19%)<br>• **27.1M** (`Sch D / 8949`, ~17%)<br>• **~20–25M** (`Form 8995/A`)<br>• **~15–17M** (`Sch A`, rising under OBBBA)<br>• **17.9M** (`1040-SR` / 65+ cohort) | Differential QA + 50,000 property-based fuzz tests + ≥90% mutation score on Tier 0–1 passes (`2026.0.0-beta.1`). |
| **Tier 2**<br>*(High-Income Completeness — V1 Core Lock)* | • **`Schedule E` (Part I rentals) + `Form 8582`** (PAL `$25k` allowance / `$100k–$150k` phaseout)<br>• **`Form 8960`** (NIIT 3.8%, QSS `$250k` rule + Form 2555 add-back hook)<br>• **`Form 8959`** (Additional Medicare Tax 0.9%, QSS `$200k` rule)<br>• **`Form 6251`** (Core AMT w/ `$40,400` SALT add-back & 50% phaseout; ISOs hard-stopped)<br>• **`Form 4868`** (Extension schema)<br>• **Complete `@taxir/lint` Hard-Stop Catalog** (`1040-NR`, PFIC, `5471/8865/3520`, `8615`, EIC, `8962`, OBBBA `TP/TT`/Auto Interest, K-1, `3921`, `4562`, `5329`, `8833`) | • **~13–15M** (`Sch E`)<br>• **9.79M** (`Form 8960`, 6.1%)<br>• **8.56M** (`Form 8959`, 5.3%) | Commercial multi-engine golden QA (50+ complex returns) + Pub 1436 Core ATS parity + all Wave 1 `AuthorityRef` promoted to `IRS_FINAL` → **`2026.0.0` (Stable)**. |
| **Tier 3**<br>*(Cross-Border & Expat Module)* | • **`Form 1116`** (General/Passive/Foreign Branch baskets, § 904(j) `$300/$600` bypass, 10-yr carryovers, Senior Line 18 add-back)<br>• **`Form 2555`** (`$132,900` FEIE, `$21,264/$39,870` housing, § 911(f) stacking worksheet, Totalization SE override)<br>• **`Form 8938`** (FATCA thresholds & non-PII asset totals) + **FBAR (`FinCEN 114`) Warning Rule**<br>• **`Form 8606`** (Part I–II Nondeductible IRAs / Backdoor Roth) | • **~3–4M** (`Form 1116`)<br>• **~300–400k** (`Form 2555`) | Cross-border golden QA + Pub 1436 Cross-Border ATS parity → **`2026.1.0`**. |
| **Tier 4**<br>*(Post-V1 Iterative Expansion)* | • **Tier 4A (Broader Mass-Market Federal):** `Schedule 1-A` Parts II–IV (Tips `TP`/TTOC, Overtime `TT`, Auto Loan Interest), `Form 8863` (Education), `Form 2441` (Childcare), `Schedule EIC`, `Form 8962` (ACA PTC)<br>• **Tier 4B (Advanced Investor & Equity):** `Form 3921` (ISO AMT) + `Form 8801` (MTC), `Form 4562` (MACRS/179/Bonus), `Schedule K-1` (`1065`/`1120-S`), `Form 8829` (actual home office)<br>• **Multi-Year Rulesets:** `rulesets/2025` (prior-year / historical verification) & `rulesets/2027` (annual Rev. Proc. + OBBBA `$40,804` SALT step-up)<br>• **State Tax Plugins:** Separate `@taxir/state-*` packages | Scales iteratively toward **90%+** of Form 1040 volume + multi-year + state | Each addition follows the same `AuthorityRef` + Differential Oracle + Property Invariant + Intake & Hard-Stop Promotion workflow. |

---

## 3. Phased Engineering Schedule (TY 2026 Buildout)

### Phase 1 — Foundation & Tier 0 Vertical Slice (Week 1)
* **`@taxir/core`:** Branded `Cents` / `WholeDollars` / `RateBps` types, exact rounding utilities, `AuthorityRef` contract, `sources/2026/manifest.json`, `rulesets/2026/` (Rev. Proc. 2025-32 + P.L. 119-21), Tier 0 zero-PII Zod/JSON schemas, and canonical SHA-256 `draft_hash`.
* **`@taxir/calc`:** Topological DAG engine, `AuditTrace` recorder, Tier 0 passes (Gross Income → AGI → Standard Deduction → Draft `Line 12f` Charitable → Taxable Income → Ordinary Brackets & QDCGTW → Refund/Owed).
* **`@taxir/lint`:** Rule engine, Tier 0 validation rules, and Closed-World Hard-Stop Gate blocking Tier 1–4 triggers.
* **`@taxir/intake`:** Tier 0 `assessIntake`, branch-pruned `getMissingInputs`, `getRuleFacts`, source-doc box catalog (`W-2`, `1099-INT`, `1099-DIV`), and static `taxir-intake-2026.0.json` manifest export (see [intake-spec.md](./intake-spec.md)).
* **`@taxir/pdf`:** `pdf-lib` Form 1040 draft/watermarked AcroForm renderer for Tier 0 lines.
* **`@taxir/fixtures`:** Differential test harness wired to **PolicyEngine US / `policyengine-taxsim`** + `fast-check` property invariants + intake parity assertions.
* **Exit Artifact:** `@taxir/*` `2026.0.0-alpha.2`.

### Phase 2 — Tier 1 Broad Federal Schedules (Weeks 2–3)
* Implement `Schedule 8812`, `Schedule C`, `Schedule SE` (bounded fixed-point solver), `Form 8995` & `Form 8995-A` (single-trade scope), `Schedule D` & `Form 8949` (Exception 1/2 summary routing + `@taxir/pdf` statement generator), `Schedule A` (full TY 2026 OBBBA mechanics), `Schedule 1-A` Part V, `Form 8889`, and `1099-R`—promoting corresponding triggers and box mappings in `@taxir/intake`.
* Expand differential matrix, statutory boundary fuzzing, and run first `Stryker` mutation audit.
* **Exit Artifact:** `@taxir/*` `2026.0.0-beta.1`.

### Phase 3 — Tier 2 High-Income Completeness & V1 Core Freeze (Weeks 4–5)
* Implement `Schedule E` (Part I) + `Form 8582`, `Form 8960`, `Form 8959`, `Form 6251` (core AMT), `Form 4868`, the full `@taxir/lint` Hard-Stop Catalog, and updated `@taxir/intake` manifest.
* Execute commercial multi-engine golden QA (50+ complex profiles) and Tax Domain Reviewer sign-off.
* **Exit Artifact:** `@taxir/*` `2026.0.0-rc.1`.

### Phase 4 — Final IRS TY 2026 Reconciliation & Tier 3 Cross-Border (Feb – Mar 2027)
* **Final TY 2026 Line Reconciliation:** Diff official IRS final TY 2026 Form 1040 / Schedule 1-A instructions and MeF business rules against `rulesets/2026/`, upgrade all Wave 1 `AuthorityRef.status` from `IRS_DRAFT` → `IRS_FINAL`, re-export static `@taxir/intake` manifest, validate against IRS Pub 1436 Core ATS scenarios, and cut **`2026.0.0` (Stable)**.
* **Tier 3 Cross-Border Sprint:** Implement `Form 2555`, `Form 1116`, `Form 8938`, FBAR compliance warning rule, and `Form 8606` (Part I–II) across `@taxir/core`, `@taxir/calc`, `@taxir/lint`, and `@taxir/intake`; validate against cross-border golden returns + Pub 1436 Cross-Border ATS scenarios → cut **`2026.1.0`**.

---

## 4. Multi-Year Expansion Protocol (`2025`, `2027`, ...)

Adding a new tax year follows a repeatable 4-step procedure without modifying core engine algorithms unless statute changes structurally:
1. Create `packages/core/src/rulesets/<year>/` + `sources/<year>/manifest.json` pinned to that year's official IRS Revenue Procedure, Public Laws, and SSA wage base.
2. Add any year-specific structural form deltas via a versioned `TaxYearAdapter` (e.g., line mappings or sunsetting provisions).
3. Run the full `@taxir/fixtures` property-invariant and multi-oracle differential suite across **all supported tax years** in the CI matrix.
4. Require dual sign-off (Systems Engineer + Tax Domain Reviewer) before flipping `AuthorityRef.status` to `IRS_FINAL`.
