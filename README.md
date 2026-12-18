# AI Usage Dashboard (Local & Serverless)

A lightweight local dashboard to check remaining quotas and consumption across your AI subscriptions at a glance — 100% local on your machine with no cloud hosting required:

- **Antigravity (Google AI Pro)** via `agy usage --json`
- **Codex (OpenAI)** via `codex app-server --listen stdio://` (`account/rateLimits/read` + `model/list`)
- **Claude Code (Anthropic)** via silent background `/usage` + `/model` probing over ConPTY on Windows (`scripts/claude-usage-pty.ps1`) or POSIX PTY (`scripts/claude-usage-pty.py`) and `claude auth status`

## Requirements

- **OS:** **Windows 10/11, macOS, or Linux.**
  - Core live server, CLI sync, browser launcher (`npm run open`), background scheduler (`npm run task:install`), Antigravity, and Codex work across Windows, macOS, and Linux.
  - Claude Code auto-probing uses PowerShell ConPTY on Windows and **Python 3** stdlib (`pty`) on macOS/Linux.
  - The optional 1-click `.bat`/`.vbs` launchers and System Tray companion (`start-tray.bat`) are **Windows-only**.
- **Runtime:** **Node.js 20+** (zero external npm dependencies).
- **Providers:** At least one supported CLI installed and signed in (`agy`, `codex`, or `claude`).

## Features

- **Claude-style consumption bars (`% used`)** with elapsed-time pace markers (`on pace` vs `burning faster than elapsed time`) and live reset countdowns
- **Tier-colored plan badges** (`Free`, `Plus`, `Pro`, `Max`/`Ultra`, `Team`/`Enterprise`) plus direct links to each provider's web usage page
- **Quota history chart (`% remaining`)** over `24h`, `7d`, and `30d` with persistent series visibility and timeframe selection (`localStorage`)
- **Available & removed model tracking** in `data/models-history.json` (`firstSeenAt`, `lastSeenAt`, `removedAt`, `reappearedAt`)
- **Automatic browser language detection** (`English` / `German`) with an in-app `EN`/`DE` toggle and Dark/Light theme switcher
- **Live tab-focus sync & opt-in reset alerts** (auto-refreshes silently when switching back to the tab and optionally notifies on quota resets)

## Quick Start

```bash
# 1. Confirm folder trust once for Claude Code (if not already done)
cd <path-to-project>
claude
# Select "Yes, I trust this folder", then exit with /exit

# 2. Fetch current quotas and generate a snapshot
npm run sync

# 3. Open dashboard in browser (file:// mode, or live server if running)
npm run open
```

### 1-Click Launcher (Browser + Hidden Live Server)

Double-clicking `start-dashboard.bat` starts the live server invisibly in the background (with no persistent console window) and opens `http://127.0.0.1:4310` in your default browser. When running in Live Server mode, clicking **Refresh now** triggers an immediate fresh sync across all providers.

To stop the background server cleanly, run `stop-dashboard.bat` (or `npm run stop`).

Alternatively, run the server manually in a terminal:

```bash
npm start
```

The dashboard is then served at `http://127.0.0.1:4310`.

### Windows System Tray Companion (Optional)

Double-click `start-tray.bat` (or run `npm run tray`) to launch a minimal circular gauge icon in the Windows notification area:

- Color-coded status ring (`green <= 50%`, `amber <= 80%`, `red > 80%` max usage) with compact hover summary
- Left-click opens the dashboard in your browser (starting the background server if needed)
- Right-click menu shows per-provider summary, **Sync Now**, **Open Dashboard**, and **Stop Server & Exit**

Run `stop-tray.bat` (or `npm run tray:stop`) to stop the tray app cleanly.

## Automatic Background Sync (Every 5 Minutes)

Register a quiet background sync job appropriate for your OS (Windows Task Scheduler via `wscript.exe`, macOS LaunchAgent via `launchd`, or Linux user `crontab`):

```bash
npm run task:install   # Install 5-minute background sync (supports --minutes N)
npm run task:status    # Check scheduled job status
npm run task:remove    # Remove scheduled job
```

> **Note on Claude Code:** During 5-minute background syncs, the Claude probe uses a 15-minute cooldown (30-minute backoff on rate limits) to avoid hammering Anthropic endpoints. Running `npm run sync` manually or clicking **Refresh now** in Live Server mode probes Claude immediately. If you also use Claude directly in the terminal CLI, `npm run claude:setup` remains available as an optional `statusLine` hook.

> **Model availability tracking:** Discovered models and timestamps (`firstSeenAt`, `lastSeenAt`, `removedAt`) are logged locally in `data/models-history.json` and displayed both on model tags and inside the **Removed models** panel.

## Providers & Plugins (`data/config.json`)

Each CLI provider runs as a self-contained plugin registered in `src/providers/registry.js` with two modes:

- **`enabled` (`On`, default):** All supported providers (`agy`, `codex`, `claude`) are shown out of the box so you can see everything the dashboard supports. If a CLI is not installed on your machine, its card cleanly shows **Not installed** without crash banners or `sync.log` error noise.
- **`disabled` (`Off`):** Skipped during syncs and hidden from cards & charts (without deleting historical data).

You can toggle providers anytime via the **Providers** button in the Live Server dashboard UI (`POST /api/config`), or copy `config.example.json` to `data/config.json` in static mode. You can also reorder provider cards directly via **drag & drop** (or using the `↑` / `↓` buttons inside **Providers**), persisted in both `data/config.json` (`providerOrder`) and browser storage. To add another AI tool, append a plugin entry implementing `detectInstalled()` and `collect()` in `src/providers/registry.js`.

## Tests

```bash
npm test
```

## License

MIT — see [LICENSE](./LICENSE).
