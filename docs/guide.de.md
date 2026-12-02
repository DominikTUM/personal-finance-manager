# Benutzerhandbuch

**Deutsch** · [English](guide.en.md)

Die Oberfläche lässt sich mit dem Schalter **DE / EN** unten in der Seitenleiste zwischen Deutsch und Englisch
umschalten. Seitennamen stehen unten als *Deutsch (English)*.

## 1. Grundlagen

**Zeitleiste (oben).** *Stand (As of)* wählt den Tag, den du ansiehst; alle Seiten richten sich danach.
*Wissensstand (Knowledge as of)* blendet zusätzlich alles aus, was nach diesem Zeitpunkt erfasst wurde. Die
Pfeile springen zwischen Snapshots. Ein Klick auf einen Punkt im Vermögensverlauf reist zu diesem Tag.

**Nur-Anfügen-Daten.** Nichts wird überschrieben. Eine Änderung fügt eine neue Zeile hinzu, ein Löschen einen
Löschvermerk. Jede Änderung gehört zu einem *Batch* (Check-in, Korrektur, Kauf/Verkauf, Plan) und steht unter
*Änderungen*.

**Zahleneingabe.** Verwende die Trennzeichen der aktiven Sprache: `1.234,56` auf Deutsch, `1,234.56` auf Englisch.

## 2. Seiten

| Seite | Wofür |
|---|---|
| **Übersicht (Overview)** | Vermögen, Aktiva vs. Schulden, Sparquote, Vermögensverlauf, Aufteilung, Liquidität, letzte Änderungen. *Werte aktualisieren* startet einen Check-in. |
| **Vermögen (Assets)** | Alle Positionen am gewählten Tag. Konten, Fonds, ETFs, Schulden anlegen. Eine Position öffnen für Verlauf, Einstellungen und **Kauf / Verkauf**. |
| **Check-in** | Monatliche Routine: geänderte Kontostände und Mengen auf einmal eintragen und als ein Batch speichern. |
| **Ausgaben (Expenses)** | Tatsächliche Einnahmen und Ausgaben je Monat; „Investiert“ zählt als Sparen, Sonderausgaben werden vom laufenden Konsum getrennt. Mit Cashflow-Sankey. |
| **Budget** | Monatlicher Plan. Szenarien speichern nur ihre Abweichungen vom Basisplan. |
| **Änderungen (Changes)** | Audit-Trail aller Batches: was wurde geändert, alter vs. neuer Wert. |
| **Projektion (Projection)** | Monte-Carlo-Simulation deines Depots inkl. Sparquote, Renten und Lebensereignissen. |
| **Entnahme (Withdrawal)** | „Wenn ich mit X in Rente gehe: wie viel kann ich ausgeben und wie lange reicht es?“ Strategien: fester Betrag, Leitplanken, fester Prozentsatz. |
| **Kredit (Credit)** | Maximal sicherer Kredit gegen ein Wertpapierdepot (Stil Scalable Credit) auf Basis von Volatilität, Korrelation und Beleihungsabschlägen, mit Crash-Tests. |
| **Kurse (Prices)** | Tägliche Yahoo-Finance-Kurse, Symbolzuordnung und Plausibilitätsprüfung. |
| **Assistent / Einstellungen (Assistant / Settings)** | Mit deinem eigenen LLM über deine Daten chatten; Modell und MCP-Server einrichten. |

## 3. Häufige Aufgaben

### Kauf oder Verkauf erfassen
Vermögen → Position öffnen → **Kauf / Verkauf** → *Kauf*, *Verkauf* oder *Bestand setzen* wählen, Menge und
Datum eingeben. Du kannst nicht mehr verkaufen, als du hältst, keinen Handel in der Zukunft erfassen und keinen
Handel vor einem späteren Eintrag. Die Änderung erscheint im Verlauf der Position und unter *Änderungen*.

### Monatlicher Check-in
Check-in → Kontostände aktualisieren (Mengen nur nach Käufen/Verkäufen) → Speichern. Kurse kommen automatisch.

### Fehler korrigieren
Position öffnen, die falsche Beobachtung korrigieren oder löschen. Das Original bleibt im Verlauf und im
Audit-Trail; eine Zeitreise mit früherem *Wissensstand* zeigt die Bücher, wie sie waren.

