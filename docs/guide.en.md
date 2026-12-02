# User guide

[Deutsch](guide.de.md) · **English**

The UI can be switched between English and German with the **DE / EN** toggle at the bottom of the sidebar.
Page names below are given as *English (German)*.

## 1. Basics

**Time bar (top).** *As of (Stand)* chooses the day you are looking at; every page follows it. *Knowledge as of
(Wissensstand)* additionally hides everything recorded after that moment. The arrows jump between snapshots.
Click a point on the net-worth chart to travel to that day.

**Append-only data.** Nothing is overwritten. Editing a value adds a new row; deleting adds a tombstone. Every
change belongs to a *batch* (check-in, correction, trade, plan) and is listed under *Changes*.

**Number input.** Use the separators of the active language: `1.234,56` in German, `1,234.56` in English.

## 2. Pages

| Page | What it is for |
|---|---|
| **Overview (Übersicht)** | Net worth, assets vs. debts, savings rate, net-worth history, allocation, liquidity, latest changes. *Update values* starts a check-in. |
| **Assets (Vermögen)** | All positions as of the chosen day. Add accounts, funds, ETFs, debts. Open one for its history, settings and **Buy / Sell**. |
| **Check-in** | Monthly routine: enter changed balances and quantities in one go, then save as one batch. |
| **Expenses (Ausgaben)** | Actual income and expenses per month; "invested" counts as saving, special expenses are kept apart from running costs. Includes a cash-flow Sankey. |
| **Budget** | Monthly plan. Scenarios store only their differences to the base plan. |
| **Changes (Änderungen)** | Audit trail of every batch: what changed, old vs. new values. |
| **Projection (Projektion)** | Monte Carlo simulation of your portfolio incl. savings rate, pensions and life events. |
| **Withdrawal (Entnahme)** | "If I retire at age X: how much can I spend and how long does it last?" Fixed amount, guardrails or fixed percentage strategies. |
| **Credit (Kredit)** | Maximum safe loan against a securities depot (Scalable Credit style), based on volatility, correlation and haircut assumptions, with crash tests. |
| **Prices (Kurse)** | Daily Yahoo Finance prices, symbol mapping and the plausibility check. |

## 3. Common tasks

### Record a purchase or sale
Assets → open the position → **Buy / Sell (Kauf / Verkauf)** → choose *buy*, *sell* or *set holding*, enter
quantity and date. You cannot sell more than you hold, record a trade in the future, or add a trade dated before
a later entry. The change shows up in the position's history and under *Changes*.

### Monthly check-in
Check-in → update balances (and quantities only if you traded) → Save. Prices arrive automatically.

### Correct a mistake
Open the position, correct or delete the wrong observation. The original stays in the history and in the audit
trail; time travel to an earlier *Knowledge as of* shows the books as they were.

### Plan the future
1. *Budget*: set the base plan; create scenarios for deviations (e.g. new job).
2. *Projection*: choose scenario, retirement age, returns and risk; add *life events* (inheritance, house, child).
3. *Withdrawal*: pick a strategy and check the success rate at your planned spending.

### Estimate a safe loan
Credit: adjust confidence level, holding period and haircut assumptions. The result is a maximum loan that
survives the modelled shock; compare it with the crash tests before borrowing anything.

## 4. Prices
Instruments with a Yahoo symbol get their close at **22:15** (server time zone), converted to EUR and
split-adjusted. If a fetched price differs by more than 15 % from your own recorded price, the symbol is not
used until you correct or accept it. Only the symbol is sent to Yahoo. *Fetch now* on the Prices page triggers a
fetch manually.

## 5. Operations
* **Start/stop, backups, restore:** see the [README](../README.md).
* **Data location:** Docker volume `pgdata`; daily dumps in `./backups`.
* **Security:** the port is bound to `127.0.0.1`. There is no login – do not expose it to the internet without a
  reverse proxy that adds authentication.
* **Time zone:** `TZ` in `docker-compose.yml` (default Europe/Berlin) determines the 22:15 job.

## 6. Development
```sh
# backend (needs Postgres, DATABASE_URL=postgresql://user:pw@host/db)
cd backend && pip install -r requirements.txt && uvicorn app.main:app --reload
# frontend
cd frontend && npm install && npm run dev      # Vite dev server
npm run check:i18n                              # missing/unused translations
```
The API is plain FastAPI; interactive docs at `/docs` while the backend runs.

**Adding a language string.** Write the German text in code through `t("…")`; add the English translation in
`frontend/src/locales/en/*.ts` (German text is the key). Missing keys fall back to German. Dynamic values use
`{name}` placeholders: `t("Hallo {name}", { name })`.

## 7. Disclaimer
Not financial advice. Projections and loan limits are simplified models and can be wrong.
