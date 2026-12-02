"""Retirement income: statutory pension, bAV and Altersvorsorgedepot (today's purchasing power).

Statutory pension (gesetzliche Rente) - deterministic
    points at FIRE = current points + points per year x years worked until FIRE
    (no more points after FIRE). Paid from the statutory retirement age at
    `pension_point_value` EUR per point; the point value keeps pace with inflation.

Company pension (bAV) - stochastic, per simulation path
    Can't be paid out as a lump sum, so it is NOT part of the simulated portfolio.
    Invested in a fund mix (`bav_equity_share` equity, rest bonds - modelled with the
    equity and the low-risk class of the portfolio statistics, same market shocks as
    the portfolio) minus `bav_costs` p.a. The monthly bAV contribution from the budget
    plan (saving lines named "bAV") is paid in until FIRE. Payout starts at
    max(bav_min_age, FIRE age) as a pension of `bav_rate_per_10k` EUR per 10,000 EUR
    capital, then rises by `bav_indexation` p.a. nominal.

Altersvorsorgedepot (AVD, from 2027) - stochastic, one per person
    Monthly contribution per person until FIRE (contributions rise with inflation,
    capped at 6,840 EUR p.a.). Grundzulage: 50 % on the first 360 EUR, 25 % on
    contributions up to 1,800 EUR p.a. (max. 540 EUR, fixed nominal). Invested at
    `avd_equity_share` equity minus `avd_costs`. Locked until `avd_payout_age`, then a
    payout plan (Auszahlplan) until `avd_payout_until`: each month the remaining capital
    divided by the remaining months, the rest stays invested. Payouts are taxed
    (nachgelagert) at `avd_tax`. The tax refund from the Günstigerprüfung is not modelled.

Statutory and bAV pensions are counted net; tax / health insurance on them are not deducted.
"""
from __future__ import annotations

from datetime import date

import numpy as np

from .montecarlo import fund_weights, mix_growth

DEFAULTS = {
    "pension_points": (0.0, "Rentenpunkte heute"),
    "pension_points_per_year": (2.0, "Rentenpunkte pro Arbeitsjahr"),
    "pension_point_value": (40.0, "Rentenwert € pro Punkt und Monat"),
    "bav_rate_per_10k": (40.0, "bAV-Rente € pro 10.000 € Kapital"),
    "bav_min_age": (60, "bAV frühestens ab Alter"),
    "bav_equity_share": (0.9, "bAV Aktienanteil"),
    "bav_costs": (0.015, "bAV Kosten p.a. (Fonds + Vertrag)"),
    "bav_indexation": (0.01, "Anpassung bAV-Rente p.a. (nominal)"),
    "avd_monthly_me": (0.0, "Altersvorsorgedepot: Beitrag ich / Monat"),
    "avd_monthly_spouse": (0.0, "Altersvorsorgedepot: Beitrag Partnerin / Monat"),
    "spouse_birth_year": (None, "Geburtsjahr Partnerin"),
    "avd_start_year": (2027, "Altersvorsorgedepot: erste Einzahlung (Jahr)"),
    "avd_equity_share": (1.0, "Altersvorsorgedepot Aktienanteil"),
    "avd_costs": (0.004, "Altersvorsorgedepot Kosten p.a."),
    "avd_payout_age": (65, "Altersvorsorgedepot Auszahlung ab Alter"),
    "avd_payout_until": (85, "Altersvorsorgedepot Auszahlplan bis Alter"),
    "avd_tax": (0.2, "Steuer auf Auszahlungen Altersvorsorgedepot"),
}
AVD_MAX_YEAR = 6840.0
PCT = (10, 50, 90)


def bav_monthly_contribution(plan_eval: dict) -> float:
    return sum(ln["monthly_amount"] for ln in plan_eval["lines"]
               if ln["active"] and ln["kind"] == "saving" and "bav" in ln["name"].lower())


def grundzulage(year_contribution: np.ndarray | float):
    c = np.asarray(year_contribution, dtype=float)
    return 0.5 * np.minimum(c, 360) + 0.25 * np.clip(c - 360, 0, 1440)


def _setting(settings: dict, k: str):
    v = settings.get(k)
    return DEFAULTS[k][0] if v is None else v


def avd_persons(settings: dict, avd_assets: list[dict], birth_year: int) -> list[dict]:
    """Two persons; current AVD capital from the assets of category "avd" - a name containing
    "partner" / "frau" / "ehe" belongs to the spouse, everything else to me."""
    spouse_by = settings.get("spouse_birth_year") or birth_year
    cap = {"me": 0.0, "spouse": 0.0}
    for a in avd_assets:
        name = (a["name"] or "").lower()
        cap["spouse" if any(w in name for w in ("partner", "frau", "ehe")) else "me"] += a["value"]
    return [
        {"key": "me", "label": "Ich", "birth_year": birth_year, "capital": cap["me"],
         "monthly": float(_setting(settings, "avd_monthly_me"))},
        {"key": "spouse", "label": "Partnerin", "birth_year": int(spouse_by), "capital": cap["spouse"],
         "monthly": float(_setting(settings, "avd_monthly_spouse"))},
    ]


def avd_monthly_total(settings: dict) -> float:
    """Household AVD contributions per month, taken from the portfolio savings (the few months
    before the first payment are ignored - the projection uses one constant saving rate)."""
    return float(_setting(settings, "avd_monthly_me")) + float(_setting(settings, "avd_monthly_spouse"))


def _pct(x: np.ndarray | None):
    if x is None:
        return None
    return {f"p{p}": float(np.percentile(x, p)) for p in PCT}


