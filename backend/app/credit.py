"""Max safe loan against the Scalable Capital depot (Scalable Credit, Wertpapierkredit).

Credit line = sum over the positions held at Scalable of market value x lending value
(Beleihungswert). A loan is "safe" when the credit line still covers it after a stress
move of the collateral over the time you need to react to a margin call:

    stress loss  = z(confidence) x sqrt(days / 252) x stress factor x spread
    spread       = 1-sigma annual change of the lending amounts (correlated)
    max loan     = credit line x (1 - lending-value cut) - stress loss
    safe loan    = max loan x (1 - safety buffer), capped at personal cap x collateral value

Volatility and correlation come from the instrument's own monthly total returns
(same data as the Monte Carlo), otherwise from a prior per position type.
Lending values are Scalable's to set - copy them from the credit-line view in the app.
"""
from __future__ import annotations

import math
from datetime import date, timedelta
from statistics import NormalDist

import numpy as np

from .db import conn
from .ledger import Ledger

INSTITUTION = "scalable"
TRADING_DAYS = 252
MIN_MONTHS = 36

# type: (label, default lending value, prior volatility p.a., Monte Carlo class for the expected return)
TYPES: dict[str, tuple[str, float, float, str]] = {
    "equity_etf": ("Aktien-ETF", 0.70, 0.16, "equity"),
    "money_market": ("Geldmarkt", 0.75, 0.005, "cash"),
    "bond_etf": ("Anleihen-ETF", 0.70, 0.06, "cash"),
    "stock": ("Einzelaktie", 0.50, 0.25, "stocks"),
    "cash": ("Guthaben", 0.0, 0.0, "cash"),
    "other": ("Sonstiges", 0.0, 0.20, "equity"),
}

DEFAULTS = {
    "confidence": 0.99,
    "reaction_days": 20,
    "stress_factor": 2.0,
    "rho": 0.85,
    "stress_cut": 0.10,
    "buffer": 0.20,
    "ref_vol": 0.16,
    "rate": 0.0324,
    "fx_haircut": 0.10,
    "personal_cap": 0.30,
    "planned_loan": None,      # None = the loan currently drawn
    "positions": {},           # asset_id -> {type, lending_value, vol, fx, include}
}
CRASHES = [0.15, 0.25, 0.35, 0.50]


def params(settings: dict) -> dict:
    p = {**DEFAULTS, **{k: v for k, v in (settings.get("credit") or {}).items() if v is not None}}
    p["positions"] = p.get("positions") or {}
    return p


def guess_type(h: dict) -> str:
    name = h["name"].lower()
    if "money market" in name or "geldmarkt" in name or "overnight" in name:
        return "money_market"
    cat = h["category"]
    if cat == "fund":
        return "bond_etf" if ("bond" in name or "anleihe" in name or "treasury" in name) else "equity_etf"
    if cat == "stock":
        return "stock"
    if cat == "bond":
        return "bond_etf"
    if cat == "cash":
        return "cash"
    return "other"


def z_value(confidence: float) -> float:
    return NormalDist().inv_cdf(min(max(confidence, 0.5), 0.99999))


def _monthly_returns(iids: list[int]) -> dict[int, dict[date, float]]:
    if not iids:
        return {}
    with conn() as c:
        rows = c.execute("SELECT instrument_id, month, ret FROM monthly_returns WHERE instrument_id = ANY(%s)",
                         (iids,)).fetchall()
    out: dict[int, dict[date, float]] = {}
    for r in rows:
        out.setdefault(r["instrument_id"], {})[r["month"]] = float(r["ret"])
    return out


def _is_collateral(h: dict) -> bool:
    return (h["institution"] or "").strip().lower().startswith(INSTITUTION) and h["category"] != "liability"


def _is_loan(h: dict) -> bool:
    return (h["institution"] or "").strip().lower().startswith(INSTITUTION) and h["category"] == "liability"


