"""Daily price fetching from Yahoo Finance's public chart endpoint.

* Only the ticker symbol is sent - no personal data.
* Prices are converted to EUR with Yahoo FX pairs (EURUSD=X etc.).
* Full daily history is backfilled from the first observation of an instrument.
* Plausibility check: fetched prices are compared with the prices you entered
  yourself (check-ins). If they differ by more than 25 % the symbol is
  marked 'suspect' and its prices are NOT used for valuation until you fix or
  accept it. Only one price job runs at a time (Postgres advisory lock).
"""
from __future__ import annotations

import logging
import statistics
import time
from datetime import date, datetime, timedelta, timezone

import httpx

from .db import conn

log = logging.getLogger("prices")

CHART_URL = "https://query1.finance.yahoo.com/v8/finance/chart/{symbol}"
HEADERS = {"User-Agent": "Mozilla/5.0 (compatible; finanzen-local/1.0)"}
TOLERANCE = 0.15


def _ts(d: date) -> int:
    return int(datetime(d.year, d.month, d.day, tzinfo=timezone.utc).timestamp())


def fetch_history(client: httpx.Client, symbol: str, start: date, end: date) -> tuple[str, list[tuple[date, float]]]:
    r = client.get(
        CHART_URL.format(symbol=symbol),
        params={"period1": _ts(start), "period2": _ts(end + timedelta(days=1)), "interval": "1d",
                "events": "split"},
        headers=HEADERS, timeout=30,
    )
    if r.status_code == 404:
        raise ValueError(f"Symbol {symbol} nicht gefunden")
    r.raise_for_status()
    data = r.json()["chart"]
    if data.get("error"):
        raise ValueError(str(data["error"].get("description") or data["error"]))
    res = data["result"][0]
    meta = res["meta"]
    currency = meta.get("currency") or "EUR"
    offset = meta.get("gmtoffset") or 0
    stamps = res.get("timestamp") or []
    closes = (res.get("indicators", {}).get("quote") or [{}])[0].get("close") or []
    # Yahoo closes are split-adjusted. Undo that, so the price matches the share
    # count you actually held on that day (e.g. NVIDIA before its splits).
    splits = []
    for s in ((res.get("events") or {}).get("splits") or {}).values():
        if s.get("numerator") and s.get("denominator"):
            sd = datetime.fromtimestamp(s["date"] + offset, tz=timezone.utc).date()
            splits.append((sd, float(s["numerator"]) / float(s["denominator"])))
    out = {}
    for t, c in zip(stamps, closes):
        if c is None:
            continue
        d = datetime.fromtimestamp(t + offset, tz=timezone.utc).date()
        factor = 1.0
        for sd, ratio in splits:
            if sd > d:
                factor *= ratio
        out[d] = float(c) * factor
    return currency, sorted(out.items())


def fetch_monthly_total_return(client: httpx.Client, symbol: str, years: int = 15) -> tuple[str, list[tuple[date, float]]]:
    """Monthly *adjusted* closes (splits + dividends reinvested) for return statistics.
    Returns (currency, [(month_end, adjclose)])."""
    end = date.today()
    start = date(end.year - years, end.month, 1)
    r = client.get(
        CHART_URL.format(symbol=symbol),
        params={"period1": _ts(start), "period2": _ts(end + timedelta(days=1)), "interval": "1mo"},
        headers=HEADERS, timeout=30,
    )
    if r.status_code == 404:
        raise ValueError(f"Symbol {symbol} nicht gefunden")
    r.raise_for_status()
    res = r.json()["chart"]["result"][0]
    currency = res["meta"].get("currency") or "EUR"
    offset = res["meta"].get("gmtoffset") or 0
    stamps = res.get("timestamp") or []
    ind = res.get("indicators", {})
    closes = ((ind.get("adjclose") or [{}])[0].get("adjclose")
              or (ind.get("quote") or [{}])[0].get("close") or [])
    out = {}
    for t, c in zip(stamps, closes):
        if c is None:
            continue
        d = datetime.fromtimestamp(t + offset, tz=timezone.utc).date()
        nxt = date(d.year + (d.month == 12), d.month % 12 + 1, 1)
        month_end = min(nxt - timedelta(days=1), end)
        out[date(d.year, d.month, 1)] = (month_end, float(c))
    return currency, [v for _, v in sorted(out.items())]


class FX:
    """EUR conversion; rates cached per run."""

    def __init__(self, client: httpx.Client):
        self.client = client
        self.cache: dict[str, tuple[list[date], list[float]]] = {}

    def to_eur(self, currency: str, start: date, end: date):
        """Returns function(date, price) -> eur price."""
        divisor = 1.0
        cur = currency
        if currency in ("GBp", "GBX"):
            cur, divisor = "GBP", 100.0
        if currency == "ZAc":
            cur, divisor = "ZAR", 100.0
        if cur == "EUR":
            return lambda d, p: p / divisor
        if cur not in self.cache:
            _, hist = fetch_history(self.client, f"EUR{cur}=X", start - timedelta(days=10), end)
            if not hist:
                raise ValueError(f"Keine FX-Kurse für {cur}")
            self.cache[cur] = ([d for d, _ in hist], [v for _, v in hist])
        ds, vs = self.cache[cur]
        import bisect

        def conv(d, p):
            i = max(bisect.bisect_right(ds, d) - 1, 0)
            return p / divisor / vs[i]

        return conv


