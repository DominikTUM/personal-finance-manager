"""Expense tracking: actual income and spending per month, plus a dashboard.

Every booking has a category, and
the category's kind keeps saving (Investment), one-off costs (e.g. a wedding) and business
costs apart from everyday consumption, so the savings rate and the budget comparison stay
meaningful. Amounts are EUR; IDR entries are converted at the rate of the booking date.
"""
from __future__ import annotations

from datetime import date, timedelta

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from . import fx
from .db import conn
from .plan import Plan

router = APIRouter(prefix="/api/tx")

OUT_KINDS = {"consumption": "Konsum", "special": "Sonderausgabe", "saving": "Investiert", "business": "Unternehmen"}
IN_KINDS = {"active": "Arbeitseinkommen", "passive": "Passives Einkommen", "other": "Sonstiges"}

# defaults for new categories (by name); everything else: consumption / other
DEFAULT_KIND = {
    ("out", "Investment"): "saving",
    ("out", "Unternehmen"): "business",
    ("in", "Gehalt"): "active",
    ("in", "Zinsen"): "passive", ("in", "Dividenden"): "passive",
    ("in", "Kapitalerträge"): "passive",
}
ALIASES: dict[str, str] = {}


def month_start(d: date) -> date:
    return d.replace(day=1)


def add_months(d: date, n: int) -> date:
    m = d.month - 1 + n
    return date(d.year + m // 12, m % 12 + 1, 1)


def parse_month(s: str | None) -> date:
    if not s:
        return month_start(date.today())
    y, m = s[:7].split("-")
    return date(int(y), int(m), 1)


def norm_category(name: str) -> str:
    n = " ".join(str(name).split())
    return ALIASES.get(n, n)


def get_category(c, direction: str, name: str) -> int:
    name = norm_category(name) or "Sonstiges"
    row = c.execute("SELECT id FROM tx_categories WHERE direction=%s AND lower(name)=lower(%s)",
                    (direction, name)).fetchone()
    if row:
        return row["id"]
    kind = DEFAULT_KIND.get((direction, name), "consumption" if direction == "out" else "other")
    return c.execute("INSERT INTO tx_categories (direction, name, kind, sort_order) VALUES (%s,%s,%s,999) RETURNING id",
                     (direction, name, kind)).fetchone()["id"]


def _row(r: dict) -> dict:
    for k in ("amount", "orig_amount", "fx_rate"):
        if r.get(k) is not None:
            r[k] = float(r[k])
    return r


# ------------------------------------------------------------------ categories

@router.get("/categories")
def categories():
    with conn() as c:
        rows = c.execute("""SELECT k.*, (SELECT count(*) FROM transactions t WHERE t.category_id=k.id) AS n
                            FROM tx_categories k ORDER BY direction, sort_order, name""").fetchall()
    return {"categories": rows, "out_kinds": OUT_KINDS, "in_kinds": IN_KINDS}


class CategoryIn(BaseModel):
    direction: str
    name: str
    kind: str | None = None


@router.post("/categories")
def create_category(k: CategoryIn):
    if k.direction not in ("in", "out"):
        raise HTTPException(400, "direction in/out")
    with conn() as c:
        cid = get_category(c, k.direction, k.name)
        if k.kind:
            c.execute("UPDATE tx_categories SET kind=%s WHERE id=%s", (k.kind, cid))
        c.commit()
    return {"id": cid}


class CategoryPatch(BaseModel):
    name: str | None = None
    kind: str | None = None
    archived: bool | None = None


@router.patch("/categories/{cid}")
def patch_category(cid: int, p: CategoryPatch):
    fields = p.model_dump(exclude_none=True)
    if "kind" in fields and fields["kind"] not in {**OUT_KINDS, **IN_KINDS}:
        raise HTTPException(400, "unbekannte Art")
    if fields:
        with conn() as c:
            c.execute(f"UPDATE tx_categories SET {', '.join(f'{k}=%s' for k in fields)} WHERE id=%s",
                      (*fields.values(), cid))
            c.commit()
    return {"ok": True}


# ------------------------------------------------------------------ bookings

@router.get("")
def list_tx(month: str | None = None):
    m = parse_month(month)
    with conn() as c:
        rows = c.execute(
            """SELECT t.*, k.name AS category, k.kind FROM transactions t JOIN tx_categories k ON k.id=t.category_id
               WHERE t.tx_date >= %s AND t.tx_date < %s ORDER BY t.tx_date, t.id""",
            (m, add_months(m, 1))).fetchall()
    return [_row(r) for r in rows]


@router.get("/suggestions")
def suggestions():
    """Known descriptions with their most recent category (for autocomplete)."""
    with conn() as c:
        return c.execute(
            """SELECT DISTINCT ON (lower(t.description), t.direction) t.description, t.direction, k.name AS category,
                      t.amount, t.orig_currency
               FROM transactions t JOIN tx_categories k ON k.id=t.category_id WHERE t.description <> ''
               ORDER BY lower(t.description), t.direction, t.tx_date DESC, t.id DESC""").fetchall()


class TxIn(BaseModel):
    tx_date: str
    direction: str = "out"
    amount: float                      # in `currency`
    currency: str = "EUR"
    fx_rate: float | None = None       # keep a stored rate on edits; omitted = rate of tx_date
    category: str
    description: str = ""
    recurring: bool = False
    note: str | None = None


def _values(c, t: TxIn):
    if t.direction not in ("in", "out"):
        raise HTTPException(400, "direction in/out")
    d = date.fromisoformat(t.tx_date[:10])
    try:
        eur, orig = fx.to_eur(t.amount, t.currency, t.fx_rate, d)
    except ValueError as e:
        raise HTTPException(400, str(e)) from e
    orig = orig or {}
    return (d, t.direction, round(eur, 2), get_category(c, t.direction, t.category), t.description.strip(),
            t.recurring, orig.get("orig_amount"), orig.get("orig_currency"), orig.get("fx_rate"), t.note)


@router.post("")
def create_tx(t: TxIn):
    with conn() as c:
        tid = c.execute(
            """INSERT INTO transactions (tx_date, direction, amount, category_id, description, recurring,
                                         orig_amount, orig_currency, fx_rate, note)
               VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id""", _values(c, t)).fetchone()["id"]
        c.commit()
    return {"id": tid}


@router.put("/{tid}")
def update_tx(tid: int, t: TxIn):
    with conn() as c:
        c.execute(
            """UPDATE transactions SET tx_date=%s, direction=%s, amount=%s, category_id=%s, description=%s,
                      recurring=%s, orig_amount=%s, orig_currency=%s, fx_rate=%s, note=%s WHERE id=%s""",
            (*_values(c, t), tid))
        c.commit()
    return {"ok": True}


@router.delete("/{tid}")
def delete_tx(tid: int):
    with conn() as c:   # the audit trigger keeps the deleted row
        c.execute("DELETE FROM transactions WHERE id=%s", (tid,))
        c.commit()
    return {"ok": True}


class CopyIn(BaseModel):
    month: str                         # target month YYYY-MM


@router.post("/copy-recurring")
def copy_recurring(b: CopyIn):
    """Copy last month's recurring bookings (rent, insurance ...) that are not in the target month yet."""
    m = parse_month(b.month)
    prev = add_months(m, -1)
    with conn() as c:
        src = c.execute("""SELECT * FROM transactions WHERE recurring AND tx_date >= %s AND tx_date < %s ORDER BY id""",
                        (prev, m)).fetchall()
        have = {(r["description"].lower(), r["category_id"]) for r in c.execute(
            "SELECT description, category_id FROM transactions WHERE tx_date >= %s AND tx_date < %s", (m, add_months(m, 1)))}
        n = 0
        for r in src:
            if (r["description"].lower(), r["category_id"]) in have:
                continue
            day = min(r["tx_date"].day, 28)
            c.execute("""INSERT INTO transactions (tx_date, direction, amount, category_id, description, recurring,
                                                   orig_amount, orig_currency, fx_rate, note)
                         VALUES (%s,%s,%s,%s,%s,true,%s,%s,%s,%s)""",
                      (m.replace(day=day), r["direction"], r["amount"], r["category_id"], r["description"],
                       r["orig_amount"], r["orig_currency"], r["fx_rate"], r["note"]))
            n += 1
        c.commit()
    return {"copied": n}


# ------------------------------------------------------------------ dashboard

@router.get("/dashboard")
def dashboard(month: str | None = None, months: int = 12):
    """Monthly aggregates for the `months` months up to `month`, plus the plan for comparison."""
    end = parse_month(month)
    start = add_months(end, -(months - 1))
    with conn() as c:
        rows = c.execute(
            """SELECT date_trunc('month', t.tx_date)::date AS m, t.direction, k.kind, k.name AS category,
                      sum(t.amount) AS total, count(*) AS n
               FROM transactions t JOIN tx_categories k ON k.id=t.category_id
               WHERE t.tx_date >= %s AND t.tx_date < %s GROUP BY 1,2,3,4""",
            (start, add_months(end, 1))).fetchall()
        first = c.execute("SELECT min(tx_date) AS d FROM transactions").fetchone()["d"]
    plan = Plan()
    base = plan.base_id()
    out = []
    m = start
    while m <= end:
        rs = [r for r in rows if r["m"] == m]
        agg = {k: 0.0 for k in (*OUT_KINDS, *IN_KINDS)}
        cats: dict[str, float] = {}
        icats: dict[str, float] = {}
        n = 0
        for r in rs:
            v = float(r["total"])
            agg[r["kind"]] = agg.get(r["kind"], 0) + v
            n += r["n"]
            if r["direction"] == "out":
                cats[r["category"]] = cats.get(r["category"], 0) + v
            else:
                icats[r["category"]] = icats.get(r["category"], 0) + v
        income = agg["active"] + agg["passive"] + agg["other"]
        spent = agg["consumption"] + agg["special"] + agg["business"]
        ev = plan.evaluate(base, add_months(m, 1) - timedelta(days=1)) if base else None
        out.append({
            "month": m, "n": n, "income": income, "income_active": agg["active"], "income_passive": agg["passive"],
            "income_other": agg["other"], "consumption": agg["consumption"], "special": agg["special"],
            "business": agg["business"], "saving": agg["saving"], "spent": spent,
            "rest": income - spent - agg["saving"],
            "savings_rate": (agg["saving"] / income) if income else None,
            "savings_rate_incl_rest": ((income - spent) / income) if income else None,
            "by_category": cats,
            "income_by_category": icats,
            "plan_consumption": ev["consumption"] if ev else None, "plan_income": ev["income"] if ev else None,
            "plan_saving": ev["saving"] if ev else None,
        })
        m = add_months(m, 1)
    return {"months": out, "first": first}