def positions(lg: Ledger, d: date, p: dict) -> tuple[list[dict], float]:
    """Collateral positions at Scalable on day d (with effective parameters) and the loan drawn."""
    hs = lg.holdings(d)
    drawn = -sum(h["value"] for h in hs if _is_loan(h))
    coll = [h for h in hs if _is_collateral(h) and h["value"] > 0]
    rets = _monthly_returns([h["instrument_id"] for h in coll if h["instrument_id"]])
    out = []
    for h in coll:
        cfg = p["positions"].get(str(h["asset_id"])) or {}
        t = cfg.get("type") or guess_type(h)
        if t not in TYPES:
            t = "other"
        label, lv_def, vol_prior, mc_class = TYPES[t]
        r = rets.get(h["instrument_id"]) or {}
        hist_vol = float(np.std(list(r.values()), ddof=1) * math.sqrt(12)) if len(r) >= MIN_MONTHS else None
        vol = cfg.get("vol")
        vol_src = "eigen" if vol is not None else ("historisch" if hist_vol is not None else "Annahme")
        if vol is None:
            vol = hist_vol if hist_vol is not None else vol_prior
        lv = cfg.get("lending_value")
        lv = float(lv if lv is not None else lv_def)
        fx = bool(cfg.get("fx", False))
        include = bool(cfg.get("include", True))
        lv_eff = max(0.0, lv - (p["fx_haircut"] if fx else 0.0)) if include else 0.0
        out.append({
            "asset_id": h["asset_id"], "name": h["name"], "category": h["category"],
            "instrument_id": h["instrument_id"], "symbol": h["symbol"], "value": h["value"],
            "type": t, "type_label": label, "mc_class": mc_class, "include": include,
            "lending_value": lv, "lending_value_default": lv_def, "fx": fx, "lending_value_eff": lv_eff,
            "vol": float(vol), "vol_source": vol_src, "hist_vol": hist_vol, "hist_months": len(r),
            "lending_amount": h["value"] * lv_eff,
        })
    out.sort(key=lambda x: -x["value"])
    return out, drawn


def correlation(pos: list[dict], rho: float) -> np.ndarray:
    """Pairwise correlation from overlapping monthly returns (>= 24 months), else the default rho."""
    n = len(pos)
    corr = np.full((n, n), rho)
    np.fill_diagonal(corr, 1.0)
    rets = _monthly_returns([q["instrument_id"] for q in pos if q["instrument_id"]])
    for a in range(n):
        for b in range(a + 1, n):
            ra, rb = rets.get(pos[a]["instrument_id"]), rets.get(pos[b]["instrument_id"])
            if not ra or not rb or pos[a]["instrument_id"] == pos[b]["instrument_id"]:
                if ra and pos[a]["instrument_id"] == pos[b]["instrument_id"]:
                    corr[a, b] = corr[b, a] = 1.0
                continue
            common = sorted(set(ra) & set(rb))
            if len(common) >= 24:
                c = float(np.corrcoef([ra[m] for m in common], [rb[m] for m in common])[0, 1])
                corr[a, b] = corr[b, a] = c
    return corr


def evaluate(pos: list[dict], p: dict, *, corr: np.ndarray | None = None, confidence=None, days=None,
             stress=None, rho=None) -> dict:
    """The core formula. Overrides are used by the sensitivity tables."""
    confidence = p["confidence"] if confidence is None else confidence
    days = p["reaction_days"] if days is None else days
    stress = p["stress_factor"] if stress is None else stress
    la = np.array([q["lending_amount"] for q in pos]) if pos else np.zeros(0)
    sd = la * np.array([q["vol"] for q in pos]) if pos else np.zeros(0)     # 1-sigma annual per position
    value = sum(q["value"] for q in pos)
    line = float(la.sum())
    line_cut = line * (1 - p["stress_cut"])
    if rho is not None or corr is None:
        r = p["rho"] if rho is None else rho
        spread_real = math.sqrt(max((1 - r) * float((sd ** 2).sum()) + r * float(sd.sum()) ** 2, 0))
    else:
        spread_real = math.sqrt(max(float(sd @ corr @ sd), 0))
    spread_cons = float(sd.sum())
    k = z_value(confidence) * math.sqrt(days / TRADING_DAYS) * stress
    cap = p["personal_cap"] * value

    def side(spread):
        loss = k * spread
        max_loan = max(0.0, line_cut - loss)
        safe = max_loan * (1 - p["buffer"])
        return {"spread": spread, "stress_loss": loss, "max_loan": max_loan, "safe_loan": safe,
                "max_safe_loan": min(safe, cap)}

    return {"value": value, "credit_line": line, "credit_line_cut": line_cut, "personal_cap": cap,
            "z": z_value(confidence), "realistic": side(spread_real), "conservative": side(spread_cons)}


