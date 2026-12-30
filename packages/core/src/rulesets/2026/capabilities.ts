import { SCHEMA_VERSION, type CapabilityStatus, type FormId } from '../../types/index.js';
import type { CapabilityManifest, FormCapabilityEntry } from '../types.js';
import { auth2026 } from './authorities.js';

function entry(
  formId: FormId,
  status: CapabilityStatus,
  tier: 0 | 1 | 2 | 3 | 4,
  note: string,
  lintCode?: string
): FormCapabilityEntry {
  return {
    formId,
    status,
    tier,
    ...(lintCode !== undefined ? { lintCode } : {}),
    note,
    authority: auth2026({
      citation:
        formId === 'SCH_1A'
          ? 'P.L. 119-21; Schedule 1-A (2026 Draft)'
          : 'Form 1040 (2026 Draft) & Closed-World Scope Specification',
      sourceId: formId === 'SCH_1A' ? 'irs-sch1a-2026-draft' : 'irs-f1040-2026-draft',
      status: 'IRS_DRAFT',
      irsFormLine: formId,
    }),
  };
}

export const CAPABILITY_MANIFEST_2026: CapabilityManifest = {
  taxYear: 2026,
  schemaVersion: SCHEMA_VERSION,
  forms: {
    F1040: entry('F1040', 'SUPPORTED', 0, 'Core Form 1040 (W-2, Lines 1b/1c/1h, 1099-INT/DIV, SSA-1099 Lines 6a/6b, Line 27 EIC, Std Ded, Draft Line 12f)'),
    SCH_B: entry('SCH_B', 'SUPPORTED', 0, 'Interest & ordinary dividends > $1,500 and Part III flags'),
    SCH_1: entry('SCH_1', 'SUPPORTED', 1, 'Additional income (Line 1 refunds, Sch C, Sch E Part I/Line 5, Line 7 unemployment, Line 8b gambling, Form 2555 Line 8d, HSA dist, Line 8k ESPP, Line 8z other) and adjustments (Line 11 educator, HSA, 1/2 SE, SEP, SEHI, early withdrawal penalty, Line 20 Trad IRA, Line 21 SLI, Form 2555 Line 24j)'),
    SCH_1A: {
      formId: 'SCH_1A',
      status: 'SUPPORTED',
      tier: 1,
      note: 'Parts I–VI supported (Qualified Tips § 224, Qualified Overtime § 225, Passenger Vehicle Loan Interest § 163(h)(4), Enhanced Senior Deduction § 151(d)(5)); Form 4137 unreported tips & possession exclusions remain gated',
      authority: auth2026({
        citation: 'P.L. 119-21 §§ 70103, 70201–70203; Schedule 1-A (Form 1040) (2026 Final)',
        sourceId: 'irs-sch1a-2026-final',
        status: 'IRS_FINAL',
        irsFormLine: 'Schedule 1-A Parts I–VI (Line 44 -> Form 1040 Line 13a)',
      }),
    },
    SCH_2: entry('SCH_2', 'SUPPORTED', 1, 'Part I Line 1a (Form 8962 excess APTC repayment) & Line 1 (Form 6251 Core AMT) and Part II Lines 4 (SE), 8 (Form 5329), 11 (Form 8959), and 12 (Form 8960) supported'),
    SCH_3: entry(
      'SCH_3',
      'SUPPORTED',
      0,
      "Part I Line 1 (Form 1116 / § 904(j) Foreign Tax Credit), Line 2 (Form 2441), Line 3 (Form 8863), Line 4 (Form 8880 Saver's Credit), and Part II Line 9 (Form 8962 Net PTC), Line 10 (extension payment) & Line 11 (Excess SS withholding) supported"
    ),
    SCH_A: entry('SCH_A', 'SUPPORTED', 1, 'Itemized deductions ($40,400 SALT cap/phaseout, 0.5% charitable floor, IRC § 68 2/37 cap, OBBBA 90% gambling loss cap)'),
    SCH_C: entry('SCH_C', 'SUPPORTED', 1, 'Profit or loss from business (gross income, expenses, simplified home office, QBI metadata)'),
    SCH_D: entry('SCH_D', 'SUPPORTED', 1, 'Capital gains and losses, Carryover Worksheet, and 25%/28% Schedule D Tax Worksheet'),
    SCH_SE: entry('SCH_SE', 'SUPPORTED', 1, 'Self-employment tax, OASDI coordination, 1/2 SE deduction, and SEHI/SEP fixed-point'),
    SCH_8812: entry('SCH_8812', 'SUPPORTED', 1, 'Credits for qualifying children ($2,200 CTC / $1,700 ACTC) and other dependents ($500 ODC)'),
    F8949: entry('F8949', 'SUPPORTED', 1, 'Sales and other dispositions of capital assets (Exception 1 bypass, direct <= 25, Exception 2 PDF)'),
    F3922: {
      formId: 'F3922',
      status: 'SUPPORTED',
      tier: 1,
      note: 'Transfer of stock acquired through an IRC § 423 ESPP (qualifying/disqualifying ordinary income, Schedule 1 Line 8k, Form 8949 Code B reconciliation)',
      authority: auth2026({
        citation: 'IRC § 423(c), § 6039(a)(2); Instructions for Forms 3921 and 3922 (Rev. April 2025)',
        sourceId: 'irs-i3921-3922',
        status: 'IRS_FINAL',
        irsFormLine: 'Form 3922 Boxes 1–8',
      }),
    },
    F8995: entry('F8995', 'SUPPORTED', 1, 'QBI deduction simplified computation + $400 active minimum + multi-trade Schedule C/K-1 & REIT/PTP pool (Tier 1 + Wave 6)'),
    F8995A: entry('F8995A', 'SUPPORTED', 1, 'QBI deduction complex computation with SSTB phaseout, W-2/UBIA limits, Schedule B aggregation & PTP pool (Tier 1 + Wave 6)'),
    F8889: entry('F8889', 'SUPPORTED', 1, 'Health Savings Accounts (limits, Bronze/Catastrophic ACA, DPC, Box 12 W, distributions)'),
    SCH_E: entry('SCH_E', 'SUPPORTED', 2, 'Supplemental income and loss — Part I rentals/royalties, Part II 1065/1120-S K-1, Part III 1041 K-1 (Tier 2 + Wave 6)'),
    F8582: entry('F8582', 'SUPPORTED', 2, 'Passive activity loss limitations ($25k/$12.5k allowance, phaseout, K-1 passive pooling, PTP isolation) (Tier 2 + Wave 6)'),
    F8959: entry('F8959', 'SUPPORTED', 2, 'Additional Medicare Tax (0.9% over $200k/$250k/$125k incl. QSS $200k + Part V Box 6 credit) (Tier 2)'),
    F8960: entry('F8960', 'SUPPORTED', 2, 'Net Investment Income Tax (3.8% over $200k/$250k/$125k incl. QSS $250k asymmetry) (Tier 2)'),
    F6251: entry('F6251', 'SUPPORTED', 2, 'Core Alternative Minimum Tax (OBBBA 50% / TY2025 25% phaseout, SALT add-back, Part III LTCG/QDIV rates) (Tier 2)'),
    F4868: entry('F4868', 'SUPPORTED', 2, 'Application for automatic extension of time to file (Tax, Payments, Balance Due, Extension Payment) (Tier 2)'),
    F1116: entry('F1116', 'SUPPORTED', 3, 'Multi-basket Foreign Tax Credit (General/Passive/Branch, § 904(j) bypass, Form 2555 Line 12 scale-down, Senior Line 18 add-back, 10-yr FIFO carryovers) (Tier 3)'),
    F2555: entry('F2555', 'SUPPORTED', 3, 'Foreign Earned Income Exclusion ($132,900 TY2026), Notice 2026-25 foreign housing caps, § 911(f) FEITW stacking, and Totalization SE exemption (Tier 3)'),
    F8938: entry('F8938', 'SUPPORTED', 3, 'Statement of Specified Foreign Financial Assets (domestic $50k/$100k vs abroad $200k/$400k thresholds, FBAR coordination) (Tier 3)'),
    F8606: entry('F8606', 'SUPPORTED', 3, 'Nondeductible IRAs / Backdoor Roth pro-rata Parts I–II with 5-decimal BigInt basis ratio and IRA limit checks (Tier 3)'),
    F1040NR: entry('F1040NR', 'HARD_BLOCK', 4, 'Nonresident / dual-status alien return (out of scope)', 'ERR_1040NR_OR_DUAL_STATUS'),
    F8621: entry('F8621', 'HARD_BLOCK', 4, 'PFIC reporting (out of scope)', 'ERR_PFIC_8621_REQUIRED'),
    F5471: entry('F5471', 'HARD_BLOCK', 4, 'Foreign corporation reporting (out of scope)', 'ERR_INTL_ENTITY_OR_GIFT'),
    F8865: entry('F8865', 'HARD_BLOCK', 4, 'Foreign partnership reporting (out of scope)', 'ERR_INTL_ENTITY_OR_GIFT'),
    F3520: entry('F3520', 'HARD_BLOCK', 4, 'Foreign trust / large foreign gift reporting (out of scope)', 'ERR_INTL_ENTITY_OR_GIFT'),
    F8615: entry('F8615', 'HARD_BLOCK', 4, 'Tax for certain children who have unearned income (out of scope)', 'ERR_KIDDIE_TAX_UNSUPPORTED'),
    F8814: entry('F8814', 'HARD_BLOCK', 4, 'Parent election to report child interest and dividends (out of scope)', 'ERR_KIDDIE_TAX_UNSUPPORTED'),
    SCH_EIC: entry('SCH_EIC', 'SUPPORTED', 1, 'Earned Income Credit (Rev. Proc. 2025-32 § 4.06, $50 table, § 32(d) separated spouse); prior disallowance Form 8862 and combat pay election remain gated'),
    F8962: entry('F8962', 'SUPPORTED', 1, 'Premium Tax Credit / Form 1095-A (Rev. Proc. 2025-25, 400% FPL cliff, no repayment caps, SEHI/PTC loop); Part IV shared policy allocation and Part V year-of-marriage alt calc remain gated'),
    F3921: {
      formId: 'F3921',
      status: 'SUPPORTED',
      tier: 2,
      note: 'Exercise of an Incentive Stock Option under IRC § 422 (Form 6251 Line 2i/2k AMT spread & basis adj, qualifying/disqualifying sales, Form 8949 Code B reconciliation)',
      authority: auth2026({
        citation: 'IRC § 422, § 56(b)(3), § 6039(a)(1); Instructions for Forms 3921 and 3922 (Rev. April 2025)',
        sourceId: 'irs-i3921-3922',
        status: 'IRS_FINAL',
        irsFormLine: 'Form 3921 Boxes 1–5 / Form 6251 Lines 2i & 2k',
      }),
    },
    F8801: entry('F8801', 'SUPPORTED', 2, 'Credit for prior year minimum tax (IRC § 53 deferral vs exclusion AMT, Schedule 3 Line 6b, carryforward out)'),
    F4562: entry('F4562', 'SUPPORTED', 1, 'Depreciation and amortization (§ 179, OBBBA 100% / legacy 20% bonus, MACRS Pub. 946, § 280F, AMT Line 2l)'),
    F4952: entry(
      'F4952',
      'SUPPORTED',
      2,
      'Investment interest expense deduction (IRC § 163(d), Line 4g QD/LTCG election, carryforward, AMT Line 2c, Form 8960 Line 9a)'
    ),
    F8829: entry('F8829', 'SUPPORTED', 1, 'Expenses for business use of home (3-tier ordering waterfall, daycare time-space, 39-yr depreciation, Sch A split)'),
    F5329: entry('F5329', 'SUPPORTED', 1, 'Additional taxes on qualified plans / IRAs / HSAs (Parts I, III, IV, VII, IX -> Schedule 2 Line 8)'),
    F8833: entry('F8833', 'HARD_BLOCK', 4, 'Treaty-based return position disclosure (out of scope)', 'ERR_UNSUPPORTED_COMPLEX_FORM'),
    F8863: entry('F8863', 'SUPPORTED', 1, 'Education credits (AOTC refundable/nonrefundable + LLC, MAGI phaseout, OBBBA § 70606 work-SSN rule -> Schedule 3 Line 3 & Form 1040 Line 29)'),
    F2441: entry('F2441', 'SUPPORTED', 1, 'Child and dependent care expenses (OBBBA TY 2026 50%→35%→20%, $7,500/$3,750 DCAP -> Schedule 3 Line 2 & Form 1040 Line 1e)'),
    SCH_F: entry('SCH_F', 'HARD_BLOCK', 4, 'Profit or loss from farming (out of scope)', 'ERR_UNSUPPORTED_COMPLEX_FORM'),
    SCH_H: entry('SCH_H', 'HARD_BLOCK', 4, 'Household employment taxes (out of scope)', 'ERR_UNSUPPORTED_COMPLEX_FORM'),
    SCH_K1: entry('SCH_K1', 'SUPPORTED', 2, 'Partner (1065), S-Corp (1120-S), and Estate/Trust (1041) Schedule K-1 fan-out & 4-layer loss stack (§ 754, complex 6198, K-3 GILTI/Subpart F, 8865, and unsupported K-1 Box 13/15/17/20 other codes remain gated)'),
    F8880: entry('F8880', 'SUPPORTED', 1, "Saver's Credit / Retirement Savings Contributions Credit (IRC § 25B, Notice 2025-67, 50%/20%/10% nonrefundable)"),
    F4797: entry('F4797', 'SUPPORTED', 1, 'Sales of business property (§ 1245/§ 1250 recapture, § 1231 netting & 5-yr lookback -> Schedule 1 Line 4 & Schedule D)'),
    F8283: entry('F8283', 'SUPPORTED', 2, 'Noncash charitable contributions > $500 (Sections A/B, bargain sale proration, IRC § 170(e) basis & 50%/30%/20% buckets)'),
    F3800: entry('F3800', 'HARD_BLOCK', 4, 'General business credit (out of scope)', 'ERR_UNSUPPORTED_COMPLEX_FORM'),
    F7203: entry('F7203', 'SUPPORTED', 2, 'S-Corporation shareholder stock and debt basis limitations (Layer 1 of pass-through loss stack)'),
    F461: entry('F461', 'SUPPORTED', 2, 'Limitation on business losses (IRC § 461(l), TY 2026 OBBBA permanent $256k/$512k -> Schedule 1 Line 8p)'),
    F4547: {
      formId: 'F4547',
      status: 'SUPPORTED',
      tier: 2,
      note: 'Trump Account election (P.L. 119-21 § 70204; IRC §§ 530A, 128, 6434 — $5,000 annual limit, $2,500 employer exclusion, $1,000 pilot contribution)',
      authority: auth2026({
        citation: 'P.L. 119-21 § 70204; IRC §§ 530A, 128, 6434',
        sourceId: 'pl-119-21-obbba',
        status: 'STATUTORY_FINAL',
        irsFormLine: 'Form 4547 (Trump Account Election)',
      }),
    },
    F6781: entry('F6781', 'HARD_BLOCK', 4, 'Gains and losses from section 1256 contracts and straddles (out of scope)', 'ERR_UNSUPPORTED_COMPLEX_FORM'),
    F6252: entry('F6252', 'HARD_BLOCK', 4, 'Installment sale income under IRC § 453 (out of scope)', 'ERR_UNSUPPORTED_COMPLEX_FORM'),
    F8839: entry('F8839', 'HARD_BLOCK', 4, 'Qualified adoption expenses credit under IRC § 23 (out of scope)', 'ERR_UNSUPPORTED_COMPLEX_FORM'),
    F2210: entry('F2210', 'HARD_BLOCK', 4, 'Underpayment of estimated tax penalty / annualized income installment method (out of scope)', 'ERR_UNSUPPORTED_COMPLEX_FORM'),
    FINCEN_114: entry('FINCEN_114', 'WARNING_ONLY', 0, 'FBAR advisory when foreign accounts exceed $10,000', 'WARN_FBAR_REQUIRED'),
  },
};
