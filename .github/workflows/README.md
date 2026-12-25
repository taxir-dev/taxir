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
- Installs `poppler-utils` (`pdftoppm`) so PDF rasterization and golden PNG visual regression never silently skip on CI runners.
- `pnpm check:boundary` — Enforces zero-PII, zero-network/DB, zero-secret, and zero-commercial-branding guardrails, and re-hashes every archived authority under `sources/archive/sha256/` against its pinned `sources/<year>/manifest.json` digest (offline).
- `pnpm typecheck`, `pnpm build`, and `TAXIR_REQUIRE_PDF_VISUAL=1 pnpm test` across all 6 workspace packages (asserting `< 0.05%` pixel diff against committed TY 2025 golden PNGs under `packages/pdf/test/visual/goldens/2025/` and pixel-level checkbox interior ink across all 5 filing statuses).

### Regenerating TY 2025 PDF Visual Golden PNGs Locally
When an intentional TY 2025 Form 1040 or supporting statement rendering change updates expected pixels (requires `poppler-utils` / `pdftoppm`):
```bash
UPDATE_PDF_GOLDENS=1 pnpm --filter @taxir/pdf exec vitest run test/visual-regression.test.ts
TAXIR_REQUIRE_PDF_VISUAL=1 pnpm --filter @taxir/pdf test
```

## TY 2025 Python Oracles Workflow (`ty2025-oracles.yml`)

Runs on pull requests touching `packages/{core,calc,fixtures}/**`, `scripts/oracle-runner.py`, `requirements-oracles.txt`, or `.github/workflows/ty2025-oracles.yml`, on every push to `main`, weekly via `schedule`, and on manual `workflow_dispatch`:
- Uses `astral-sh/setup-uv@v5` with Python `3.12` and installs pinned binary wheels from `requirements-oracles.txt` (`policyengine-core`, `policyengine-us`, and `policyengine-taxsim` with its bundled NBER TAXSIM-35 Fortran binary) into an isolated venv strictly outside the repository working tree (`$RUNNER_TEMP/venv-taxir-oracles`).
- Runs `packages/fixtures/test/explainable-deltas.test.ts` and `packages/fixtures/test/ty2025-python-oracles.test.ts` via the single-process batch runner `scripts/oracle-runner.py` with `TAXIR_ORACLE_PYTHON` and `TAXIR_REQUIRE_ORACLES=1`, enforcing a strict `$0` unexplained delta gate across both `policyengine-us` and NBER TAXSIM-35.

### Running Live TY 2025 Python Oracles Locally
Provision an isolated Python 3.12 venv strictly outside the repository working tree (never inside the git checkout or default system `python3`):
```bash
uv venv "$HOME/.venv-taxir-oracles" --python 3.12
uv pip install --python "$HOME/.venv-taxir-oracles/bin/python" --only-binary :all: -r requirements-oracles.txt
TAXIR_ORACLE_PYTHON="$HOME/.venv-taxir-oracles/bin/python" TAXIR_REQUIRE_ORACLES=1 \
  pnpm --filter @taxir/fixtures exec vitest run test/explainable-deltas.test.ts test/ty2025-python-oracles.test.ts
```

### Planned CI Extensions
- `gitleaks` secret scanning.
- Stable release tag gate (`pnpm check:boundary --release-tag <tag>`) verifying zero `IRS_DRAFT` rules or unpinned `sources/<year>/manifest.json` entries on stable tags.