def status(loan: float, res: dict) -> dict:
    r = res["realistic"]
    if loan <= 0:
        return {"key": "none", "label": "Kein Kredit", "text": "Es ist kein Kredit gezogen bzw. geplant."}
    if loan <= r["max_safe_loan"] + 0.005:
        return {"key": "ok", "label": "OK", "text": "Innerhalb des sicheren Rahmens inkl. Puffer und persönlicher Grenze."}
    if loan <= r["max_loan"] + 0.005:
        return {"key": "caution", "label": "Vorsicht",
                "text": "Übersteht den Stresstest, aber ohne Sicherheitspuffer bzw. über deiner persönlichen Grenze."}
    if loan <= res["credit_line_cut"] + 0.005:
        return {"key": "danger", "label": "Gefahr",
                "text": "Innerhalb der Kreditlinie, aber ein Stress-Rückgang würde einen Margin Call auslösen."}
    return {"key": "exceeded", "label": "Überschritten", "text": "Über der (gekürzten) Kreditlinie."}


def crash_tests(pos: list[dict], p: dict, loan: float) -> list[dict]:
    out = []
    ref = p["ref_vol"] or 0.16
    for drop in CRASHES:
        line = 0.0
        shocks = []
        for q in pos:
            shock = min(1.0, drop * q["vol"] / ref)
            shocks.append({"asset_id": q["asset_id"], "shock": shock})
            line += q["lending_amount"] * (1 - shock) * (1 - p["stress_cut"])
        out.append({"label": f"Aktien −{round(drop * 100)} %", "drop": drop, "credit_line": line,
                    "value": sum(q["value"] * (1 - s["shock"]) for q, s in zip(pos, shocks)),
                    "shocks": shocks, "headroom": line - loan, "margin_call": line < loan,
                    "max_loan": line})
    hist = historical_crash(pos, p, loan)
    if hist:
        out.append(hist)
    return out


def historical_crash(pos: list[dict], p: dict, loan: float) -> dict | None:
    """Worst peak-to-trough fall of today's collateral mix in its own monthly history (no rebalancing)."""
    rets = _monthly_returns([q["instrument_id"] for q in pos if q["instrument_id"]])
    months = sorted({m for q in pos for m in rets.get(q["instrument_id"], {})})
    if len(months) < 12:
        return None
    # value path per position: missing history counts as 0 % return (only money market / cash here)
    paths = np.ones((len(months) + 1, len(pos)))
    for j, q in enumerate(pos):
        r = rets.get(q["instrument_id"], {})
        for i, m in enumerate(months):
            paths[i + 1, j] = paths[i, j] * (1 + r.get(m, 0.0))
    la = np.array([q["lending_amount"] for q in pos])
    line = paths @ la
    best = (0.0, 0, 0)
    peak = 0
    for i in range(1, len(line)):
        if line[i] > line[peak]:
            peak = i
        dd = 1 - line[i] / line[peak]
        if dd > best[0]:
            best = (dd, peak, i)
    dd, a, b = best
    if dd <= 0:
        return None
    shocks = [{"asset_id": q["asset_id"], "shock": float(max(0.0, 1 - paths[b, j] / paths[a, j]))} for j, q in enumerate(pos)]
    line_after = sum(q["lending_amount"] * (1 - s["shock"]) * (1 - p["stress_cut"]) for q, s in zip(pos, shocks))
    # paths[i] is the value at the end of months[i-1]: the fall runs from months[a] to months[b-1]
    start, end = months[a], months[b - 1]
    return {"label": "Historisch schlimmster Rückgang", "historical": True, "drop": dd,
            "from": start, "to": end, "credit_line": line_after,
            "value": sum(q["value"] * (1 - s["shock"]) for q, s in zip(pos, shocks)),
            "shocks": shocks, "headroom": line_after - loan, "margin_call": line_after < loan,
            "max_loan": line_after}


