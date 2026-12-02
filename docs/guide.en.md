# User guide

[Deutsch](guide.de.md) · **English**

> The screenshots use made-up demo data. The UI language can be switched with the **DE / EN** toggle at the bottom of the sidebar. Page names are given as *English (German)*.

## Contents

1. [1. First steps](#1-first-steps)
2. [2. The pages](#2-the-pages)
3. [3. Everyday tasks](#3-everyday-tasks)
4. [4. Assistant and MCP](#4-assistant-and-mcp)
5. [5. Prices](#5-prices)
6. [6. Operations and security](#6-operations-and-security)
7. [7. Development](#7-development)
8. [8. Disclaimer](#8-disclaimer)

## 1. First steps

![Overview](img/en-overview.png)

**Time bar (top).** Everything you see belongs to one day.
* *As of (Stand)* picks that day; all pages follow it.
* *Knowledge as of (Wissensstand)* additionally hides everything that was recorded after that moment – "what did my books say back then?".
* The arrows jump between snapshots; clicking a point on the net-worth chart travels to that day.

**Nothing is overwritten.** Editing a value adds a new row, deleting adds a tombstone. Every change belongs to a *batch* (check-in, correction, trade, plan) and is listed under *Changes*.

> [!TIP]
> Number input follows the UI language: `1.234,56` in German, `1,234.56` in English.

**Your first five minutes**
1. *Assets* → add your accounts, funds/ETFs and debts with today's values.
2. *Budget* → enter the monthly plan (income, fixed costs, saving).
3. *Projection* → see how your portfolio could develop.

## 2. The pages

### Overview (Übersicht)
![Overview](img/en-overview.png)
Net worth with 30-day / year-to-date / 1-year change, assets vs. debts, savings rate, the net-worth history, allocation, liquidity and the latest changes. **Update values** starts a check-in.

### Assets (Vermögen)
![Assets](img/en-assets.png)
All positions on the chosen day, grouped by category. Add accounts, funds/ETFs and debts here.

### A position
![Position](img/en-asset.png)
Value, quantity and price, the value history and the full **audit trail** of the position – every entry with its valid date and recording time. Corrections appear as new rows; the replaced row is struck through.

### Check-in
![Check-in](img/en-checkin.png)
The monthly routine: enter changed balances (and quantities only if you bought or sold) for many positions at once. They are saved as one batch.

### Expenses (Ausgaben)
![Expenses](img/en-expenses.png)
Actual income and expenses per month. "Invested" counts as saving; special expenses are kept apart from running costs. Includes a cash-flow Sankey.

### Budget
![Budget](img/en-budget.png)
The monthly plan. **Scenarios** store only their differences to the base plan (e.g. "new job", "with a child").

### Changes (Änderungen)
![Changes](img/en-changes.png)
The audit trail of every batch – what changed, old vs. new values, when it was recorded.

### Projection (Projektion)
![Projection](img/en-projection.png)
Monte Carlo simulation of your portfolio including savings rate, pensions and **life events** (inheritance, house, child …). The bands show the spread of possible outcomes, not a forecast.

### Withdrawal (Entnahme)
![Withdrawal](img/en-withdrawal.png)
"If I retire at age X – how much can I spend and how long does it last?" Choose a strategy (fixed amount, guardrails, fixed percentage) and read off the success rate and safe spending.

### Credit (Kredit)
![Credit](img/en-credit.png)
The maximum safe securities-backed loan against a depot (Scalable Credit style), derived from volatility, correlation and haircut assumptions, with crash tests and sensitivity tables.

### Prices (Kurse)
![Prices](img/en-prices.png)
Daily prices from Yahoo Finance, symbol mapping and the plausibility check (see [Prices](#5-prices)).

## 3. Everyday tasks

### Record a purchase or sale
![Buy / Sell](img/en-trade.png)
*Assets* → open the position → **Buy / Sell (Kauf / Verkauf)** → choose *Buy*, *Sell* or *Set holding*, enter quantity, date and optionally the price. A preview shows the quantity change before you save.

> [!NOTE]
> You cannot sell more than you hold, record a trade in the future, or add a trade dated before a later entry. The trade appears in the position's history and under *Changes*.

### Monthly check-in
*Check-in* → update balances (quantities only after trades) → *Save*. Prices arrive automatically.

### Correct a mistake
Open the position, then **Correct** or **Remove** the wrong entry. The original stays in the history; time-travel to an earlier *Knowledge as of* shows the books as they were.

### Plan the future
1. *Budget*: base plan, plus scenarios for deviations.
2. *Projection*: scenario, retirement age, returns, risk – and *life events*.
3. *Withdrawal*: strategy, then check the success rate at your planned spending.

### Estimate a safe loan
*Credit*: adjust confidence level, holding period and haircut assumptions. The result is the largest loan that survives the modelled shock – compare it with the crash tests before borrowing anything.

## 4. Assistant and MCP

### Chat with your own LLM
![Assistant](img/en-assistant.png)
Open **Assistant** and ask, e.g. *"How has my net worth developed over the last year?"*. The model reads your data through **read-only tools** (the chips under the answer show which ones it used); it cannot change anything.

> [!IMPORTANT]
> Your questions and the retrieved figures are sent to the provider you configure. Use a local model (Ollama, LM Studio) if the data must not leave your machine.

### Connect a model
![Settings](img/en-settings.png)
*Settings* → **1. Language model**: pick a preset (OpenAI, Anthropic, Ollama, LM Studio, OpenRouter) or enter any OpenAI-compatible base URL, a model name and – if needed – an API key. The key is stored only in your database, never shown again and never written to the audit log. **Test connection** checks the setup.

> [!TIP]
> If the app runs in Docker and the model on your computer, use `host.docker.internal` instead of `localhost` in the base URL.

### Let an external AI client read your data (MCP)
*Settings* → **2. MCP server** → enable it (off by default) and generate an access token. The app then serves an MCP endpoint at `http://localhost:8080/mcp` (streamable HTTP, JSON). For Claude Code:
```sh
claude mcp add --transport http personal-finance-manager http://localhost:8080/mcp --header "Authorization: Bearer <token>"
```
Tools (all read-only): `net_worth_summary`, `holdings`, `net_worth_history`, `recent_changes`, `budget_plan`, `budget_scenarios`, `retirement_projection`, `withdrawal_check`, `safe_loan`.

> [!WARNING]
> Without a token, anyone who can reach the port can read your data. Always set one.

## 5. Prices

Instruments with a Yahoo symbol get their close at **22:15** (server time zone), converted to EUR and split-adjusted. If a fetched price differs by more than 15 % from your own recorded price, the symbol is not used until you correct or accept it. Only the ticker symbol is sent to Yahoo. *Fetch now* on the Prices page triggers a fetch manually.

## 6. Operations and security

* **Start / stop, backups, restore:** see the [README](../README.md#start--stop).
* **Data location:** Docker volume `pgdata`; daily dumps in `./backups` (60 days).
* **No login.** The port is bound to `127.0.0.1`. Do not expose it to the internet without a reverse proxy that adds authentication.
* **Time zone:** `TZ` in `docker-compose.yml` (default Europe/Berlin) decides when the 22:15 price job runs.

## 7. Development

```sh
# backend (needs Postgres; DATABASE_URL=postgresql://user:pw@host/db)
cd backend && pip install -r requirements.txt && uvicorn app.main:app --reload
# frontend
cd frontend && npm install && npm run dev      # Vite dev server
npm run check:i18n                              # missing / unused translations
```
The API is plain FastAPI; interactive docs at `/docs` while the backend runs.

**Adding UI text.** Write the German text in code through `t("…")` and add the English translation in `frontend/src/locales/en/*.ts` (the German text is the key; missing keys fall back to German). Dynamic values use placeholders: `t("Hello {name}", { name })`.

## 8. Disclaimer

Not financial advice. Projections and loan limits are simplified models and can be wrong.
