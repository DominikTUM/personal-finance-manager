# personal-finance-manager

[English](README.md) · **Deutsch**

Selbst gehostete Finanz-App: Vermögen, Positionen, Budget, Ausgaben-Tracking, Ruhestandsprojektion
(Monte Carlo) und ein Rechner für den maximal sicheren Wertpapierkredit. Läuft in Docker, die Daten bleiben
in deiner eigenen Postgres-Datenbank. **Die Oberfläche gibt es auf Deutsch und Englisch – umschalten mit dem
DE/EN-Schalter in der Seitenleiste (die Wahl wird pro Browser gespeichert).**

<p align="center"><img src="docs/img/de-overview.png" alt="Overview" width="900"></p>

**Highlights**
* 📈 Vermögen im Zeitverlauf, Aufteilung und Liquidität – an jedem vergangenen Tag (*Zeitreise*)
* 🧾 Reines Anfüge-Journal mit vollständigem Audit-Trail; nichts wird je überschrieben
* 🔁 Kauf-/Verkaufserfassung, monatlicher Check-in, Tageskurse von Yahoo Finance
* 🗓️ Budget mit Szenarien, Ausgaben-Tracking, Monte-Carlo-Ruhestandsprojektion und Entnahmeplaner
* 🏦 Rechner für den sicheren Wertpapierkredit
* 🤖 Chat mit **deinem eigenen LLM** über deine Daten und ein **MCP-Server** für externe KI-Clients (nur lesend)
* 🌍 Oberfläche auf Deutsch und Englisch


> Keine Anlageberatung. Alle Berechnungen sind vereinfachte Modelle; prüfe sie, bevor du dich darauf verlässt.

## Starten / Stoppen

```sh
docker compose up -d --build     # starten (Docker muss laufen)
docker compose down              # stoppen – die Daten bleiben im Volume "pgdata"
```

Oberfläche unter **http://localhost:8080** (nur an 127.0.0.1 gebunden, von anderen Rechnern nicht erreichbar).
Setze `POSTGRES_PASSWORD` in einer `.env`-Datei, um das Standard-Datenbankpasswort zu ersetzen.

## Konzepte

* **Nichts wird überschrieben.** Kontostände, Positionen und Budgetwerte sind reine Anfüge-Zeilen mit zwei
  Daten: *Gültigkeitsdatum* (wann es stimmte) und *Erfassungszeitpunkt* (wann es eingetragen wurde).
  Korrekturen und Löschungen sind neue Zeilen; die Datenbank lehnt UPDATE/DELETE auf diesen Tabellen ab.
  Änderungen an Stammdaten (Namen, Einstellungen, Symbole) landen per Trigger im `audit_log`.
* **Zeitreise.** Die Leiste oben wählt den Tag, den du ansehen willst (`Stand`). `Wissensstand` blendet
  zusätzlich alles aus, was später erfasst wurde – „was sagten meine Bücher an diesem Tag“.
* **Kauf und Verkauf.** Auf der Seite einer Position erfasst *Kauf / Verkauf* eine Mengenänderung. Sie
  erscheint im Verlauf mit der Mengenänderung und im Änderungsprotokoll.
* **Tageskurse.** Jedes Wertpapier mit Yahoo-Symbol bekommt täglich um 22:15 Uhr seinen Schlusskurs (in EUR
  umgerechnet, splitbereinigt). Kurse, die um mehr als 15 % von deinen eigenen erfassten Kursen abweichen,
  werden auf der Seite *Kurse* markiert und ignoriert, bis du das Symbol korrigierst oder akzeptierst.
  Gesendet wird nur das Ticker-Symbol.
* **Szenarien** speichern nur ihre Abweichungen vom Basisplan.

## Monatliche Routine

*Check-in* → geänderte Kontostände / Mengen eintragen → *Speichern*. Wertpapiere brauchen nur dann eine neue
Menge, wenn du gekauft oder verkauft hast; die Kurse kommen automatisch.

## Backups

Der Dienst `backup` schreibt einmal täglich einen `pg_dump` nach `./backups` (60 Tage aufbewahrt).

```sh
docker compose exec backup sh /backup.sh                        # jetzt sichern
docker compose exec -T db pg_restore -U finanzen -d finanzen --clean --if-exists < backups/<datei>.dump
```

## Code

| Pfad | Inhalt |
|---|---|
| `backend/app/schema.sql` | Tabellen, Anfüge-only- und Audit-Trigger |
| `backend/app/ledger.py` | bitemporale Bewertungs-Engine (Vermögen an jedem Tag, wie zu jedem Zeitpunkt bekannt) |
| `backend/app/plan.py` | Budgetplan und Szenario-Vererbung |
| `backend/app/prices.py` | Yahoo-Kursabruf, Wechselkurse, Splits, Plausibilitätsprüfung |
| `backend/app/credit.py` | maximal sicherer Kredit gegen ein Wertpapierdepot (Seite *Kredit*) |
| `backend/app/main.py` | FastAPI-Endpunkte + Scheduler |
| `frontend/src` | React-Oberfläche |

## Unterstützen

[![Donate](https://img.shields.io/badge/Donate-PayPal-green.svg)](https://www.paypal.com/donate/?hosted_button_id=TNSYA2FQA3RP8)

personal-finance-manager ist Open Source und kostenlos nutzbar. Wenn dir die App hilft, den Überblick über dein Geld zu behalten, freue ich mich über eine Spende. Sie finanziert die Weiterentwicklung (neue Funktionen, Fehlerbehebungen, Dokumentation).

## Screenshots

<table>
<tr><td width="50%"><img src="docs/img/de-assets.png" alt="Vermögen"><br><sub>Vermögen</sub></td><td width="50%"><img src="docs/img/de-projection.png" alt="Projektion"><br><sub>Projektion</sub></td></tr>
<tr><td width="50%"><img src="docs/img/de-withdrawal.png" alt="Entnahme"><br><sub>Entnahme</sub></td><td width="50%"><img src="docs/img/de-credit.png" alt="Kredit"><br><sub>Kredit</sub></td></tr>
<tr><td width="50%"><img src="docs/img/de-assistant.png" alt="Assistent (dein eigenes LLM)"><br><sub>Assistent (dein eigenes LLM)</sub></td><td width="50%"><img src="docs/img/de-settings.png" alt="Einstellungen: LLM & MCP"><br><sub>Einstellungen: LLM & MCP</sub></td></tr>
</table>

## Dokumentation

* [Benutzerhandbuch (Deutsch)](docs/guide.de.md) · [User guide (English)](docs/guide.en.md)

## Lizenz

MIT, siehe [LICENSE](LICENSE).
