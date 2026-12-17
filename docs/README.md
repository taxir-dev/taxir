# taxir.dev Documentation

Engineering architecture, roadmap, authoritative source governance, verification methodology, and tax-year calculation specifications for **`@taxir/*`** (Federal Form 1040 open-source tax compiler).

## Documents

- **[Roadmap & Iterative Expansion Plan](./roadmap.md)** — Federal-only V1 scope, IRS Publication 4801/1304 statistics-driven Tier 0 → Tier 4 coverage ladder, multi-year ruleset extensibility, and phased engineering milestones.
- **[Authoritative Sources & Correctness Architecture](./authority-and-verification.md)** — 4-tier primary-source legal provenance (`AuthorityRef`, USLM XML, eCFR, IRS Rev. Procs & MeF rules) and 7-layer correctness enforcement (multi-oracle differential testing, property-based invariants, integer-cents arithmetic, closed-world linting, DAG audit traces, mutation testing).
- **[Tax Year 2026 Federal Specification](./ty2026-spec.md)** — Verified TY 2026 brackets, IRS Tax Table (`< $100k`) vs. Worksheet rules, P.L. 119-21 (OBBBA) formulas, Pass 0–7 calculation DAG & credit ordering, Form 8949 Exception 1/2 rules, `@taxir/lint` scope guardrails, and post-submission IRS reject remediation catalog.
- **[Authoritative Intake, Form Discovery & Missing-Fact Specification](./intake-spec.md)** — `@taxir/intake` deterministic form discovery (`assessIntake`), branch-pruned Fact-Graph completeness (`getMissingInputs`), source-document box catalog, compact `getRuleFacts` lookup, and build-time static manifest export.
- **[Canonical Wire Format, Provenance & Draft PDF Architecture](./wire-and-pdf-spec.md)** — RFC 8785 JCS canonicalization, three-tier `draft_hash`, sidecar RFC 6901 JSON-Pointer `ProvenanceMap`, Zod v4 JSON Schema export, and `@taxir/pdf` XFA-safe `pdf-lib` rendering, field discovery, visual regression, and overflow statement assembly.
