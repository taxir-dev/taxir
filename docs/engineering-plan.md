# TaxIR — Self-Contained Engineering & Parallel Execution Plan

> **Scope:** Public Open-Source Buildout Blueprint (`taxir-dev/taxir`)
> **Goal:** Achieve 100% of the **Stratified 80-Return Golden Matrix** (100% `$0` exact parity on IRS Pub 1436 ATS & commercial ground-truth snapshots; closed-form reconciled parity on open differential oracles) with maximum conflict-free parallel execution.

---

## 1. Parallelism Architecture: Contract-Freeze → Fan-Out → Converge

Naively splitting work across packages (`core`, `calc`, `lint`, `intake`, `pdf`, `fixtures`) in parallel fails if `core` schemas keep shifting underneath downstream packages. Instead, `taxir` uses a **two-step wave rhythm** combined with **per-form modular directory slices**:

1. **Short Schema Freeze (`0.5–1 day` per Wave):** Freeze the wave's Zod schemas, `TaxYearRuleset` constants, `AuthorityRef` records, and `CapabilityManifest` entries in `@taxir/core` first and merge to `main`.
2. **Disjoint Feature-Lane Fan-Out (`2–4 parallel worktrees`):** Once `@taxir/core` types are frozen, every parallel worktree owns an isolated vertical form family across disjoint files—eliminating merge conflicts.
3. **Convergence Gate:** Merge lanes into `main`, run `pnpm check:boundary`, `pnpm typecheck`, `pnpm build`, `pnpm test` (oracles + `fast-check` + Layer 5 input-consumption/intake parity + PDF visual diff + `Stryker` mutation checks), and cut the wave's npm release tag.

### 1.1 Disjoint Per-Form Module Layout (Zero Merge Conflicts)

Every package isolates form logic into single-form modules with thin barrel exports (`index.ts`) updated only at merge time:

```text
packages/core/src/
  types/          # Branded Cents, WholeDollars, RateBps, AuthorityRef, AgeBand
  hash/           # rfc8785.ts, draft-hash.ts, provenance.ts
  rulesets/2026/  # brackets.ts, std-deduction.ts, obbba.ts, credits.ts, cross-border.ts
  schemas/slices/ # header.ts, w2.ts, int-div.ts, cap-gains.ts, sch-a.ts, sch-c.ts, ...
packages/calc/src/
  engine/         # dag.ts, fixed-point.ts, rounding.ts, tax-table.ts, audit-trace.ts
  forms/          # f1040.ts, qdcgtw.ts, sch-a.ts, sch-c.ts, sch-se.ts, f8995.ts, f2555.ts, ...
packages/lint/src/
  rules/          # scope-gate.ts, w2-consistency.ts, f8889.ts, f2555.ts, f8938.ts, ...
  rejects/        # catalog.ts (explainIrsReject)
packages/intake/src/
  triggers/       # tier0.ts, tier1.ts, tier2.ts, tier3.ts
  boxes/          # w2.ts, f1099-int.ts, f1099-div.ts, f1099-b.ts, f1099-r.ts, ...
  fact-graph/     # missing-inputs.ts, rule-facts.ts
packages/pdf/src/
  render/         # xfa-safe.ts, watermark.ts, assembler.ts, slot-overlay.ts
  templates/      # f1040-field-map.ts, f8949-statement.ts, sch-a-map.ts, ...
packages/fixtures/src/
  oracles/        # policyengine.ts, taxsim.ts, explainable-deltas.ts
  invariants/     # fast-check.ts, layer5-parity.ts
  golden/         # stratum-1-tier0.ts .. stratum-7-ats.ts
```

### 1.2 Hub-File Ownership & Cross-Lane Sync

* **Single-integrator hub files:** Parallel lanes must never concurrently edit shared convergence hubs. Reserve these strictly for the wave integrator after lanes merge:
  * `packages/core/src/rulesets/<year>/capabilities.ts`
  * `packages/calc/src/forms/f1040.ts` and `packages/calc/src/forms/index.ts`
  * `packages/lint/src/index.ts` and `packages/lint/src/rules/scope-gate.ts`
  * `packages/intake/src/types.ts`, `packages/intake/src/triggers/index.ts`, `packages/intake/src/fact-graph/missing-inputs.ts`, and `packages/intake/src/fact-graph/rule-facts.ts`
  * `packages/fixtures/src/golden/index.ts` and `packages/fixtures/src/invariants/index.ts`
