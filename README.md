# AI Usage Dashboard (Local & Serverless)

A lightweight local dashboard to check remaining quotas and consumption across your AI subscriptions at a glance — 100% local on your machine with no cloud hosting required:

- **Antigravity (Google AI Pro)** via `agy usage --json`
- **Codex (OpenAI)** via `codex app-server --listen stdio://` (`account/rateLimits/read` + `model/list`)
- **Claude Code (Anthropic)** via silent background `/usage` + `/model` probing over ConPTY on Windows (`scripts/claude-usage-pty.ps1`) or POSIX PTY (`scripts/claude-usage-pty.py`) and `claude auth status`

## Requirements

- **OS:** **Windows 10/11, macOS, Linux, or Docker / Unraid** (for 24/7 self-hosted monitoring).
  - Core live server, CLI sync, browser launcher (`npm run open`), background scheduler (`npm run task:install`), Antigravity, and Codex work across Windows, macOS, and Linux.
  - Claude Code auto-probing uses PowerShell ConPTY on Windows and **Python 3** stdlib (`pty`) on macOS/Linux.
  - The optional 1-click `.bat`/`.vbs` launchers and System Tray companion (`start-tray.bat`) are **Windows-only**.
  - **Docker / Unraid** runs the live server, periodic background sync, and CLIs inside a single container backed by one persistent `/config` volume (see [Docker & Unraid (24/7 Self-Hosted)](#docker--unraid-247-self-hosted)).
- **Runtime:** **Node.js 20+** (zero external npm dependencies) — or **Docker** (`docker compose`) for containerized 24/7 deployments.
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

## Docker & Unraid (24/7 Self-Hosted)

Run the dashboard continuously on a NAS, home server, or Unraid box without keeping a desktop machine awake.

### Why a Single `/config` Volume

The container uses one shared persistent storage folder mounted at `/config`:

- **`/config/data`** stores snapshots, history (`history.json`), models catalog (`models-history.json`), and provider preferences (`config.json`).
- **`/config/home`** acts as persistent `$HOME` inside the container, storing CLI OAuth tokens and configs (`~/.claude`, `~/.codex`, `~/.gemini`, and XDG directories).
- **Clean separation from binaries:** The CLI binaries (`codex`, `claude`, `agy`, `python3`) are installed inside the container image (`/usr/local/bin` and `/opt/cli-home`), so mounting an empty `/config` volume never overwrites or hides them and container rebuilds update the CLIs cleanly without losing your logins or history.

### Quick Start with Docker Compose

```bash
docker compose up -d
```

This builds/starts the container, maps `./docker-config:/config`, and exposes port `4310`. Once running, open `http://<host-ip>:4310` in your browser and complete the one-time CLI login steps below via `docker exec -it ai-usage ...`.

### Unraid Setup (WebUI -> Add Container)

In Unraid WebUI (**Docker** -> **Add Container**), configure the container with these settings:

| Setting | Value / Mapping | Notes |
| --- | --- | --- |
| **Repository** | `ghcr.io/<owner>/ai-usage:latest` (or `ai-usage`) | Pull from GHCR (replace `<owner>` with your GitHub username/org) or build from source (`docker build -t ai-usage .`) |
| **Network Type** | `bridge` | Or custom Docker network |
| **Port Mapping** | Container `4310` -> Host `4310` (`TCP`) | Dashboard WebUI and API |
| **Path Mapping** | `/config` <-> `/mnt/user/appdata/ai-usage` (`Read/Write`) | Single persistent folder for `/config/data` and `/config/home` |
| **Variables** | `PUID=99`, `PGID=100`, `TZ=Europe/Berlin`, `SYNC_INTERVAL_MINUTES=5` | Unraid `nobody:users` (`99:100`), your timezone, and background sync interval (minutes) |

Once started, open `http://<unraid-ip>:4310`.

### One-Time Persistent CLI Login (Headless)

Sign in once from the Unraid container console (**Docker** -> `ai-usage` -> **Console**) or via `docker exec -it ai-usage ...` using the built-in `ai-usage-auth` helper (which runs commands cleanly as `PUID:PGID` with `/config/home` as `$HOME`):

```bash
# Inside the container console (or prefix each with: docker exec -it ai-usage ...)
ai-usage-auth codex
ai-usage-auth claude
ai-usage-auth claude-trust
ai-usage-auth agy
ai-usage-auth status
```

- **`ai-usage-auth codex`** — runs `codex login --device-auth` (tokens persisted in `/config/home/.codex/auth.json` via file-based store).
- **`ai-usage-auth claude`** — runs `claude auth login` (open URL in browser, paste auth code).
- **`ai-usage-auth claude-trust`** — opens `claude` once in `/app` to confirm *"Yes, I trust this folder"*, then exit via `/exit`.
- **`ai-usage-auth agy`** — runs `agy login --no-browser` *(Note: on headless Linux `agy` may require D-Bus / Secret Service keyring configuration; inspect status via `ai-usage-auth status` and disable uninstalled/unauthenticated providers in the UI if needed)*.
- **`ai-usage-auth status`** — verifies installed CLIs and login states.

### Optional Build Args & CLI Updates

- **Selective CLI installation:** `INSTALL_CODEX`, `INSTALL_CLAUDE`, and `INSTALL_AGY` all default to `true`. Pass `--build-arg INSTALL_AGY=false` (or disable another CLI) when building locally if you want a smaller image without a specific CLI:
  ```bash
  docker build --build-arg INSTALL_AGY=false -t ai-usage .
  ```
- **Zero-loss image updates:** Rebuild or pull updated container images anytime without losing `/config` state; a weekly GitHub Actions workflow builds images automatically if pushed to GHCR.

### Security Note

> **`/config/home` stores active OAuth credentials for your AI accounts.** Only expose port `4310` inside your local network (LAN) or over a private VPN (Tailscale / WireGuard), never directly on the public internet.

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
