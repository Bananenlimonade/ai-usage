import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getDataDir, getProjectRoot } from '../src/cli-resolve.js';
import { writeFileAtomic } from '../src/store.js';

const CLAUDE_DIR = path.join(os.homedir(), '.claude');
const SETTINGS_PATH = path.join(CLAUDE_DIR, 'settings.json');

/**
 * Formats a local timestamp as YYYYMMDD-HHMMSS for backup filenames.
 * @returns {string}
 */
function formatStamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

/**
 * Creates a timestamped backup copy of settings.json if it exists.
 * @param {string} settingsPath
 * @returns {string|null}
 */
function createBackup(settingsPath) {
  if (!fs.existsSync(settingsPath)) return null;
  const backupPath = `${settingsPath}.ai-usage-backup-${formatStamp()}`;
  fs.copyFileSync(settingsPath, backupPath);
  return backupPath;
}

/**
 * Reads and parses ~/.claude/settings.json, returning {} if absent.
 * Throws if the file exists but contains invalid JSON.
 * @param {string} settingsPath
 * @returns {object}
 */
function readSettings(settingsPath) {
  if (!fs.existsSync(settingsPath)) return {};
  const raw = fs.readFileSync(settingsPath, 'utf8');
  return JSON.parse(raw);
}

/**
 * Checks if a configured statusLine points to this project's claude-statusline script.
 * @param {object} settings
 * @returns {boolean}
 */
function isOurStatusLine(settings) {
  const cmd = settings?.statusLine?.command;
  return typeof cmd === 'string' && cmd.includes('claude-statusline.mjs');
}

function showStatus() {
  let settings = null;
  try {
    settings = readSettings(SETTINGS_PATH);
  } catch (err) {
    console.error(`Fehler beim Lesen von ${SETTINGS_PATH}:`, err.message);
    process.exitCode = 1;
    return;
  }

  const configured = isOurStatusLine(settings);
  const backups = fs.existsSync(CLAUDE_DIR)
    ? fs.readdirSync(CLAUDE_DIR).filter((f) => f.startsWith('settings.json.ai-usage-backup-')).sort()
    : [];

  const cachePath = path.join(getDataDir(), 'claude-statusline.json');
  let cache = null;
  try {
    if (fs.existsSync(cachePath)) {
      cache = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
    }
  } catch {
    cache = null;
  }

  console.log(`Claude settings.json: ${SETTINGS_PATH}`);
  console.log(`statusLine aktiv (ai-usage): ${configured ? 'Ja' : 'Nein'}`);
  if (settings?.statusLine?.command) {
    console.log(`Aktueller statusLine command: ${settings.statusLine.command}`);
  }
  console.log(`Backups vorhanden: ${backups.length}${backups.length ? ` (neuestes: ${backups[backups.length - 1]})` : ''}`);
  console.log(`Cache (${cachePath}): ${cache?.rate_limits ? `vorhanden (aktualisiert ${cache.rateLimitsUpdatedAt || cache.lastSeenAt})` : 'noch keine rate_limits erfasst'}`);
}

function installStatusLine(force) {
  const settings = readSettings(SETTINGS_PATH);
  const scriptPath = path.join(getProjectRoot(), 'scripts', 'claude-statusline.mjs').replace(/\\/g, '/');
  const command = `node "${scriptPath}"`;

  if (settings.statusLine && !isOurStatusLine(settings) && !force) {
    console.error('Warnung: In ~/.claude/settings.json ist bereits eine andere statusLine konfiguriert:');
    console.error(JSON.stringify(settings.statusLine, null, 2));
    console.error('Nutze --force, um sie zu ersetzen (es wird vorher ein Backup erstellt).');
    process.exitCode = 1;
    return;
  }

  const backupPath = createBackup(SETTINGS_PATH);
  if (backupPath) {
    console.log(`Backup erstellt: ${backupPath}`);
  }

  settings.statusLine = {
    type: 'command',
    command
  };

  writeFileAtomic(SETTINGS_PATH, `${JSON.stringify(settings, null, 2)}\n`);
  console.log(`Claude statusLine konfiguriert in ${SETTINGS_PATH}`);
  console.log(`Command: ${command}`);
}

function removeStatusLine() {
  if (!fs.existsSync(SETTINGS_PATH)) {
    console.log('Keine ~/.claude/settings.json gefunden.');
    return;
  }

  const settings = readSettings(SETTINGS_PATH);
  if (!isOurStatusLine(settings)) {
    console.log('Keine ai-usage statusLine in ~/.claude/settings.json aktiv.');
    return;
  }

  const backupPath = createBackup(SETTINGS_PATH);
  if (backupPath) {
    console.log(`Backup erstellt: ${backupPath}`);
  }

  delete settings.statusLine;
  writeFileAtomic(SETTINGS_PATH, `${JSON.stringify(settings, null, 2)}\n`);
  console.log('ai-usage statusLine aus ~/.claude/settings.json entfernt.');
}

const args = process.argv.slice(2);
if (args.includes('--status')) {
  showStatus();
} else if (args.includes('--remove')) {
  removeStatusLine();
} else {
  installStatusLine(args.includes('--force'));
}
