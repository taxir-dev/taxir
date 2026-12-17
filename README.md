# TaxIR (`@taxir/*`) — PUBLIC OPEN SOURCE

> **Repository Boundary (Non-Negotiable):** This repository is **100% Open Source** (Apache-2.0 / MIT), hosted under the **`taxir-dev`** GitHub organization (`taxir.dev`).
> - **ZERO Taxpayer PII** types, fixtures, or schemas.
> - **ZERO** `TaxWith.si` branding, upsell prompts, or commercial credentials.
> - **ZERO** IRS X.509 certs, SOR schemas, network calls, or database dependencies.

## Packages

| Package | Path | npm | Responsibility |
| :--- | :--- | :--- | :--- |
| [`@taxir/core`](https://www.npmjs.com/package/@taxir/core) | `packages/core` | [![npm](https://img.shields.io/npm/v/@taxir/core/alpha.svg)](https://www.npmjs.com/package/@taxir/core) | Canonical Form 1040 IR (Zod + JSON Schema), TY 2026 constants, deterministic SHA-256 `draft_hash`, provenance metadata |
| [`@taxir/calc`](https://www.npmjs.com/package/@taxir/calc) | `packages/calc` | [![npm](https://img.shields.io/npm/v/@taxir/calc/alpha.svg)](https://www.npmjs.com/package/@taxir/calc) | Pure functional tax calculation passes + line-by-line audit trace |
| [`@taxir/lint`](https://www.npmjs.com/package/@taxir/lint) | `packages/lint` | [![npm](https://img.shields.io/npm/v/@taxir/lint/alpha.svg)](https://www.npmjs.com/package/@taxir/lint) | Offline IRS MeF business-rule validator & structured reject codes |
| `@taxir/intake` | `packages/intake` | *(pending initial publish)* | Deterministic IRS form discovery, box catalog & Fact-Graph missing-input resolution |
| [`@taxir/pdf`](https://www.npmjs.com/package/@taxir/pdf) | `packages/pdf` | [![npm](https://img.shields.io/npm/v/@taxir/pdf/alpha.svg)](https://www.npmjs.com/package/@taxir/pdf) | Fast `pdf-lib` Form 1040 AcroForm draft/watermarked PDF renderer |
| `@taxir/fixtures` *(private)* | `packages/fixtures` | — | Synthetic golden returns & differential QA oracle harness |

## Installation (Alpha)

```bash
pnpm add @taxir/core@alpha @taxir/calc@alpha @taxir/lint@alpha @taxir/pdf@alpha
```

> `@taxir/intake` will join the npm alpha release line on the next release once its initial OIDC Trusted Publisher setup is completed.

## Docs

- `docs/` — Engineering documentation for `taxir.dev`.
