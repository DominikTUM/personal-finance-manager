# personal-finance-manager

**English** · [Deutsch](README.de.md)

Self-hosted personal finance app: net worth, holdings, budget, expense tracking, retirement projection
(Monte Carlo) and a safe-loan calculator for securities-backed credit. Runs in Docker, data stays in your own
Postgres. **The UI is available in English and German – switch with the DE/EN toggle in the sidebar (choice is remembered per browser).**

<p align="center"><img src="docs/img/en-overview.png" alt="Overview" width="900"></p>

**Highlights**
* 📈 Net worth over time, allocation and liquidity – on any past day (*time travel*)
* 🧾 Append-only ledger with a full audit trail; nothing is ever overwritten
* 🔁 Buy / sell tracking, monthly check-in, daily prices from Yahoo Finance
* 🗓️ Budget with scenarios, expense tracking, Monte Carlo retirement projection and withdrawal planner
* 🏦 Safe-loan calculator for securities-backed credit
* 🤖 Chat with **your own LLM** about your data, and an **MCP server** for external AI clients (read-only)
* 🌍 English and German UI


> Not financial advice. All calculations are simplified models; check them before relying on them.

## Start / stop

```sh
docker compose up -d --build     # start (Docker must be running)
docker compose down              # stop – data stays in the "pgdata" volume
```

UI at **http://localhost:8080** (bound to 127.0.0.1, not reachable from other machines).
Set `POSTGRES_PASSWORD` in a `.env` file to replace the default database password.

## Concepts

* **Nothing is overwritten.** Balances, holdings and budget values are append-only rows with two dates:
  *valid date* (when it was true) and *recorded at* (when it was entered). Corrections and deletions are
  new rows; the database rejects UPDATE/DELETE on these tables. Metadata changes (names, settings, symbols)
  go to `audit_log` via triggers.
* **Time travel.** The bar at the top picks the day to look at (`Stand`). `Wissensstand` additionally
  hides everything recorded later – "what did my books say on that day".
* **Buying and selling.** On a position's page, *Kauf / Verkauf* records a change of quantity. It appears in
  the history with the quantity change and in the change log.
* **Daily prices.** Every instrument with a Yahoo symbol gets its daily close at 22:15 (converted to EUR,
  split-adjusted). Prices that disagree with your own recorded prices by >15 % are flagged on the *Kurse*
  page and ignored until you fix or accept the symbol. Only the ticker symbol is sent.
* **Scenarios** store only their differences to the base plan.

## Monthly routine

*Check-in* → enter changed balances / quantities → *Speichern*. Securities only need a new quantity
when you bought or sold; prices come automatically.

## Backups

The `backup` service writes a `pg_dump` to `./backups` once a day (kept 60 days).

```sh
docker compose exec backup sh /backup.sh                        # backup now
docker compose exec -T db pg_restore -U finanzen -d finanzen --clean --if-exists < backups/<file>.dump
```

## Code

| Path | What |
|---|---|
| `backend/app/schema.sql` | tables, append-only and audit triggers |
| `backend/app/ledger.py` | bitemporal valuation engine (net worth on any day, as known at any time) |
| `backend/app/plan.py` | budget plan and scenario inheritance |
| `backend/app/prices.py` | Yahoo price fetch, FX, split handling, plausibility check |
| `backend/app/credit.py` | max safe loan against a securities depot (page *Kredit*) |
| `backend/app/main.py` | FastAPI endpoints + scheduler |
| `frontend/src` | React UI |

## Support

[![Donate](https://img.shields.io/badge/Donate-PayPal-green.svg)](https://www.paypal.com/donate/?hosted_button_id=TNSYA2FQA3RP8)

personal-finance-manager is free and open source. If it helps you keep track of your money, a donation is very welcome – it funds further development (new features, fixes, documentation).

## Screenshots

<table>
<tr><td width="50%"><img src="docs/img/en-assets.png" alt="Assets"><br><sub>Assets</sub></td><td width="50%"><img src="docs/img/en-projection.png" alt="Projection"><br><sub>Projection</sub></td></tr>
<tr><td width="50%"><img src="docs/img/en-withdrawal.png" alt="Withdrawal"><br><sub>Withdrawal</sub></td><td width="50%"><img src="docs/img/en-credit.png" alt="Credit"><br><sub>Credit</sub></td></tr>
<tr><td width="50%"><img src="docs/img/en-assistant.png" alt="Assistant (your own LLM)"><br><sub>Assistant (your own LLM)</sub></td><td width="50%"><img src="docs/img/en-settings.png" alt="Settings: LLM & MCP"><br><sub>Settings: LLM & MCP</sub></td></tr>
</table>

## Documentation

* [User guide (English)](docs/guide.en.md) · [Benutzerhandbuch (Deutsch)](docs/guide.de.md)

## License

MIT, see [LICENSE](LICENSE).
