import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { findExecutableInPath, getDataDir, getProjectRoot, isClaudeInstalled, resolveClaude } from '../cli-resolve.js';
import { clamp, createBucket, createProviderResult, round1, slugify, toIsoFromEpoch } from '../schema.js';
import { writeFileAtomic } from '../store.js';

const execFileAsync = promisify(execFile);

const CLAUDE_PTY_TTL_MS = 15 * 60 * 1000;
const CLAUDE_RATE_LIMIT_BACKOFF_MS = 30 * 60 * 1000;
const STALE_THRESHOLD_MS = 6 * 3600 * 1000;

const PLAN_LABELS = {
  pro: 'Pro',
  max: 'Max',
  ultra: 'Ultra',
  team: 'Team',
  enterprise: 'Enterprise',
  free: 'Free'
};

const MONTHS = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11
};

const WINDOW_ORDER = {
  '5h': 0,
  weekly: 1,
  monthly: 2,
  custom: 3
};

/**
 * Safely reads and parses a JSON file, returning null on missing or invalid files.
 * @param {string} filePath
 * @returns {object|null}
 */
function readJsonSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * Formats Claude planTier or subscriptionType into a display label.
 * @param {object|null} authStatus
 * @returns {string|null}
 */
function resolvePlanLabel(authStatus) {
  const raw = authStatus?.planTier || authStatus?.subscriptionType;
  if (!raw) return null;
  const key = String(raw).trim().toLowerCase();
  return PLAN_LABELS[key] || key.charAt(0).toUpperCase() + key.slice(1);
}

/**
 * Parses a time string such as `2pm`, `3:59am`, or `14:30`.
 * @param {string} raw
 * @returns {{ hour: number, minute: number }|null}
 */
function parseTimeToken(raw) {
  const m = String(raw || '').trim().match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i);
  if (!m) return null;
  let hour = Number(m[1]);
  const minute = m[2] !== undefined ? Number(m[2]) : 0;
  const meridiem = m[3] ? m[3].toLowerCase() : null;

  if (minute < 0 || minute > 59) return null;
  if (meridiem) {
    if (hour < 1 || hour > 12) return null;
    if (meridiem === 'am') {
      hour = hour === 12 ? 0 : hour;
    } else {
      hour = hour === 12 ? 12 : hour + 12;
    }
  } else if (hour < 0 || hour > 23) {
    return null;
  }

  return { hour, minute };
}

/**
 * Extracts `{ year, monthIndex, day, hour, minute }` in the requested IANA timezone.
 * @param {number} epochMs
 * @param {string} timeZone
 * @returns {{ year: number, monthIndex: number, day: number, hour: number, minute: number }}
 */
function getZonedDateParts(epochMs, timeZone) {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  });
  const map = {};
  for (const part of fmt.formatToParts(new Date(epochMs))) {
    map[part.type] = part.value;
  }
  const hour = Number(map.hour) === 24 ? 0 : Number(map.hour);
  return {
    year: Number(map.year),
    monthIndex: Number(map.month) - 1,
    day: Number(map.day),
    hour,
    minute: Number(map.minute)
  };
}

/**
 * Converts a wall-clock date/time in an optional IANA timezone into UTC milliseconds.
 * Falls back to local timezone if `timeZone` is omitted or unsupported.
 * @param {number} year
 * @param {number} monthIndex
 * @param {number} day
 * @param {number} hour
 * @param {number} minute
 * @param {string|null} timeZone
 * @returns {number}
 */
function zonedTimeToUtcMs(year, monthIndex, day, hour, minute, timeZone) {
  if (!timeZone) {
    return new Date(year, monthIndex, day, hour, minute, 0, 0).getTime();
  }
  try {
    const baseUtc = Date.UTC(year, monthIndex, day, hour, minute, 0, 0);
    const p1 = getZonedDateParts(baseUtc, timeZone);
    const rep1 = Date.UTC(p1.year, p1.monthIndex, p1.day, p1.hour, p1.minute, 0, 0);
    let candidate = baseUtc - (rep1 - baseUtc);

    const p2 = getZonedDateParts(candidate, timeZone);
    const rep2 = Date.UTC(p2.year, p2.monthIndex, p2.day, p2.hour, p2.minute, 0, 0);
    candidate = candidate - (rep2 - baseUtc);
    return candidate;
  } catch {
    return new Date(year, monthIndex, day, hour, minute, 0, 0).getTime();
  }
}

