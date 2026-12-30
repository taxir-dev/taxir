#!/usr/bin/env python3
"""
Single-process batch runner for external TY 2025 Python tax oracles
(`policyengine-us` and `policyengine-taxsim` / bundled NBER TAXSIM-35).

Protocol:
  - Reads a single JSON request object from stdin.
  - Redirects all third-party stdout chatter to stderr BEFORE importing any oracle
    library so stdout carries strictly one JSON response object.
  - Uses IRS ROUND_HALF_UP whole-dollar rounding (never Python banker's rounding)
    while also preserving raw unrounded float values inside `rawMetadata`.

Modes:
  - "probe": Fast availability + version + TAXSIM-35 build stamp check.
  - "introspect": Diagnostic check of installed versions, FilingStatus enum, and TY 2025 OBBBA params.
  - "policyengine_us": Imports `policyengine_us.Simulation` ONCE and evaluates all cases in batch.
  - "policyengine_taxsim": Runs bundled NBER TAXSIM-35 (`TaxsimRunner`) or optional `PolicyEngineRunner`
    ONCE over a batch DataFrame (`idtl=2`, `state=0`).
"""

from __future__ import annotations

import contextlib
import importlib.metadata
import importlib.util
import json
import os
import sys
from decimal import Decimal, ROUND_HALF_UP
from typing import Any

# Save real stdout exclusively for the final JSON response and redirect stdout -> stderr
# BEFORE any third-party imports so library logs never corrupt JSON output.
_REAL_STDOUT = sys.stdout
sys.stdout = sys.stderr


