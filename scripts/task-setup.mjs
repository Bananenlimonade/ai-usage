import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { getProjectRoot } from '../src/cli-resolve.js';

const TASK_NAME = 'AI-Usage-Dashboard-Sync';
const MAC_LABEL = 'com.ai-usage.sync';
const CRON_MARKER = '# ai-usage-dashboard-sync';

/**
 * Escapes special XML characters in text nodes.
 * @param {string} value
 * @returns {string}
 */
function escapeXml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Builds a macOS LaunchAgent plist XML string for periodic background sync.
 * @param {{ label?: string, nodePath: string, syncScript: string, projectRoot: string, minutes?: number }} options
 * @returns {string}
 */
export function buildMacLaunchAgentPlist({
  label = MAC_LABEL,
  nodePath,
  syncScript,
  projectRoot,
  minutes = 5
}) {
  const intervalSeconds = Number(minutes) * 60;
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    '<dict>',
    '  <key>Label</key>',
    `  <string>${escapeXml(label)}</string>`,
    '  <key>ProgramArguments</key>',
    '  <array>',
    `    <string>${escapeXml(nodePath)}</string>`,
    `    <string>${escapeXml(syncScript)}</string>`,
    '    <string>--quiet</string>',
    '  </array>',
    '  <key>WorkingDirectory</key>',
    `  <string>${escapeXml(projectRoot)}</string>`,
    '  <key>StartInterval</key>',
    `  <integer>${intervalSeconds}</integer>`,
    '  <key>RunAtLoad</key>',
    '  <true/>',
    '</dict>',
    '</plist>',
    ''
  ].join('\n');
}

/**
 * Checks whether a crontab line contains the given marker token.
 * @param {string} line
 * @param {string} marker
 * @returns {boolean}
 */
