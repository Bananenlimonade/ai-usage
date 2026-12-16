# AI Usage Dashboard (Lokal & Serverless)

Schlankes lokales Dashboard zur schnellen Übersicht über den Kontingent-Verbrauch (Prozent verbraucht, Fortschrittsbalken mit Zeitverlauf-Marker, Reset-Countdown & Verlauf) für:

- **Antigravity (Google AI Pro)** via `agy usage --json`
- **Codex (OpenAI)** via `codex app-server --listen stdio://` (`account/rateLimits/read`)
- **Claude Code (Anthropic)** via stillen Hintergrund-Abruf von `/usage` über Windows ConPTY (`scripts/claude-usage-pty.ps1`) + `claude auth status`

Alle Daten bleiben vollständig lokal auf deinem Rechner.

## Schnellstart

```bash
# 1. Einmalig Ordner-Vertrauen für Claude Code bestätigen (falls noch nicht geschehen)
cd <pfad-zum-projekt>
claude
# Im Dialog "Yes, I trust this folder" wählen, danach mit /exit beenden

# 2. Daten abrufen & Snapshot erzeugen
npm run sync

# 3. Dashboard im Browser öffnen (statisch über file://, oder automatisch Live-Server falls aktiv)
npm run open
```

### 1-Klick-Start (Browser + unsichtbarer Live-Server)

Per Doppelklick auf `start-dashboard.bat` startet der Live-Server komplett unsichtbar im Hintergrund (ohne offenes CLI-Fenster) und öffnet direkt `http://127.0.0.1:4310` im Browser. Im Dashboard funktioniert dann auch der Button **„Jetzt aktualisieren“** für einen sofortigen Live-Sync.

Zum Beenden des Hintergrund-Servers gibt es `stop-dashboard.bat` (oder `npm run stop`).

Alternativ manuell im Terminal:

```bash
npm start
```

Das Dashboard ist dann unter `http://127.0.0.1:4310` erreichbar.

## Automatischer Hintergrund-Sync (alle 5 Minuten)

Unter Windows kann der Sync komplett unsichtbar (ohne aufblitzendes Konsolenfenster via `wscript.exe`) über die Aufgabenplanung eingerichtet werden:

```bash
npm run task:install   # Task "AI-Usage-Dashboard-Sync" alle 5 Minuten anlegen
npm run task:status    # Task-Status prüfen
npm run task:remove    # Task wieder entfernen
```

> **Hinweis zu Claude Code:** Im 5-Minuten-Hintergrund-Sync nutzt der Claude-Abruf ein 15-Minuten-Cooldown (bei Rate-Limit 30 Minuten), um Anthropic-Limits nicht unnötig zu belasten. Bei einem manuellen `npm run sync` oder dem Refresh-Button im Live-Server wird Claude sofort frisch abgefragt. Falls Claude im Terminal-CLI genutzt wird, lässt sich optional weiterhin `npm run claude:setup` aktivieren.

> **Modell-Verfügbarkeit:** Alle entdeckten Modelle samt `firstSeenAt`, `lastSeenAt` und eventuellem `removedAt` werden lokal in `data/models-history.json` protokolliert (sichtbar direkt an jedem Modell-Badge sowie im Menü **„Entfernte Modelle“**).

## Tests

```bash
npm test
```
