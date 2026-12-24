import type { TaxYear } from './domain.js';

/** Publication maturity status of a Tier-1 primary tax authority. */
export const AUTHORITY_STATUSES = ['STATUTORY_FINAL', 'IRS_DRAFT', 'IRS_FINAL'] as const;

/** Authority status enum. */
export type AuthorityStatus = (typeof AUTHORITY_STATUSES)[number];

/** Dual sign-off metadata required by `docs/authority-and-verification.md`. */
export interface AuthorityVerifier {
  readonly engineer: string;
  readonly taxReviewer: string;
}

/**
 * Typed Tier-1 primary-source provenance attached to every ruleset constant,
 * calculation node, lint rule, and intake mapping.
 */
export interface AuthorityRef {
  readonly citation: string;
  readonly sourceId: string;
  readonly effectiveTaxYear: TaxYear;
  readonly irsFormLine?: string;
  readonly status: AuthorityStatus;
  readonly verifiedBy: AuthorityVerifier;
  readonly verifiedAt: string;
}

/** Ruleset value paired with its binding Tier-1 `AuthorityRef`. */
export interface AuthoritativeValue<T> {
  readonly value: T;
  readonly authority: AuthorityRef;
}

/** Single entry inside `sources/<year>/manifest.json`. */
export interface AuthorityManifestSource {
  readonly title: string;
  readonly authorityType: string;
  readonly canonicalUrl: string;
  readonly status: AuthorityStatus;
  readonly sha256: string;
  /**
   * Repo-relative path to the archived copy of the exact pinned bytes
   * (`sources/archive/sha256/<sha256>.<ext>`), re-hashed offline by `pnpm check:boundary`.
   */
  readonly archivePath?: string;
  readonly lastCheckedAt: string;
}

/** Structure of `sources/<year>/manifest.json`. */
export interface AuthorityManifest {
  readonly taxYear: TaxYear;
  readonly schemaVersion: string;
  readonly note?: string;
  readonly sources: Readonly<Record<string, AuthorityManifestSource>>;
}
