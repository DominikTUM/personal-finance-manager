"""FX rates for amounts in foreign currencies (budget lines, life events, IDR accounts).

Rates are units of the currency per 1 EUR (Yahoo pair EUR<CUR>=X, only the pair
symbol is sent). Daily rates are cached in fx_rates. Today's rate is refreshed at
most every 12 hours; if Yahoo is unreachable the latest cached rate is used.
Assets held in a foreign currency are revalued with these daily rates (ledger.py).
"""
from __future__ import annotations

import bisect
import logging
from datetime import date, datetime, timedelta, timezone

import httpx

from .db import conn
from .prices import fetch_history

log = logging.getLogger("fx")

CURRENCIES = ["EUR", "IDR"]
MAX_AGE = timedelta(hours=12)


def _check(currency: str | None) -> str:
    cur = (currency or "EUR").upper()
    if cur not in CURRENCIES:
        raise ValueError(f"Währung {cur} nicht unterstützt")
    return cur


def _store(c, cur: str, start: date, end: date) -> int:
    with httpx.Client() as client:
        _, hist = fetch_history(client, f"EUR{cur}=X", start, end)
    for d, v in hist:
        c.execute("""INSERT INTO fx_rates (currency, rate_date, per_eur) VALUES (%s,%s,%s)
                     ON CONFLICT (currency, rate_date) DO UPDATE SET per_eur=excluded.per_eur, fetched_at=now()""",
                  (cur, d, v))
    c.commit()
    return len(hist)


def _cached(c, cur: str, on: date):
    return c.execute("""SELECT rate_date, per_eur, fetched_at FROM fx_rates
                        WHERE currency=%s AND rate_date <= %s ORDER BY rate_date DESC LIMIT 1""",
                     (cur, on)).fetchone()


def rate(currency: str, on: date | None = None) -> dict:
    """{currency, per_eur, date, stale} - latest rate on or before `on` (default today)."""
    cur = _check(currency)
    today = date.today()
    on = min(on or today, today)
    if cur == "EUR":
        return {"currency": "EUR", "per_eur": 1.0, "date": on, "stale": False}
    with conn() as c:
        row = _cached(c, cur, on)
        if on >= today - timedelta(days=3):
            need = row is None or datetime.now(timezone.utc) - row["fetched_at"] > MAX_AGE
        else:   # historical date: cached rate must be close to it (weekends / holidays)
            need = row is None or (on - row["rate_date"]).days > 5
        if need:
            try:
                _store(c, cur, on - timedelta(days=10), today)
                row = _cached(c, cur, on)
            except Exception as e:  # noqa: BLE001
                c.rollback()
                log.warning("fx fetch %s failed: %s", cur, e)
        if row is None:
            raise ValueError(f"Kein Wechselkurs für {cur} verfügbar")
        stale = on >= today - timedelta(days=3) and datetime.now(timezone.utc) - row["fetched_at"] > MAX_AGE
        return {"currency": cur, "per_eur": float(row["per_eur"]), "date": row["rate_date"], "stale": stale}


def to_eur(amount: float, currency: str | None, fx_rate: float | None = None,
           on: date | None = None) -> tuple[float, dict | None]:
    """Returns (eur_amount, original-info or None for EUR). fx_rate given = reuse that rate."""
    cur = _check(currency)
    if cur == "EUR":
        return amount, None
    r = fx_rate if fx_rate and fx_rate > 0 else rate(cur, on)["per_eur"]
    return amount / r, {"orig_amount": amount, "orig_currency": cur, "fx_rate": r}


def refresh_history() -> dict:
    """Daily job: keep the rate history complete for every currency an asset is held in."""
    out = {}
    with conn() as c:
        rows = c.execute(
            """SELECT a.currency, min(o.valid_date) AS first FROM assets a
               LEFT JOIN observations o ON o.asset_id=a.id AND o.orig_currency IS NOT NULL
               WHERE a.currency <> 'EUR' GROUP BY a.currency""").fetchall()
        for r in rows:
            cur = r["currency"]
            first = r["first"] or date.today()
            span = c.execute("SELECT min(rate_date) AS lo, max(rate_date) AS hi FROM fx_rates WHERE currency=%s",
                             (cur,)).fetchone()
            start = first - timedelta(days=10) if span["lo"] is None or span["lo"] > first else span["hi"] - timedelta(days=5)
            try:
                out[cur] = _store(c, cur, start, date.today())
            except Exception as e:  # noqa: BLE001
                c.rollback()
                out[cur] = f"Fehler: {e}"
    log.info("fx history: %s", out)
    return out


class Series:
    """Daily rates per currency for revaluing foreign-currency assets (bitemporal: fetched_at <= known_at)."""

    def __init__(self, c, known_at: datetime | None = None):
        self.data: dict[str, tuple[list[date], list[float]]] = {}
        for r in c.execute("""SELECT currency, rate_date, per_eur FROM fx_rates
                              WHERE (%(ka)s::timestamptz IS NULL OR fetched_at <= %(ka)s)
                              ORDER BY currency, rate_date""", {"ka": known_at}):
            ds, vs = self.data.setdefault(r["currency"], ([], []))
            ds.append(r["rate_date"])
            vs.append(float(r["per_eur"]))

    def at(self, cur: str, d: date) -> float | None:
        ds, vs = self.data.get(cur, ([], []))
        i = bisect.bisect_right(ds, d) - 1
        return vs[i] if i >= 0 else None
