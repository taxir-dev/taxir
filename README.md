# TaxIR (`@taxir/*`) — PUBLIC OPEN SOURCE

> **Repository Boundary (Non-Negotiable):** This repository is **100% Open Source** (Apache-2.0 / MIT), hosted under the **`taxir-dev`** GitHub organization (`taxir.dev`).
> - **ZERO Taxpayer PII** types, fixtures, or schemas.
> - **ZERO** commercial branding, upsell prompts, or filing-service credentials.
> - **ZERO** IRS X.509 certs, SOR schemas, network calls, or database dependencies.

## Packages

| Package | Path | npm | Responsibility |
| :--- | :--- | :--- | :--- |
| [`@taxir/core`](https://www.npmjs.com/package/@taxir/core) | `packages/core` | [![npm](https://img.shields.io/npm/v/@taxir/core/alpha.svg)](https://www.npmjs.com/package/@taxir/core) | Canonical Form 1040 IR (Zod + JSON Schema), TY 2026 constants, deterministic SHA-256 `draft_hash`, provenance metadata |
| [`@taxir/calc`](https://www.npmjs.com/package/@taxir/calc) | `packages/calc` | [![npm](https://img.shields.io/npm/v/@taxir/calc/alpha.svg)](https://www.npmjs.com/package/@taxir/calc) | Pure functional tax calculation passes + line-by-line audit trace |
| [`@taxir/lint`](https://www.npmjs.com/package/@taxir/lint) | `packages/lint` | [![npm](https://img.shields.io/npm/v/@taxir/lint/alpha.svg)](https://www.npmjs.com/package/@taxir/lint) | Offline IRS MeF business-rule validator & structured reject codes |
| [`@taxir/intake`](https://www.npmjs.com/package/@taxir/intake) | `packages/intake` | [![npm](https://img.shields.io/npm/v/@taxir/intake/alpha.svg)](https://www.npmjs.com/package/@taxir/intake) | Deterministic IRS form discovery, box catalog & Fact-Graph missing-input resolution |
| [`@taxir/pdf`](https://www.npmjs.com/package/@taxir/pdf) | `packages/pdf` | [![npm](https://img.shields.io/npm/v/@taxir/pdf/alpha.svg)](https://www.npmjs.com/package/@taxir/pdf) | Fast `pdf-lib` Form 1040 AcroForm draft/watermarked PDF renderer |
| `@taxir/fixtures` *(private)* | `packages/fixtures` | — | Synthetic golden returns & differential QA oracle harness |

## Installation (Alpha)

```bash
pnpm add @taxir/core@alpha @taxir/calc@alpha @taxir/lint@alpha @taxir/intake@alpha @taxir/pdf@alpha
```

## Docs

- [`docs/`](./docs/README.md) — Engineering specifications, TY 2026 tax law rules, zero-identity boundary, consumer contracts, and parallel build plan.
- [`CONTRIBUTING.md`](./CONTRIBUTING.md) — Self-contained contributor and AI-agent workflow guide (`check:boundary`, worktrees, and two-key authority review).
