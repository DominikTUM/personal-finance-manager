from __future__ import annotations

import json
import logging
import threading
import time
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path
from zoneinfo import ZoneInfo

from apscheduler.schedulers.background import BackgroundScheduler
from apscheduler.triggers.cron import CronTrigger
from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from . import assistant, credit, events as life_events, fx, montecarlo, pension, prices, tracking, withdrawal
from .db import conn, init_schema
from .ledger import CATEGORY_LABELS, Ledger, dec, to_date, to_ts
from .plan import KIND_LABELS, KINDS, Plan

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("app")
TZ = ZoneInfo("Europe/Berlin")

app = FastAPI(title="personal-finance-manager")
scheduler = BackgroundScheduler(timezone=TZ)


# ------------------------------------------------------------------ lifecycle

def _price_job():
    try:
        prices.run()
    except Exception:  # noqa: BLE001
        log.exception("price job failed")
    try:
        fx.refresh_history()                  # daily rates for assets held in IDR etc.
    except Exception:  # noqa: BLE001
        log.exception("fx refresh failed")
    try:
        montecarlo.refresh_market_data()      # weekly: monthly return history for the Monte Carlo
    except Exception:  # noqa: BLE001
        log.exception("market data refresh failed")


MC_DEFAULTS = {
    "mc_prior_uncertainty": (0.015, "Unsicherheit der Langfrist-Renditeannahme (Shrinkage)"),
    "horizon_age": (95, "Planungshorizont (Alter)"),
    "mc_overrides": ({}, "Eigene Annahmen je Anlageklasse"),
    "credit": ({}, "Scalable Credit: Parameter und Beleihungswerte je Position"),
}


def _catch_up():
    time.sleep(20)
    with conn() as c:
        row = c.execute("SELECT max(finished_at) AS t FROM job_runs WHERE job='prices' AND finished_at IS NOT NULL").fetchone()
        has_symbols = c.execute("SELECT count(*) AS n FROM instruments WHERE symbol IS NOT NULL").fetchone()["n"]
    if has_symbols and (row["t"] is None or datetime.now(timezone.utc) - row["t"] > timedelta(hours=20)):
        log.info("catching up on missed price fetch")
        _price_job()


@app.on_event("startup")
def startup():
    init_schema()
    with conn() as c:
        # a fresh database needs a base budget scenario (other scenarios inherit from it)
        c.execute("""INSERT INTO scenarios (name, description, is_base)
                     SELECT 'Basis', 'Basisplan', true WHERE NOT EXISTS (SELECT 1 FROM scenarios WHERE is_base)
                     ON CONFLICT (name) DO NOTHING""")
        for k, (v, label) in {**MC_DEFAULTS, **pension.DEFAULTS}.items():
            c.execute("INSERT INTO settings (key, value, label) VALUES (%s,%s,%s) ON CONFLICT (key) DO NOTHING",
                      (k, json.dumps(v), label))
        c.commit()
    scheduler.add_job(_price_job, CronTrigger(hour=22, minute=15), id="prices", replace_existing=True)
    scheduler.start()
    threading.Thread(target=_catch_up, daemon=True).start()


@app.on_event("shutdown")
def shutdown():
    scheduler.shutdown(wait=False)


# ------------------------------------------------------------------ helpers

def settings_dict() -> dict:
    with conn() as c:
        return {r["key"]: r["value"] for r in c.execute("SELECT key, value FROM settings")}


def batch(c, kind: str, label: str, valid_date: date | None) -> int:
    return c.execute("INSERT INTO batches (kind, label, valid_date) VALUES (%s,%s,%s) RETURNING id",
                     (kind, label, valid_date)).fetchone()["id"]


# ------------------------------------------------------------------ meta / net worth

@app.get("/api/health")
def health():
    with conn() as c:
        c.execute("SELECT 1")
    return {"ok": True}


@app.get("/api/meta")
def meta():
    lg = Ledger()
    p = Plan()
    with conn() as c:
        job = c.execute("SELECT * FROM job_runs WHERE job='prices' ORDER BY id DESC LIMIT 1").fetchone()
        counts = c.execute("""SELECT (SELECT count(*) FROM observations) AS observations,
                                     (SELECT count(*) FROM prices) AS prices,
                                     (SELECT count(*) FROM batches) AS batches,
                                     (SELECT count(*) FROM audit_log) AS audit""").fetchone()
    return {
        "today": date.today(), "first_date": lg.first_date(), "last_observation": lg.last_observation_date(),
        "categories": CATEGORY_LABELS, "plan_kinds": KIND_LABELS,
        "scenarios": list(p.scenarios.values()), "base_scenario": p.base_id(),
        "settings": settings_dict(), "last_price_job": job, "counts": counts,
        "snapshot_dates": lg.batch_dates,
    }


@app.get("/api/summary")
def summary(on: str | None = None, known_at: str | None = None):
    d = to_date(on)
    lg = Ledger(to_ts(known_at))
    cur = lg.summary(d)
    first = lg.first_date() or d
    comps = {}
    gaps = lg.gaps()
    for key, dd in (("30d", d - timedelta(days=30)), ("ytd", date(d.year, 1, 1) - timedelta(days=1)),
                    ("1y", d - timedelta(days=365))):
        # a comparison date inside a data gap would compare against stale positions
        if dd >= first and not any(g["from"] < dd < g["to"] for g in gaps):
            comps[key] = {"date": dd, "net_worth": lg.summary(dd)["net_worth"]}
    return {**cur, "compare": comps}


@app.get("/api/series")
def series(start: str | None = None, end: str | None = None, known_at: str | None = None, step: int = 1):
    lg = Ledger(to_ts(known_at))
    first = lg.first_date()
    if first is None:
        return {"points": [], "gaps": []}
    s = max(to_date(start, first), first)
    e = to_date(end)
    return {"points": lg.series(s, e, max(step, 1)), "gaps": lg.gaps(), "snapshots": lg.batch_dates}


@app.get("/api/holdings")
def holdings(on: str | None = None, known_at: str | None = None, include_closed: bool = False):
    lg = Ledger(to_ts(known_at))
    d = to_date(on)
    return {"date": d, "holdings": lg.holdings(d, include_closed), "summary": lg.summary(d)}


