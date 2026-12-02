"""Withdrawal calculator ("what if I go FIRE and live off the portfolio?").

Withdrawals are taken proportionally from all asset classes, so they don't change
the mix: the portfolio return of a path is independent of how much is withdrawn.
The return paths are therefore simulated once (yearly rebalanced, correlated,
fat-tailed) and then re-used for many consumption levels at once.

All amounts are in today's purchasing power; consumption is net (after tax) per month.

Strategies:
  fixed       constant real consumption (classic "4 % rule" style)
  percent     each year withdraw a fixed % of the current portfolio (never runs out, spending varies)
  guardrails  start like 'fixed'; if the current withdrawal rate drifts above 120 % of the
              initial rate, cut spending by 10 %; below 80 %, raise it by 10 %
              (simplified Guyton-Klinger), optionally never below the fixed costs
"""
from __future__ import annotations

import numpy as np

PCT = [10, 25, 50, 75, 90]


def simulate(pf: dict, *, weights: np.ndarray, start_age: float, start_value: float, consumption: float,
             strategy: str, pension_real: np.ndarray, growth: np.ndarray, inflation: float,
             tax: float, floor: float | None = None, cashflows: np.ndarray | None = None) -> dict:
    """pension_real: retirement income (paths, months + 1) from start_age on (today's money), see pension.py.
    growth: nominal monthly gross portfolio returns (paths, months), see montecarlo.mix_growth."""
    paths, months = growth.shape
    g = growth / (1 + inflation) ** (1 / 12)   # real gross returns
    cf = cashflows if cashflows is not None else np.zeros((paths, months))

    def pension(t):
        return pension_real[:, min(t, pension_real.shape[1] - 1)]

    # ---- success curve for constant real spending, many levels at once
    c_max = max(consumption * 2.5, start_value * 0.08 / 12 * tax + float(np.percentile(pension_real.max(axis=1), 90)), 1000.0)
    levels = np.linspace(0, c_max, 61)[1:]
    v = np.full((len(levels), paths), float(start_value))
    alive = np.ones_like(v, dtype=bool)
    for t in range(months):
        v = v * g[None, :, t] - np.maximum(levels[:, None] - pension(t)[None, :], 0) / tax + cf[None, :, t]
        dead = v <= 0
        alive &= ~dead
        v[dead] = 0
    succ = alive.mean(axis=1)
    curve = [{"consumption": round(float(c), 0), "success": float(s)} for c, s in zip(levels, succ)]

    def safe(target):
        ok = levels[succ >= target]
        if not len(ok):
            return 0.0
        # interpolate between the last passing and the first failing level
        i = int(np.searchsorted(levels, ok.max()))
        if i + 1 < len(levels) and succ[i] > succ[i + 1]:
            return float(levels[i] + (succ[i] - target) / (succ[i] - succ[i + 1]) * (levels[i + 1] - levels[i]))
        return float(ok.max())

    # ---- chosen strategy in detail
    v = np.full(paths, float(start_value))
    alive = np.ones(paths, dtype=bool)
    c = np.full(paths, float(consumption))
    init_rate = max(consumption - float(np.median(pension(0))), 0) * 12 / tax / start_value if start_value > 0 else 0.0
    pct_rate = consumption * 12 / tax / start_value if start_value > 0 else 0.0
    annual_gross = np.zeros(paths)
    depleted_at = np.full(paths, np.nan)
    year_cons = np.zeros(paths)
    rows = []

    def record(t, cons_month):
        real = np.where(alive, v, 0)
        b = np.percentile(real, PCT)
        cb = np.percentile(cons_month, PCT)
        rows.append({"age": round(start_age + t / 12, 2),
                     **{f"p{p}": round(float(b[i]), 0) for i, p in enumerate(PCT)},
                     **{f"c{p}": round(float(cb[i]), 0) for i, p in enumerate(PCT)},
                     "p_alive": float(alive.mean())})

    record(0, np.full(paths, float(consumption)))
    for t in range(months):
        if t % 12 == 0:
            if strategy == "percent":
                annual_gross = np.where(alive, v * pct_rate, 0)
            elif strategy == "guardrails" and t > 0:
                rate_now = np.maximum(c - pension(t), 0) * 12 / tax / np.maximum(v, 1)
                c = np.where(rate_now > init_rate * 1.2, c * 0.9, np.where(rate_now < init_rate * 0.8, c * 1.1, c))
                if floor:
                    c = np.maximum(c, floor)
        if strategy == "percent":
            gross = annual_gross / 12
            cons = gross * tax + pension(t)
        else:
            gross = np.maximum(c - pension(t), 0) / tax
            cons = c.copy()
        v = v * g[:, t] - gross + cf[:, t]
        dead = (v <= 0) & alive
        depleted_at[dead] = start_age + (t + 1) / 12
        alive &= ~dead
        v[~alive] = 0
        cons = np.where(alive | dead, cons, pension(t))    # after ruin only the pension is left
        year_cons += cons
        if (t + 1) % 12 == 0:
            record(t + 1, year_cons / 12)
            year_cons[:] = 0

    failed = depleted_at[~np.isnan(depleted_at)]
    return {
        "success_rate": float(alive.mean()),
        "rows": rows, "curve": curve,
        "safe": {"p90": safe(0.90), "p95": safe(0.95), "p99": safe(0.99)},
        "initial_rate": init_rate,
        "four_percent": start_value * 0.04 / 12 * tax,
        "depletion_age": ({"p10": float(np.percentile(failed, 10)), "p50": float(np.percentile(failed, 50))}
                          if len(failed) else None),
        "median_consumption": float(np.median([r["c50"] for r in rows[1:]])) if len(rows) > 1 else consumption,
        "worst_consumption_p10": float(min(r["c10"] for r in rows[1:])) if len(rows) > 1 else consumption,
        "end_wealth": {k: rows[-1][k] for k in ("p10", "p50", "p90")},
        "months": months, "paths": paths, "start_age": start_age, "start_value": start_value,
    }
