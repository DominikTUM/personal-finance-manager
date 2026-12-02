"""Bitemporal valuation engine.

Everything is computed from append-only facts:

* observations  - per asset and valid_date: quantity / unit_price / value
* prices        - fetched daily prices per instrument

`known_at` (recorded time) filters which facts are visible, so the engine can
show "what my books said at time T". `on` (valid date) selects the state of the
world. For one (asset, valid_date) the most recently recorded observation wins;
tombstones (is_deleted) remove that date.

Valuation of an instrument asset on day D:
    quantity = quantity of the latest observation <= D
    price    = the newest of (manual unit_price from observations <= D,
                              fetched price <= D); on the same date the manual
               price wins, so a price you entered yourself is not overridden on that day.
"""
from __future__ import annotations

import bisect
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from decimal import Decimal

from . import fx
from .db import conn

GAP_DAYS = 62  # a stretch without any snapshot longer than this is shown as a data gap

CATEGORY_LABELS = {
    "cash": "Cash & Konten",
    "stock": "Aktien",
    "fund": "Fonds/ETFs",
    "crypto": "Krypto",
    "bond": "Anleihen",
    "metal": "Edelmetalle",
    "vehicle": "Fahrzeuge",
    "item": "Sachwerte",
    "pension": "bAV / Altersvorsorge",
    "avd": "Altersvorsorgedepot",
    "deposit": "Kaution",
    "other": "Sonstiges",
    "liability": "Schulden",
}


def f(x) -> float | None:
    if x is None:
        return None
    return float(x)


@dataclass
class AssetSeries:
    asset: dict
    # effective observations sorted by valid_date: (date, qty, unit_price, value)
    obs_dates: list = field(default_factory=list)
    obs: list = field(default_factory=list)
    # manual price points derived from observations
    mp_dates: list = field(default_factory=list)
    mp_vals: list = field(default_factory=list)
    # foreign-currency entries: valid_date -> (amount in currency, currency, rate at entry)
    orig: dict = field(default_factory=dict)


@dataclass
class PriceSeries:
    dates: list = field(default_factory=list)
    vals: list = field(default_factory=list)


