"""Budget plan with scenarios.

A scenario stores only its own plan_values; anything it does not override is
inherited from its parent scenario. Like observations, plan_values are
append-only and bitemporal (valid_date + recorded_at).
"""
from __future__ import annotations

from datetime import date, datetime

from .db import conn

KINDS = ["income", "fixed", "variable", "reserve", "saving"]
KIND_LABELS = {
    "income": "Einnahmen",
    "fixed": "Fixe Ausgaben",
    "variable": "Variable Ausgaben",
    "reserve": "Rückstellungen",
    "saving": "Sparen & Investieren",
}


class Plan:
    def __init__(self, known_at: datetime | None = None):
        self.known_at = known_at
        with conn() as c:
            self.scenarios = {r["id"]: r for r in c.execute("SELECT * FROM scenarios ORDER BY id")}
            self.lines = {r["id"]: r for r in c.execute("SELECT * FROM plan_lines ORDER BY sort_order, id")}
            rows = c.execute(
                """SELECT DISTINCT ON (scenario_id, line_id, valid_date)
                          scenario_id, line_id, valid_date, monthly_amount, active, note, recorded_at,
                          orig_amount, orig_currency, fx_rate
                   FROM plan_values
                   WHERE (%(ka)s::timestamptz IS NULL OR recorded_at <= %(ka)s)
                   ORDER BY scenario_id, line_id, valid_date, recorded_at DESC, id DESC""",
                {"ka": known_at},
            ).fetchall()
        # (scenario, line) -> list of rows sorted by valid_date
        self.values: dict[tuple[int, int], list[dict]] = {}
        for r in rows:
            self.values.setdefault((r["scenario_id"], r["line_id"]), []).append(r)

    def base_id(self) -> int | None:
        for s in self.scenarios.values():
            if s["is_base"]:
                return s["id"]
        return next(iter(self.scenarios), None)

    def chain(self, scenario_id: int) -> list[int]:
        out, sid = [], scenario_id
        while sid is not None and sid not in out:
            out.append(sid)
            sid = self.scenarios[sid]["parent_id"]
        return out

    def own_value(self, scenario_id: int, line_id: int, d: date):
        vs = self.values.get((scenario_id, line_id))
        if not vs:
            return None
        idx = None
        for i, r in enumerate(vs):
            if r["valid_date"] <= d:
                idx = i
            else:
                break
        if idx is None:
            return None
        best = dict(vs[idx])
        # "since" = first date of the current unchanged run (re-imports repeat equal values)
        j = idx
        while j > 0 and vs[j - 1]["monthly_amount"] == best["monthly_amount"] and vs[j - 1]["active"] == best["active"]:
            j -= 1
        best["since"] = vs[j]["valid_date"]
        return best

    def evaluate(self, scenario_id: int, d: date) -> dict:
        chain = self.chain(scenario_id)
        lines = []
        for lid, line in self.lines.items():
            src, val = None, None
            for sid in chain:
                v = self.own_value(sid, lid, d)
                if v is not None:
                    src, val = sid, v
                    break
            if val is None:
                continue
            lines.append({
                "line_id": lid, "name": line["name"], "kind": line["kind"],
                "monthly_amount": float(val["monthly_amount"]), "active": val["active"],
                "note": val["note"], "since": val["since"],
                "orig_amount": float(val["orig_amount"]) if val["orig_amount"] is not None else None,
                "orig_currency": val["orig_currency"],
                "fx_rate": float(val["fx_rate"]) if val["fx_rate"] is not None else None,
                "source_scenario_id": src, "inherited": src != scenario_id,
            })
        totals = {k: 0.0 for k in KINDS}
        for ln in lines:
            if ln["active"]:
                totals[ln["kind"]] += ln["monthly_amount"]
        income = totals["income"]
        consumption = totals["fixed"] + totals["variable"]
        free = income - consumption - totals["reserve"] - totals["saving"]
        return {
            "scenario_id": scenario_id, "date": d, "lines": lines, "totals": totals,
            "income": income, "consumption": consumption, "saving": totals["saving"],
            "free_cashflow": free,
            "savings_rate": (totals["saving"] / income) if income else None,
            "savings_rate_incl_free": ((totals["saving"] + max(free, 0)) / income) if income else None,
        }

    def change_dates(self, scenario_id: int) -> list[date]:
        chain = set(self.chain(scenario_id))
        ds = {r["valid_date"] for (sid, _), rows in self.values.items() if sid in chain for r in rows}
        return sorted(ds)
