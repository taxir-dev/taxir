# Contributing to `taxir`

`taxir` (`taxir-dev/taxir`) is a **100% self-contained, public open-source** U.S. Federal Form 1040 compiler written in strict TypeScript (`Node >= 22`, `pnpm`, `Turborepo`). You can design, build, test, and release every package in this repository without any external sibling repositories.

---

## 1. Non-Negotiable Invariants

1. **Zero Identity / Zero PII (`docs/zero-identity-boundary.md`):**
   Never introduce SSN/ITIN/ATIN, exact DOB, legal names, street addresses, bank routing/account numbers, Employer/Payer EINs or names, IP PINs, Self-Select PINs, Form 8879 fields, or ERO/preparer credentials (`EFIN`, `ETIN`, `PTIN`) into `@taxir/*` schemas or fixtures. Reference external entities strictly via opaque `*_ref` IDs (`^[a-z][a-z0-9_]{1,23}$`).
2. **Pure Functional Runtime:**
   Zero network calls, zero filesystem state at runtime, zero database/cache clients, and zero commercial branding or payment-provider SDKs in `packages/*`.
3. **Exact Integer-Cents & Rational Math:**
   Never use IEEE-754 floating-point dollars in `@taxir/calc`. Compute in integer `Cents` or `BigInt` rationals and apply IRS `HALF_UP` whole-dollar rounding once at statutory form line boundaries.
4. **Tier-1 Primary Source Provenance (`docs/authority-and-verification.md`):**
   Every ruleset constant, calculation node, lint rule, and intake trigger/box mapping must carry a typed `AuthorityRef` pointing to an entry in `sources/<year>/manifest.json`.
5. **Closed-World Safety:**
   Any tax form, deduction, or regime not yet implemented must be deterministically detected and blocked (`HARD_BLOCK` / `ERR_*`) by `@taxir/lint` and flagged by `@taxir/intake`.

---

## 2. Package Dependency Graph

```text
@taxir/core ──┬──> @taxir/calc ──┬──> @taxir/lint ──> @taxir/intake
              │                  └──> @taxir/pdf
              └─────────────────────────────────────> @taxir/fixtures (private)
```

* `@taxir/core`, `@taxir/calc`, `@taxir/lint`, and `@taxir/pdf` have **zero** dependency on `@taxir/intake`.
* `@taxir/fixtures` is private (`"private": true`) and tests all 5 public packages end-to-end.

---

## 3. Essential Commands

```bash
pnpm install             # Install workspace dependencies
pnpm check:boundary      # Verify zero-PII, zero-network/DB, and release-gate invariants
pnpm typecheck           # Typecheck all 6 workspace packages
pnpm build               # Build all packages via Turborepo
pnpm test                # Run unit, invariant, differential oracle & parity tests
```

---

## 4. Parallel Development Workflow

Follow [`docs/engineering-plan.md`](./docs/engineering-plan.md) for wave-based parallel worktrees:
1. Freeze `@taxir/core` schemas/rulesets for the wave first.
2. Fan out into disjoint per-form feature worktrees (e.g., under `../.worktrees/`) touching single-form modules so parallel branches do not collide.
3. Require dual sign-off (Systems Engineer + Tax Domain Reviewer per `.github/CODEOWNERS`) on changes to `rulesets/` or `packages/calc/`.
4. Run `pnpm check:boundary && pnpm typecheck && pnpm build && pnpm test` before opening a PR.

---

## 5. Key Specifications

* [`docs/README.md`](./docs/README.md) — Documentation index
* [`docs/zero-identity-boundary.md`](./docs/zero-identity-boundary.md) — 3-tier classification & field audit
* [`docs/consumer-contracts.md`](./docs/consumer-contracts.md) — Downstream consumer integration contracts
* [`docs/engineering-plan.md`](./docs/engineering-plan.md) — Parallel buildout & 80-return golden coverage plan
* [`docs/ty2026-spec.md`](./docs/ty2026-spec.md) — TY 2026 statutory rules, DAG & lint/reject catalog
* [`docs/intake-spec.md`](./docs/intake-spec.md) — `@taxir/intake` discovery & box-catalog spec
* [`docs/wire-and-pdf-spec.md`](./docs/wire-and-pdf-spec.md) — RFC 8785 hash, sidecar provenance & `@taxir/pdf`