@app.get("/api/diff")
def diff(a: str, b: str, known_at: str | None = None):
    return Ledger(to_ts(known_at)).diff(to_date(a), to_date(b))


# ------------------------------------------------------------------ assets

@app.get("/api/assets/{asset_id}")
def asset_detail(asset_id: int, known_at: str | None = None):
    ka = to_ts(known_at)
    lg = Ledger(ka)
    s = lg.assets.get(asset_id)
    if not s:
        raise HTTPException(404)
    with conn() as c:
        rows = c.execute(
            """SELECT o.*, b.label AS batch_label, b.kind AS batch_kind FROM observations o
               LEFT JOIN batches b ON b.id = o.batch_id
               WHERE o.asset_id=%s AND (%s::timestamptz IS NULL OR o.recorded_at <= %s)
               ORDER BY o.valid_date DESC, o.recorded_at DESC, o.id DESC""", (asset_id, ka, ka)).fetchall()
        audit = c.execute("""SELECT * FROM audit_log WHERE table_name='assets' AND row_id=%s ORDER BY id DESC""",
                          (asset_id,)).fetchall()
        inst = c.execute("SELECT * FROM instruments WHERE id=%s", (s.asset["instrument_id"],)).fetchone() \
            if s.asset["instrument_id"] else None
    seen = set()
    for r in rows:  # first row per valid_date is the effective one
        r["effective"] = r["valid_date"] not in seen
        seen.add(r["valid_date"])
        for k in ("quantity", "unit_price", "value"):
            r[k] = float(r[k]) if r[k] is not None else None
    first = s.obs_dates[0] if s.obs_dates else date.today()
    end = date.today()
    span = (end - first).days
    step = 1 if span < 800 else 3
    pts = []
    d = first
    while d <= end:
        p = lg.position(s, d)
        if p:
            pts.append({"date": d, "value": round(p["value"], 2), "price": p["price"], "quantity": p["quantity"]})
        d += timedelta(days=step)
    return {"asset": s.asset, "instrument": inst, "position": lg.position(s, end), "observations": rows,
            "series": pts, "audit": audit}


class AssetIn(BaseModel):
    name: str
    category: str
    institution: str | None = None
    unit: str | None = None
    liquidity: str | None = None
    group_label: str | None = None
    include_in_networth: bool = True
    notes: str | None = None
    instrument_id: int | None = None
    instrument_name: str | None = None
    instrument_symbol: str | None = None
    valid_date: str | None = None
    quantity: float | None = None
    unit_price: float | None = None
    value: float | None = None          # in `currency` (non-instrument assets)
    currency: str = "EUR"


@app.post("/api/assets")
def create_asset(a: AssetIn):
    d = to_date(a.valid_date)
    cur = "EUR" if (a.instrument_id or a.instrument_name) else a.currency.upper()
    eur, orig = _convert(a.value, cur, None, d) if a.value is not None else (None, None)
    orig = orig or {}
    with conn() as c:
        iid = a.instrument_id
        if iid is None and a.instrument_name:
            iid = c.execute(
                """INSERT INTO instruments (name, kind, symbol, price_status) VALUES (%s,%s,%s,%s)
                   ON CONFLICT (name, variant) DO UPDATE SET name=excluded.name RETURNING id""",
                (a.instrument_name, a.category, a.instrument_symbol or None,
                 "pending" if a.instrument_symbol else "manual")).fetchone()["id"]
        key = f"user:{int(time.time() * 1000)}"
        aid = c.execute(
            """INSERT INTO assets (key, name, category, institution, instrument_id, unit, liquidity, group_label,
                                   include_in_networth, notes, sort_order, currency)
               VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,99999,%s) RETURNING id""",
            (key, a.name, a.category, a.institution, iid, a.unit, a.liquidity, a.group_label,
             a.include_in_networth, a.notes, cur)).fetchone()["id"]
        if a.value is not None or a.quantity is not None:
            bid = batch(c, "edit", f"Neu: {a.name}", d)
            val = eur if a.value is not None else (a.quantity or 0) * (a.unit_price or 0)
            c.execute("""INSERT INTO observations (asset_id, valid_date, quantity, unit_price, value, batch_id,
                                                  orig_amount, orig_currency, fx_rate)
                         VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                      (aid, d, dec(a.quantity), dec(a.unit_price), dec(val), bid,
                       orig.get("orig_amount"), orig.get("orig_currency"), orig.get("fx_rate")))
        c.commit()
    if a.instrument_symbol:
        threading.Thread(target=prices.run, kwargs={"full": True, "only_id": iid}, daemon=True).start()
    return {"id": aid}


class AssetPatch(BaseModel):
    name: str | None = None
    category: str | None = None
    institution: str | None = None
    unit: str | None = None
    liquidity: str | None = None
    group_label: str | None = None
    include_in_networth: bool | None = None
    notes: str | None = None
    archived: bool | None = None
    currency: str | None = None         # only for non-instrument assets; applies to new entries


@app.patch("/api/assets/{asset_id}")
def patch_asset(asset_id: int, p: AssetPatch):
    fields = {k: v for k, v in p.model_dump().items() if v is not None}
    if "currency" in fields:
        fields["currency"] = fields["currency"].upper()
        if fields["currency"] not in fx.CURRENCIES:
            raise HTTPException(400, "Währung nicht unterstützt")
    if not fields:
        return {"ok": True}
    sets = ", ".join(f"{k}=%({k})s" for k in fields)
    with conn() as c:
        c.execute(f"UPDATE assets SET {sets} WHERE id=%(id)s", {**fields, "id": asset_id})
        c.commit()
    return {"ok": True}


class CheckinItem(BaseModel):
    asset_id: int
    quantity: float | None = None
    unit_price: float | None = None
    value: float | None = None          # in `currency` (default: the asset's currency)
    currency: str | None = None


class CheckinIn(BaseModel):
    valid_date: str
    note: str | None = None
    items: list[CheckinItem]


@app.post("/api/checkin")
def checkin(ci: CheckinIn):
    d = to_date(ci.valid_date)
    lg = Ledger()
    written = 0
    with conn() as c:
        bid = batch(c, "checkin", ci.note or f"Check-in {d:%d.%m.%Y}", d)
        for it in ci.items:
            s = lg.assets.get(it.asset_id)
            if not s:
                continue
            pos = lg.position(s, d)
            is_inst = bool(s.asset["instrument_id"])
            if is_inst:
                q = it.quantity if it.quantity is not None else (pos or {}).get("quantity")
                price = it.unit_price
                if pos and q == pos["quantity"] and price is None:
                    continue
                ref_price = price if price is not None else (pos or {}).get("price") or 0
                val = (q or 0) * ref_price
                c.execute("""INSERT INTO observations (asset_id, valid_date, quantity, unit_price, value, batch_id)
                             VALUES (%s,%s,%s,%s,%s,%s)""",
                          (it.asset_id, d, dec(q), dec(price), dec(round(val, 6)), bid))
            else:
                if it.value is None:
                    continue
                cur = (it.currency or s.asset["currency"] or "EUR").upper()
                if pos and (pos.get("orig_currency") or "EUR") == cur:
                    before = pos["orig_amount"] if cur != "EUR" else pos["value"]
                    if abs(before - it.value) < 0.005:
                        continue
                eur, orig = _convert(it.value, cur, None, d)
                orig = orig or {}
                c.execute("""INSERT INTO observations (asset_id, valid_date, quantity, value, batch_id,
                                                      orig_amount, orig_currency, fx_rate)
                             VALUES (%s,%s,%s,%s,%s,%s,%s,%s)""",
                          (it.asset_id, d, dec(it.quantity), dec(eur), bid,
                           orig.get("orig_amount"), orig.get("orig_currency"), orig.get("fx_rate")))
            written += 1
        c.commit()
    return {"batch_id": bid, "written": written}


class ObsCorrection(BaseModel):
    quantity: float | None = None
    unit_price: float | None = None
    value: float | None = None          # in `currency` (default: currency of the corrected entry)
    currency: str | None = None
    note: str | None = None


@app.post("/api/observations/{obs_id}/correct")
def correct_observation(obs_id: int, oc: ObsCorrection):
    with conn() as c:
        o = c.execute("SELECT * FROM observations WHERE id=%s", (obs_id,)).fetchone()
        if not o:
            raise HTTPException(404)
        bid = batch(c, "edit", oc.note or "Korrektur", o["valid_date"])
        val, orig = oc.value, {}
        if val is not None:
            cur = oc.currency or o["orig_currency"] or "EUR"
            # same currency as before: keep the rate of that day
            keep = float(o["fx_rate"]) if o["fx_rate"] is not None and cur == o["orig_currency"] else None
            val, orig = _convert(val, cur, keep, o["valid_date"])
            orig = orig or {}
        elif oc.quantity is not None:
            val = oc.quantity * (oc.unit_price if oc.unit_price is not None else float(o["unit_price"] or 0))
        c.execute("""INSERT INTO observations (asset_id, valid_date, quantity, unit_price, value, note, batch_id,
                                              orig_amount, orig_currency, fx_rate)
                     VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                  (o["asset_id"], o["valid_date"], dec(oc.quantity), dec(oc.unit_price), dec(val),
                   oc.note or f"Korrektur von #{obs_id}", bid,
                   orig.get("orig_amount"), orig.get("orig_currency"), orig.get("fx_rate")))
        c.commit()
    return {"ok": True}