* **Cross-lane contract sync:** When parallel lanes split calculation engines from golden fixtures or intake triggers, share concise notes on required intake fields and statutory worksheet assumptions (e.g., deduction apportionment, basket ordering, optional-vs-required dates) before hand-off so convergence reaches `$0` exact parity on the first pass.
* **Lane exit gate:** Every lane must pass package-scoped `build`, `typecheck`, `check:boundary`, and unit tests before hand-off; the integrator then wires the hub files and runs full monorepo verification (`pnpm build && pnpm check:boundary && pnpm typecheck && pnpm test`).

---

## 2. Five-Wave Parallel Build Plan

```mermaid
flowchart LR
    W0["Wave 0: Self-Contained Harness<br/>(Boundary CI, CODEOWNERS, sources/2026)"] --> W1A
    W0 --> W1PDF

    subgraph W1["Wave 1: Tier 0 Vertical Slice (v2026.0.0-alpha.2 | 20/80 Golden)"]
        W1A["WT-1A: @taxir/core Tier 0<br/>(Cents, Ruleset, Hash, Provenance)"]
        W1PDF["WT-1B-PDF: @taxir/pdf Harness<br/>(Field Discovery, XFA, Watermark, Visual CI)"]
        W1A --> W1CALC["WT-1A2: @taxir/calc Tier 0<br/>(Tax Table <100k, QDCGTW, 12f)"]
        W1A --> W1LINT["WT-1B1: @taxir/lint Tier 0<br/>(Scope Gate + Reject Catalog)"]
        W1A --> W1INT["WT-1B2: @taxir/intake Tier 0<br/>(Discovery, Boxes, Manifest)"]
        W1A --> W1FIX["WT-1F: @taxir/fixtures Oracle<br/>(PE/TAXSIM, Deltas, Strata 1 & 6)"]
    end

    W1 --> W2C["Core Tier 1 Schema Freeze"]
    subgraph W2["Wave 2: Tier 1 Broad Schedules (v2026.0.0-beta.1 | 50/80 Golden)"]
        W2A["WT-2A: SE / QBI / Credits<br/>(C, SE, 8995/A, 8812, 8889, 1099-R)"]
        W2B["WT-2B: OBBBA Itemized<br/>(Sch A SALT/Sec68, Sch 1-A V, Pass 3)"]
        W2C2["WT-2C: Investments & PDFs<br/>(Sch D, 8949 Ex 1/2, Overflow PDFs)"]
    end
    W2C --> W2A & W2B & W2C2

    W2 --> W3C["Core Tier 2 Schema Freeze"]
    subgraph W3["Wave 3: Tier 2 High-Income Core (v2026.0.0-rc.1 | 58/80 Golden)"]
        W3A["WT-3A: Rentals & PAL<br/>(Sch E Part I + Form 8582)"]
        W3B["WT-3B: Surtaxes & AMT<br/>(8959, 8960, 6251 Core, 4868)"]
        W3C2["WT-3C: Commercial QA & Stryker<br/>(Stratum 4, >=90% Mutation Gate)"]
    end
    W3C --> W3A & W3B & W3C2

    W3 --> W4C["Core Tier 3 Schema Freeze"]
    subgraph W4["Wave 4: Tier 3 Cross-Border + IRS Final (v2026.0.0 / v2026.1.0 | 80/80 Golden)"]
        W4A["WT-4A: Form 2555 & FEITW<br/>(FEIE, Housing, PPT, Totalization)"]
        W4B["WT-4B: Form 1116 Multi-Basket<br/>(904j, Scale-Down, 1116->8812)"]
        W4C2["WT-4C: 8938, 8606 & Final ATS<br/>(Backdoor Roth, IRS_FINAL, Stratum 7)"]
    end
    W4C --> W4A & W4B & W4C2
```