### Zukunft planen
1. *Budget*: Basisplan festlegen; Szenarien für Abweichungen anlegen (z. B. neuer Job).
2. *Projektion*: Szenario, Rentenalter, Rendite und Risiko wählen; *Lebensereignisse* (Erbschaft, Haus, Kind) ergänzen.
3. *Entnahme*: Strategie wählen und die Erfolgsquote bei geplanten Ausgaben prüfen.

### Sicheren Kredit abschätzen
Kredit: Konfidenzniveau, Haltedauer und Beleihungsannahmen anpassen. Das Ergebnis ist ein Maximalkredit, der den
modellierten Schock übersteht; vergleiche ihn mit den Crash-Tests, bevor du etwas leihst.

### Assistent fragen / eigenes LLM anbinden
*Einstellungen* → **1. Sprachmodell**: Vorlage wählen (OpenAI, Anthropic, Ollama, LM Studio, OpenRouter) oder
eine beliebige OpenAI-kompatible Basis-URL, einen Modellnamen und ggf. einen API-Schlüssel eintragen (nur in
deiner Datenbank gespeichert, nie wieder angezeigt, nie im Audit-Log). *Verbindung testen* prüft es. Danach unter
**Assistent** fragen, z. B. „Wie hat sich mein Vermögen dieses Jahr entwickelt?“. Das Modell liest deine Daten über
lesende Werkzeuge und kann nichts ändern. Deine Fragen und die abgerufenen Zahlen gehen an den eingestellten
Anbieter – nimm ein lokales Modell (Ollama, LM Studio), wenn sie den Rechner nicht verlassen sollen. In Docker
`host.docker.internal` statt `localhost` verwenden.

### Externen KI-Client auf deine Daten lassen (MCP)
*Einstellungen* → **2. MCP-Server** → aktivieren (standardmäßig aus) und Zugriffstoken erzeugen. Die App stellt
dann den MCP-Endpunkt `http://localhost:8080/mcp` bereit (Streamable HTTP, JSON). Beispiel für Claude Code:
```sh
claude mcp add --transport http finanzen http://localhost:8080/mcp --header "Authorization: Bearer <token>"
```
Werkzeuge (alle nur lesend): `net_worth_summary`, `holdings`, `net_worth_history`, `recent_changes`, `budget_plan`,
`budget_scenarios`, `retirement_projection`, `withdrawal_check`, `safe_loan`. Ohne Token kann jeder, der den Port
erreicht, deine Daten lesen – setze immer einen.

## 4. Kurse
Wertpapiere mit Yahoo-Symbol bekommen ihren Schlusskurs um **22:15 Uhr** (Server-Zeitzone), in EUR umgerechnet
und splitbereinigt. Weicht ein abgerufener Kurs um mehr als 15 % von deinem eigenen erfassten Kurs ab, wird das
Symbol nicht verwendet, bis du es korrigierst oder akzeptierst. An Yahoo wird nur das Symbol gesendet. Auf der
Seite *Kurse* startet *Jetzt abrufen* den Abruf manuell.

## 5. Betrieb
* **Starten/Stoppen, Backups, Wiederherstellung:** siehe [README](../README.de.md).
* **Datenablage:** Docker-Volume `pgdata`; tägliche Dumps in `./backups`.
* **Sicherheit:** Der Port ist an `127.0.0.1` gebunden. Es gibt keinen Login – setze die App nicht ohne
  Reverse-Proxy mit Authentifizierung ins Internet.
* **Zeitzone:** `TZ` in `docker-compose.yml` (Standard Europe/Berlin) bestimmt den 22:15-Job.

## 6. Entwicklung
```sh
# Backend (braucht Postgres, DATABASE_URL=postgresql://user:pw@host/db)
cd backend && pip install -r requirements.txt && uvicorn app.main:app --reload
# Frontend
cd frontend && npm install && npm run dev      # Vite-Dev-Server
npm run check:i18n                              # fehlende/ungenutzte Übersetzungen
```
Die API ist reines FastAPI; interaktive Doku unter `/docs`, solange das Backend läuft.

**Neuen Text übersetzbar machen.** Den deutschen Text im Code mit `t("…")` schreiben; die englische Übersetzung
in `frontend/src/locales/en/*.ts` ergänzen (der deutsche Text ist der Schlüssel). Fehlende Schlüssel fallen auf
Deutsch zurück. Dynamische Werte mit Platzhaltern: `t("Hallo {name}", { name })`.

## 7. Haftungsausschluss
Keine Anlageberatung. Projektionen und Kreditgrenzen sind vereinfachte Modelle und können falsch sein.