class Ledger:
    def __init__(self, known_at: datetime | None = None):
        self.known_at = known_at
        self.assets: dict[int, AssetSeries] = {}
        self.instruments: dict[int, dict] = {}
        self.prices: dict[int, PriceSeries] = {}
        self.batch_dates: list[date] = []
        self._load()

    # ------------------------------------------------------------------ load
    def _load(self):
        ka = self.known_at
        with conn() as c:
            for row in c.execute("SELECT * FROM instruments"):
                self.instruments[row["id"]] = row
            for row in c.execute("SELECT * FROM assets ORDER BY sort_order, id"):
                self.assets[row["id"]] = AssetSeries(asset=row)
            obs = c.execute(
                """
                SELECT DISTINCT ON (asset_id, valid_date)
                       asset_id, valid_date, quantity, unit_price, value, is_deleted, in_networth,
                       orig_amount, orig_currency, fx_rate
                FROM observations
                WHERE (%(ka)s::timestamptz IS NULL OR recorded_at <= %(ka)s)
                ORDER BY asset_id, valid_date, recorded_at DESC, id DESC
                """,
                {"ka": ka},
            ).fetchall()
            prices = c.execute(
                """
                SELECT DISTINCT ON (p.instrument_id, p.price_date)
                       p.instrument_id, p.price_date, p.price_eur
                FROM prices p JOIN instruments i ON i.id = p.instrument_id
                WHERE i.price_status IN ('ok', 'accepted') AND p.source = 'yahoo:' || i.symbol
                  AND (%(ka)s::timestamptz IS NULL OR p.fetched_at <= %(ka)s)
                ORDER BY p.instrument_id, p.price_date, p.fetched_at DESC
                """,
                {"ka": ka},
            ).fetchall()
            bd = c.execute(
                """SELECT DISTINCT valid_date FROM batches
                   WHERE valid_date IS NOT NULL AND kind IN ('import','checkin','edit','trade')
                     AND (%(ka)s::timestamptz IS NULL OR recorded_at <= %(ka)s)
                   ORDER BY 1""",
                {"ka": ka},
            ).fetchall()
            self.fx = fx.Series(c, ka)
        self.batch_dates = [r["valid_date"] for r in bd]
        for r in obs:
            s = self.assets.get(r["asset_id"])
            if s is None or r["is_deleted"]:
                continue
            q, up, v = f(r["quantity"]), f(r["unit_price"]), f(r["value"])
            inc = r["in_networth"] if r["in_networth"] is not None else s.asset["include_in_networth"]
            s.obs_dates.append(r["valid_date"])
            s.obs.append((r["valid_date"], q, up, v, inc))
            if r["orig_currency"] and r["orig_amount"] is not None:
                s.orig[r["valid_date"]] = (float(r["orig_amount"]), r["orig_currency"], f(r["fx_rate"]))
            if up is not None:
                s.mp_dates.append(r["valid_date"])
                s.mp_vals.append(up)
        for r in prices:
            ps = self.prices.setdefault(r["instrument_id"], PriceSeries())
            ps.dates.append(r["price_date"])
            ps.vals.append(float(r["price_eur"]) * float(self.instruments[r["instrument_id"]]["price_factor"]))

    # --------------------------------------------------------------- queries
    def first_date(self) -> date | None:
        ds = [s.obs_dates[0] for s in self.assets.values() if s.obs_dates]
        return min(ds) if ds else None

    def last_observation_date(self) -> date | None:
        ds = [s.obs_dates[-1] for s in self.assets.values() if s.obs_dates]
        return max(ds) if ds else None

    def price_at(self, s: AssetSeries, d: date):
        """Returns (price, source, price_date)."""
        best = (None, None, None)
        i = bisect.bisect_right(s.mp_dates, d) - 1
        if i >= 0:
            best = (s.mp_vals[i], "manual", s.mp_dates[i])
        inst_id = s.asset["instrument_id"]
        ps = self.prices.get(inst_id) if inst_id else None
        if ps:
            j = bisect.bisect_right(ps.dates, d) - 1
            if j >= 0 and (best[2] is None or ps.dates[j] > best[2]):
                best = (ps.vals[j], "market", ps.dates[j])
        return best

    def position(self, s: AssetSeries, d: date) -> dict | None:
        i = bisect.bisect_right(s.obs_dates, d) - 1
        if i < 0:
            return None
        od, q, up, v, inc = s.obs[i]
        a = s.asset
        if a["instrument_id"] and q is not None:
            price, src, pdate = self.price_at(s, d)
            value = q * price if price is not None else (v or 0.0)
            return {"quantity": q, "price": price, "price_source": src, "price_date": pdate,
                    "value": value, "observed": od, "included": inc}
        res = {"quantity": q, "price": up, "price_source": "manual" if up is not None else None,
               "price_date": od, "value": v or 0.0, "observed": od, "included": inc}
        if od in s.orig:   # foreign-currency balance: revalue with the rate of day d
            amt, cur, r0 = s.orig[od]
            r = self.fx.at(cur, d) or r0
            res.update(value=amt / r if r else res["value"], orig_amount=amt, orig_currency=cur, fx_rate=r)
        return res

    def holdings(self, d: date, include_closed=False) -> list[dict]:
        out = []
        for s in self.assets.values():
            p = self.position(s, d)
            if p is None:
                continue
            if not include_closed and abs(p["value"]) < 0.005 and not (p["quantity"] or 0):
                continue
            a = s.asset
            out.append({
                "asset_id": a["id"], "name": a["name"], "category": a["category"],
                "institution": a["institution"], "unit": a["unit"], "liquidity": a["liquidity"],
                "group_label": a["group_label"], "include_in_networth": p["included"],
                "archived": a["archived"], "instrument_id": a["instrument_id"], "currency": a["currency"],
                "symbol": self.instruments[a["instrument_id"]]["symbol"] if a["instrument_id"] else None,
                **p, "stale_days": (d - p["observed"]).days,
            })
        return out

    def summary(self, d: date) -> dict:
        hs = self.holdings(d)
        by_cat: dict[str, float] = {}
        by_liq: dict[str, float] = {}
        assets = liabilities = excluded = 0.0
        for h in hs:
            if not h["include_in_networth"]:
                excluded += h["value"]
                continue
            by_cat[h["category"]] = by_cat.get(h["category"], 0) + h["value"]
            if h["value"] < 0:
                liabilities += h["value"]
            else:
                assets += h["value"]
                by_liq[h["liquidity"] or "—"] = by_liq.get(h["liquidity"] or "—", 0) + h["value"]
        last_obs = max((h["observed"] for h in hs), default=None)
        i = bisect.bisect_right(self.batch_dates, d) - 1
        last_snapshot = self.batch_dates[i] if i >= 0 else last_obs
        return {
            "date": d, "net_worth": assets + liabilities, "assets": assets, "liabilities": liabilities,
            "excluded": excluded, "by_category": by_cat, "by_liquidity": by_liq,
            "last_snapshot": last_snapshot,
            "days_since_snapshot": (d - last_snapshot).days if last_snapshot else None,
        }

    def series(self, start: date, end: date, step_days: int = 1) -> list[dict]:
        """Daily (or every step_days) net worth split by category."""
        out = []
        d = start
        nw_assets = [s for s in self.assets.values() if s.obs_dates]
        while d <= end:
            cats: dict[str, float] = {}
            total = 0.0
            for s in nw_assets:
                p = self.position(s, d)
                if p is None or not p["included"]:
                    continue
                cats[s.asset["category"]] = cats.get(s.asset["category"], 0) + p["value"]
                total += p["value"]
            out.append({"date": d, "net_worth": round(total, 2),
                        **{k: round(v, 2) for k, v in cats.items()}})
            d += timedelta(days=step_days)
        if out and out[-1]["date"] != end:
            out.append(self.series(end, end)[0])
        return out

    def gaps(self) -> list[dict]:
        ds = self.batch_dates
        out = []
        for a, b in zip(ds, ds[1:]):
            if (b - a).days > GAP_DAYS:
                out.append({"from": a, "to": b, "days": (b - a).days})
        return out

    def diff(self, a: date, b: date) -> dict:
        rows = []
        for s in self.assets.values():
            pa, pb = self.position(s, a), self.position(s, b)
            if pa is None and pb is None:
                continue
            va = pa["value"] if pa else 0.0
            vb = pb["value"] if pb else 0.0
            if abs(vb - va) < 0.005 and (pa or {}).get("quantity") == (pb or {}).get("quantity"):
                continue
            qa = (pa or {}).get("quantity") or 0.0
            qb = (pb or {}).get("quantity") or 0.0
            r = {
                "asset_id": s.asset["id"], "name": s.asset["name"], "category": s.asset["category"],
                "institution": s.asset["institution"],
                "include_in_networth": bool((pb or pa)["included"]),
                "value_a": va, "value_b": vb, "delta": vb - va,
                "quantity_a": (pa or {}).get("quantity"), "quantity_b": (pb or {}).get("quantity"),
                "price_a": (pa or {}).get("price"), "price_b": (pb or {}).get("price"),
            }
            if s.asset["instrument_id"] and pa and pb and pa["price"] is not None and pb["price"] is not None:
                r["flow_effect"] = (qb - qa) * pa["price"]       # bought / sold
                r["price_effect"] = qb * (pb["price"] - pa["price"])  # market movement
            else:
                r["flow_effect"] = vb - va
                r["price_effect"] = 0.0
            r["kind"] = ("new" if pa is None or (abs(va) < 0.005 and not qa) else
                         "closed" if abs(vb) < 0.005 and not qb else "changed")
            rows.append(r)
        rows.sort(key=lambda r: -abs(r["delta"]))
        sa, sb = self.summary(a), self.summary(b)
        nw = [r for r in rows if r["include_in_networth"]]
        return {
            "a": sa, "b": sb, "rows": rows,
            "flow_effect": sum(r["flow_effect"] for r in nw),
            "price_effect": sum(r["price_effect"] for r in nw),
        }


def to_date(s: str | None, default: date | None = None) -> date:
    if not s:
        return default or date.today()
    return date.fromisoformat(s[:10])


def to_ts(s: str | None) -> datetime | None:
    if not s:
        return None
    if len(s) == 10:
        return datetime.fromisoformat(s + "T23:59:59+00:00")
    return datetime.fromisoformat(s)


def dec(x) -> Decimal | None:
    if x is None or x == "":
        return None
    return Decimal(str(x))
