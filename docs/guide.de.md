# Benutzerhandbuch

**Deutsch** · [English](guide.en.md)

> Die Screenshots zeigen erfundene Demodaten. Die Sprache der Oberfläche lässt sich mit dem Schalter **DE / EN** unten in der Seitenleiste umstellen. Seitennamen stehen als *Deutsch (English)*.

## Inhalt

1. [1. Erste Schritte](#1-erste-schritte)
2. [2. Die Seiten](#2-die-seiten)
3. [3. Häufige Aufgaben](#3-häufige-aufgaben)
4. [4. Assistent und MCP](#4-assistent-und-mcp)
5. [5. Kurse](#5-kurse)
6. [6. Betrieb und Sicherheit](#6-betrieb-und-sicherheit)
7. [7. Entwicklung](#7-entwicklung)
8. [8. Haftungsausschluss](#8-haftungsausschluss)

## 1. Erste Schritte

![Übersicht](img/de-overview.png)

**Zeitleiste (oben).** Alles, was du siehst, gehört zu einem Tag.
* *Stand (As of)* wählt diesen Tag; alle Seiten richten sich danach.
* *Wissensstand (Knowledge as of)* blendet zusätzlich alles aus, was nach diesem Zeitpunkt erfasst wurde – „was sagten meine Bücher damals?“.
* Die Pfeile springen zwischen Snapshots; ein Klick auf einen Punkt im Vermögensverlauf reist zu diesem Tag.

**Nichts wird überschrieben.** Eine Änderung fügt eine neue Zeile hinzu, ein Löschen einen Löschvermerk. Jede Änderung gehört zu einem *Batch* (Check-in, Korrektur, Kauf/Verkauf, Plan) und steht unter *Änderungen*.

> [!TIP]
> Die Zahleneingabe folgt der Sprache der Oberfläche: `1.234,56` auf Deutsch, `1,234.56` auf Englisch.

**Deine ersten fünf Minuten**
1. *Vermögen* → Konten, Fonds/ETFs und Schulden mit heutigen Werten anlegen.
2. *Budget* → den Monatsplan eintragen (Einnahmen, Fixkosten, Sparen).
3. *Projektion* → ansehen, wie sich dein Depot entwickeln könnte.

## 2. Die Seiten

### Übersicht (Overview)
![Übersicht](img/de-overview.png)
Vermögen mit Veränderung zu 30 Tagen / Jahresbeginn / 1 Jahr, Aktiva vs. Schulden, Sparquote, Vermögensverlauf, Aufteilung, Liquidität und letzte Änderungen. **Werte aktualisieren** startet einen Check-in.

### Vermögen (Assets)
![Vermögen](img/de-assets.png)
Alle Positionen am gewählten Tag, nach Kategorie gruppiert. Hier legst du Konten, Fonds/ETFs und Schulden an.

### Eine Position
![Position](img/de-asset.png)
Wert, Menge und Kurs, der Wertverlauf und der vollständige **Audit-Trail** der Position – jeder Eintrag mit Gültigkeitsdatum und Erfassungszeit. Korrekturen erscheinen als neue Zeilen; die ersetzte Zeile ist durchgestrichen.

### Check-in
![Check-in](img/de-checkin.png)
Die monatliche Routine: geänderte Kontostände (und Mengen nur nach Käufen/Verkäufen) für viele Positionen auf einmal eintragen. Sie werden als ein Batch gespeichert.

### Ausgaben (Expenses)
![Ausgaben](img/de-expenses.png)
Tatsächliche Einnahmen und Ausgaben je Monat. „Investiert“ zählt als Sparen; Sonderausgaben werden vom laufenden Konsum getrennt. Mit Cashflow-Sankey.

### Budget
![Budget](img/de-budget.png)
Der Monatsplan. **Szenarien** speichern nur ihre Abweichungen vom Basisplan (z. B. „neuer Job“, „mit Kind“).

### Änderungen (Changes)
![Änderungen](img/de-changes.png)
Der Audit-Trail aller Batches – was wurde geändert, alter vs. neuer Wert, wann erfasst.

### Projektion (Projection)
![Projektion](img/de-projection.png)
Monte-Carlo-Simulation deines Depots inkl. Sparquote, Renten und **Lebensereignissen** (Erbschaft, Haus, Kind …). Die Bänder zeigen die Streuung möglicher Verläufe, keine Prognose.

### Entnahme (Withdrawal)
![Entnahme](img/de-withdrawal.png)
„Wenn ich mit X in Rente gehe – wie viel kann ich ausgeben und wie lange reicht es?“ Strategie wählen (fester Betrag, Leitplanken, fester Prozentsatz) und Erfolgsquote sowie sichere Entnahme ablesen.

### Kredit (Credit)
![Kredit](img/de-credit.png)
Der maximal sichere Wertpapierkredit gegen ein Depot (Stil Scalable Credit), abgeleitet aus Volatilität, Korrelation und Beleihungsabschlägen, mit Crash-Tests und Sensitivitätstabellen.

### Kurse (Prices)
![Kurse](img/de-prices.png)
Tägliche Kurse von Yahoo Finance, Symbolzuordnung und Plausibilitätsprüfung (siehe [Kurse](#5-kurse)).

## 3. Häufige Aufgaben

### Kauf oder Verkauf erfassen
![Kauf / Verkauf](img/de-trade.png)
*Vermögen* → Position öffnen → **Kauf / Verkauf** → *Kauf*, *Verkauf* oder *Bestand setzen* wählen, Menge, Datum und optional den Preis eingeben. Eine Vorschau zeigt die Mengenänderung vor dem Speichern.

> [!NOTE]
> Du kannst nicht mehr verkaufen, als du hältst, keinen Handel in der Zukunft erfassen und keinen Handel vor einem späteren Eintrag. Der Handel erscheint im Verlauf der Position und unter *Änderungen*.

### Monatlicher Check-in
*Check-in* → Kontostände aktualisieren (Mengen nur nach Handel) → *Speichern*. Kurse kommen automatisch.

### Fehler korrigieren
Position öffnen, den falschen Eintrag **Korrigieren** oder **Entfernen**. Das Original bleibt im Verlauf; eine Zeitreise mit früherem *Wissensstand* zeigt die Bücher, wie sie waren.

### Zukunft planen
1. *Budget*: Basisplan, dazu Szenarien für Abweichungen.
2. *Projektion*: Szenario, Rentenalter, Rendite, Risiko – und *Lebensereignisse*.
3. *Entnahme*: Strategie wählen und die Erfolgsquote bei geplanten Ausgaben prüfen.

### Sicheren Kredit abschätzen
*Kredit*: Konfidenzniveau, Haltedauer und Beleihungsannahmen anpassen. Das Ergebnis ist der größte Kredit, der den modellierten Schock übersteht – vergleiche ihn mit den Crash-Tests, bevor du etwas leihst.

## 4. Assistent und MCP

### Mit deinem eigenen LLM chatten
![Assistent](img/de-assistant.png)
Unter **Assistent** fragen, z. B. *„Wie hat sich mein Vermögen im letzten Jahr entwickelt?“*. Das Modell liest deine Daten über **lesende Werkzeuge** (die Chips unter der Antwort zeigen, welche es genutzt hat); es kann nichts ändern.

> [!IMPORTANT]
> Deine Fragen und die abgerufenen Zahlen gehen an den Anbieter, den du einstellst. Nimm ein lokales Modell (Ollama, LM Studio), wenn die Daten deinen Rechner nicht verlassen sollen.

### Ein Modell anbinden
![Einstellungen](img/de-settings.png)
*Einstellungen* → **1. Sprachmodell**: Vorlage wählen (OpenAI, Anthropic, Ollama, LM Studio, OpenRouter) oder eine beliebige OpenAI-kompatible Basis-URL, einen Modellnamen und – falls nötig – einen API-Schlüssel eintragen. Der Schlüssel wird nur in deiner Datenbank gespeichert, nie wieder angezeigt und nie ins Audit-Log geschrieben. **Verbindung testen** prüft die Einrichtung.

> [!TIP]
> Läuft die App in Docker und das Modell auf deinem Rechner, nimm in der Basis-URL `host.docker.internal` statt `localhost`.

### Externen KI-Client auf deine Daten lassen (MCP)
*Einstellungen* → **2. MCP-Server** → aktivieren (standardmäßig aus) und ein Zugriffstoken erzeugen. Die App stellt dann einen MCP-Endpunkt unter `http://localhost:8080/mcp` bereit (Streamable HTTP, JSON). Für Claude Code:
```sh
claude mcp add --transport http personal-finance-manager http://localhost:8080/mcp --header "Authorization: Bearer <token>"
```
Werkzeuge (alle nur lesend): `net_worth_summary`, `holdings`, `net_worth_history`, `recent_changes`, `budget_plan`, `budget_scenarios`, `retirement_projection`, `withdrawal_check`, `safe_loan`.

> [!WARNING]
> Ohne Token kann jeder, der den Port erreicht, deine Daten lesen. Setze immer eines.

## 5. Kurse

Wertpapiere mit Yahoo-Symbol bekommen ihren Schlusskurs um **22:15 Uhr** (Server-Zeitzone), in EUR umgerechnet und splitbereinigt. Weicht ein abgerufener Kurs um mehr als 15 % von deinem eigenen erfassten Kurs ab, wird das Symbol nicht verwendet, bis du es korrigierst oder akzeptierst. An Yahoo wird nur das Ticker-Symbol gesendet. *Jetzt abrufen* auf der Seite Kurse startet den Abruf manuell.

## 6. Betrieb und Sicherheit

* **Starten / Stoppen, Backups, Wiederherstellung:** siehe [README](../README.de.md#starten--stoppen).
* **Datenablage:** Docker-Volume `pgdata`; tägliche Dumps in `./backups` (60 Tage).
* **Kein Login.** Der Port ist an `127.0.0.1` gebunden. Setze die App nicht ohne Reverse-Proxy mit Authentifizierung ins Internet.
* **Zeitzone:** `TZ` in `docker-compose.yml` (Standard Europe/Berlin) bestimmt, wann der 22:15-Kursjob läuft.

## 7. Entwicklung

```sh
# Backend (braucht Postgres; DATABASE_URL=postgresql://user:pw@host/db)
cd backend && pip install -r requirements.txt && uvicorn app.main:app --reload
# Frontend
cd frontend && npm install && npm run dev      # Vite-Dev-Server
npm run check:i18n                              # fehlende / ungenutzte Übersetzungen
```
Die API ist reines FastAPI; interaktive Doku unter `/docs`, solange das Backend läuft.

**Neuen UI-Text anlegen.** Den deutschen Text im Code mit `t("…")` schreiben und die englische Übersetzung in `frontend/src/locales/en/*.ts` ergänzen (der deutsche Text ist der Schlüssel; fehlende Schlüssel fallen auf Deutsch zurück). Dynamische Werte mit Platzhaltern: `t("Hallo {name}", { name })`.

## 8. Haftungsausschluss

Keine Anlageberatung. Projektionen und Kreditgrenzen sind vereinfachte Modelle und können falsch sein.
