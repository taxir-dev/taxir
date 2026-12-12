# GitHub Workflows

## Release Workflow (`release.yml`)

Publishes `@taxir/core`, `@taxir/calc`, `@taxir/lint`, and `@taxir/pdf` in topological order using **npm Trusted Publishing (OIDC)** with provenance (`id-token: write`, no `NPM_TOKEN` secret required).

### One-Time npmjs.com Trusted Publisher Setup

For each of the 4 packages (`@taxir/core`, `@taxir/calc`, `@taxir/lint`, `@taxir/pdf`):
1. Open the package page on `npmjs.com` → **Settings** → **Trusted Publisher** → **GitHub Actions**.
2. Set:
   - **Organization or user:** `taxir-dev`
   - **Repository:** `taxir`
   - **Workflow filename:** `release.yml`
   - *(Leave Environment blank unless you add a GitHub Environment later.)*

### Planned CI Checks
- Typecheck, build, and differential QA oracle test suite
- Secret/PII/branding boundary guardrails (`gitleaks` + forbidden-term check ensuring zero `TaxWith.si` or IRS secret references)
