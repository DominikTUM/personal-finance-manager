"""Monte Carlo projection based on the actual portfolio.

1. Every held position is mapped to an asset class.
2. Monthly total returns (EUR, dividends reinvested) of every instrument with a
   working Yahoo symbol are fetched (up to 15 years) and combined per class,
   weighted by the current position size.
3. Volatility and correlation come from that history. Expected returns are
   shrunk towards long-run priors (Bayesian, precision-weighted): the weight of
   the historical mean is 1 / (1 + SE^2 / tau^2) with SE = sigma / sqrt(years)
   and tau = uncertainty of the prior. A few years of history say little about
   the mean - and the history of *today's* holdings is biased towards winners.
4. Paths are simulated monthly with correlated, fat-tailed (Student-t) log
   returns, monthly contributions, yearly rebalancing, and withdrawals of the
   planned consumption (minus statutory pension) after retirement.
All money values in results are in today's purchasing power.
"""
from __future__ import annotations

import logging
import math
from datetime import date, datetime, timedelta, timezone

import httpx
import numpy as np

from .db import conn
from .ledger import Ledger
from .prices import FX, fetch_monthly_total_return

log = logging.getLogger("montecarlo")

# key: (label, prior expected return p.a. nominal, prior volatility p.a.)
CLASSES: dict[str, tuple[str, float, float]] = {
    "equity": ("Aktien-ETFs", 0.070, 0.15),
    "stocks": ("Einzelaktien", 0.075, 0.22),
    "reit": ("Immobilien", 0.060, 0.20),
    "crypto": ("Krypto", 0.080, 0.70),
    "metal": ("Edelmetalle", 0.040, 0.15),
    "pension": ("bAV", 0.030, 0.02),
    "cash": ("Cash", 0.020, 0.005),
}
MARKET_CLASSES = {"equity", "stocks", "reit", "crypto", "metal"}
MIN_MONTHS = 36
STATS_MAX_AGE = timedelta(days=7)


def classify(h: dict, instruments: dict) -> str | None:
    cat = h["category"]
    name = h["name"].lower()
    if cat == "fund":
        return "reit" if ("prop" in name or "real estate" in name or "reit" in name) else "equity"
    if cat == "stock":
        inst = instruments.get(h["instrument_id"]) or {}
        return "reit" if (inst.get("sector") or "").lower() == "immobilien" else "stocks"
    if cat == "crypto":
        return "crypto"
    if cat == "metal":
        return "metal"
    if cat == "pension":
        return "pension"
    if cat in ("cash", "bond", "other", "liability"):
        return "cash"
    return None  # vehicle, item, deposit: not invested


# ------------------------------------------------------------------ market data

def refresh_market_data(force: bool = False) -> dict:
    """Fetch monthly total returns for every held instrument with an accepted symbol."""
    with conn() as c:
        last = c.execute("SELECT max(fetched_at) AS t FROM monthly_returns").fetchone()["t"]
        if not force and last and datetime.now(timezone.utc) - last < STATS_MAX_AGE:
            return {"skipped": "aktuell"}
        insts = c.execute("""SELECT DISTINCT i.* FROM instruments i JOIN assets a ON a.instrument_id = i.id
                             WHERE i.symbol IS NOT NULL AND i.price_status IN ('ok','accepted')""").fetchall()
        result = {}
        with httpx.Client() as client:
            fx = FX(client)
            for inst in insts:
                try:
                    cur, rows = fetch_monthly_total_return(client, inst["symbol"])
                    if len(rows) < 3:
                        result[inst["name"]] = "zu wenig Daten"
                        continue
                    conv = fx.to_eur(cur, rows[0][0] - timedelta(days=40), date.today())
                    eur = [(d, conv(d, p)) for d, p in rows]
                    rets = []
                    for (d0, p0), (d1, p1) in zip(eur, eur[1:]):
                        if p0 > 0:
                            rets.append((date(d1.year, d1.month, 1), p1 / p0 - 1))
                    with c.cursor() as cur_:
                        cur_.execute("DELETE FROM monthly_returns WHERE instrument_id=%s", (inst["id"],))
                        cur_.executemany(
                            "INSERT INTO monthly_returns (instrument_id, month, ret) VALUES (%s,%s,%s)",
                            [(inst["id"], m, r) for m, r in rets])
                    c.commit()
                    result[inst["name"]] = f"{len(rets)} Monate"
                except Exception as e:  # noqa: BLE001
                    c.rollback()
                    result[inst["name"]] = f"Fehler: {e}"
    log.info("market data: %s", result)
    return result