def schedule(settings: dict, *, keys: list[str], logret: np.ndarray, age_now: float, stop_age: float,
             sim_start_age: float, months: int, bav_value: float, bav_contribution: float,
             persons: list[dict], inflation: float, today: date | None = None) -> tuple[np.ndarray, dict]:
    """Retirement income per path and month of a simulation starting at `sim_start_age`.

    logret: shared class shocks (>= start offset + months + 1 months, from today).
    Returns (array (paths, months + 1) in today's money, info)."""
    today = today or date.today()
    g = lambda k: float(_setting(settings, k))  # noqa: E731
    ret_age = float(settings.get("retirement_age", 67))
    start_off = int(round((sim_start_age - age_now) * 12))
    total = start_off + months + 1
    paths = logret.shape[1]
    assert logret.shape[0] >= total, "logret too short"
    infl = (1 + inflation) ** (np.arange(total) / 12)          # price index per month from today
    ages = age_now + np.arange(total) / 12
    stop_m = int(round((stop_age - age_now) * 12))

    # ---- statutory
    worked = max(min(stop_age, ret_age) - age_now, 0.0)
    points = g("pension_points") + g("pension_points_per_year") * worked
    statutory = points * g("pension_point_value")
    income = np.zeros((paths, total))
    income[:, ages >= ret_age] += statutory

    # ---- bAV
    bav_start = max(g("bav_min_age"), stop_age)
    gb = mix_growth(logret[:total], fund_weights(keys, g("bav_equity_share"))) * (1 - g("bav_costs")) ** (1 / 12)
    idx_m = (1 + g("bav_indexation")) ** (1 / 12)
    cap = np.full(paths, float(bav_value))
    bav_nom = None
    bav_cap_real = None
    for m in range(total):
        if ages[m] < bav_start:
            cap = cap * gb[:, m]
            if m < stop_m:
                cap = cap + bav_contribution * infl[m]     # contributions rise with wages ~ inflation
            continue
        if bav_nom is None:
            bav_nom = cap * g("bav_rate_per_10k") / 10000
            bav_cap_real = cap / infl[m]
        else:
            bav_nom = bav_nom * idx_m
        income[:, m] += bav_nom / infl[m]
    bav_monthly_real = bav_cap_real * g("bav_rate_per_10k") / 10000 if bav_cap_real is not None else None

    # ---- Altersvorsorgedepot per person
    ga = mix_growth(logret[:total], fund_weights(keys, g("avd_equity_share"))) * (1 - g("avd_costs")) ** (1 / 12)
    first = max(0, (int(g("avd_start_year")) - today.year) * 12 - (today.month - 1))
    pay_age, until = g("avd_payout_age"), max(g("avd_payout_until"), g("avd_payout_age") + 1)
    tax = g("avd_tax")
    avd_info = []
    for p in persons:
        age_p = (today.year - p["birth_year"] + today.timetuple().tm_yday / 365.0) + np.arange(total) / 12
        cap = np.full(paths, float(p["capital"]))
        paid_in = zul_total = 0.0
        cap_at_payout = first_payout = None
        for m in range(total):
            a = age_p[m]
            if a >= until:
                break
            cap = cap * ga[:, m]
            if a < pay_age:
                if first <= m < stop_m and p["monthly"] > 0:
                    nom = min(p["monthly"] * infl[m], AVD_MAX_YEAR / 12)
                    z = float(grundzulage(nom * 12)) / 12
                    cap = cap + nom + z
                    paid_in += nom / infl[m]
                    zul_total += z / infl[m]
                continue
            if cap_at_payout is None:
                cap_at_payout = cap / infl[m]
            remaining = max(int(round((until - a) * 12)), 1)
            out = cap / remaining
            cap = cap - out
            net_real = out * (1 - tax) / infl[m]
            if first_payout is None:
                first_payout = net_real
            income[:, m] += net_real
        y_contrib = min(p["monthly"] * 12, AVD_MAX_YEAR)
        avd_info.append({
            "key": p["key"], "label": p["label"], "birth_year": p["birth_year"], "monthly": p["monthly"],
            "capital_now": p["capital"], "zulage_year": float(grundzulage(y_contrib)),
            "paid_in": paid_in, "zulage_total": zul_total,
            "payout_age": pay_age, "payout_until": until,
            "payout_year": int(p["birth_year"] + pay_age), "payout_until_year": int(p["birth_year"] + until),
            "capital_at_payout": _pct(cap_at_payout), "monthly_net": _pct(first_payout),
        })

    info = {
        "points_now": g("pension_points"), "points_at_fire": points, "points_per_year": g("pension_points_per_year"),
        "point_value": g("pension_point_value"), "statutory_monthly": statutory, "statutory_age": ret_age,
        "bav_start_age": bav_start, "bav_capital_now": bav_value, "bav_contribution": bav_contribution,
        "bav_equity_share": g("bav_equity_share"), "bav_costs": g("bav_costs"),
        "bav_capital": _pct(bav_cap_real), "bav_monthly": _pct(bav_monthly_real),
        # medians, kept for the chart markers
        "bav_capital_at_payout": float(np.median(bav_cap_real)) if bav_cap_real is not None else None,
        "bav_monthly_at_payout": float(np.median(bav_monthly_real)) if bav_monthly_real is not None else None,
        "avd": avd_info, "avd_equity_share": g("avd_equity_share"), "avd_costs": g("avd_costs"),
        "avd_tax": tax, "avd_start_year": int(g("avd_start_year")),
    }
    return income[:, start_off:start_off + months + 1], info