/**
 * Parses human-readable Claude `/usage` reset strings into an ISO-8601 UTC timestamp.
 * @param {string|null|undefined} resetText
 * @param {number} [nowMs]
 * @returns {string|null}
 */
export function parseClaudeResetText(resetText, nowMs = Date.now()) {
  if (!resetText || typeof resetText !== 'string') return null;
  const cleaned = resetText
    .replace(/\bEsc\s+to\s+cancel\b.*$/i, '')
    .trim();
  if (!cleaned) return null;

  const relMatch = cleaned.match(/\bin\s+((?:\d+\s*[dhms]\s*)+)/i);
  if (relMatch) {
    const unitRegex = /(\d+)\s*([dhms])/gi;
    const mult = { d: 86400000, h: 3600000, m: 60000, s: 1000 };
    let totalMs = 0;
    let m;
    while ((m = unitRegex.exec(relMatch[1])) !== null) {
      totalMs += Number(m[1]) * mult[m[2].toLowerCase()];
    }
    if (totalMs > 0) {
      return new Date(nowMs + totalMs).toISOString();
    }
  }

  let timeZone = null;
  const tzMatch = cleaned.match(/\(([^)]+)\)\s*$/);
  if (tzMatch) {
    const tzCandidate = tzMatch[1].trim();
    if (/^(UTC|GMT|[A-Za-z_]+\/[A-Za-z0-9_+-]+(?:\/[A-Za-z0-9_+-]+)?)$/i.test(tzCandidate)) {
      timeZone = tzCandidate;
    }
  }

  const core = cleaned.replace(/\s*\([^)]+\)\s*$/, '').trim();

  const mdMatch = core.match(
    /^([A-Za-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?(?:(?:\s*,\s*|\s+at\s+|\s+)(\d{1,2}(?::\d{2})?\s*(?:am|pm)?))?$/i
  );
  if (mdMatch) {
    const monthIdx = MONTHS[mdMatch[1].slice(0, 3).toLowerCase()];
    const day = Number(mdMatch[2]);
    if (monthIdx !== undefined && day >= 1 && day <= 31) {
      const parsedTime = mdMatch[3] ? parseTimeToken(mdMatch[3]) : { hour: 0, minute: 0 };
      if (!parsedTime) return null;

      let year = timeZone
        ? getZonedDateParts(nowMs, timeZone).year
        : new Date(nowMs).getFullYear();
      let targetMs = zonedTimeToUtcMs(year, monthIdx, day, parsedTime.hour, parsedTime.minute, timeZone);

      if (targetMs < nowMs - 24 * 3600 * 1000) {
        year += 1;
        targetMs = zonedTimeToUtcMs(year, monthIdx, day, parsedTime.hour, parsedTime.minute, timeZone);
      }
      return Number.isFinite(targetMs) ? new Date(targetMs).toISOString() : null;
    }
  }

  const timeOnly = parseTimeToken(core);
  if (timeOnly) {
    let ref;
    if (timeZone) {
      try {
        ref = getZonedDateParts(nowMs, timeZone);
      } catch {
        const d = new Date(nowMs);
        ref = { year: d.getFullYear(), monthIndex: d.getMonth(), day: d.getDate() };
      }
    } else {
      const d = new Date(nowMs);
      ref = { year: d.getFullYear(), monthIndex: d.getMonth(), day: d.getDate() };
    }

    let targetMs = zonedTimeToUtcMs(ref.year, ref.monthIndex, ref.day, timeOnly.hour, timeOnly.minute, timeZone);
    if (targetMs <= nowMs) {
      const tomorrow = new Date(Date.UTC(ref.year, ref.monthIndex, ref.day + 1));
      targetMs = zonedTimeToUtcMs(
        tomorrow.getUTCFullYear(),
        tomorrow.getUTCMonth(),
        tomorrow.getUTCDate(),
        timeOnly.hour,
        timeOnly.minute,
        timeZone
      );
    }
    return Number.isFinite(targetMs) ? new Date(targetMs).toISOString() : null;
  }

  return null;
}

/**
 * Classifies a Claude `/usage` section header into canonical bucket metadata.
 * @param {string} line
 * @returns {{ id: string, label: string, window: string, windowMinutes: number }|null}
 */
function matchClaudeSectionHeader(line) {
  if (/Current\s+session/i.test(line)) {
    return {
      id: 'claude:five_hour',
      label: '5-Stunden-Limit',
      window: '5h',
      windowMinutes: 300
    };
  }
  if (/Current\s+week\s*\(\s*all\s+models\s*\)/i.test(line) || /^Current\s+week\b(?!\s*\()/i.test(line)) {
    return {
      id: 'claude:seven_day',
      label: 'Wochen-Limit (7 Tage)',
      window: 'weekly',
      windowMinutes: 10080
    };
  }
  const subWeek = line.match(/Current\s+week\s*\(\s*([^)]+)\s*\)/i);
  if (subWeek) {
    const scope = subWeek[1].trim();
    return {
      id: `claude:seven_day_${slugify(scope)}`,
      label: `Wochen-Limit (${scope})`,
      window: 'weekly',
      windowMinutes: 10080
    };
  }
  return null;
}

/**
 * Parses ANSI-stripped Claude `/usage` output (both single-line and multi-line TUI layouts).
 * @param {string} cleanText
 * @param {number} [now]
 * @returns {{ buckets: object[], parsedAt: string }}
 */
export function parseClaudePtyUsageText(cleanText, now = Date.now()) {
  const nowMs = typeof now === 'number' ? now : new Date(now).getTime();
  const parsedAt = new Date(nowMs).toISOString();
  const lines = String(cleanText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const bucketMap = new Map();

  for (let i = 0; i < lines.length; i++) {
    const def = matchClaudeSectionHeader(lines[i]);
    if (!def) continue;

    const blockLines = [lines[i]];
    for (let j = i + 1; j <= Math.min(lines.length - 1, i + 12); j++) {
      if (/^(?:Current\s+(?:session|week)|Extra\s+usage|What's\s+contributing|Usage\s+credits|Session\b)/i.test(lines[j])) {
        break;
      }
      blockLines.push(lines[j]);
    }

    const block = blockLines.join(' ').replace(/\s+/g, ' ').trim();
    const pctMatch = block.match(/(\d+(?:\.\d+)?)\s*%\s*(used|left|remaining)/i);
    if (!pctMatch) continue;

    const rawPct = Number(pctMatch[1]);
    const unit = pctMatch[2].toLowerCase();
    const usedPercent = unit === 'used'
      ? clamp(round1(rawPct), 0, 100)
      : round1(100 - clamp(round1(rawPct), 0, 100));
    const remainingPercent = round1(100 - usedPercent);

    const resetMatch = block.match(
      /resets?\s+([^·|]+?)(?=\s*(?:·|\||What's|Current\s+(?:session|week)|Extra\s+usage|Usage\s+credits|Esc\s+to|$))/i
    );
    const resetRaw = resetMatch
      ? resetMatch[1].replace(/\bEsc\s+to\s+cancel\b.*$/i, '').trim()
      : null;
    const resetsAt = resetRaw ? parseClaudeResetText(resetRaw, nowMs) : null;
    const description = !resetsAt && resetRaw ? `Reset: ${resetRaw}` : null;

    bucketMap.set(def.id, createBucket({
      id: def.id,
      label: def.label,
      window: def.window,
      windowMinutes: def.windowMinutes,
      remainingPercent,
      usedPercent,
      resetsAt,
      description
    }));
  }

  const buckets = Array.from(bucketMap.values());
  buckets.sort((a, b) => (WINDOW_ORDER[a.window] ?? 9) - (WINDOW_ORDER[b.window] ?? 9));
  return { buckets, parsedAt };
}

/**
 * Parses ANSI-stripped Claude `/model` picker output into clean available model names.
 * @param {string|null|undefined} modelsText
 * @returns {string[]}
 */
export function parseClaudeModelsText(modelsText) {
  if (!modelsText || typeof modelsText !== 'string') return [];

  const selectIdx = modelsText.search(/Select\s+model/i);
  const section = selectIdx >= 0 ? modelsText.slice(selectIdx) : modelsText;
  const lines = section
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const numberedItems = [];
  for (const line of lines) {
    if (/^(?:[▸►>]?\s*More\s+models|◐|↑\/↓|esc\s+to\s+cancel)/i.test(line) || /\beffort\s*\(default\)/i.test(line)) {
      break;
    }
    const m = line.match(/^(?:[>❯*]\s*)?(\d+)\.\s+(.+)$/);
    if (m) {
      numberedItems.push(m[2].trim());
    }
  }

  const hasNonDefault = numberedItems.some((item) => !/^Default\b/i.test(item));
  const seen = new Set();
  const models = [];

  for (const rawItem of numberedItems) {
    let item = rawItem;
    if (/^Default\b/i.test(item)) {
      if (hasNonDefault) continue;
      item = item.replace(/^Default(?:\s*\([^)]*\))?\s*/i, '').trim();
    }

    item = item.replace(/\s*[✓√].*$/, '').trim();
    const modelMatch = item.match(
      /^((?:Claude\s+)?[A-Z][A-Za-z0-9-]*(?:\s+[A-Z][a-z]+)?\s+\d+(?:\.\d+)?(?:\s*\([^)]+\))?)/
    );
    const modelName = modelMatch
      ? modelMatch[1].trim()
      : item.split(/\s*·\s*|\s+(?:For|Most|Best|Fastest|Legacy|Default)\b/)[0].trim();

    if (modelName && !seen.has(modelName)) {
      seen.add(modelName);
      models.push(modelName);
    }
  }

  return models;
}

/**
 * Extracts buckets from a legacy statusLine cache if no ConPTY cache exists.
 * @param {object|null} statusLineCache
 * @returns {object[]}
 */
function bucketsFromStatusLineFallback(statusLineCache) {
  const rateLimits = statusLineCache?.rate_limits;
  if (!rateLimits || typeof rateLimits !== 'object') return [];

  const defs = [
    { key: 'five_hour', id: 'claude:five_hour', window: '5h', windowMinutes: 300, label: '5-Stunden-Limit' },
    { key: 'seven_day', id: 'claude:seven_day', window: 'weekly', windowMinutes: 10080, label: 'Wochen-Limit (7 Tage)' }
  ];

  const out = [];
  for (const def of defs) {
    const win = rateLimits[def.key];
    if (!win || typeof win !== 'object' || win.used_percentage === undefined || win.used_percentage === null) {
      continue;
    }
    const usedPercent = clamp(round1(Number(win.used_percentage)), 0, 100);
    out.push(createBucket({
      id: def.id,
      label: def.label,
      window: def.window,
      windowMinutes: def.windowMinutes,
      remainingPercent: round1(100 - usedPercent),
      usedPercent,
      resetsAt: toIsoFromEpoch(win.resets_at)
    }));
  }
  return out;
}

/**
 * Normalizes Claude auth status, ConPTY `/usage` cache, and optional fallback into a provider result.
 * @param {object} input
 * @returns {object}
 */
export function parseClaudeData({
  authStatus = null,
  ptyCache = null,
  statusLineCache = null,
  now = Date.now()
} = {}) {
  const nowMs = typeof now === 'number' ? now : new Date(now).getTime();
  const fetchedAt = new Date(nowMs).toISOString();
  const planTier = resolvePlanLabel(authStatus);
  const subtitle = planTier ? `Anthropic · ${planTier}` : 'Anthropic';

  const hasPtyBuckets = Array.isArray(ptyCache?.buckets) && ptyCache.buckets.length > 0;
  const rawBuckets = hasPtyBuckets
    ? ptyCache.buckets
    : bucketsFromStatusLineFallback(statusLineCache);

  const buckets = rawBuckets.map((b) => {
    const resetsAt = b.resetsAt ? toIsoFromEpoch(b.resetsAt) : null;
    const isExpired = Boolean(resetsAt && Date.parse(resetsAt) <= nowMs);
    if (isExpired) {
      return createBucket({
        ...b,
        remainingPercent: 100,
        usedPercent: 0,
        resetsAt,
        description: 'Zeitfenster seit letztem Sync abgelaufen (Reset erreicht)',
        isExpired: true,
        isEstimated: true
      });
    }
    return createBucket({
      ...b,
      resetsAt,
      isExpired: false,
      isEstimated: Boolean(b.isEstimated)
    });
  });

  const capturedAt = hasPtyBuckets
    ? (ptyCache.fetchedAt || null)
    : (rawBuckets.length > 0 ? (statusLineCache?.rateLimitsUpdatedAt || null) : null);
  const capturedMs = capturedAt ? Date.parse(capturedAt) : NaN;
  const capturedAgeMs = Number.isFinite(capturedMs) ? Math.max(0, nowMs - capturedMs) : Infinity;

  let status = 'waiting';
  let statusMessage = null;
  const lastErrorReason = ptyCache?.lastErrorReason || null;

  if (buckets.length > 0) {
    const allExpired = buckets.every((b) => b.isExpired);
    if (allExpired) {
      status = 'stale';
      statusMessage = 'Letzte Claude-Daten sind zurückgesetzt – aktualisiere erneut für frische Werte.';
    } else if (capturedAgeMs > STALE_THRESHOLD_MS) {
      status = 'stale';
      statusMessage = 'Daten älter als 6 Stunden – wird beim nächsten Sync aktualisiert.';
    } else {
      status = 'ok';
    }
  } else if (authStatus && authStatus.loggedIn === false) {
    status = 'waiting';
    statusMessage = 'Nicht bei Claude.ai angemeldet (claude auth login).';
  } else if (lastErrorReason === 'untrusted_folder') {
    status = 'waiting';
    statusMessage = `Einmalig nötig: Starte 'claude' im Ordner ${getProjectRoot()}, wähle 'Yes, I trust this folder' und schließe mit /exit – danach liest der Sync '/usage' automatisch im Hintergrund aus.`;
  } else if (lastErrorReason === 'rate_limited') {
    status = 'waiting';
    statusMessage = 'Claude /usage aktuell rate-limitiert – nächster automatischer Versuch in 30 Min (oder direkt über claude.ai/settings/usage).';
  } else {
    status = 'waiting';
    statusMessage = `Claude ${planTier || 'Pro'} aktiv – automatischer '/usage'-Abruf wartet auf Verbindung (oder direkt via claude.ai/settings/usage).`;
  }

  const availableModels = Array.isArray(ptyCache?.models) ? ptyCache.models : [];

  const groups = buckets.length > 0
    ? [{
        id: 'claude-limits',
        name: 'Claude Code Limits',
        description: null,
        models: availableModels,
        buckets
      }]
    : [];

  return createProviderResult({
    id: 'claude',
    name: 'Claude Code',
    subtitle,
    status,
    statusMessage,
    source: hasPtyBuckets ? 'claude /usage (ConPTY)' : 'claude /usage + auth status',
    fetchedAt,
    planTier,
    groups,
    meta: {
      loggedIn: authStatus?.loggedIn ?? null,
      capturedAt,
      sourceMode: 'pty',
      lastErrorReason,
      availableModels
    }
  });
}

/**
 * Runs the hidden platform-specific PTY `/usage` probe script.
 * @returns {Promise<object>}
 */
async function runClaudePtyProbe() {
  const projectRoot = getProjectRoot();
  const claudePath = resolveClaude();
  const isWin = process.platform === 'win32';
  const command = isWin
    ? 'powershell.exe'
    : (findExecutableInPath(['python3', 'python']) || 'python3');
  const args = isWin
    ? [
        '-NoProfile',
        '-WindowStyle',
        'Hidden',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        path.join(projectRoot, 'scripts', 'claude-usage-pty.ps1'),
        '-ClaudePath',
        claudePath,
        '-WorkDir',
        projectRoot,
        '-TimeoutMs',
        '18000'
      ]
    : [
        path.join(projectRoot, 'scripts', 'claude-usage-pty.py'),
        '--claude-path',
        claudePath,
        '--work-dir',
        projectRoot,
        '--timeout-ms',
        '18000'
      ];

  const { stdout } = await execFileAsync(command, args, {
    timeout: 25000,
    windowsHide: true,
    maxBuffer: 2 * 1024 * 1024
  });
  const trimmed = stdout.trim();
  const jsonStart = trimmed.lastIndexOf('{');
  if (jsonStart === -1) {
    throw new Error(`Ungültige Antwort vom ${isWin ? 'ConPTY' : 'PTY'}-Runner`);
  }
  return JSON.parse(trimmed.slice(jsonStart));
}

/**
 * Determines whether a cached PTY state should be reused during background syncs.
 * @param {object|null} ptyCache
 * @param {boolean} forceClaude
 * @param {number} nowMs
 * @returns {boolean}
 */
function shouldReusePtyCache(ptyCache, forceClaude, nowMs) {
  if (forceClaude || !ptyCache) return false;
  const lastMs = Date.parse(ptyCache.lastAttemptAt || ptyCache.fetchedAt || '');
  if (!Number.isFinite(lastMs)) return false;
  const ageMs = Math.max(0, nowMs - lastMs);

  if (ptyCache.lastErrorReason === 'rate_limited') {
    return ageMs < CLAUDE_RATE_LIMIT_BACKOFF_MS;
  }
  if (ptyCache.lastErrorReason === 'untrusted_folder') {
    return ageMs < CLAUDE_PTY_TTL_MS;
  }
  if (Array.isArray(ptyCache.buckets) && ptyCache.buckets.length > 0) {
    return ageMs < CLAUDE_PTY_TTL_MS;
  }
  return false;
}

/**
 * Collects Claude Code quota data via `claude auth status` and hidden ConPTY `/usage`.
 * @param {{ dataDir?: string, forceClaude?: boolean }} [options]
 * @returns {Promise<object>}
 */
export async function collectClaude({
  dataDir = getDataDir(),
  forceClaude = false,
  isInstalled = isClaudeInstalled
} = {}) {
  if (!isInstalled()) {
    return createProviderResult({
      id: 'claude',
      name: 'Claude Code',
      subtitle: 'Anthropic',
      status: 'not_installed',
      statusMessage: 'CLI "claude" nicht gefunden. Installiere sie oder deaktiviere diesen Anbieter unter „Anbieter“.',
      source: 'claude (not installed)',
      fetchedAt: new Date().toISOString(),
      planTier: null,
      groups: [],
      meta: {
        cliName: 'claude',
        installed: false
      }
    });
  }

  let authStatus = null;
  try {
    const { stdout } = await execFileAsync(resolveClaude(), ['auth', 'status'], {
      timeout: 10000,
      windowsHide: true,
      maxBuffer: 1024 * 1024
    });
    authStatus = JSON.parse(stdout);
  } catch {
    authStatus = null;
  }

  const ptyCachePath = path.join(dataDir, 'claude-pty-usage.json');
  const statusLineCache = readJsonSafe(path.join(dataDir, 'claude-statusline.json'));
  let ptyCache = readJsonSafe(ptyCachePath);

  const nowMs = Date.now();
  if (!shouldReusePtyCache(ptyCache, forceClaude, nowMs)) {
    const attemptIso = new Date().toISOString();
    try {
      const ptyRes = await runClaudePtyProbe();
      if (ptyRes?.ok) {
        const parsed = parseClaudePtyUsageText(ptyRes.text, Date.now());
        const parsedModels = parseClaudeModelsText(ptyRes.modelsText);
        const models = parsedModels.length > 0 ? parsedModels : (ptyCache?.models || []);
        if (parsed.buckets.length > 0) {
          ptyCache = {
            version: 1,
            fetchedAt: parsed.parsedAt,
            lastAttemptAt: parsed.parsedAt,
            buckets: parsed.buckets,
            models,
            lastErrorReason: null,
            lastErrorMessage: null
          };
        } else {
          ptyCache = {
            version: 1,
            fetchedAt: ptyCache?.fetchedAt || null,
            lastAttemptAt: attemptIso,
            buckets: ptyCache?.buckets || [],
            models,
            lastErrorReason: 'parse_empty',
            lastErrorMessage: 'Konnte keine Limits aus /usage extrahieren'
          };
        }
      } else {
        ptyCache = {
          version: 1,
          fetchedAt: ptyCache?.fetchedAt || null,
          lastAttemptAt: attemptIso,
          buckets: ptyCache?.buckets || [],
          models: ptyCache?.models || [],
          lastErrorReason: ptyRes?.reason || 'pty_error',
          lastErrorMessage: ptyRes?.text ? String(ptyRes.text).slice(0, 300) : null
        };
      }
    } catch (err) {
      ptyCache = {
        version: 1,
        fetchedAt: ptyCache?.fetchedAt || null,
        lastAttemptAt: attemptIso,
        buckets: ptyCache?.buckets || [],
        models: ptyCache?.models || [],
        lastErrorReason: 'pty_error',
        lastErrorMessage: err?.message || 'Fehler beim Starten von claude-usage-pty.ps1'
      };
    }

    try {
      writeFileAtomic(ptyCachePath, JSON.stringify(ptyCache, null, 2));
    } catch { /* ignore cache write errors */ }
  }

  return parseClaudeData({
    authStatus,
    ptyCache,
    statusLineCache,
    now: Date.now()
  });
}