class TradeIn(BaseModel):
    side: str                           # buy / sell / set
    quantity: float                     # buy / sell: units traded; set: the new total
    valid_date: str | None = None
    unit_price: float | None = None     # execution price in EUR; empty = market / last known price
    note: str | None = None


TRADE_LABELS = {"buy": "Kauf", "sell": "Verkauf", "set": "Bestand"}


@app.post("/api/assets/{asset_id}/trade")
def trade_asset(asset_id: int, t: TradeIn):
    """Bought / sold units of an instrument asset (ETF, stock, crypto ...). Appends a new observation
    with the new total quantity, so the history shows the change and nothing is overwritten."""
    if t.side not in TRADE_LABELS:
        raise HTTPException(400, "Unbekannte Art (Kauf / Verkauf / Bestand)")
    if t.quantity < 0 or (t.side != "set" and t.quantity == 0):
        raise HTTPException(400, "Menge muss größer als 0 sein")
    if t.unit_price is not None and t.unit_price < 0:
        raise HTTPException(400, "Kurs darf nicht negativ sein")
    d = to_date(t.valid_date)
    if d > date.today():
        raise HTTPException(400, "Datum liegt in der Zukunft")
    lg = Ledger()
    s = lg.assets.get(asset_id)
    if not s:
        raise HTTPException(404)
    if not s.asset["instrument_id"]:
        raise HTTPException(400, "Nur für Wertpapiere mit Menge (ETF, Aktie, Krypto ...)")
    if any(od > d for od in s.obs_dates):
        raise HTTPException(409, "Es gibt spätere Einträge für diese Position. Bitte mit dem heutigen Datum "
                                 "erfassen oder den späteren Eintrag korrigieren.")
    pos = lg.position(s, d)
    old_q = Decimal(str((pos or {}).get("quantity") or 0))
    q = Decimal(str(t.quantity))
    new_q = old_q + q if t.side == "buy" else old_q - q if t.side == "sell" else q
    if new_q < 0:
        raise HTTPException(400, f"Verkauf größer als der Bestand ({old_q.normalize():f})")
    delta = new_q - old_q
    if delta == 0 and t.unit_price is None:
        raise HTTPException(400, "Keine Änderung der Menge")
    ref_price = t.unit_price if t.unit_price is not None else (pos or {}).get("price") or 0
    value = new_q * Decimal(str(ref_price))
    a = s.asset
    dtxt = format(delta.normalize(), "+f")
    label = f"{TRADE_LABELS[t.side]}: {dtxt} {a['unit'] or 'Stück'} {a['name']}"
    note = f"{TRADE_LABELS[t.side]} {dtxt}" + (f" · {t.note}" if t.note else "")
    with conn() as c:
        bid = batch(c, "trade", label, d)
        c.execute("""INSERT INTO observations (asset_id, valid_date, quantity, unit_price, value, note, batch_id)
                     VALUES (%s,%s,%s,%s,%s,%s,%s)""",
                  (asset_id, d, new_q, dec(t.unit_price), round(value, 6), note, bid))
        if new_q > 0 and a["archived"]:
            c.execute("UPDATE assets SET archived=false WHERE id=%s", (asset_id,))
        c.commit()
    return {"ok": True, "batch_id": bid, "old_quantity": float(old_q), "new_quantity": float(new_q)}


