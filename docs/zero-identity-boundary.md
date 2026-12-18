# TaxIR — Zero-Identity Boundary & Three-Tier Data Classification

> **Scope:** Public Open-Source Architecture Contract (`taxir-dev/taxir`)
> **Canonical Reference:** `https://taxir.dev/docs/zero-identity-boundary`

---

## 1. Rule of Inclusion

`TaxIR` (`@taxir/core`, `@taxir/calc`, `@taxir/lint`, `@taxir/intake`, `@taxir/pdf`) models **pure tax situations and deterministic tax law only**:

> **Rule of Inclusion:** A field belongs in `@taxir/core` **if and only if** it affects deterministic tax arithmetic (`@taxir/calc`), IRS business-rule eligibility (`@taxir/lint`), intake discovery (`@taxir/intake`), or structural linkage via an opaque `*_ref` identifier (`w2_1`, `emp_1`, `payer_1`, `lot_1`, `biz_1`, `rental_1`, `dep_1`, `asset_1`). Any field that exists solely to identify *who* or *where* a taxpayer, dependent, employer, payer, or property is for transmission is **excluded from `TaxIR`** and hydrated externally at filing time.

---

## 2. Three-Tier Data Classification

```text
┌─────────────────────────────────────────────────────────────────────────────┐
│                        DATA CLASSIFICATION BOUNDARY                         │
├─────────────────────────────────────────────────────────────────────────────┤
│ TIER 1 — TAXPAYER PII & AUTH SECRETS (Strictly Excluded from TaxIR)         │
│   Taxpayer/Spouse/Dependent SSN, ITIN, ATIN, Exact DOB, Legal Names,        │
│   US/Foreign Residential Street Address, US Bank Routing/Account (ACH),     │
│   IP PIN, Prior-Year AGI, Prior-Year PIN, Self-Select PIN, KBA, Form 8879,  │
│   ERO / Preparer Credentials (EFIN, ETIN, PTIN)                             │
├─────────────────────────────────────────────────────────────────────────────┤
│ TIER 2 — RETURN-SCHEDULE ENTITY & ASSET IDENTITY (Excluded; Bound via *_ref)│
│   • Tier 2A (Institutional / Public):                                       │
│     W-2 Employer EIN/Name/Address, 1099-R/NEC/MISC Payer EIN/Name/Address,  │
│     Schedule B Payer Name, Schedule E K-1 Entity EIN/Name,                  │
│     Form 2555 Employer Name/Address, Form 8938 Institution Name/Addr/GIIN   │
│   • Tier 2B (Taxpayer-Linked):                                              │
│     Form 8938 / 1099-R Account Numbers / IBANs,                             │
│     Schedule E Rental Street Address, Schedule C Business Name/Addr/EIN,    │
│     Form 2555 Taxpayer Foreign Street Address,                              │
│     Schedule A/B Individual Seller-Financed Mortgage Counterparty Identity  │
├═════════════════════════════════════════════════════════════════════════════╡
│               ═══ HARD ZERO-IDENTITY TAXIR BOUNDARY ═══                     │
├─────────────────────────────────────────────────────────────────────────────┤
│ TIER 3 — PURE TAX SITUATION, CALC PARAMETERS & PROVENANCE (Permitted)       │
│   Integer-cent amounts (*Cents), FX rates, opaque *_ref IDs,                │
│   filingStatus, non-PII ageBand + isFullTimeStudent,                        │
│   dependent ageTierTaxYearEnd + monthsLivedInHome, 6-digit NAICS code,      │
│   employerTypeCd, housingLocalityCd, ISO-2 country codes,                   │
│   Form 2555 travelLog[], Schedule E depreciableBasisCents & rental days,    │
│   Form 8949 trade dates / asset classes / proceeds / basis / symbols,       │
│   sidecar RFC 6901 ProvenanceMap                                            │
└─────────────────────────────────────────────────────────────────────────────┘
```

### 2.1 Opaque `*_ref` Identifier Contract

Every Tier 3 record referencing an external entity, account, property, or dependent uses an opaque `*_ref` matching `^[a-z][a-z0-9_]{1,23}$` (for example, `w2_1`, `emp_1`, `payer_1`, `lot_1`, `biz_1`, `rental_1`, `dep_1`, `asset_1`).

