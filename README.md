# AI Usage Dashboard (Local & Serverless)

A lightweight local dashboard to check remaining quotas and consumption across your AI subscriptions at a glance — 100% local on your machine with no cloud hosting required:

- **Antigravity (Google AI Pro)** via `agy usage --json`
- **Codex (OpenAI)** via `codex app-server --listen stdio://` (`account/rateLimits/read` + `model/list`)
- **Claude Code (Anthropic)** via silent background `/usage` + `/model` probing over Windows ConPTY (`scripts/claude-usage-pty.ps1`) and `claude auth status`

## Requirements

- **OS:** **Windows 10/11** is required for the 1-click hidden launchers (`start-dashboard.bat` / `stop-dashboard.bat`), Windows Task Scheduler sync (`npm run task:install`), and the Claude Code ConPTY probe (`scripts/claude-usage-pty.ps1`). *(Core live server, `npm run sync`, Antigravity, and Codex collectors also work on macOS/Linux.)*
- **Runtime:** **Node.js 20+** (zero external npm dependencies).
- **CLIs:** At least one supported CLI installed and signed in (`agy`, `codex`, or `claude`).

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

## Automatic Background Sync (Every 5 Minutes)

On Windows, you can register a completely silent scheduled background sync (no flashing console window via `wscript.exe`):

```bash
npm run task:install   # Register Task Scheduler job "AI-Usage-Dashboard-Sync" every 5 min
npm run task:status    # Check scheduled task status
npm run task:remove    # Remove scheduled task
```

> **Note on Claude Code:** During 5-minute background syncs, the Claude probe uses a 15-minute cooldown (30-minute backoff on rate limits) to avoid hammering Anthropic endpoints. Running `npm run sync` manually or clicking **Refresh now** in Live Server mode probes Claude immediately. If you also use Claude directly in the terminal CLI, `npm run claude:setup` remains available as an optional `statusLine` hook.

> **Model availability tracking:** Discovered models and timestamps (`firstSeenAt`, `lastSeenAt`, `removedAt`) are logged locally in `data/models-history.json` and displayed both on model tags and inside the **Removed models** panel.

## Providers & Plugins (`data/config.json`)

Each CLI provider runs as a self-contained plugin registered in `src/providers/registry.js` with three modes:

- **`auto` (default):** Automatically active when the CLI (`agy`, `codex`, `claude`) is detected locally; uninstalled CLIs stay cleanly hidden instead of showing errors.
- **`enabled` (`On`):** Always included — if the CLI is missing, the card cleanly shows **Not installed** rather than a crash banner.
- **`disabled` (`Off`):** Skipped during syncs and hidden from cards & charts (without deleting historical data).

You can toggle providers anytime via the **Providers** button in the Live Server dashboard UI (`POST /api/config`), or copy `config.example.json` to `data/config.json` in static mode. You can also reorder provider cards directly via **drag & drop** (or using the `↑` / `↓` buttons inside **Providers**), persisted in both `data/config.json` (`providerOrder`) and browser storage. To add another AI tool, append a plugin entry implementing `detectInstalled()` and `collect()` in `src/providers/registry.js`.

## Tests

```bash
npm test
```

## License

MIT — see [LICENSE](./LICENSE).