def sensitivity(pos: list[dict], p: dict, corr: np.ndarray) -> dict:
    confs = [0.95, 0.975, 0.99, 0.995]
    days = [5, 10, 20, 40]
    rhos = [0.5, 0.7, 0.85, 1.0]
    stresses = [1.0, 1.5, 2.0, 3.0]
    return {
        "confidence_days": {"rows": confs, "cols": days, "values": [
            [evaluate(pos, p, corr=corr, confidence=c, days=d)["realistic"]["safe_loan"] for d in days] for c in confs]},
        "rho_stress": {"rows": rhos, "cols": stresses, "values": [
            [evaluate(pos, p, rho=r, stress=s)["realistic"]["safe_loan"] for s in stresses] for r in rhos]},
    }


def history(lg: Ledger, p: dict, pos_now: list[dict], until: date) -> list[dict]:
    """Weekly credit line, safe loan and drawn loan since the first Scalable position.
    Lending values and volatilities are today's - only quantities and prices change."""
    firsts = [s.obs_dates[0] for s in lg.assets.values()
              if s.obs_dates and (s.asset["institution"] or "").strip().lower().startswith(INSTITUTION)]
    if not firsts:
        return []
    days, d = [], min(firsts)
    while d < until:
        days.append(d)
        d += timedelta(days=7)
    days.append(until)
    cfg_by_asset = {q["asset_id"]: q for q in pos_now}
    out = []
    for d in days:
        pos, drawn = positions(lg, d, p)
        for q in pos:            # keep today's volatility estimates for consistency
            if q["asset_id"] in cfg_by_asset:
                q["vol"] = cfg_by_asset[q["asset_id"]]["vol"]
        res = evaluate(pos, p)
        out.append({"date": d, "value": round(res["value"], 2), "credit_line": round(res["credit_line"], 2),
                    "max_safe_loan": round(res["realistic"]["max_safe_loan"], 2), "drawn": round(drawn, 2)})
    return out


def calculate(settings: dict, *, on: date, known_at=None, planned_loan: float | None = None,
              with_history: bool = True, expected_returns: dict[str, float] | None = None) -> dict:
    p = params(settings)
    lg = Ledger(known_at)
    pos, drawn = positions(lg, on, p)
    corr = correlation(pos, p["rho"])
    res = evaluate(pos, p, corr=corr)
    loan = planned_loan if planned_loan is not None else (p["planned_loan"] if p["planned_loan"] is not None else drawn)
    loan = max(float(loan or 0), 0.0)
    tax = float(settings.get("tax_factor", 0.8145))
    exp_ret = None
    if expected_returns and res["value"] > 0:
        exp_ret = sum(q["value"] * expected_returns.get(q["mc_class"], 0.0) for q in pos) / res["value"]
    equity_ret = expected_returns.get("equity") if expected_returns else None
    return {
        "date": on, "params": {k: v for k, v in p.items() if k != "positions"}, "types": {
            k: {"label": v[0], "lending_value": v[1], "vol": v[2]} for k, v in TYPES.items()},
        "positions": pos, "corr": corr.round(3).tolist(), "drawn": drawn, "loan": loan,
        "loan_source": "eingegeben" if planned_loan is not None or p["planned_loan"] is not None else "gezogen",
        **res, "status": status(loan, res),
        "crash": crash_tests(pos, p, loan), "sensitivity": sensitivity(pos, p, corr),
        "interest": {
            "rate": p["rate"], "annual_cost": loan * p["rate"], "monthly_cost": loan * p["rate"] / 12,
            "tax_factor": tax,
            # interest on a loan for investing is not deductible (§ 20 Abs. 9 EStG), returns are taxed
            "breakeven_return": p["rate"] / tax if tax else None,
            "expected_return": exp_ret, "equity_expected_return": equity_ret,
        },
        "history": history(lg, p, pos, on) if with_history else [],
    }
