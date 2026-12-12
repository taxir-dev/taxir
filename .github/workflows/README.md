# GitHub Workflows

Planned CI checks for public `taxir`:
- Typecheck, build, and differential QA oracle test suite
- Secret/PII/branding boundary guardrails (`gitleaks` + forbidden-term check ensuring zero `TaxWith.si` or IRS secret references)
- Automated `@taxir/*` npm publishing on `v2026.*` tags