class AssetClose(BaseModel):
    valid_date: str | None = None
    note: str | None = None


@app.post("/api/assets/{asset_id}/close")
def close_asset(asset_id: int, b: AssetClose):
    """Sold / account closed: balance 0 from valid_date on, the history before stays."""
    d = to_date(b.valid_date)
    with conn() as c:
        a = c.execute("SELECT * FROM assets WHERE id=%s", (asset_id,)).fetchone()
        if not a:
            raise HTTPException(404)
        bid = batch(c, "edit", b.note or f"Geschlossen: {a['name']}", d)
        is_inst = bool(a["instrument_id"])
        cur = None if is_inst or a["currency"] == "EUR" else a["currency"]
        c.execute("""INSERT INTO observations (asset_id, valid_date, quantity, value, note, batch_id,
                                              orig_amount, orig_currency)
                     VALUES (%s,%s,%s,0,%s,%s,%s,%s)""",
                  (asset_id, d, 0 if is_inst else None, b.note or "Position geschlossen", bid,
                   0 if cur else None, cur))
        c.execute("UPDATE assets SET archived=true WHERE id=%s", (asset_id,))
        c.commit()
    return {"ok": True}


@app.post("/api/assets/{asset_id}/delete")
def delete_asset(asset_id: int):
    """Created by mistake: every entry gets a tombstone, so the asset disappears from all
    dates. Nothing is physically deleted - the entries stay in the history / audit trail."""
    with conn() as c:
        a = c.execute("SELECT * FROM assets WHERE id=%s", (asset_id,)).fetchone()
        if not a:
            raise HTTPException(404)
        dates = [r["valid_date"] for r in c.execute(
            """SELECT valid_date FROM (
                   SELECT DISTINCT ON (valid_date) valid_date, is_deleted FROM observations WHERE asset_id=%s
                   ORDER BY valid_date, recorded_at DESC, id DESC) x
               WHERE NOT is_deleted ORDER BY 1""", (asset_id,))]
        bid = batch(c, "edit", f"Gelöscht: {a['name']}", date.today())
        for d in dates:
            c.execute("""INSERT INTO observations (asset_id, valid_date, is_deleted, note, batch_id)
                         VALUES (%s,%s,true,%s,%s)""", (asset_id, d, "Position gelöscht", bid))
        c.execute("UPDATE assets SET archived=true WHERE id=%s", (asset_id,))
        c.commit()
    return {"ok": True, "removed": len(dates)}


@app.post("/api/observations/{obs_id}/delete")
def delete_observation(obs_id: int):
    with conn() as c:
        o = c.execute("SELECT * FROM observations WHERE id=%s", (obs_id,)).fetchone()
        if not o:
            raise HTTPException(404)
        bid = batch(c, "edit", "Eintrag entfernt", o["valid_date"])
        c.execute("""INSERT INTO observations (asset_id, valid_date, is_deleted, note, batch_id)
                     VALUES (%s,%s,true,%s,%s)""", (o["asset_id"], o["valid_date"], f"entfernt #{obs_id}", bid))
        c.commit()
    return {"ok": True}


# ------------------------------------------------------------------ change log

@app.get("/api/changes")
def changes(limit: int = 200):
    with conn() as c:
        rows = c.execute(
            """SELECT b.*, (SELECT count(*) FROM observations o WHERE o.batch_id=b.id) AS n_observations,
                           (SELECT count(*) FROM plan_values v WHERE v.batch_id=b.id) AS n_plan
               FROM batches b ORDER BY b.recorded_at DESC, b.id DESC LIMIT %s""", (limit,)).fetchall()
        audit = c.execute(
            """SELECT * FROM audit_log WHERE changed_at > coalesce((SELECT max(recorded_at) FROM batches WHERE kind='import'), '-infinity'::timestamptz)
               ORDER BY id DESC LIMIT %s""", (limit,)).fetchall()
    return {"batches": rows, "audit": audit}


@app.get("/api/batches/{batch_id}")
def batch_detail(batch_id: int):
    with conn() as c:
        b = c.execute("SELECT * FROM batches WHERE id=%s", (batch_id,)).fetchone()
        if not b:
            raise HTTPException(404)
        obs = c.execute(
            """SELECT o.*, a.name, a.category, a.instrument_id,
                      (SELECT row_to_json(p) FROM (
                          SELECT p.value, p.quantity, p.unit_price, p.valid_date FROM observations p
                          WHERE p.asset_id=o.asset_id AND p.recorded_at < o.recorded_at
                            AND p.valid_date <= o.valid_date AND NOT p.is_deleted
                          ORDER BY p.valid_date DESC, p.recorded_at DESC LIMIT 1) p) AS previous
               FROM observations o JOIN assets a ON a.id=o.asset_id
               WHERE o.batch_id=%s ORDER BY abs(coalesce(o.value,0)) DESC""", (batch_id,)).fetchall()
        plan = c.execute(
            """SELECT v.*, l.name, l.kind, s.name AS scenario FROM plan_values v
               JOIN plan_lines l ON l.id=v.line_id JOIN scenarios s ON s.id=v.scenario_id
               WHERE v.batch_id=%s ORDER BY l.kind, l.sort_order""", (batch_id,)).fetchall()
    for o in obs:
        for k in ("quantity", "unit_price", "value"):
            o[k] = float(o[k]) if o[k] is not None else None
    for v in plan:
        v["monthly_amount"] = float(v["monthly_amount"])
    return {"batch": b, "observations": obs, "plan_values": plan}


# ------------------------------------------------------------------ instruments & prices

