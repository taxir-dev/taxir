# TaxIR (`@taxir/*`) — PUBLIC OPEN SOURCE

> **Repository Boundary (Non-Negotiable):** This repository is **100% Open Source** (Apache-2.0 / MIT), hosted under the **`taxir-dev`** GitHub organization (`taxir.dev`).
> - **ZERO Taxpayer PII** types, fixtures, or schemas.
> - **ZERO** `TaxWith.si` branding, upsell prompts, or commercial credentials.
> - **ZERO** IRS X.509 certs, SOR schemas, network calls, or database dependencies.

## Packages

| Package | Path | Responsibility |
| :--- | :--- | :--- |
| `@taxir/core` | `packages/core` | Canonical Form 1040 IR (Zod + JSON Schema), TY 2026 constants, deterministic SHA-256 `draft_hash`, provenance metadata |
| `@taxir/calc` | `packages/calc` | Pure functional tax calculation passes + line-by-line audit trace |
| `@taxir/lint` | `packages/lint` | Offline IRS MeF business-rule validator & structured reject codes |
| `@taxir/pdf` | `packages/pdf` | Fast `pdf-lib` Form 1040 AcroForm draft/watermarked PDF renderer |
| `@taxir/fixtures` | `packages/fixtures` | Synthetic golden returns & differential QA oracle harness |

## Docs

- `docs/` — Engineering documentation for `taxir.dev`.