function isMarkerLine(line, marker) {
  if (!marker) return false;
  const escaped = marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|\\s)${escaped}(?:\\s|$)`).test(line);
}

/**
 * Splits a crontab string into lines and strips trailing empty lines.
 * @param {string} existingCrontab
 * @returns {string[]}
 */
function normalizeCrontabLines(existingCrontab) {
  const lines = String(existingCrontab || '').split(/\r?\n/);
  while (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines;
}

/**
 * Inserts or updates the managed ai-usage sync entry in a crontab text while preserving unrelated entries.
 * @param {string} existingCrontab
 * @param {{ nodePath: string, syncScript: string, minutes?: number, marker?: string }} options
 * @returns {string}
 */
export function upsertCrontabEntry(
  existingCrontab,
  { nodePath, syncScript, minutes = 5, marker = CRON_MARKER }
) {
  const schedule = minutes === 1 ? '* * * * *' : `*/${minutes} * * * *`;
  const entryLine = `${schedule} "${nodePath}" "${syncScript}" --quiet ${marker}`;
  const lines = normalizeCrontabLines(existingCrontab);

  let replaced = false;
  const nextLines = [];
  for (const line of lines) {
    if (isMarkerLine(line, marker)) {
      if (!replaced) {
        nextLines.push(entryLine);
        replaced = true;
      }
      continue;
    }
    nextLines.push(line);
  }
  if (!replaced) {
    nextLines.push(entryLine);
  }

  return `${nextLines.join('\n')}\n`;
}

/**
 * Removes the managed ai-usage sync entry from a crontab text while preserving unrelated entries.
 * @param {string} existingCrontab
 * @param {string} [marker]
 * @returns {string}
 */
export function removeCrontabEntry(existingCrontab, marker = CRON_MARKER) {
  const lines = normalizeCrontabLines(existingCrontab).filter((line) => !isMarkerLine(line, marker));
  while (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines.length > 0 ? `${lines.join('\n')}\n` : '';
}

/**
 * Parses --minutes N from CLI args (default 5).
 * @param {string[]} args
 * @returns {number}
 */
function parseMinutes(args) {
  const idx = args.indexOf('--minutes');
  if (idx === -1) return 5;
  const val = Number(args[idx + 1]);
  if (!Number.isInteger(val) || val < 1 || val > 1439) {
    throw new Error('--minutes muss eine ganze Zahl zwischen 1 und 1439 sein.');
  }
  return val;
}

function getSyncScriptPath() {
  return path.join(getProjectRoot(), 'src', 'sync.js');
}

function installWindowsTask(minutes) {
  const vbsPath = path.join(getProjectRoot(), 'scripts', 'run-sync-hidden.vbs');
  const tr = `wscript.exe "${vbsPath}"`;
  const output = execFileSync(
    'schtasks.exe',
    ['/Create', '/F', '/SC', 'MINUTE', '/MO', String(minutes), '/TN', TASK_NAME, '/TR', tr],
    { encoding: 'utf8', windowsHide: true }
  );
  console.log(output.trim());
  console.log(`Task "${TASK_NAME}" installiert (alle ${minutes} Minuten, versteckt via wscript.exe).`);
}

function queryWindowsTask() {
  try {
    const output = execFileSync(
      'schtasks.exe',
      ['/Query', '/TN', TASK_NAME, '/V', '/FO', 'LIST'],
      { encoding: 'utf8', windowsHide: true }
    );
    console.log(output.trim());
  } catch (err) {
    const msg = err?.stderr || err?.stdout || err?.message || '';
    console.log(`Task "${TASK_NAME}" ist nicht installiert oder nicht abfragbar.\n${msg}`.trim());
    process.exitCode = 1;
  }
}

function removeWindowsTask() {
  try {
    const output = execFileSync(
      'schtasks.exe',
      ['/Delete', '/F', '/TN', TASK_NAME],
      { encoding: 'utf8', windowsHide: true }
    );
    console.log(output.trim());
  } catch (err) {
    const msg = err?.stderr || err?.stdout || err?.message || '';
    console.error(`Konnte Task "${TASK_NAME}" nicht entfernen:\n${msg}`.trim());
    process.exitCode = 1;
  }
}

function getMacLaunchAgentPath() {
  return path.join(os.homedir(), 'Library', 'LaunchAgents', `${MAC_LABEL}.plist`);
}

function getMacDomainTarget() {
  return typeof process.getuid === 'function' ? `gui/${process.getuid()}` : null;
}

function unloadMacAgent(plistPath) {
  const domain = getMacDomainTarget();
  if (domain) {
    try {
      execFileSync('launchctl', ['bootout', domain, plistPath], { stdio: 'ignore' });
      return;
    } catch { /* fall back to legacy unload */ }
  }
  try {
    execFileSync('launchctl', ['unload', '-w', plistPath], { stdio: 'ignore' });
  } catch { /* ignore if not currently loaded */ }
}

function installMacTask(minutes) {
  const plistPath = getMacLaunchAgentPath();
  const plistXml = buildMacLaunchAgentPlist({
    label: MAC_LABEL,
    nodePath: process.execPath,
    syncScript: getSyncScriptPath(),
    projectRoot: getProjectRoot(),
    minutes
  });

  fs.mkdirSync(path.dirname(plistPath), { recursive: true });
  unloadMacAgent(plistPath);
  fs.writeFileSync(plistPath, plistXml, 'utf8');

  const domain = getMacDomainTarget();
  let loaded = false;
  if (domain) {
    try {
      execFileSync('launchctl', ['bootstrap', domain, plistPath], { encoding: 'utf8' });
      loaded = true;
    } catch { /* fall back to legacy load */ }
  }
  if (!loaded) {
    execFileSync('launchctl', ['load', '-w', plistPath], { encoding: 'utf8' });
  }

  console.log(`LaunchAgent "${MAC_LABEL}" installiert (${plistPath}, alle ${minutes} Minuten).`);
}

function queryMacTask() {
  const plistPath = getMacLaunchAgentPath();
  const domain = getMacDomainTarget();

  if (domain) {
    try {
      const output = execFileSync('launchctl', ['print', `${domain}/${MAC_LABEL}`], { encoding: 'utf8' });
      console.log(output.trim());
      return;
    } catch { /* try launchctl list */ }
  }

  try {
    const output = execFileSync('launchctl', ['list', MAC_LABEL], { encoding: 'utf8' });
    console.log(output.trim());
    return;
  } catch { /* check plist existence */ }

  if (fs.existsSync(plistPath)) {
    console.log(`LaunchAgent-Plist vorhanden (${plistPath}), aber derzeit nicht geladen.`);
  } else {
    console.log(`LaunchAgent "${MAC_LABEL}" ist nicht installiert.`);
  }
  process.exitCode = 1;
}

function removeMacTask() {
  const plistPath = getMacLaunchAgentPath();
  unloadMacAgent(plistPath);
  if (fs.existsSync(plistPath)) {
    fs.unlinkSync(plistPath);
    console.log(`LaunchAgent "${MAC_LABEL}" entfernt (${plistPath}).`);
  } else {
    console.log(`LaunchAgent "${MAC_LABEL}" war nicht installiert.`);
  }
}

function readCurrentCrontab() {
  try {
    return execFileSync('crontab', ['-l'], { encoding: 'utf8' });
  } catch (err) {
    const msg = `${err?.stderr || ''}\n${err?.stdout || ''}\n${err?.message || ''}`;
    if (/no crontab for/i.test(msg)) {
      return '';
    }
    throw err;
  }
}

function writeCrontab(content) {
  if (!content) {
    try {
      execFileSync('crontab', ['-r'], { encoding: 'utf8' });
    } catch (err) {
      const msg = `${err?.stderr || ''}\n${err?.stdout || ''}\n${err?.message || ''}`;
      if (!/no crontab for/i.test(msg)) {
        throw err;
      }
    }
    return;
  }
  execFileSync('crontab', ['-'], { input: content, encoding: 'utf8' });
}

function installLinuxTask(minutes) {
  const current = readCurrentCrontab();
  const next = upsertCrontabEntry(current, {
    nodePath: process.execPath,
    syncScript: getSyncScriptPath(),
    minutes
  });
  writeCrontab(next);
  console.log(`Cron-Job installiert (alle ${minutes} Minuten, Marker: ${CRON_MARKER}).`);
}

function queryLinuxTask() {
  try {
    const current = readCurrentCrontab();
    const matches = normalizeCrontabLines(current).filter((line) => isMarkerLine(line, CRON_MARKER));
    if (matches.length > 0) {
      console.log(matches.join('\n'));
      return;
    }
    console.log(`Kein aktiver Cron-Job mit Marker "${CRON_MARKER}" gefunden.`);
    process.exitCode = 1;
  } catch (err) {
    const msg = err?.stderr || err?.message || '';
    console.error(`Konnte Crontab nicht abfragen:\n${msg}`.trim());
    process.exitCode = 1;
  }
}

function removeLinuxTask() {
  try {
    const current = readCurrentCrontab();
    const hasMatch = normalizeCrontabLines(current).some((line) => isMarkerLine(line, CRON_MARKER));
    if (!hasMatch) {
      console.log(`Kein Cron-Job mit Marker "${CRON_MARKER}" vorhanden.`);
      return;
    }
    const next = removeCrontabEntry(current);
    writeCrontab(next);
    console.log(`Cron-Job (${CRON_MARKER}) entfernt.`);
  } catch (err) {
    const msg = err?.stderr || err?.message || '';
    console.error(`Konnte Cron-Job nicht entfernen:\n${msg}`.trim());
    process.exitCode = 1;
  }
}

function installTask(minutes) {
  if (process.platform === 'win32') return installWindowsTask(minutes);
  if (process.platform === 'darwin') return installMacTask(minutes);
  return installLinuxTask(minutes);
}

function queryTask() {
  if (process.platform === 'win32') return queryWindowsTask();
  if (process.platform === 'darwin') return queryMacTask();
  return queryLinuxTask();
}

function removeTask() {
  if (process.platform === 'win32') return removeWindowsTask();
  if (process.platform === 'darwin') return removeMacTask();
  return removeLinuxTask();
}

const isMain = Boolean(
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
);

if (isMain) {
  const args = process.argv.slice(2);
  const action = args[0] || 'status';

  if (action === 'install') {
    installTask(parseMinutes(args));
  } else if (action === 'remove') {
    removeTask();
  } else if (action === 'status') {
    queryTask();
  } else {
    console.error('Verwendung: node scripts/task-setup.mjs <install|status|remove> [--minutes 5]');
    process.exitCode = 1;
  }
}