@app.get("/api/instruments")
def instruments():
    with conn() as c:
        rows = c.execute(
            """SELECT i.*, (SELECT max(price_date) FROM prices p WHERE p.instrument_id=i.id AND p.source='yahoo:'||i.symbol) AS last_price_date,
                      (SELECT price_eur FROM prices p WHERE p.instrument_id=i.id AND p.source='yahoo:'||i.symbol
                       ORDER BY price_date DESC, fetched_at DESC LIMIT 1) AS last_price,
                      (SELECT count(*) FROM assets a WHERE a.instrument_id=i.id) AS n_assets
               FROM instruments i ORDER BY i.kind, i.name""").fetchall()
    for r in rows:
        r["price_factor"] = float(r["price_factor"])
        r["last_price"] = float(r["last_price"]) * r["price_factor"] if r["last_price"] is not None else None
    return rows


class InstrumentPatch(BaseModel):
    symbol: str | None = None
    isin: str | None = None
    price_factor: float | None = None
    accept: bool | None = None


@app.patch("/api/instruments/{iid}")
def patch_instrument(iid: int, p: InstrumentPatch):
    with conn() as c:
        cur = c.execute("SELECT * FROM instruments WHERE id=%s", (iid,)).fetchone()
        if not cur:
            raise HTTPException(404)
        if p.symbol is not None:
            sym = p.symbol.strip() or None
            c.execute("UPDATE instruments SET symbol=%s, price_status=%s, price_message=NULL WHERE id=%s",
                      (sym, "pending" if sym else "manual", iid))
        if p.isin is not None:
            c.execute("UPDATE instruments SET isin=%s WHERE id=%s", (p.isin.strip() or None, iid))
        if p.price_factor is not None:
            c.execute("UPDATE instruments SET price_factor=%s WHERE id=%s", (p.price_factor, iid))
        if p.accept is not None:
            c.execute("UPDATE instruments SET price_status=%s WHERE id=%s",
                      ("accepted" if p.accept else "pending", iid))
        c.commit()
    if p.symbol:
        return {"ok": True, "result": prices.run(full=True, only_id=iid)}
    return {"ok": True}


@app.get("/api/instruments/{iid}/prices")
def instrument_prices(iid: int):
    with conn() as c:
        inst = c.execute("SELECT * FROM instruments WHERE id=%s", (iid,)).fetchone()
        fetched = c.execute(
            """SELECT DISTINCT ON (price_date) price_date AS date, price_eur * %s AS price FROM prices
               WHERE instrument_id=%s AND source=%s ORDER BY price_date, fetched_at DESC""",
            (inst["price_factor"], iid, f"yahoo:{inst['symbol']}")).fetchall()
        manual = c.execute(
            """SELECT DISTINCT ON (o.valid_date) o.valid_date AS date, o.unit_price AS price FROM observations o
               JOIN assets a ON a.id=o.asset_id WHERE a.instrument_id=%s AND o.unit_price IS NOT NULL
               ORDER BY o.valid_date, o.recorded_at DESC""", (iid,)).fetchall()
    return {"fetched": [{"date": r["date"], "price": float(r["price"])} for r in fetched],
            "manual": [{"date": r["date"], "price": float(r["price"])} for r in manual]}


@app.post("/api/prices/run")
def run_prices(full: bool = False):
    return prices.run(full=full)


# ------------------------------------------------------------------ plan

@app.get("/api/plan")
def plan(scenario: int | None = None, on: str | None = None, known_at: str | None = None):
    p = Plan(to_ts(known_at))
    sid = scenario or p.base_id()
    if sid not in p.scenarios:
        raise HTTPException(404)
    res = p.evaluate(sid, to_date(on))
    res["scenario"] = p.scenarios[sid]
    res["change_dates"] = p.change_dates(sid)
    return res


@app.get("/api/plan/compare")
def plan_compare(on: str | None = None):
    p = Plan()
    d = to_date(on)
    return [{"scenario": s, **{k: v for k, v in p.evaluate(sid, d).items() if k != "lines"}}
            for sid, s in p.scenarios.items()]


@app.get("/api/plan/history")
def plan_history(scenario: int | None = None):
    p = Plan()
    sid = scenario or p.base_id()
    out = []
    for d in p.change_dates(sid):
        e = p.evaluate(sid, d)
        out.append({"date": d, "income": e["income"], "consumption": e["consumption"], "saving": e["saving"],
                    "free_cashflow": e["free_cashflow"], "savings_rate": e["savings_rate"],
                    **{f"t_{k}": v for k, v in e["totals"].items()}})
    return out


@app.get("/api/plan/lines/{line_id}/history")
def plan_line_history(line_id: int):
    with conn() as c:
        return [dict(r, monthly_amount=float(r["monthly_amount"])) for r in c.execute(
            """SELECT v.*, s.name AS scenario FROM plan_values v JOIN scenarios s ON s.id=v.scenario_id
               WHERE v.line_id=%s ORDER BY v.valid_date DESC, v.recorded_at DESC""", (line_id,))]


class PlanValueIn(BaseModel):
    scenario_id: int
    line_id: int | None = None
    name: str | None = None
    kind: str | None = None
    valid_date: str | None = None
    monthly_amount: float = 0          # in `currency`
    currency: str = "EUR"              # EUR or IDR; converted to EUR at entry
    fx_rate: float | None = None       # units per EUR; omitted = today's rate
    active: bool = True
    note: str | None = None


def _convert(amount: float, currency: str, rate: float | None, on: date | None = None):
    try:
        return fx.to_eur(amount, currency, rate, on)
    except ValueError as e:
        raise HTTPException(400, str(e)) from e


@app.get("/api/fx")
def fx_rate(currency: str = "IDR", on: str | None = None):
    try:
        return fx.rate(currency, to_date(on))
    except ValueError as e:
        raise HTTPException(400, str(e)) from e


