# GitHub Workflows

## Release Workflow (`release.yml`)

Stages `@taxir/core`, `@taxir/calc`, `@taxir/lint`, and `@taxir/pdf` in topological order using **stage-only npm Trusted Publishing (OIDC)** (`npm stage publish` with provenance, `id-token: write`, and no `NPM_TOKEN` secret required).

### Finalizing Staged Releases (Maintainer 2FA Gate)

After `release.yml` finishes staging the tarballs, a maintainer approves them with 2FA (either on `npmjs.com` or via CLI):
```bash
npm stage list
npm stage approve <stage-id>
```

### One-Time npmjs.com Trusted Publisher Setup

For each of the 4 packages (`@taxir/core`, `@taxir/calc`, `@taxir/lint`, `@taxir/pdf`):
1. Open the package page on `npmjs.com` → **Settings** → **Trusted Publisher** → **GitHub Actions**.
2. Set:
   - **Organization or user:** `taxir-dev`
   - **Repository:** `taxir`
   - **Workflow filename:** `release.yml`
   - **Permissions:** `npm stage publish` (stage-only)
   - *(Leave Environment blank unless you add a GitHub Environment later.)*

### Planned CI Checks
- Typecheck, build, and differential QA oracle test suite
- Secret/PII/branding boundary guardrails (`gitleaks` + forbidden-term check ensuring zero `TaxWith.si` or IRS secret references)