* **Primary vs. Grouping Refs:** `w2_ref` uniquely identifies a W-2 slip; `employer_ref` groups W-2 slips issued by the same employer without exposing an EIN.
* **Non-PII Non-Identifying Age Bands:**
  * Taxpayer / spouse `ageBand`: `'under_19' | '19_to_23' | '24_to_54' | '55_to_64' | '65_or_older'` plus `isFullTimeStudent?: boolean` (covers `Form 8615` Kiddie Tax `< 19` or full-time student `< 24`, `Form 8889` age 55+ HSA catch-up, and age 65+ Standard Deduction / Schedule 1-A Senior Deduction with zero DOB).
  * Dependent `ageTierTaxYearEnd`: `'under_17' | '17_to_18' | 'student_19_to_23' | 'other'` plus `monthsLivedInHome` (covers `Schedule 8812` CTC `$2,200` vs. ODC `$500` and `HOH` residency rules).

---

## 3. Seven Edge Cases Proven Identity-Free

| Tax Calculation / Lint Edge Case | Naive Identity-Coupled Approach | Pure Zero-Identity `TaxIR` Design |
| :--- | :--- | :--- |
| **1. Excess Social Security Withholding** (`Schedule 3 Line 11`) | Group W-2s by `employerEin` to separate 2+ employers (refundable) from 1 employer (reclaim from employer). | Group W-2s by opaque **`employer_ref`** (`emp_1`, `emp_2`). Same `employer_ref` = same employer; distinct `employer_ref` = distinct employers. Zero EIN required. |
| **2. Schedule E Rental Depreciation** (`27.5-yr` / `39-yr` MACRS) | Pass property street address into the tax engine and look up assessor records. | Pass only `rental_ref`, `propertyTypeCd`, `placedInServiceDt`, `depreciableBasisCents`, `fairRentalDays`, and `personalUseDays`. Zero street address. |
| **3. Form 2555 High-Cost Housing Caps** | Parse taxpayer foreign street address to match city cap tables. | Pass macro IRS table enum **`housingLocalityCd`** (e.g. `'GB-LONDON'`, `'CH-ZURICH'`, `'DEFAULT'`). Exact IRS Notice cap lookup with zero street address. |
| **4. Form 2555 U.S. Gov Employee Disqualification** | Inspect `employerName` string for `"U.S. Government"`. | Pass explicit statutory enum **`employerTypeCd`** (`'us_company' | 'foreign_entity' | 'us_govt' | 'self_employed'`). |
| **5. Form 2555 Physical Presence Test (330 Days)** | Require full foreign residence street history. | Pass pseudonymous **`travelLog[]`** (`{ countryCd, arrivalDt, departureDt, daysInUs, usBusinessIncomeCents }`) — dates + ISO-2 codes only. |
| **6. Form 1116 IRC § 901(j) & Basket Rules** | Pass foreign institution identity. | Pass **`foreignCountryCd`** (`ISO-2`) + **`incomeCategoryCd`** (`'general' | 'passive' | 'branch'`). |
| **7. Age-Gated Rules (`65+`, `55+` HSA, `<19`/`<24` Kiddie Tax, `<17` CTC)** | Pass exact `YYYY-MM-DD` date of birth. | Pass **`ageBand`**, **`isFullTimeStudent`**, and **`ageTierTaxYearEnd`**. Zero exact DOB required. |

---

## 4. Complete Form-by-Form Field Audit

