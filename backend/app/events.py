"""Life events -> per-path monthly cash flows (today's purchasing power)."""
from __future__ import annotations

from datetime import date

import numpy as np

from .db import conn


def load(active_only: bool = True) -> list[dict]:
    with conn() as c:
        rows = c.execute("SELECT * FROM life_events" + (" WHERE active" if active_only else "") +
                         " ORDER BY event_date, id").fetchall()
    for r in rows:
        r["amount"] = float(r["amount"])
        r["probability"] = float(r["probability"])
        for k in ("orig_amount", "fx_rate"):
            r[k] = float(r[k]) if r[k] is not None else None
    return rows


def months_from(start: date, d: date) -> int:
    return (d.year - start.year) * 12 + (d.month - start.month)


def cashflows(events: list[dict], *, months: int, paths: int, start_month_offset: int = 0,
              seed: int = 11) -> np.ndarray:
    """Array (paths, months): real cash flow added at the END of each simulated month.

    start_month_offset = months between today and the start of the simulation
    (the withdrawal calculator starts in the future). Events before the start are ignored -
    their effect is part of the starting capital."""
    cf = np.zeros((paths, months))
    if not events:
        return cf
    rng = np.random.default_rng(seed)
    today = date.today()
    for e in events:
        m0 = months_from(today, e["event_date"]) - start_month_offset
        span = range(m0, m0 + max(int(e["duration_months"]), 1)) if e["monthly"] else range(m0, m0 + 1)
        idx = [m for m in span if 0 <= m < months]
        if not idx:
            continue
        p = min(max(e["probability"], 0.0), 1.0)
        occurs = rng.random(paths) < p if p < 1 else np.ones(paths, dtype=bool)
        cf[np.ix_(occurs, idx)] += e["amount"]
    return cf


def summary(events: list[dict]) -> list[dict]:
    """Expected total per event (amount x months x probability) for display."""
    out = []
    for e in events:
        n = max(int(e["duration_months"]), 1) if e["monthly"] else 1
        out.append({**e, "expected_total": e["amount"] * n * e["probability"], "total": e["amount"] * n})
    return out