def _round_half_up(value: float | int) -> int:
    """IRS whole-dollar HALF_UP rounding (symmetric away from zero on .5 ties)."""
    # Format to 4 decimal places to suppress IEEE-754 float32 noise (e.g., 1666.8000488 -> 1666.8000)
    # while preserving exact half-dollar (.5000) ties and exact cent values.
    dec = Decimal(f"{float(value):.4f}")
    return int(dec.quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def _emit(payload: dict[str, Any]) -> None:
    json.dump(payload, _REAL_STDOUT)
    _REAL_STDOUT.write("\n")
    _REAL_STDOUT.flush()


def _python_version() -> str:
    vi = sys.version_info
    return f"{vi.major}.{vi.minor}.{vi.micro}"


def _pkg_version(dist_name: str) -> str:
    try:
        return importlib.metadata.version(dist_name)
    except importlib.metadata.PackageNotFoundError:
        return "installed"


def _extract_taxsim_build_stamp(columns: Any) -> str | None:
    """Extract NBER TAXSIM-35 build stamp (e.g. `cd2026120313`) from result DataFrame columns."""
    try:
        from policyengine_taxsim.runners.taxsim_runner import _build_stamp_date

        for col in reversed(list(columns)):
            stamp = _build_stamp_date(str(col))
            if stamp is not None:
                return stamp
    except Exception:
        pass
    for col in reversed(list(columns)):
        col_s = str(col).strip()
        if col_s.startswith("cd") and len(col_s) >= 12 and col_s[2:12].isdigit():
            return col_s[:12]
    return None


def _detect_taxsim_executable_and_stamp() -> tuple[str | None, str | None, str | None]:
    """Verify bundled NBER TAXSIM-35 ELF executes cleanly and read its build stamp."""
    try:
        import pandas as pd
        from policyengine_taxsim.runners.taxsim_runner import TaxsimRunner

        probe_df = pd.DataFrame(
            [{"taxsimid": 1, "year": 2025, "state": 0, "idtl": 0, "mstat": 1, "page": 35, "sage": 0, "depx": 0}]
        )
        runner = TaxsimRunner(probe_df)
        exe_path = str(runner.taxsim_path)
        out_df = runner.run()
        stamp = _extract_taxsim_build_stamp(out_df.columns)
        return exe_path, stamp, None
    except Exception as exc:
        return None, None, f"Failed to execute bundled NBER TAXSIM-35 binary ({type(exc).__name__}: {exc})"


def _handle_probe(req: dict[str, Any]) -> dict[str, Any]:
    engine = str(req.get("engine", ""))
    taxsim_backend = str(req.get("taxsimBackend", "taxsim"))

    if engine == "policyengine_us":
        spec = importlib.util.find_spec("policyengine_us")
        if spec is None:
            return {
                "ok": True,
                "mode": "probe",
                "engine": engine,
                "available": False,
                "pythonVersion": _python_version(),
                "reason": 'Python module "policyengine_us" is not installed',
            }
        return {
            "ok": True,
            "mode": "probe",
            "engine": engine,
            "available": True,
            "version": _pkg_version("policyengine-us"),
            "pythonVersion": _python_version(),
            "reason": None,
        }

    if engine == "policyengine_taxsim":
        spec = importlib.util.find_spec("policyengine_taxsim")
        if spec is None:
            return {
                "ok": True,
                "mode": "probe",
                "engine": engine,
                "available": False,
                "pythonVersion": _python_version(),
                "reason": 'Python module "policyengine_taxsim" is not installed',
            }
        version = _pkg_version("policyengine-taxsim")
        if taxsim_backend == "taxsim":
            exe_path, stamp, err = _detect_taxsim_executable_and_stamp()
            if err is not None:
                return {
                    "ok": True,
                    "mode": "probe",
                    "engine": engine,
                    "available": False,
                    "version": version,
                    "pythonVersion": _python_version(),
                    "reason": err,
                }
            return {
                "ok": True,
                "mode": "probe",
                "engine": engine,
                "available": True,
                "version": version,
                "pythonVersion": _python_version(),
                "taxsimBinaryBuild": stamp,
                "taxsimExecutable": exe_path,
                "reason": None,
            }
        return {
            "ok": True,
            "mode": "probe",
            "engine": engine,
            "available": True,
            "version": version,
            "pythonVersion": _python_version(),
            "reason": None,
        }

    return {
        "ok": False,
        "mode": "probe",
        "error": f'Unsupported probe engine "{engine}"',
    }


def _handle_introspect() -> dict[str, Any]:
    out: dict[str, Any] = {
        "ok": True,
        "mode": "introspect",
        "pythonVersion": _python_version(),
        "policyengineUs": {"available": False},
        "policyengineTaxsim": {"available": False},
    }

    if importlib.util.find_spec("policyengine_us") is not None:
        from policyengine_us.system import system

        fs_var = system.variables["filing_status"]
        p2025 = system.parameters("2025-01-01")
        out["policyengineUs"] = {
            "available": True,
            "version": _pkg_version("policyengine-us"),
            "coreVersion": _pkg_version("policyengine-core"),
            "filingStatusValues": [e.name for e in fs_var.possible_values],
            "amtDeductionsAddBack2025": list(getattr(p2025.gov.irs.income.amt, "deductions_add_back", [])),
            "stdDedSingle2025": float(p2025.gov.irs.deductions.standard.amount["SINGLE"]),
            "stdDedJoint2025": float(p2025.gov.irs.deductions.standard.amount["JOINT"]),
            "stdDedHoh2025": float(p2025.gov.irs.deductions.standard.amount["HEAD_OF_HOUSEHOLD"]),
        }

    if importlib.util.find_spec("policyengine_taxsim") is not None:
        exe_path, stamp, err = _detect_taxsim_executable_and_stamp()
        out["policyengineTaxsim"] = {
            "available": err is None,
            "version": _pkg_version("policyengine-taxsim"),
            "taxsimBinaryBuild": stamp,
            "taxsimExecutable": exe_path,
            "reason": err,
        }

    return out


def _extract_pe_case_result(
    sim: Any,
    case_id: str,
    tax_year: int,
    yr: str,
    version: str,
    tu_idx: int,
    tu_person_indices: list[int],
    arrays: dict[str, Any] | None = None,
) -> dict[str, Any]:
    def tu_val(var_name: str) -> float:
        arr = arrays[var_name] if arrays is not None else sim.calculate(var_name, yr)
        return float(arr[tu_idx])

    def person_sum(var_name: str) -> float:
        arr = arrays[var_name] if arrays is not None else sim.calculate(var_name, yr)
        return float(sum(float(arr[i]) for i in tu_person_indices))

    agi_f = tu_val("adjusted_gross_income")
    l14_f = tu_val("taxable_income_deductions")
    std_f = tu_val("standard_deduction")
    qbi_f = tu_val("qualified_business_income_deduction")
    sen_f = tu_val("additional_senior_deduction")
    ti_f = tu_val("taxable_income")
    reg_f = tu_val("regular_tax_before_credits")
    amt_f = tu_val("alternative_minimum_tax")
    niit_f = tu_val("net_investment_income_tax")
    addmed_f = tu_val("additional_medicare_tax")
    se_f = person_sum("self_employment_tax")
    nr_ctc_f = tu_val("non_refundable_ctc")
    ref_ctc_f = tu_val("refundable_ctc")
    ctc_f = tu_val("ctc")
    inc_pre_ref_f = tu_val("income_tax_before_refundable_credits")
    inc_tax_f = tu_val("income_tax")
    eitc_f = tu_val("eitc")
    ss_taxable_f = tu_val("tax_unit_taxable_social_security")
    tips_ded_f = tu_val("tip_income_deduction")
    ot_ded_f = tu_val("overtime_income_deduction")
    auto_ded_f = tu_val("auto_loan_interest_deduction")
    ed_ald_f = tu_val("educator_expense_ald")
    sli_ald_f = person_sum("student_loan_interest_ald")
    trad_ira_ded_f = person_sum("traditional_ira_deduction")
    savers_f = tu_val("savers_credit")
    cdcc_f = tu_val("cdcc")
    nr_aotc_f = tu_val("non_refundable_american_opportunity_credit")
    ref_aotc_f = tu_val("refundable_american_opportunity_credit")
    llc_f = tu_val("lifetime_learning_credit")
    aca_ptc_f = tu_val("aca_ptc")

    # Form 1040 Line 24 sums whole-dollar components:
    #   Line 22 (tax after nonrefundable credits) + NIIT (Sch 2 L12)
    #   + Schedule SE (Sch 2 L4) + Additional Medicare Tax (Sch 2 L11).
    # In PolicyEngine-US, `income_tax_before_refundable_credits` already combines
    # Line 22 + NIIT + qualified_retirement_penalty; SE tax and Additional Medicare Tax are separate payroll variables.
    total_tax_dollars = (
        _round_half_up(inc_pre_ref_f)
        + _round_half_up(se_f)
        + _round_half_up(addmed_f)
    )
    sch1a_total_dollars = (
        _round_half_up(tips_ded_f)
        + _round_half_up(ot_ded_f)
        + _round_half_up(auto_ded_f)
        + _round_half_up(sen_f)
    )

    return {
        "id": case_id,
        "ok": True,
        "taxYear": tax_year,
        "agiDollars": _round_half_up(agi_f),
        "standardDeductionDollars": _round_half_up(l14_f),
        "taxableIncomeDollars": _round_half_up(ti_f),
        "regularTaxDollars": _round_half_up(reg_f),
        "totalTaxDollars": total_tax_dollars,
        "qbiDeductionDollars": _round_half_up(qbi_f),
        "amtDollars": _round_half_up(amt_f),
        "childTaxCreditDollars": _round_half_up(nr_ctc_f),
        "refundableActcDollars": _round_half_up(ref_ctc_f),
        "selfEmploymentTaxDollars": _round_half_up(se_f),
        "additionalMedicareTaxDollars": _round_half_up(addmed_f),
        "niitDollars": _round_half_up(niit_f),
        "taxableSocialSecurityDollars": _round_half_up(ss_taxable_f),
        "schedule1ADeductionDollars": sch1a_total_dollars,
        "eitcDollars": _round_half_up(eitc_f),
        "cdccDollars": _round_half_up(cdcc_f),
        "saversCreditDollars": _round_half_up(savers_f),
        "educationCreditsNonrefDollars": _round_half_up(nr_aotc_f) + _round_half_up(llc_f),
        "aotcRefundableDollars": _round_half_up(ref_aotc_f),
        "acaPtcDollars": _round_half_up(aca_ptc_f),
        "rawMetadata": {
            "oracleVersion": version,
            "agiRaw": agi_f,
            "line14DeductionsRaw": l14_f,
            "standardDeductionRaw": std_f,
            "qbiDeductionRaw": qbi_f,
            "seniorDeductionRaw": sen_f,
            "taxableIncomeRaw": ti_f,
            "regularTaxBeforeCreditsRaw": reg_f,
            "amtRaw": amt_f,
            "niitRaw": niit_f,
            "additionalMedicareTaxRaw": addmed_f,
            "selfEmploymentTaxRaw": se_f,
            "nonRefundableCtcRaw": nr_ctc_f,
            "refundableCtcRaw": ref_ctc_f,
            "ctcRaw": ctc_f,
            "incomeTaxBeforeRefundableCreditsRaw": inc_pre_ref_f,
            "incomeTaxRaw": inc_tax_f,
            "eitcRaw": eitc_f,
            "taxableSocialSecurityRaw": ss_taxable_f,
            "tipIncomeDeductionRaw": tips_ded_f,
            "overtimeIncomeDeductionRaw": ot_ded_f,
            "autoLoanInterestDeductionRaw": auto_ded_f,
            "educatorExpenseAldRaw": ed_ald_f,
            "studentLoanInterestAldRaw": sli_ald_f,
            "traditionalIraDeductionRaw": trad_ira_ded_f,
            "saversCreditRaw": savers_f,
            "cdccRaw": cdcc_f,
            "nonRefundableAotcRaw": nr_aotc_f,
            "refundableAotcRaw": ref_aotc_f,
            "llcRaw": llc_f,
            "acaPtcRaw": aca_ptc_f,
            "line24UnroundedSumRaw": inc_pre_ref_f + se_f + addmed_f,
        },
    }


_PE_OUTPUT_VARS = (
    "adjusted_gross_income",
    "taxable_income_deductions",
    "standard_deduction",
    "qualified_business_income_deduction",
    "additional_senior_deduction",
    "taxable_income",
    "regular_tax_before_credits",
    "alternative_minimum_tax",
    "net_investment_income_tax",
    "additional_medicare_tax",
    "self_employment_tax",
    "non_refundable_ctc",
    "refundable_ctc",
    "ctc",
    "income_tax_before_refundable_credits",
    "income_tax",
    "eitc",
    "tax_unit_taxable_social_security",
    "tip_income_deduction",
    "overtime_income_deduction",
    "auto_loan_interest_deduction",
    "educator_expense_ald",
    "student_loan_interest_ald",
    "traditional_ira_deduction",
    "savers_credit",
    "cdcc",
    "non_refundable_american_opportunity_credit",
    "refundable_american_opportunity_credit",
    "lifetime_learning_credit",
    "aca_ptc",
)


def _eval_pe_single_case(Simulation: Any, case: dict[str, Any], version: str) -> dict[str, Any]:
    case_id = str(case.get("id", ""))
    tax_year = int(case.get("taxYear", 2025))
    yr = str(tax_year)
    situation = case.get("situation", {})
    try:
        sim = Simulation(situation=situation)
        tu_ids = list(sim.populations["tax_unit"].ids)
        tu_idx = tu_ids.index("tax_unit") if "tax_unit" in tu_ids else 0
        person_ids = list(sim.populations["person"].ids)
        tu_members = set(
            situation.get("tax_units", {}).get("tax_unit", {}).get("members", person_ids)
        )
        tu_person_indices = [idx for idx, pid in enumerate(person_ids) if pid in tu_members]
        return _extract_pe_case_result(
            sim, case_id, tax_year, yr, version, tu_idx, tu_person_indices
        )
    except Exception as exc:
        return {
            "id": case_id,
            "ok": False,
            "taxYear": tax_year,
            "error": f"{type(exc).__name__}: {exc}",
        }


def _handle_policyengine_us(req: dict[str, Any]) -> dict[str, Any]:
    from policyengine_us import Simulation

    version = _pkg_version("policyengine-us")
    cases = req.get("cases", [])
    if not cases:
        return {
            "ok": True,
            "mode": "policyengine_us",
            "version": version,
            "pythonVersion": _python_version(),
            "results": [],
        }

    # Group cases by taxYear and evaluate each year in ONE vectorized multi-tax-unit
    # Simulation (~30x faster than N separate Simulation constructions). Fall back to
    # per-case evaluation on any exception so individual error diagnostics stay isolated.
    results_by_pos: dict[int, dict[str, Any]] = {}
    by_year: dict[int, list[tuple[int, dict[str, Any]]]] = {}
    for pos, case in enumerate(cases):
        ty = int(case.get("taxYear", 2025))
        by_year.setdefault(ty, []).append((pos, case))

    entity_collections = ("tax_units", "spm_units", "households", "marital_units", "families")

    for tax_year, group in by_year.items():
        yr = str(tax_year)
        if len(group) == 1:
            pos, case = group[0]
            results_by_pos[pos] = _eval_pe_single_case(Simulation, case, version)
            continue

        try:
            merged: dict[str, dict[str, Any]] = {"people": {}}
            for coll in entity_collections:
                merged[coll] = {}

            case_meta: list[tuple[int, str, str, set[str]]] = []
            for local_idx, (pos, case) in enumerate(group):
                pfx = f"c{local_idx}_"
                sit = case.get("situation", {})
                for pid, pdata in sit.get("people", {}).items():
                    merged["people"][pfx + pid] = pdata
                for coll in entity_collections:
                    for eid, edata in sit.get(coll, {}).items():
                        ed = dict(edata)
                        ed["members"] = [pfx + m for m in ed.get("members", [])]
                        merged[coll][pfx + eid] = ed

                tu_id = pfx + "tax_unit"
                raw_members = sit.get("tax_units", {}).get("tax_unit", {}).get("members", [])
                prefixed_members = {pfx + m for m in raw_members}
                case_meta.append((pos, str(case.get("id", "")), tu_id, prefixed_members))

            sim = Simulation(situation=merged)
            tu_ids = list(sim.populations["tax_unit"].ids)
            tu_index_map = {tid: idx for idx, tid in enumerate(tu_ids)}
            person_ids = list(sim.populations["person"].ids)
            person_index_map = {pid: idx for idx, pid in enumerate(person_ids)}

            arrays = {v: sim.calculate(v, yr) for v in _PE_OUTPUT_VARS}

            for pos, case_id, tu_id, prefixed_members in case_meta:
                tu_idx = tu_index_map[tu_id]
                tu_person_indices = [
                    person_index_map[pid] for pid in prefixed_members if pid in person_index_map
                ]
                results_by_pos[pos] = _extract_pe_case_result(
                    sim, case_id, tax_year, yr, version, tu_idx, tu_person_indices, arrays=arrays
                )
        except Exception:
            for pos, case in group:
                results_by_pos[pos] = _eval_pe_single_case(Simulation, case, version)

    ordered_results = [results_by_pos[i] for i in range(len(cases))]
    return {
        "ok": True,
        "mode": "policyengine_us",
        "version": version,
        "pythonVersion": _python_version(),
        "results": ordered_results,
    }


def _employee_w2_fica_ty2025(pwages: float, swages: float) -> float:
    """Statutory TY 2025 employee W-2 OASDI (6.2% up to $176,100 per person) + Medicare (1.45%)."""
    oasdi_cap = 176_100.0
    p_fica = 0.062 * min(max(0.0, pwages), oasdi_cap) + 0.0145 * max(0.0, pwages)
    s_fica = 0.062 * min(max(0.0, swages), oasdi_cap) + 0.0145 * max(0.0, swages)
    return p_fica + s_fica


def _handle_policyengine_taxsim(req: dict[str, Any]) -> dict[str, Any]:
    import pandas as pd
    from policyengine_taxsim.runners.taxsim_runner import TaxsimRunner

    version = _pkg_version("policyengine-taxsim")
    taxsim_backend = str(req.get("taxsimBackend", "taxsim"))
    cases = req.get("cases", [])

    if not cases:
        return {
            "ok": True,
            "mode": "policyengine_taxsim",
            "version": version,
            "pythonVersion": _python_version(),
            "results": [],
        }

    rows: list[dict[str, Any]] = []
    case_by_taxsimid: dict[int, dict[str, Any]] = {}
    for idx, case in enumerate(cases, start=1):
        row = dict(case.get("row", {}))
        row["taxsimid"] = idx
        row.setdefault("state", 0)
        row.setdefault("idtl", 2)
        rows.append(row)
        case_by_taxsimid[idx] = {
            "id": str(case.get("id", f"case_{idx}")),
            "taxYear": int(case.get("taxYear", row.get("year", 2025))),
            "row": row,
        }

    df_in = pd.DataFrame(rows)
    if taxsim_backend == "policyengine":
        from policyengine_taxsim.runners import PolicyEngineRunner

        df_out = PolicyEngineRunner(df_in).run()
        stamp = None
    else:
        df_out = TaxsimRunner(df_in).run()
        stamp = _extract_taxsim_build_stamp(df_out.columns)

    results: list[dict[str, Any]] = []
    for _, rec_series in df_out.iterrows():
        rec = rec_series.to_dict()
        tid = int(float(rec.get("taxsimid", 0)))
        meta = case_by_taxsimid.get(tid, {"id": f"case_{tid}", "taxYear": 2025, "row": {}})
        case_id = meta["id"]
        tax_year = meta["taxYear"]
        in_row = meta["row"]

        try:
            def col(name: str) -> float:
                val = rec.get(name, 0.0)
                if val is None or (isinstance(val, float) and val != val):
                    return 0.0
                return float(val)

            agi_f = col("v10")
            std_f = col("v13")
            item_f = col("v17")
            qbi_f = col("qbid")
            ti_f = col("v18")
            # TAXSIM-35 `v28` is regular income tax before credits (including QDCGTW/cap-gains).
            # Fall back to `v19` only if `v28` is absent.
            reg_f = col("v28") if "v28" in rec else col("v19")
            nr_ctc_f = col("v22")
            ref_ctc_f = col("v23") if "v23" in rec else col("actc")
            eitc_f = col("v25")
            amt_f = col("v27")
            niit_f = col("niit")
            addmed_f = col("addmed")
            fiitax_f = col("fiitax")
            tfica_f = col("tfica")
            fica_f = col("fica")

            # TAXSIM-35 omits a dedicated Senior Deduction column, but subtracts it inside `v18`.
            # When `v18 > 0`, `v10 - v18` equals exact Form 1040 Line 14 Total Deductions
            # (std/itemized + QBI + OBBBA Senior Deduction).
            if ti_f > 0.0:
                l14_f = max(0.0, agi_f - ti_f)
            else:
                l14_f = max(std_f, item_f) + qbi_f

            has_se_input = any(
                float(in_row.get(k, 0.0) or 0.0) > 0.0
                for k in ("psemp", "ssemp", "pprofinc", "sprofinc")
            )
            if has_se_input:
                emp_w2_fica = _employee_w2_fica_ty2025(
                    float(in_row.get("pwages", 0.0) or 0.0),
                    float(in_row.get("swages", 0.0) or 0.0),
                )
                se_f = max(0.0, tfica_f - emp_w2_fica - addmed_f)
            else:
                se_f = 0.0

            # In TAXSIM-35, `fiitax` = max(0, v28 + v27 - v22) + niit - v23 (ACTC) - v25 (EITC),
            # excluding Schedule SE tax and Additional Medicare Tax (`addmed`).
            # Form 1040 Line 24 Total Tax = (fiitax + v23 + v25) + seTax + addmed.
            inc_pre_ref_f = fiitax_f + ref_ctc_f + eitc_f
            total_tax_dollars = (
                _round_half_up(inc_pre_ref_f)
                + _round_half_up(se_f)
                + _round_half_up(addmed_f)
            )

            raw_meta: dict[str, Any] = {
                "oracleVersion": version,
                "taxsimBackend": taxsim_backend,
                "v10Raw": agi_f,
                "v11Raw": col("v11"),
                "v12Raw": col("v12"),
                "v13Raw": std_f,
                "v17Raw": item_f,
                "line14DeductionsRaw": l14_f,
                "v18Raw": ti_f,
                "v19Raw": col("v19"),
                "v22Raw": nr_ctc_f,
                "v23Raw": ref_ctc_f,
                "v24Raw": col("v24"),
                "v25Raw": eitc_f,
                "v27Raw": amt_f,
                "v28Raw": reg_f,
                "qbidRaw": qbi_f,
                "niitRaw": niit_f,
                "addmedRaw": addmed_f,
                "fiitaxRaw": fiitax_f,
                "ficaRaw": fica_f,
                "tficaRaw": tfica_f,
                "derivedSeTaxRaw": se_f,
                "incomeTaxBeforeRefundableCreditsRaw": inc_pre_ref_f,
            }
            if stamp is not None:
                raw_meta["taxsimBinaryBuild"] = stamp

            results.append(
                {
                    "id": case_id,
                    "ok": True,
                    "taxYear": tax_year,
                    "agiDollars": _round_half_up(agi_f),
                    "standardDeductionDollars": _round_half_up(l14_f),
                    "taxableIncomeDollars": _round_half_up(ti_f),
                    "regularTaxDollars": _round_half_up(reg_f),
                    "totalTaxDollars": total_tax_dollars,
                    "qbiDeductionDollars": _round_half_up(qbi_f),
                    "amtDollars": _round_half_up(amt_f),
                    "childTaxCreditDollars": _round_half_up(nr_ctc_f),
                    "refundableActcDollars": _round_half_up(ref_ctc_f),
                    "selfEmploymentTaxDollars": _round_half_up(se_f),
                    "additionalMedicareTaxDollars": _round_half_up(addmed_f),
                    "niitDollars": _round_half_up(niit_f),
                    "taxableSocialSecurityDollars": _round_half_up(col("v12")),
                    "eitcDollars": _round_half_up(eitc_f),
                    "cdccDollars": _round_half_up(col("v24")),
                    "rawMetadata": raw_meta,
                }
            )
        except Exception as exc:
            results.append(
                {
                    "id": case_id,
                    "ok": False,
                    "taxYear": tax_year,
                    "error": f"{type(exc).__name__}: {exc}",
                }
            )

    response: dict[str, Any] = {
        "ok": True,
        "mode": "policyengine_taxsim",
        "version": version,
        "pythonVersion": _python_version(),
        "results": results,
    }
    if stamp is not None:
        response["taxsimBinaryBuild"] = stamp
    return response


def main() -> int:
    with contextlib.redirect_stdout(sys.stderr):
        try:
            raw = sys.stdin.read()
            req = json.loads(raw) if raw.strip() else {}
            mode = str(req.get("mode", ""))

            if mode == "probe":
                resp = _handle_probe(req)
            elif mode == "introspect":
                resp = _handle_introspect()
            elif mode == "policyengine_us":
                resp = _handle_policyengine_us(req)
            elif mode == "policyengine_taxsim":
                resp = _handle_policyengine_taxsim(req)
            else:
                resp = {"ok": False, "error": f'Unsupported oracle-runner mode "{mode}"'}
        except Exception as exc:
            resp = {"ok": False, "error": f"{type(exc).__name__}: {exc}"}

    _emit(resp)
    return 0 if resp.get("ok") else 1


if __name__ == "__main__":
    raise SystemExit(main())