| Form / Schedule | Tier 1 Excluded (Taxpayer PII / Auth) | Tier 2 Excluded (Bound via `*_ref`) | Tier 3 Permitted in `TaxIR` |
| :--- | :--- | :--- | :--- |
| **Form 1040** (`header` & core) | Legal names, SSN/ITIN, exact DOB, residential/mailing street address, phone, email, ACH routing/account, IP PIN, Prior-Year AGI/PIN, Self-Select PIN, KBA, Form 8879 / ERO / Preparer IDs | — | `filingStatus`, `taxpayerAgeBand`, `spouseAgeBand`, `isFullTimeStudent`, `isBlind`, `spouseIsBlind`, `canBeClaimedAsDependent`, `residesAbroadInd`, election flags, computed totals |
| **Dependents** | Dependent legal names, SSN/ITIN/ATIN, exact DOB | — *(bound via `dep_ref`)* | `dep_ref`, `relationshipCd`, `ageTierTaxYearEnd`, `monthsLivedInHome`, `usCitizenOrResidentInd`, `hasValidWorkSsnInd` |
| **Form W-2** (`w2[]`) | Employee SSN/name/address | **2A:** Employer EIN, Employer Name, Employer Address, Control Number (`w2_ref`, `employer_ref`) | `w2_ref`, `employer_ref`, `statutoryEmployeeInd`, `retirementPlanInd`, `thirdPartySickPayInd`, Boxes 1–11 (`*Cents`), Box 12 codes/amounts (`W`, `D`–`S`, `TP`, `TT`), Box 14 tax codes (`TTOC`), state code & Boxes 15–17 (`*Cents`) |
| **Form 1099-INT** (`interest1099[]`) | Recipient TIN/name/address | **2A:** Payer Name/TIN (`payer_ref`) | `payer_ref`, Box 1 interest, Box 2 early withdrawal penalty, Box 3 U.S. Savings Bonds/Treasury, Box 4 fed tax withheld, Box 6 foreign tax paid + `foreignCountryCd`, Box 8 tax-exempt interest |
| **Form 1099-DIV** (`dividends1099[]`) | Recipient TIN/name/address | **2A:** Payer Name/TIN (`payer_ref`) | `payer_ref`, Box 1a ordinary, Box 1b qualified, Box 2a total cap gain distr., Box 2b unrecap. § 1250, Box 2d 28% rate gain, Box 4 fed tax withheld, Box 7 foreign tax paid + `foreignCountryCd`, Box 12 exempt-interest |
| **Form 1099-B / Form 8949 / Sch D** | Recipient TIN/name/address | **2A/2B:** Brokerage name, account number | `lot_ref`, `boxCategory` (`A`–`F`), `assetClass` (`'equity' | 'crypto' | 'collectible' | 'qsbs' | 'real_estate' | 'other'`), optional non-identifying `securitySymbolOrDesc` (CUSIP/ticker only), `dateAcquired`, `dateSold`, `proceedsCents`, `costBasisCents`, `adjustmentCodes[]`, `adjustmentAmtCents`, short/long-term flags, capital loss carryovers |
| **Form 1099-R** (`retirement1099R[]`) | Recipient TIN/name/address | **2A:** Payer EIN/Name/Address; **2B:** Account number (`f1099r_ref`) | `f1099r_ref`, `iraSepSimpleInd`, `totalDistributionInd`, `taxableAmtNotDeterminedInd`, Boxes 1, 2a, 3, 4, 5, 6, 7 (`distributionCodeTxt`), 8–11 (`*Cents`) |
| **Form 1099-NEC / MISC** | Recipient TIN/name/address | **2A:** Payer EIN/Name/Address (`payer_ref`) | `payer_ref`, nonemployee comp, rents/royalties, Box 4 fed tax withheld (`*Cents`) |
| **Schedule A** | Line 8b individual seller SSN/name/address | **2B:** Individual Line 8b lender identity (`line8b_lender_ref`), Form 8283 donee org name/address | Medical/dental total, SALT paid, mortgage interest (Line 8a/8b + `line8b_lender_ref`), points, investment interest, cash/non-cash charity, pre-2026 charity carryovers |
| **Schedule B** | Part I individual buyer SSN/name/address | **2A:** Institutional payer name (`payer_ref`); **2B:** Seller-financed buyer (`buyer_ref`) | Aggregated interest/dividends, Part III foreign account/trust flags (`hasForeignAccounts`, `hasForeignTrust`, `foreignCountryCds[]`) |
| **Schedule C** (`scheduleC[]`) | Proprietor name/SSN | **2B:** Business Name, Business Address, Business EIN (`biz_ref`) | `biz_ref`, `principalBusinessActivityCd` (6-digit NAICS), `isSstbInd`, `accountingMethod`, `materialParticipationInd`, `required1099FiledInd`, gross receipts, COGS, expense lines, W-2 wages paid / UBIA for QBI, net profit |
| **Schedule E & Form 8582** | K-1 recipient SSN | **2B:** Rental street address (`rental_ref`); **2A:** K-1 entity EIN/name (`k1_ref`) | **Part I:** `rental_ref`, `propertyTypeCd`, `placedInServiceDt`, `depreciableBasisCents`, `fairRentalDays`, `personalUseDays`, `activeParticipationInd`, `qjvInd`, income/expenses, prior suspended PAL. **Parts II–IV:** `k1_ref`, `entityType` (guardrail trigger) |
| **Schedule SE** | Taxpayer name/SSN | — | `exemptForm4361Ind`, `exemptForm4029Ind`, `exemptTotalizationInd`, `optionalMethodInd` |
| **Schedule 1-A** | Taxpayer/spouse SSN | — | Eligibility flags (`hasValidSsnForSeniorDeduction`), guardrails for Tips (`TP`/TTOC), Overtime (`TT`), Vehicle Loan Interest |
| **Schedule 8812** | Dependent/taxpayer SSN | — | Derived from `dependents[]` (`ageTierTaxYearEnd`, `hasValidWorkSsnInd`), `claimsForm2555`, earned income & tax liability |
| **Form 8889** (HSA) | Beneficiary name/SSN | — | `coverageType` (`'self' | 'family'`), `monthsEligible`, direct contributions, employer W-2 Box 12 `W` contributions, distributions, qualified medical expenses |
| **Form 8995 / 8995-A** | Taxpayer name/SSN | — | Derived from `scheduleC[]` (`isSstbInd`, `materialParticipationInd`, `w2WagesPaidCents`, `ubiaCents`), REIT/PTP dividends, QBI loss carryforward |
| **Form 8959 / 8960 / 6251 / 4868** | Taxpayer name/SSN | — | Derived from W-2 Medicare wages, SE earnings, NII components, SALT add-back, AMT preference triggers, `Form 4868` extension payment/estimate |
| **Form 2555** | Taxpayer name/SSN | **2A:** Employer Name/Address (`employer_ref`); **2B:** Foreign Residential Address (`foreign_addr_ref`) | `employer_ref`, `employerTypeCd`, `taxHomeCountryCd`, `taxHomeEstablishedDt`, `housingLocalityCd`, `citizenshipCountryCds[]`, `visaCategory`, BFR dates, PPT window + `travelLog[]`, foreign wages & housing expenses |
| **Form 1116** | Taxpayer name/SSN | — | `incomeCategoryCd`, `foreignCountryCd`, `paidOrAccruedInd`, `foreignTaxPaidDt`, gross foreign income, apportioned deductions, foreign taxes paid/accrued (FX + USD), FTC carryovers |
| **Form 8938** | Taxpayer name/SSN | **2A:** Institution Name/Address/GIIN (`asset_ref`); **2B:** Account Number/IBAN | `asset_ref`, `assetClass`, `institutionCountryCd`, `openedInYearInd`, `closedInYearInd`, `jointWithSpouseInd`, `maxValueCents`, `yearEndValueCents`, `foreignCurrencyCd`, `fxRateUsed` |
| **Form 8606** (Parts I–II) | Taxpayer name/SSN | — | `priorBasisCents`, `nondeductibleContributionsCents`, `yearEndTradSepSimpleIraValueCents`, `totalDistributionsCents`, `totalRothConversionsCents` |

