# GitHub Workflows

## Release Workflow (`release.yml`)

Stages `@taxir/core`, `@taxir/calc`, `@taxir/lint`, `@taxir/intake`, and `@taxir/pdf` in topological order using **stage-only npm Trusted Publishing (OIDC)** (`npm stage publish` with provenance, `id-token: write`, and no `NPM_TOKEN` secret required).

### Finalizing Staged Releases (Maintainer 2FA Gate)

After `release.yml` finishes staging the tarballs, a maintainer approves them with 2FA (either on `npmjs.com` or via CLI):
```bash
npm stage list
npm stage approve <stage-id>
```

### One-Time npmjs.com Trusted Publisher Setup

For each of the 5 public packages (`@taxir/core`, `@taxir/calc`, `@taxir/lint`, `@taxir/intake`, `@taxir/pdf`):
1. Open the package page on `npmjs.com` → **Settings** → **Trusted Publisher** → **GitHub Actions**.
2. Set:
   - **Organization or user:** `taxir-dev`
   - **Repository:** `taxir`
   - **Workflow filename:** `release.yml`
   - **Permissions:** `npm stage publish` (stage-only)
   - *(Leave Environment blank unless you add a GitHub Environment later.)*

Or configure via CLI (`npm >= 11.15.0`) after an initial publish:
```bash
npm trust github <package> --file release.yml --repo taxir-dev/taxir --allow-stage-publish --yes
```

## CI Workflow (`ci.yml`)

Runs on every `pull_request` and push to `main`:
- `pnpm check:boundary` — Enforces zero-PII, zero-network/DB, zero-secret, and zero-commercial-branding guardrails, and re-hashes every archived authority under `sources/archive/sha256/` against its pinned `sources/<year>/manifest.json` digest (offline).
- `pnpm typecheck`, `pnpm build`, and `pnpm test` across all 6 workspace packages.

### Planned CI Extensions
- Differential QA oracle test suite (`@taxir/fixtures`) and `gitleaks` secret scanning.
- Stable release tag gate (`pnpm check:boundary --release-tag <tag>`) verifying zero `IRS_DRAFT` rules or unpinned `sources/<year>/manifest.json` entries on stable tags.