# ------------------------------------------------------------------ statistics

def _nearest_psd(m: np.ndarray) -> np.ndarray:
    w, v = np.linalg.eigh((m + m.T) / 2)
    w = np.clip(w, 1e-10, None)
    return v @ np.diag(w) @ v.T


def portfolio(settings: dict) -> dict:
    """Current invested positions grouped by class + statistics per class."""
    lg = Ledger()
    today = date.today()
    holdings = [h for h in lg.holdings(today) if h["include_in_networth"]]
    values = {k: 0.0 for k in CLASSES}
    avd_assets: list[dict] = []                 # Altersvorsorgedepot (locked until payout, not simulated here)
    members: dict[str, list[tuple[int | None, float, str]]] = {k: [] for k in CLASSES}
    for h in holdings:
        if h["category"] == "avd":
            avd_assets.append({"id": h["asset_id"], "name": h["name"], "value": h["value"]})
            continue
        k = classify(h, lg.instruments)
        if k is None:
            continue
        values[k] += h["value"]
        members[k].append((h["instrument_id"], h["value"], h["name"]))

    with conn() as c:
        rows = c.execute("SELECT instrument_id, month, ret FROM monthly_returns").fetchall()
    by_inst: dict[int, dict[date, float]] = {}
    for r in rows:
        by_inst.setdefault(r["instrument_id"], {})[r["month"]] = r["ret"]

    keys = list(CLASSES)
    months = sorted({m for d in by_inst.values() for m in d})
    series = np.full((len(months), len(keys)), np.nan)
    coverage = {}
    for j, k in enumerate(keys):
        # aggregate instruments with value weights; several assets may share one instrument
        w_by_inst: dict[int, float] = {}
        for iid, val, _ in members[k]:
            if iid in by_inst and val > 0:
                w_by_inst[iid] = w_by_inst.get(iid, 0) + val
        total_k = sum(v for _, v, _ in members[k] if v > 0)
        coverage[k] = (sum(w_by_inst.values()) / total_k) if total_k else 0.0
        for i, m in enumerate(months):
            num = den = 0.0
            for iid, w in w_by_inst.items():
                r = by_inst[iid].get(m)
                if r is not None:
                    num += w * r
                    den += w
            if den > 0:
                series[i, j] = num / den

    tau = float(settings.get("mc_prior_uncertainty", 0.015))
    overrides = settings.get("mc_overrides") or {}
    stats = []
    mu = np.zeros(len(keys))
    sigma = np.zeros(len(keys))
    for j, k in enumerate(keys):
        label, p_mu, p_sigma = CLASSES[k]
        col = series[:, j]
        valid = col[~np.isnan(col)]
        n = len(valid)
        h_mu = float(np.mean(valid) * 12) if n else None
        h_sigma = float(np.std(valid, ddof=1) * math.sqrt(12)) if n > 1 else None
        use_hist = k in MARKET_CLASSES and n >= MIN_MONTHS
        hw = 0.0
        if use_hist:
            se = h_sigma / math.sqrt(n / 12)              # standard error of the historical mean
            hw = 1 / (1 + (se / tau) ** 2) if tau > 0 else 0.0
        m = hw * h_mu + (1 - hw) * p_mu if use_hist else p_mu
        s = h_sigma if use_hist else p_sigma
        ov = overrides.get(k) or {}
        if ov.get("mu") is not None:
            m = float(ov["mu"])
        if ov.get("sigma") is not None:
            s = float(ov["sigma"])
        mu[j], sigma[j] = m, s
        stats.append({
            "key": k, "label": label, "value": values[k], "months": n,
            "first_month": months[int(np.argmax(~np.isnan(col)))] if n else None,
            "coverage": coverage[k], "hist_mu": h_mu, "hist_sigma": h_sigma, "prior_mu": p_mu,
            "prior_sigma": p_sigma, "mu": m, "sigma": s, "overridden": bool(ov), "hist_weight": hw,
            "positions": sorted(([nm, v] for _, v, nm in members[k]), key=lambda x: -x[1]),
        })

    # pairwise correlation on overlapping months
    corr = np.eye(len(keys))
    for a in range(len(keys)):
        for b in range(a + 1, len(keys)):
            if keys[a] not in MARKET_CLASSES or keys[b] not in MARKET_CLASSES:
                continue
            mask = ~np.isnan(series[:, a]) & ~np.isnan(series[:, b])
            if mask.sum() >= 24:
                r = float(np.corrcoef(series[mask, a], series[mask, b])[0, 1])
                corr[a, b] = corr[b, a] = r
    corr = _nearest_psd(corr)
    d = np.sqrt(np.diag(corr))
    corr = corr / np.outer(d, d)
    cov = np.outer(sigma, sigma) * corr

    # The bAV can't be withdrawn as capital - it is modelled separately as a pension
    # (see pension.py) and kept out of the simulated portfolio.
    bav_value = values["pension"]
    sim_values = {k: (0.0 if k == "pension" else v) for k, v in values.items()}
    invested = sum(sim_values.values())
    pos = {k: max(v, 0) for k, v in sim_values.items()}
    total_pos = sum(pos.values()) or 1
    weights = np.array([pos[k] / total_pos for k in keys])
    port_mu = float(weights @ mu)
    port_sigma = float(math.sqrt(weights @ cov @ weights))
    return {"keys": keys, "stats": stats, "mu": mu, "sigma": sigma, "corr": corr, "cov": cov,
            "values": np.array([sim_values[k] for k in keys]), "weights": weights, "invested": invested,
            "bav_value": bav_value, "avd_assets": avd_assets,
            "portfolio_mu": port_mu, "portfolio_sigma": port_sigma,
            "window": [months[0], months[-1]] if months else None}