---

## 5. Typed AST Field-Semantic Classes & External Gateway Guidance

For downstream validation gateways that scan `TaxIR` payloads before storage or transmission, every leaf in `TaxIRReturnInputSchema` belongs to one of four strict semantic classes:

1. **`NUMERIC_AMOUNT` (`*Cents`, `*Days`, `*RateBps`, counts):** Branded finite integers — zero regex PII scanning required.
2. **`CLOSED_ENUM_OR_REF` (`filingStatus`, `*_ref`, `*_cd`, `boxCategory`, `naics`):** Constrained strictly by Zod enum or `^[a-z][a-z0-9_]{1,23}$` — structurally incapable of carrying names, street addresses, or TINs.
3. **`EXPLICIT_EVENT_DATE` (`dateAcquired`, `dateSold`, `placedInServiceDt`, `arrivalDt`, `departureDt`, `foreignTaxPaidDt`):** Strict `YYYY-MM-DD` — external DOB detectors must not reject valid historical acquisition or travel dates.
4. **`SCANNED_FREE_TEXT` (`securitySymbolOrDesc`, `source_doc_id`, optional non-PII `label`):** The only fields requiring free-text pattern screening. External scanners should allow valid 9-character CUSIPs/12-character ISINs inside `securitySymbolOrDesc` (via Modified-Luhn validation) while rejecting TINs, bank accounts, routing numbers, street addresses, and IRS auth secrets.

### Canonical `FORBIDDEN_IDENTITY_KEYS` Blocklist

Any `TaxIR` payload MUST reject (via `.strict()` + recursive key inspection, case- and separator-insensitive) keys matching:

```text
ssn, itin, atin, ein, tin, dob, birth_date, birthdate,
first_name, middle_name, last_name, full_name, legal_name,
taxpayer_name, spouse_name, dependent_name,
employer_name, payer_name, business_name, entity_name, institution_name,
street, address, address_line, zip, postal_code, phone, email,
routing, aba, iban, swift, account_number, bank_account,
ip_pin, prior_year_agi, prior_year_pin, self_select_pin,
efin, etin, ptin, form_8879
```
