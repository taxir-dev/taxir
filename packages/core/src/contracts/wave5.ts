import type {
  BizRef,
  DepAssetRef,
  HomeOfficeRef,
  PropDispRef,
  RateBps,
  RentalRef,
  WholeDollars,
} from '../types/index.js';
import type {
  DepreciationActivityType,
  DepreciationComputationMethod,
  DepreciationConvention,
  DepreciationMethod,
  Form4797PropertyClass,
  ListedPropertyType,
  MacrsRecoveryClass,
} from '../schemas/slices/wave5-business-assets.js';

/** Computed per-asset Form 4562 depreciation breakdown. */
export interface ComputedForm4562AssetTier5 {
  readonly dep_asset_ref: DepAssetRef;
  readonly activityType: DepreciationActivityType;
  readonly biz_ref?: BizRef;
  readonly rental_ref?: RentalRef;
  readonly recoveryClass: MacrsRecoveryClass;
  readonly methodUsed: DepreciationMethod;
  readonly computationMethodUsed?: DepreciationComputationMethod;
  readonly conventionUsed: Exclude<DepreciationConvention, 'AUTO'>;
  readonly listedPropertyType: ListedPropertyType;
  readonly listedPropertyDisqualified: boolean;
  readonly businessBasisDollars: WholeDollars;
  readonly section179AllowedDollars: WholeDollars;
  readonly bonusRateBpsUsed: RateBps;
  readonly bonusDepreciationDollars: WholeDollars;
  readonly macrsRegularDepreciationDollars: WholeDollars;
  readonly macrsAmtDepreciationDollars: WholeDollars;
  readonly amtDepreciationAdjustmentDollars: WholeDollars;
  readonly sec280FCapped: boolean;
  readonly totalAllowedDepreciationDollars: WholeDollars;
}

/** Computed Form 4562 Depreciation and Amortization output (Wave 5). */
export interface ComputedForm4562Tier5 {
  readonly isAttached: boolean;
  readonly usedMidQuarterConvention: boolean;
  readonly section179DollarLimitDollars: WholeDollars;
  readonly section179ElectedDollars: WholeDollars;
  readonly section179BusinessIncomeLimitDollars: WholeDollars;
  readonly section179AllowedDollars: WholeDollars;
  readonly section179CarryforwardOutDollars: WholeDollars;
  readonly totalBonusDepreciationDollars: WholeDollars;
  readonly totalMacrsDepreciationDollars: WholeDollars;
  readonly priorYearMacrsContinuingDollars: WholeDollars;
  readonly totalDepreciationLine22Dollars: WholeDollars;
  readonly amtDepreciationAdjustmentLine2lDollars: WholeDollars;
  readonly byBizRef: Readonly<Record<string, WholeDollars>>;
  readonly byRentalRef: Readonly<Record<string, WholeDollars>>;
  readonly homeOfficeDepreciationByBizRef: Readonly<Record<string, WholeDollars>>;
  readonly k1Sec179AllowedByRef?: Readonly<Record<string, WholeDollars>>;
  readonly assets: readonly ComputedForm4562AssetTier5[];
}

/** Computed per-business Form 8829 Actual Home Office output. */
export interface ComputedForm8829BusinessTier5 {
  readonly home_office_ref: HomeOfficeRef;
  readonly biz_ref: BizRef;
  readonly businessUseBps: RateBps;
  readonly tentativeProfitLine8Dollars: WholeDollars;
  readonly tier1MortgageAndTaxesLine14Dollars: WholeDollars;
  readonly tier2AllowableOperatingLine26Dollars: WholeDollars;
  readonly tier3HomeDepreciationLine30Dollars: WholeDollars;
  readonly tier3AllowableDepreciationLine33Dollars: WholeDollars;
  readonly allowableHomeOfficeLine36Dollars: WholeDollars;
  readonly carryoverOperatingOutLine43Dollars: WholeDollars;
  readonly carryoverDepreciationOutLine44Dollars: WholeDollars;
  readonly scheduleAMortgageInterestOffsetDollars: WholeDollars;
  readonly scheduleARealEstateTaxOffsetDollars: WholeDollars;
}

/** Combined Form 8829 Actual Home Office output (Wave 5). */
export interface ComputedForm8829Tier5 {
  readonly isAttached: boolean;
  readonly businesses: readonly ComputedForm8829BusinessTier5[];
  readonly totalAllowableHomeOfficeDollars: WholeDollars;
  readonly totalScheduleAMortgageInterestOffsetDollars: WholeDollars;
  readonly totalScheduleARealEstateTaxOffsetDollars: WholeDollars;
}

/** Computed per-disposition Form 4797 outcome. */
export interface ComputedForm4797DispositionTier5 {
  readonly prop_disp_ref: PropDispRef;
  readonly propertyClass: Form4797PropertyClass;
  readonly heldMoreThanOneYearInd: boolean;
  readonly isPassiveActivityInd: boolean;
  readonly adjustedBasisDollars: WholeDollars;
  readonly realizedGainOrLossDollars: WholeDollars;
  readonly ordinaryRecaptureLine13Dollars: WholeDollars;
  readonly partIOrdinaryLine10Dollars: WholeDollars;
  readonly sec1231GainOrLossToPartIDollars: WholeDollars;
  readonly rawUnrecapturedSec1250Dollars: WholeDollars;
}

/** Computed Form 4797 Sales of Business Property output (Wave 5). */
export interface ComputedForm4797Tier5 {
  readonly isAttached: boolean;
  readonly dispositions: readonly ComputedForm4797DispositionTier5[];
  readonly partIGrossSec1231GainOrLossLine7Dollars: WholeDollars;
  readonly partIPrior5YearLossRecaptureLine8Dollars: WholeDollars;
  readonly partINetLongTermCapitalGainLine9Dollars: WholeDollars;
  readonly partIIShortTermAndOrdinaryLine10Dollars: WholeDollars;
  readonly partIINetSec1231LossLine11Dollars: WholeDollars;
  readonly partIILookbackRecaptureLine12Dollars: WholeDollars;
  readonly partIIIRecaptureOrdinaryLine13Dollars: WholeDollars;
  readonly partIITotalOrdinaryGainOrLossLine18bDollars: WholeDollars;
  readonly unrecapturedSec1250GainToScheduleDLine19Dollars: WholeDollars;
  readonly niitForm8960AdjustmentDollars: WholeDollars;
}