_LR_CACHE: dict = {}


def class_log_returns(pf: dict, months: int, paths: int, df: int = 5, seed: int = 42) -> np.ndarray:
    """Correlated, fat-tailed monthly log returns per asset class: array (months, paths, classes).
    The same shocks drive the portfolio, the bAV fund and the Altersvorsorgedepot."""
    key = (months, paths, df, seed, tuple(np.round(pf["mu"], 6)), tuple(np.round(pf["cov"].ravel(), 7)))
    if key in _LR_CACHE:
        return _LR_CACHE[key]
    rng = np.random.default_rng(seed)
    k = len(pf["mu"])
    cov_m = pf["cov"] / 12
    chol = np.linalg.cholesky(_nearest_psd(cov_m))
    m_log = np.log1p(pf["mu"]) / 12 - 0.5 * np.diag(cov_m)
    out = np.empty((months, paths, k), dtype=np.float32)
    for t in range(months):
        z = rng.standard_normal((paths, k)) @ chol.T
        if df and df > 2:
            z *= np.sqrt((df - 2) / rng.chisquare(df, paths))[:, None]
        out[t] = m_log + z
    if len(_LR_CACHE) > 4:
        _LR_CACHE.clear()
    _LR_CACHE[key] = out
    return out


def mix_growth(logret: np.ndarray, weights: np.ndarray) -> np.ndarray:
    """Monthly gross (nominal) growth factors (paths, months) of a yearly rebalanced mix."""
    months, paths, _ = logret.shape
    w = np.asarray(weights, dtype=float)
    w = w / w.sum() if w.sum() > 0 else np.full(len(w), 1.0 / len(w))   # empty portfolio
    mix = np.tile(w, (paths, 1))
    out = np.empty((paths, months))
    for t in range(months):
        grown = mix * np.exp(logret[t])
        g = grown.sum(axis=1)
        out[:, t] = g
        mix = grown / g[:, None]
        if (t + 1) % 12 == 0:
            mix = np.tile(w, (paths, 1))
    return out


def fund_weights(keys: list[str], equity_share: float) -> np.ndarray:
    """A fund modelled as equity class + rest in the low-risk (cash/bond) class."""
    w = np.zeros(len(keys))
    w[keys.index("equity")] = equity_share
    w[keys.index("cash")] = 1 - equity_share
    return w

# ------------------------------------------------------------------ simulation