@app.post("/api/plan/values")
def set_plan_value(v: PlanValueIn):
    d = to_date(v.valid_date)
    with conn() as c:
        lid = v.line_id
        if lid is None:
            if not v.name or v.kind not in KINDS:
                raise HTTPException(400, "name und kind erforderlich")
            lid = c.execute(
                """INSERT INTO plan_lines (key, name, kind, sort_order) VALUES (%s,%s,%s,9999)
                   ON CONFLICT (key) DO UPDATE SET name=excluded.name RETURNING id""",
                (f"user:{v.kind}:{int(time.time() * 1000)}", v.name.strip(), v.kind)).fetchone()["id"]
        elif v.name:
            c.execute("UPDATE plan_lines SET name=%s WHERE id=%s", (v.name.strip(), lid))
        sname = c.execute("SELECT name FROM scenarios WHERE id=%s", (v.scenario_id,)).fetchone()["name"]
        lname = c.execute("SELECT name FROM plan_lines WHERE id=%s", (lid,)).fetchone()["name"]
        eur, orig = _convert(v.monthly_amount, v.currency, v.fx_rate)
        orig = orig or {}
        bid = batch(c, "plan", f"Budget {sname}: {lname}", d)
        c.execute("""INSERT INTO plan_values (line_id, scenario_id, valid_date, monthly_amount, active, note, batch_id,
                                             orig_amount, orig_currency, fx_rate)
                     VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                  (lid, v.scenario_id, d, dec(eur), v.active, v.note, bid,
                   orig.get("orig_amount"), orig.get("orig_currency"), orig.get("fx_rate")))
        c.commit()
    return {"ok": True, "line_id": lid}


class ScenarioIn(BaseModel):
    name: str
    parent_id: int | None = None
    description: str | None = None
    fire_consumption: float | None = None


class ScenarioPatch(BaseModel):
    fire_consumption: float | None = None
    description: str | None = None


def fire_consumption(p: Plan, sid: int, ev: dict) -> tuple[float, int | None]:
    """Consumption after FIRE for a scenario (own value, else the nearest parent's, else the plan).
    Returns (amount, id of the scenario that defines it or None)."""
    cur = sid
    while cur is not None:
        s = p.scenarios[cur]
        if s.get("fire_consumption") is not None:
            return float(s["fire_consumption"]), cur
        cur = s["parent_id"]
    return float(ev["consumption"]), None


@app.post("/api/scenarios")
def create_scenario(s: ScenarioIn):
    with conn() as c:
        sid = c.execute("""INSERT INTO scenarios (name, parent_id, description, fire_consumption)
                           VALUES (%s,%s,%s,%s) RETURNING id""",
                        (s.name, s.parent_id, s.description, s.fire_consumption)).fetchone()["id"]
        c.commit()
    return {"id": sid}


@app.patch("/api/scenarios/{sid}")
def patch_scenario(sid: int, s: ScenarioPatch):
    fields = s.model_dump(exclude_unset=True)
    if not fields:
        return {"ok": True}
    with conn() as c:   # metadata: the audit trigger records the old row
        sets = ", ".join(f"{k}=%s" for k in fields)
        c.execute(f"UPDATE scenarios SET {sets} WHERE id=%s", (*fields.values(), sid))
        c.commit()
    return {"ok": True}


# ------------------------------------------------------------------ projection

INVESTED = {"cash", "stock", "fund", "bond", "crypto", "metal", "other", "liability"}  # bAV: not withdrawable


@app.get("/api/projection")
def projection(scenario: int | None = None, include_free: bool = True, extra_monthly: float = 0,
               expected_return: float | None = None):
    st = settings_dict()
    p = Plan()
    sid = scenario or int(st.get("projection_scenario") or p.base_id())
    ev = p.evaluate(sid, date.today())
    lg = Ledger()
    today = date.today()
    summ = lg.summary(today)
    invested = sum(v for k, v in summ["by_category"].items() if k in INVESTED)
    r = float(expected_return if expected_return is not None else st.get("expected_return", 0.06))
    infl = float(st.get("inflation", 0.02))
    wr = float(st.get("withdrawal_rate", 0.035))
    tax = float(st.get("tax_factor", 0.8145))
    birth = int(st.get("birth_year", today.year - 30))
    ret_age = float(st.get("retirement_age", 67))
    monthly = ev["saving"] + (max(ev["free_cashflow"], 0) if include_free else 0) + extra_monthly
    consumption, _ = fire_consumption(p, sid, ev)
    rows, value, fi_year = [], invested, None
    age0 = today.year - birth
    for t in range(0, int(max(95 - age0, 1)) + 1):
        year = today.year + t
        age = age0 + t
        target = consumption * 12 * (1 + infl) ** t / wr / tax
        if t > 0:
            value = value * (1 + r)
            if age <= ret_age:
                value += 12 * monthly * (1 + infl) ** (t - 1)
            else:
                value -= consumption * 12 * (1 + infl) ** t / tax
        if fi_year is None and value >= target:
            fi_year = year
        deflator = (1 + infl) ** t
        rows.append({"year": year, "age": age, "value": round(value, 0),
                     "value_real": round(value / deflator, 0), "target": round(target, 0),
                     "target_real": round(target / deflator, 0),
                     "monthly_income": round(max(value, 0) * wr * tax / 12, 0),
                     "monthly_income_real": round(max(value, 0) * wr * tax / 12 / deflator, 0)})
    hist = [{"date": h["date"], "net_worth": sum(v for k, v in h.items() if k in INVESTED)}
            for h in lg.series(lg.first_date() or today, today, 30)]
    passive = invested * wr * tax / 12
    fixed = ev["totals"]["fixed"]
    levels = [
        {"label": "Fixkosten gedeckt", "need": fixed},
        {"label": "Gesamter Konsum gedeckt", "need": consumption},
        {"label": "Netto-Einkommen ersetzt", "need": ev["income"]},
    ]
    for lv in levels:
        lv["coverage"] = passive / lv["need"] if lv["need"] else None
        lv["capital_needed"] = lv["need"] * 12 / wr / tax
    return {
        "scenario": p.scenarios[sid], "start_value": invested, "net_worth": summ["net_worth"],
        "monthly_saving": monthly, "consumption": consumption, "income": ev["income"],
        "assumptions": {"expected_return": r, "inflation": infl, "withdrawal_rate": wr, "tax_factor": tax,
                        "birth_year": birth, "retirement_age": ret_age},
        "fi_year": fi_year, "fi_age": (fi_year - birth) if fi_year else None, "rows": rows,
        "history": [{"date": h["date"], "net_worth": h["net_worth"]} for h in hist],
        "passive_income": passive, "levels": levels,
    }


def _num_list(x: str | None):
    if not x:
        return None
    return [float(v) for v in x.split(",")]


@app.get("/api/market-stats")
def market_stats():
    st = settings_dict()
    with conn() as c:
        empty = c.execute("SELECT count(*) AS n FROM monthly_returns").fetchone()["n"] == 0
    if empty:
        montecarlo.refresh_market_data(force=True)
    pf = montecarlo.portfolio(st)
    return {
        "classes": pf["stats"], "keys": pf["keys"], "corr": pf["corr"].round(3).tolist(),
        "weights": pf["weights"].round(4).tolist(), "invested": pf["invested"],
        "portfolio_mu": pf["portfolio_mu"], "portfolio_sigma": pf["portfolio_sigma"],
        "window": pf["window"], "prior_uncertainty": float(st.get("mc_prior_uncertainty", 0.015)),
    }


@app.post("/api/market-stats/refresh")
def market_stats_refresh():
    return montecarlo.refresh_market_data(force=True)


def _pension_returns(info: dict, pf: dict):
    """Expected nominal return after costs of the bAV fund and the AVD (for display)."""
    import numpy as np
    for prefix in ("bav", "avd"):
        wf = montecarlo.fund_weights(pf["keys"], info[f"{prefix}_equity_share"])
        mu = float(wf @ pf["mu"]) - info[f"{prefix}_costs"]
        sigma = float(np.sqrt(wf @ pf["cov"] @ wf))
        info[f"{prefix}_expected_return"] = mu
        info[f"{prefix}_volatility"] = sigma


@app.get("/api/montecarlo")
def monte_carlo(scenario: int | None = None, include_free: bool = True, extra_monthly: float = 0,
                stop_age: float | None = None, weights: str | None = None, paths: int = 2000,
                use_events: bool = True):
    st = settings_dict()
    p = Plan()
    sid = scenario or int(st.get("projection_scenario") or p.base_id())
    ev = p.evaluate(sid, date.today())
    pf = montecarlo.portfolio(st)
    w = pf["weights"]
    custom = _num_list(weights)
    if custom and len(custom) == len(w) and sum(custom) > 0:
        import numpy as np
        w = np.array(custom) / sum(custom)
    today = date.today()
    birth = int(st.get("birth_year", today.year - 30))
    age0 = today.year - birth + (today.timetuple().tm_yday / 365.0)
    ret_age = float(st.get("retirement_age", 67))
    bav_contrib = pension.bav_monthly_contribution(ev)
    avd_contrib = pension.avd_monthly_total(st)
    # bAV and Altersvorsorgedepot contributions are locked away, not paid into the portfolio
    monthly = (ev["saving"] - bav_contrib - avd_contrib + (max(ev["free_cashflow"], 0) if include_free else 0)
               + extra_monthly)
    horizon = float(st.get("horizon_age", 95))
    stop = stop_age or ret_age
    months = int(round((horizon - age0) * 12))
    n_paths = max(200, min(paths, 10000))
    logret = montecarlo.class_log_returns(pf, months + 1, n_paths)
    pens, pens_info = pension.schedule(
        st, keys=pf["keys"], logret=logret, age_now=age0, stop_age=stop, sim_start_age=age0, months=months,
        bav_value=pf["bav_value"], bav_contribution=bav_contrib,
        persons=pension.avd_persons(st, pf["avd_assets"], birth), inflation=float(st.get("inflation", 0.02)))
    _pension_returns(pens_info, pf)
    fc, fc_from = fire_consumption(p, sid, ev)
    evs = life_events.load() if use_events else []
    cfs = life_events.cashflows(evs, months=months, paths=n_paths) if evs else None
    res = montecarlo.simulate(
        pf, weights=w, age0=age0, horizon_age=horizon, cashflows=cfs, logret=logret,
        stop_age=stop, contribution=monthly, consumption=fc, pension_real=pens,
        inflation=float(st.get("inflation", 0.02)), tax=float(st.get("tax_factor", 0.8145)),
        wr=float(st.get("withdrawal_rate", 0.035)), paths=n_paths,
    )
    port_mu = float(w @ pf["mu"])
    import math
    port_sigma = float(math.sqrt(w @ pf["cov"] @ w))
    return {**res, "scenario": p.scenarios[sid], "monthly_saving": monthly, "consumption": fc,
            "plan_consumption": ev["consumption"], "fire_consumption_from": fc_from,
            "start_value": pf["invested"], "weights": [round(float(x), 4) for x in w],
            "portfolio_mu": port_mu, "portfolio_sigma": port_sigma, "stop_age": stop_age or ret_age,
            "pension_age": ret_age, "pension": pens_info, "bav_value": pf["bav_value"],
            "avd_contribution": avd_contrib,
            "events": [{"name": e["name"], "date": e["event_date"], "amount": e["amount"]} for e in evs]}

# ------------------------------------------------------------------ life events

class EventIn(BaseModel):
    name: str
    event_date: str
    amount: float                      # in `currency`
    currency: str = "EUR"
    fx_rate: float | None = None       # units per EUR; omitted = today's rate
    monthly: bool = False
    duration_months: int = 1
    probability: float = 1.0
    active: bool = True
    notes: str | None = None


@app.get("/api/events")
def list_events():
    return life_events.summary(life_events.load(active_only=False))


@app.post("/api/events")
def create_event(e: EventIn):
    with conn() as c:
        eur, orig = _convert(e.amount, e.currency, e.fx_rate)
        orig = orig or {}
        eid = c.execute(
            """INSERT INTO life_events (name, event_date, amount, monthly, duration_months, probability, active, notes,
                                      orig_amount, orig_currency, fx_rate)
               VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
            (e.name, to_date(e.event_date), eur, e.monthly, max(e.duration_months, 1),
             min(max(e.probability, 0), 1), e.active, e.notes,
             orig.get("orig_amount"), orig.get("orig_currency"), orig.get("fx_rate"))).fetchone()["id"]
        c.commit()
    return {"id": eid}


@app.put("/api/events/{eid}")
def update_event(eid: int, e: EventIn):
    with conn() as c:
        eur, orig = _convert(e.amount, e.currency, e.fx_rate)
        orig = orig or {}
        c.execute(
            """UPDATE life_events SET name=%s, event_date=%s, amount=%s, monthly=%s, duration_months=%s,
                      probability=%s, active=%s, notes=%s, orig_amount=%s, orig_currency=%s, fx_rate=%s WHERE id=%s""",
            (e.name, to_date(e.event_date), eur, e.monthly, max(e.duration_months, 1),
             min(max(e.probability, 0), 1), e.active, e.notes,
             orig.get("orig_amount"), orig.get("orig_currency"), orig.get("fx_rate"), eid))
        c.commit()
    return {"ok": True}


@app.delete("/api/events/{eid}")
def delete_event(eid: int):
    with conn() as c:   # metadata: the audit trigger keeps the deleted row in audit_log
        c.execute("DELETE FROM life_events WHERE id=%s", (eid,))
        c.commit()
    return {"ok": True}


# ------------------------------------------------------------------ withdrawal calculator

@app.get("/api/withdrawal")
def withdrawal_calc(start_age: float | None = None, start_value: float | None = None,
                    consumption: float | None = None, strategy: str = "fixed",
                    use_floor: bool = True, use_events: bool = True,
                    weights: str | None = None, scenario: int | None = None):
    import numpy as np
    if strategy not in ("fixed", "percent", "guardrails"):
        raise HTTPException(400, "strategy: fixed | percent | guardrails")
    st = settings_dict()
    p = Plan()
    sid = scenario or int(st.get("projection_scenario") or p.base_id())
    ev = p.evaluate(sid, date.today())
    pf = montecarlo.portfolio(st)
    w = pf["weights"]
    custom = _num_list(weights)
    if custom and len(custom) == len(w) and sum(custom) > 0:
        w = np.array(custom) / sum(custom)
    today = date.today()
    birth = int(st.get("birth_year", today.year - 30))
    age_now = today.year - birth + today.timetuple().tm_yday / 365.0
    sa = max(start_age if start_age is not None else age_now, age_now)
    horizon = float(st.get("horizon_age", 95))
    paths = 2000
    months = max(int(round((horizon - sa) * 12)), 12)
    evs = life_events.load() if use_events else []
    offset = int(round((sa - age_now) * 12))
    cfs = life_events.cashflows(evs, months=months, paths=paths, start_month_offset=offset) if evs else None
    # shared market shocks from today: accumulation of bAV / AVD until FIRE, then the withdrawal phase
    logret = montecarlo.class_log_returns(pf, offset + months + 1, paths)
    pens, pens_info = pension.schedule(
        st, keys=pf["keys"], logret=logret, age_now=age_now, stop_age=sa, sim_start_age=sa, months=months,
        bav_value=pf["bav_value"], bav_contribution=pension.bav_monthly_contribution(ev),
        persons=pension.avd_persons(st, pf["avd_assets"], birth), inflation=float(st.get("inflation", 0.02)))
    _pension_returns(pens_info, pf)
    fc, fc_from = fire_consumption(p, sid, ev)
    w = np.where(np.array(pf["keys"]) == "pension", 0.0, w)
    growth = montecarlo.mix_growth(logret[offset:offset + months], w)
    res = withdrawal.simulate(
        pf, weights=w, start_age=sa, start_value=start_value if start_value is not None else pf["invested"],
        consumption=consumption if consumption is not None else fc, strategy=strategy,
        pension_real=pens, growth=growth,
        inflation=float(st.get("inflation", 0.02)), tax=float(st.get("tax_factor", 0.8145)),
        # in a cheaper FIRE scenario the German fixed costs would be a meaningless floor
        floor=(ev["totals"]["fixed"] * min(1.0, fc / ev["consumption"]) if ev["consumption"] else None)
        if (use_floor and strategy == "guardrails") else None,
        cashflows=cfs,
    )
    in_window = [e for e in evs if 0 <= life_events.months_from(today, e["event_date"]) - offset < months]
    return {**res, "age_now": age_now, "birth_year": birth, "invested_now": pf["invested"],
            "plan": {"consumption": ev["consumption"], "fixed": ev["totals"]["fixed"], "income": ev["income"],
                     "fire_consumption": fc, "fire_consumption_from": fc_from},
            "scenario": p.scenarios[sid],
            "pension_age": float(st.get("retirement_age", 67)), "tax_factor": float(st.get("tax_factor", 0.8145)),
            "pension": pens_info,
            "events": [{"name": e["name"], "date": e["event_date"], "amount": e["amount"], "monthly": e["monthly"],
                        "probability": e["probability"]} for e in in_window]}


# ------------------------------------------------------------------ Scalable Credit

@app.get("/api/credit")
def credit_calc(on: str | None = None, known_at: str | None = None, loan: float | None = None,
                history: bool = True):
    st = settings_dict()
    try:
        pf = montecarlo.portfolio(st)
        exp = {k: float(m) for k, m in zip(pf["keys"], pf["mu"])}
    except Exception:  # noqa: BLE001 - the expected return is only an extra
        log.exception("expected returns for the credit page")
        exp = None
    return credit.calculate(st, on=to_date(on), known_at=to_ts(known_at), planned_loan=loan,
                            with_history=history, expected_returns=exp)


@app.get("/api/settings")
def get_settings():
    with conn() as c:
        return c.execute("SELECT key, value, label FROM settings ORDER BY id").fetchall()


class SettingIn(BaseModel):
    value: float | int | str | dict


@app.put("/api/settings/{key}")
def put_setting(key: str, s: SettingIn):
    with conn() as c:
        c.execute("INSERT INTO settings (key, value) VALUES (%s,%s) ON CONFLICT (key) DO UPDATE SET value=excluded.value",
                  (key, json.dumps(s.value)))
        c.commit()
    return {"ok": True}


app.include_router(assistant.router)  # LLM chat + MCP server
app.include_router(tracking.router)    # expense tracking (/api/tx/...)


# ------------------------------------------------------------------ frontend

STATIC = Path(__file__).parent.parent / "static"
if STATIC.exists():
    app.mount("/assets", StaticFiles(directory=STATIC / "assets"), name="assets")

    @app.get("/{path:path}")
    def spa(path: str):
        f = STATIC / path
        if path and f.is_file():
            return FileResponse(f)
        return FileResponse(STATIC / "index.html")