def _manual_points(c, instrument_id: int) -> list[tuple[date, float]]:
    rows = c.execute(
        """SELECT DISTINCT ON (o.asset_id, o.valid_date) o.valid_date, o.unit_price, o.is_deleted
           FROM observations o JOIN assets a ON a.id = o.asset_id
           WHERE a.instrument_id = %s AND o.unit_price IS NOT NULL
           ORDER BY o.asset_id, o.valid_date, o.recorded_at DESC, o.id DESC""",
        (instrument_id,),
    ).fetchall()
    return sorted((r["valid_date"], float(r["unit_price"])) for r in rows if not r["is_deleted"])


def check_plausibility(manual: list[tuple[date, float]], fetched: list[tuple[date, float]], factor: float):
    """Compare the 5 most recent manual prices with the fetched price on that day."""
    import bisect
    if not manual or not fetched:
        return True, "keine Vergleichswerte"
    fd = [d for d, _ in fetched]
    ratios = []
    for d, p in manual[-5:]:
        i = bisect.bisect_right(fd, d) - 1
        if i < 0 or (d - fd[i]).days > 7 or p <= 0:
            continue
        ratios.append(fetched[i][1] * factor / p)
    if not ratios:
        return True, "keine überlappenden Daten"
    med = statistics.median(ratios)
    msg = f"Abruf/Eigener Kurs = {med:.2f} (Median über {len(ratios)} Stichtage)"
    return abs(med - 1) <= TOLERANCE, msg


def update_instrument(c, client: httpx.Client, fx: FX, inst: dict, full: bool = False) -> str:
    symbol = inst["symbol"]
    source = f"yahoo:{symbol}"
    first = c.execute(
        """SELECT min(o.valid_date) AS d FROM observations o JOIN assets a ON a.id=o.asset_id
           WHERE a.instrument_id=%s""", (inst["id"],)).fetchone()["d"]
    if first is None:
        return "keine Bestände"
    last = c.execute("SELECT max(price_date) AS d FROM prices WHERE instrument_id=%s AND source=%s",
                     (inst["id"], source)).fetchone()["d"]
    start = first - timedelta(days=7) if (full or last is None) else last - timedelta(days=5)
    end = date.today()
    currency, hist = fetch_history(client, symbol, start, end)
    conv = fx.to_eur(currency, start, end)
    eur = [(d, conv(d, p)) for d, p in hist]
    existing = {r["price_date"]: float(r["price_eur"]) for r in c.execute(
        """SELECT DISTINCT ON (price_date) price_date, price_eur FROM prices
           WHERE instrument_id=%s AND source=%s AND price_date >= %s
           ORDER BY price_date, fetched_at DESC""", (inst["id"], source, start))}
    new_rows = [(inst["id"], d, round(p, 6), source) for d, p in eur
                if d not in existing or abs(existing[d] - p) > 1e-6]
    if new_rows:
        with c.cursor() as cur:
            cur.executemany("INSERT INTO prices (instrument_id, price_date, price_eur, source) VALUES (%s,%s,%s,%s)",
                            new_rows)
    # plausibility against own prices (skip when the user accepted the symbol manually)
    all_fetched = [(r["price_date"], float(r["price_eur"])) for r in c.execute(
        """SELECT DISTINCT ON (price_date) price_date, price_eur FROM prices
           WHERE instrument_id=%s AND source=%s ORDER BY price_date, fetched_at DESC""", (inst["id"], source))]
    ok, msg = check_plausibility(_manual_points(c, inst["id"]), all_fetched, float(inst["price_factor"]))
    # 'accepted' = the user overrode the check; keep it
    new_status = "accepted" if inst["price_status"] == "accepted" else ("ok" if ok else "suspect")
    c.execute("UPDATE instruments SET price_status=%s, price_message=%s WHERE id=%s",
              (new_status, f"{currency} · {msg}", inst["id"]))
    return f"{len(new_rows)} neue Kurse, {currency}, {msg}"


def run(full: bool = False, only_id: int | None = None) -> dict:
    results = {}
    with conn() as c:
        if not c.execute("SELECT pg_try_advisory_lock(4712) AS ok").fetchone()["ok"]:
            c.rollback()
            return {"_": "Kursabruf läuft bereits"}
        try:
            return _run_locked(c, results, full, only_id)
        finally:
            c.execute("SELECT pg_advisory_unlock(4712)")
            c.commit()


def _run_locked(c, results, full, only_id):
    job = c.execute("INSERT INTO job_runs (job) VALUES ('prices') RETURNING id").fetchone()["id"]
    c.commit()
    q = "SELECT * FROM instruments WHERE symbol IS NOT NULL AND symbol <> ''"
    params: tuple = ()
    if only_id:
        q += " AND id=%s"
        params = (only_id,)
    insts = c.execute(q, params).fetchall()
    ok_all = True
    with httpx.Client() as client:
        fx = FX(client)
        for inst in insts:
            label = inst["name"] + (f" ({inst['variant']})" if inst["variant"] else "")
            try:
                results[label] = update_instrument(c, client, fx, inst, full=full)
                c.commit()
            except Exception as e:  # noqa: BLE001
                c.rollback()
                ok_all = False
                results[label] = f"Fehler: {e}"
                c.execute("UPDATE instruments SET price_status='error', price_message=%s WHERE id=%s",
                          (str(e)[:300], inst["id"]))
                c.commit()
            time.sleep(0.3)
    c.execute("UPDATE job_runs SET finished_at=now(), ok=%s, message=%s WHERE id=%s",
              (ok_all, f"{len(insts)} Instrumente", job))
    c.commit()
    log.info("price run: %s", results)
    return results