def simulate(pf: dict, *, weights: np.ndarray, age0: float, horizon_age: float, stop_age: float,
             contribution: float, consumption: float, pension_real: np.ndarray,
             inflation: float, tax: float, wr: float, paths: int = 2000, df: int = 5, seed: int = 42,
             cashflows: np.ndarray | None = None, logret: np.ndarray | None = None) -> dict:
    """pension_real: pension income (paths, months + 1), index 0 = now, today's money.
    logret: shared class shocks from class_log_returns (generated if missing).
    cashflows: optional (paths, months) life-event cash flows in today's money."""
    keys = pf["keys"]
    k = len(keys)
    mu, cov = pf["mu"], pf["cov"]
    months = int(round((horizon_age - age0) * 12))
    stop_m = int(round((stop_age - age0) * 12))
    weights = np.where(np.array(keys) == "pension", 0.0, weights)    # bAV is never part of the portfolio
    if logret is None:
        logret = class_log_returns(pf, months, paths, df=df, seed=seed)
    infl_m = (1 + inflation) ** (1 / 12)

    vals = np.tile(pf["values"].astype(float), (paths, 1))
    w = weights / weights.sum() if weights.sum() > 0 else np.full(k, 1.0 / k)   # empty portfolio
    target_real = consumption * 12 / wr / tax
    alive = np.ones(paths, dtype=bool)
    shortfall = np.zeros(paths, dtype=bool)   # an outflow event was larger than the portfolio
    fi_year = np.full(paths, np.nan)
    years, bands, p_fi, p_alive = [], [], [], []
    pct = [5, 10, 25, 50, 75, 90, 95]
    today = date.today()

    def record(t_month: int):
        idx = infl_m ** t_month
        real = np.where(alive, vals.sum(axis=1), 0) / idx
        years.append({"year": today.year + t_month // 12, "age": round(age0 + t_month / 12, 2)})
        bands.append(np.percentile(real, pct))
        hit = real >= target_real
        newly = hit & np.isnan(fi_year)
        fi_year[newly] = today.year + t_month // 12
        p_fi.append(float(np.mean(~np.isnan(fi_year))))
        p_alive.append(float(alive.mean()))

    record(0)
    for t in range(1, months + 1):
        vals *= np.exp(logret[t - 1])
        idx = infl_m ** t
        if t <= stop_m:
            vals += (contribution * idx) * w
        else:
            pen = pension_real[:, min(t, pension_real.shape[1] - 1)]
            need = np.maximum(consumption - pen, 0.0) * idx / tax
            tot = vals.sum(axis=1)
            short = tot <= need
            alive &= ~short
            frac = np.where(tot > 0, np.clip(need / np.where(tot > 0, tot, 1), 0, 1), 1)
            vals *= (1 - frac)[:, None]
        if cashflows is not None and t - 1 < cashflows.shape[1]:
            cf = cashflows[:, t - 1] * idx
            if cf.any():
                tot = vals.sum(axis=1)
                pos = np.maximum(cf, 0)
                neg = np.minimum(cf, 0)
                vals += pos[:, None] * w
                short = (tot + pos + neg < 0) & alive & (neg < 0)
                shortfall |= short
                frac = np.where(tot + pos > 0, np.clip(-neg / np.where(tot + pos > 0, tot + pos, 1), 0, 1), 0)
                vals *= (1 - frac)[:, None]
        if t % 12 == 0:
            tot = vals.sum(axis=1)
            vals = np.where(alive[:, None], tot[:, None] * w, 0.0)
            record(t)

    bands = np.array(bands)
    rows = []
    for i, y in enumerate(years):
        rows.append({**y, **{f"p{p}": round(float(bands[i, j]), 0) for j, p in enumerate(pct)},
                     "p_fi": p_fi[i], "p_alive": p_alive[i], "target": round(target_real, 0)})
    reached = fi_year[~np.isnan(fi_year)]
    birth = today.year - age0

    def at_age(a):
        r = min(rows, key=lambda x: abs(x["age"] - a))
        return {k_: r[k_] for k_ in ("year", "age", "p10", "p25", "p50", "p75", "p90")}

    return {
        "rows": rows, "target_real": target_real,
        "success_rate": float(alive.mean()),
        "event_shortfall": float(shortfall.mean()),
        "fi_probability": float(len(reached) / paths),
        "fi_year": {q: (int(np.percentile(reached, p)) if len(reached) else None)
                    for q, p in (("p25", 25), ("p50", 50), ("p75", 75))},
        "fi_age_median": (int(np.percentile(reached, 50) - birth) if len(reached) else None),
        "at_stop": at_age(stop_age),
        "paths": paths, "months": months,
    }
