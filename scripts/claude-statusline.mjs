import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { getDataDir, getProjectRoot } from '../src/cli-resolve.js';
import { clamp, round1 } from '../src/schema.js';
import { writeFileAtomic } from '../src/store.js';

/**
 * Reads all data from stdin with a timeout so the hook never hangs Claude Code.
 * @param {number} [timeoutMs]
 * @returns {Promise<string>}
 */
function readStdin(timeoutMs = 1500) {
  return new Promise((resolve) => {
    let data = '';
    let done = false;

    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      process.stdin.pause();
      resolve(data);
    };

    const timer = setTimeout(finish, timeoutMs);
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => {
      data += chunk;
    });
    process.stdin.on('end', finish);
    process.stdin.on('error', finish);
    process.stdin.resume();
  });
}

/**
 * Checks whether a rate-limit window entry carries valid utilization data.
 * @param {unknown} win
 * @returns {boolean}
 */
function isValidWindow(win) {
  return Boolean(
    win &&
    typeof win === 'object' &&
    win.used_percentage !== undefined &&
    win.used_percentage !== null &&
    Number.isFinite(Number(win.used_percentage))
  );
}

/**
 * Builds the 1-line status bar text printed to stdout for Claude Code.
 * @param {object} payload
 * @returns {string}
 */
function formatStatusLine(payload) {
  const parts = [];
  const modelName = payload?.model?.display_name || payload?.model?.id;
  if (modelName) {
    parts.push(String(modelName));
  }

  const ctxPct = payload?.context_window?.used_percentage;
  if (ctxPct !== undefined && ctxPct !== null && Number.isFinite(Number(ctxPct))) {
    parts.push(`ctx ${Math.round(clamp(Number(ctxPct), 0, 100))}%`);
  }

  const rateLimits = payload?.rate_limits;
  if (isValidWindow(rateLimits?.five_hour)) {
    const left = round1(100 - clamp(Number(rateLimits.five_hour.used_percentage), 0, 100));
    parts.push(`5h ${left}% left`);
  }
  if (isValidWindow(rateLimits?.seven_day)) {
    const left = round1(100 - clamp(Number(rateLimits.seven_day.used_percentage), 0, 100));
    parts.push(`7d ${left}% left`);
  }

  return parts.join(' | ');
}

async function main() {
  try {
    const raw = await readStdin(1500);
    if (!raw.trim()) return;

    const payload = JSON.parse(raw);
    const cachePath = path.join(getDataDir(), 'claude-statusline.json');

    let existing = {};
    try {
      if (fs.existsSync(cachePath)) {
        existing = JSON.parse(fs.readFileSync(cachePath, 'utf8')) || {};
      }
    } catch {
      existing = {};
    }

    const nowIso = new Date().toISOString();
    const mergedRateLimits = { ...(existing.rate_limits || {}) };
    let updatedRateLimits = false;

    if (payload.rate_limits && typeof payload.rate_limits === 'object') {
      for (const key of ['five_hour', 'seven_day', 'spend_limit']) {
        if (isValidWindow(payload.rate_limits[key])) {
          mergedRateLimits[key] = payload.rate_limits[key];
          updatedRateLimits = true;
        }
      }
    }

    const prevRateLimitsJson = JSON.stringify(existing.rate_limits || null);
    const nextRateLimits = Object.keys(mergedRateLimits).length > 0 ? mergedRateLimits : null;
    const rateLimitsChanged = updatedRateLimits && prevRateLimitsJson !== JSON.stringify(nextRateLimits);

    const nextCache = {
      version: 1,
      lastSeenAt: nowIso,
      rateLimitsUpdatedAt: updatedRateLimits ? nowIso : (existing.rateLimitsUpdatedAt || null),
      model: payload.model || existing.model || null,
      contextWindow: payload.context_window || existing.contextWindow || null,
      cost: payload.cost || existing.cost || null,
      rate_limits: nextRateLimits
    };

    writeFileAtomic(cachePath, JSON.stringify(nextCache, null, 2));

    if (rateLimitsChanged && process.env.AI_USAGE_SKIP_BG_SYNC !== '1') {
      const syncScript = path.join(getProjectRoot(), 'src', 'sync.js');
      const child = spawn(process.execPath, [syncScript, '--quiet'], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
        env: process.env
      });
      child.unref();
    }

    const line = formatStatusLine(payload);
    if (line) {
      process.stdout.write(line);
    }
  } catch {
    // Never fail or disrupt Claude Code statusLine rendering
  }
}

await main();