### 2.1 Wave-by-Wave Breakdown

| Wave | Parallel Worktree Lanes | Deliverables & Tax Cases Covered | Exit Gate & Release |
| :--- | :--- | :--- | :--- |
| **Wave 0**<br>*(Self-Containment)* | Single setup PR | Self-contained specs ([zero-identity-boundary.md](./zero-identity-boundary.md), [consumer-contracts.md](./consumer-contracts.md), [engineering-plan.md](./engineering-plan.md)), `scripts/check-boundary.mjs`, `.github/workflows/ci.yml`, `CODEOWNERS`, `sources/2026/manifest.json`, `fixtures` deps. | `pnpm check:boundary`, `pnpm typecheck`, `pnpm build` green on CI. |
| **Wave 1**<br>*(Tier 0 Vertical Slice)* | **Phase 1A (2 parallel):**<br>• `wt/core-tier0`<br>• `wt/pdf-harness`<br><br>**Phase 1B (4 parallel):**<br>• `wt/calc-tier0`<br>• `wt/lint-tier0`<br>• `wt/intake-tier0`<br>• `wt/fixtures-oracle` | **Baseline (~160.6M 1040s, ~88% Std Ded):**<br>• Branded `Cents`/`WholeDollars`/`RateBps`, `AuthorityRef`, TY 2026 rulesets (all 5 filing statuses), Tier 0 zero-PII Zod v4 schemas + Draft 2020-12 JSON Schema, RFC 8785 three-tier `draft_hash`, sidecar `ProvenanceMap`.<br>• Aggregate-before-rounding, `<$100k` IRS Tax Table & `>=$100k` Worksheet, `QDCGTW`, Draft `Line 12f` (`$1k/$2k`), Excess SS via `employer_ref`.<br>• Closed-world `ERR_*` hard-stop gate + `explainIrsReject`.<br>• `@taxir/intake` Tier 0 discovery, box catalog, `taxir-intake-2026.0.json`.<br>• XFA-safe `f1040.pdf`, `discover-pdf-fields.ts`, `AcroFormSlotOverlay`, PNG visual CI.<br>• **Golden Cases (20/80):** Stratum 1 (12) + Stratum 6 Negative Guardrails (8). | **0** unexplained `$1` diffs vs. PolicyEngine/TAXSIM across 1,000+ synthetic returns; Layer 5 parity green; cut **`v2026.0.0-alpha.2`**. |
| **Wave 2**<br>*(Tier 1 Broad Federal Schedules)* | **Core Tier 1 Freeze** → **3 parallel lanes:**<br>• `wt/tier1-se-qbi-credits`<br>• `wt/tier1-obbba-itemized`<br>• `wt/tier1-investments-pdf` | **Mass Complex Domestic (~17–30% returns):**<br>• `Schedule C` + `Schedule SE` (`$184,500` OASDI, 1/2 SE fixed-point) + `Form 8995/8995-A` (`$201,750/$403,500`, `$75k/$150k` phase-in, `$400` active min) + `Schedule 8812` (`$2,200/$1,700/$500` + SSN) + `Form 8889` (`$4,400/$8,750` + Box 12 `W` guard) + `1099-R`.<br>• `Schedule A` (`$40,400` SALT cap w/ `$505k–$606.3k` phaseout, `0.5%` AGI charity floor + `§ 170(d)(1)(C)`, `IRC § 68` `2/37` cap) + `Schedule 1-A Part V` (`$6,000` Senior) + Pass 3 fixed-point.<br>• `Schedule D` + `Form 8949` (Exception 1/2 + `Form8949ExceptionReportingStatement.pdf`) + Schedule D Tax Worksheet (25%/28%) + Tier 1 PDF fillers.<br>• **Golden Cases (50/80):** +Stratum 2 OBBBA (12), +Stratum 3 SE/QBI/Credits (12), +Stratum 4a Investments (6). | 50,000 `fast-check` fuzz tests; `Stryker` mutation score **≥ 90%** on Tier 0–1 passes; Layer 5 parity green; cut **`v2026.0.0-beta.1`**. |
| **Wave 3**<br>*(Tier 2 High-Income Core Lock)* | **Core Tier 2 Freeze** → **3 parallel lanes:**<br>• `wt/tier2-rentals-pal`<br>• `wt/tier2-surtaxes-amt`<br>• `wt/tier2-qa-commercial` | **High-Income & Rental Completeness (~5–10% returns):**<br>• `Schedule E Part I` + `Form 8582` (`$25k` allowance / `$100k–$150k` MAGI) + Schedule E overflow PDF.<br>• `Form 8959` (`0.9%`, QSS `$200k`) + `Form 8960` (`3.8%`, QSS `$250k`, 2555 add-back hook) + `Form 6251` Core AMT (`$40,400` SALT add-back + 50% exemption phaseout) + `Form 4868`.<br>• Full Hard-Stop Catalog verification + commercial engine golden spot-checks.<br>• **Golden Cases (58/80):** +Stratum 4b Rentals/Surtaxes/AMT (8). | Commercial multi-engine `$0` exact parity; `Stryker` ≥ 90%; cut **`v2026.0.0-rc.1`**. |
| **Wave 4**<br>*(Tier 3 Cross-Border & IRS Final)* | **Core Tier 3 Freeze** → **3 parallel lanes:**<br>• `wt/tier3-feie-2555`<br>• `wt/tier3-ftc-1116`<br>• `wt/tier3-8938-8606`<br><br>**Final Reconciliation:**<br>• `wt/irs-final-reconcile` | **Cross-Border, Backdoor Roth & Final TY 2026 Lock:**<br>• `Form 2555` (`$132,900` FEIE, `$21,264/$39,870` housing, PPT `travelLog[]`, `FEITW` § 911(f) stacking, Totalization override, ACTC bar, MAGI add-backs).<br>• `Form 1116` (General/Passive/Branch baskets, `§ 904(j)` `$300/$600` bypass, Line 12 scale-down, Senior Line 18 add-back, 10-yr FIFO carryover, `1116 → 8812` Worksheet A ordering).<br>• `Form 8938` FATCA + `WARN_FBAR_REQUIRED` + `Form 8606` Part I–II pro-rata Backdoor Roth.<br>• Re-run `discover-pdf-fields.ts` on final TY 2026 IRS PDFs, pin SHA-256 digests in `sources/2026/manifest.json`, promote `AuthorityRef` `IRS_DRAFT → IRS_FINAL`.<br>• **Golden Cases (80/80):** +Stratum 5 Cross-Border (14), +Stratum 7 Official IRS Pub 1436 ATS (8). | `pnpm check:boundary --release-tag v2026.0.0` passes with zero `IRS_DRAFT` / `PENDING_PIN`; 80/80 golden returns `$0` exact parity; cut **`v2026.0.0`** (Core) & **`v2026.1.0`** (Cross-Border). |

---

## 3. High-Leverage Verification Accelerators

1. **Optional `rulesets/2025/` Bootstrap in Wave 1:** Adding a lightweight `rulesets/2025/` constants file alongside `rulesets/2026/` lets `@taxir/fixtures` validate Pass 0–7 algebra immediately against already-finalized TY 2025 NBER TAXSIM, PolicyEngine US, and IRS Direct File Fact Graph models—isolating engine bugs from TY 2026 legislative diffs.
2. **Boundary-Value Probes Before Fuzzing:** Every wave writes explicit `threshold - $1`, `threshold`, `threshold + $1` golden tests first (e.g., `$99,975 / $99,999 / $100,000` Tax Table cliff; `$505,000 / $606,334` SALT cliff; `$201,750 / $403,500` QBI; `$175,000 / $250,000` Senior Deduction) before turning on 50,000-run `fast-check` fuzzing.
3. **Never Merge Without `check:boundary` & Layer 5 Parity:** Every PR must pass `pnpm check:boundary`, `pnpm typecheck`, `pnpm build`, and `pnpm test` (`@taxir/fixtures` verifying that 100% of `@taxir/core` fields are either calculated, pure metadata, or hard-stopped by `@taxir/lint`, and surfaced by `@taxir/intake`).
