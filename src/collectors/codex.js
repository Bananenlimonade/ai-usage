import { spawn } from 'node:child_process';
import { resolveCodexLaunch } from '../cli-resolve.js';
import {
  clamp,
  classifyWindow,
  createBucket,
  createProviderResult,
  formatWindowLabel,
  round1,
  slugify,
  toIsoFromEpoch
} from '../schema.js';

const PLAN_LABELS = {
  free: 'Free',
  plus: 'Plus',
  pro: 'Pro',
  team: 'Team',
  business: 'Business',
  enterprise: 'Enterprise',
  edu: 'Edu'
};

/**
 * Formats a Codex planType string into a clean display label.
 * @param {string|null|undefined} planType
 * @returns {string|null}
 */
function formatPlanLabel(planType) {
  if (!planType) return null;
  const key = String(planType).trim().toLowerCase();
  if (PLAN_LABELS[key]) return PLAN_LABELS[key];
  return key.charAt(0).toUpperCase() + key.slice(1);
}

/**
 * Extracts visible Codex model display names from `model/list` RPC result.
 * @param {object|null} modelsResult
 * @returns {string[]}
 */
export function extractCodexModels(modelsResult) {
  const list = Array.isArray(modelsResult?.data) ? modelsResult.data : [];
  const seen = new Set();
  const models = [];
  for (const item of list) {
    if (!item || item.hidden === true) continue;
    const label = String(item.displayName || item.name || item.model || item.id || '').trim();
    if (label && !seen.has(label)) {
      seen.add(label);
      models.push(label);
    }
  }
  return models;
}

/**
 * Parses the JSON-RPC `account/rateLimits/read` and `model/list` results from Codex app-server.
 * @param {object} rpcResult
 * @param {string} [fetchedAt]
 * @param {object|null} [modelsResult]
 * @returns {object}
 */
export function parseCodexRateLimits(rpcResult, fetchedAt = new Date().toISOString(), modelsResult = null) {
  if (!rpcResult || typeof rpcResult !== 'object') {
    throw new Error('Leere Antwort von codex app-server');
  }

  const availableModels = extractCodexModels(modelsResult);

  const byId = rpcResult.rateLimitsByLimitId;
  const limitEntries = [];
  const seenKeys = new Set();

  if (byId && typeof byId === 'object' && Object.keys(byId).length > 0) {
    for (const [mapKey, entry] of Object.entries(byId)) {
      if (!entry || typeof entry !== 'object') continue;
      const limitKey = slugify(entry.limitId || mapKey || 'codex');
      if (seenKeys.has(limitKey)) continue;
      seenKeys.add(limitKey);
      limitEntries.push({ limitKey, entry });
    }
  } else if (rpcResult.rateLimits && typeof rpcResult.rateLimits === 'object') {
    const limitKey = slugify(rpcResult.rateLimits.limitId || 'codex');
    limitEntries.push({ limitKey, entry: rpcResult.rateLimits });
  }

  const groups = [];
  for (const { limitKey, entry } of limitEntries) {
    const buckets = [];
    const primaryWindow = entry.primary ? classifyWindow(entry.primary.windowDurationMins) : null;

    for (const [slot, win] of [['primary', entry.primary], ['secondary', entry.secondary]]) {
      if (!win || typeof win !== 'object' || win.usedPercent === undefined || win.usedPercent === null) {
        continue;
      }
      const windowMinutes = win.windowDurationMins ?? null;
      const window = classifyWindow(windowMinutes);
      const suffix = slot === 'primary'
        ? window
        : (window === primaryWindow ? 'secondary' : window);
      const usedPercent = clamp(round1(Number(win.usedPercent)), 0, 100);

      buckets.push(createBucket({
        id: `codex:${limitKey}:${suffix}`,
        label: formatWindowLabel(windowMinutes),
        window,
        windowMinutes,
        remainingPercent: round1(100 - usedPercent),
        usedPercent,
        resetsAt: toIsoFromEpoch(win.resetsAt)
      }));
    }

    if (buckets.length > 0) {
      groups.push({
        id: limitKey,
        name: entry.limitName || (limitKey === 'codex' ? 'Codex Limits' : limitKey),
        description: entry.normalModelSlug ? `Modell: ${entry.normalModelSlug}` : null,
        models: entry.normalModelSlug ? [] : availableModels,
        buckets
      });
    }
  }

  const baseRateLimits = rpcResult.rateLimits || limitEntries[0]?.entry || {};
  const planLabel = formatPlanLabel(baseRateLimits.planType) || 'ChatGPT';

  return createProviderResult({
    id: 'codex',
    name: 'Codex',
    subtitle: `OpenAI · ${planLabel}`,
    status: groups.length > 0 ? 'ok' : 'waiting',
    statusMessage: groups.length > 0 ? null : 'Keine aktiven Rate-Limit-Fenster gemeldet.',
    source: 'codex app-server (account/rateLimits/read)',
    fetchedAt,
    planTier: planLabel,
    groups,
    meta: {
      credits: baseRateLimits.credits || null,
      spendControlReached: Boolean(baseRateLimits.spendControlReached),
      ordinaryUsageAllowed: rpcResult.ordinaryUsageAllowed ?? true,
      availableModels
    }
  });
}

/**
 * Queries Codex app-server over stdio JSON-RPC 2.0 for rate limits and available models.
 * @param {number} [timeoutMs]
 * @returns {Promise<{ rateLimitsResult: object, modelsResult: object|null }>}
 */
function readCodexViaRpc(timeoutMs = 15000) {
  const { command, argsPrefix } = resolveCodexLaunch();
  const args = [...argsPrefix, 'app-server', '--listen', 'stdio://'];

  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true
    });

    let settled = false;
    let stdoutBuf = '';
    let stderrBuf = '';
    let initializedSent = false;
    let hasRateLimits = false;
    let rateLimitsResult = null;
    let hasModels = false;
    let modelsResult = null;
    let graceTimer = null;

    const cleanup = () => {
      clearTimeout(timer);
      if (graceTimer) clearTimeout(graceTimer);
      try {
        if (!child.stdin.destroyed) child.stdin.end();
      } catch { /* ignore */ }
      try {
        if (!child.killed) child.kill();
      } catch { /* ignore */ }
    };

    const fail = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const succeed = (result) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };

    const maybeFinish = () => {
      if (hasRateLimits && hasModels) {
        succeed({ rateLimitsResult, modelsResult });
      }
    };

    const timer = setTimeout(() => {
      if (hasRateLimits) {
        succeed({ rateLimitsResult, modelsResult });
        return;
      }
      fail(new Error(`Timeout nach ${timeoutMs}ms bei codex app-server`));
    }, timeoutMs);

    child.on('error', (err) => fail(err));

    child.stderr.on('data', (chunk) => {
      if (stderrBuf.length < 2000) {
        stderrBuf += chunk.toString('utf8');
      }
    });

    child.stdout.on('data', (chunk) => {
      stdoutBuf += chunk.toString('utf8');
      const lines = stdoutBuf.split('\n');
      stdoutBuf = lines.pop() ?? '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        let msg;
        try {
          msg = JSON.parse(trimmed);
        } catch {
          continue;
        }

        if (msg.id === 1) {
          if (msg.error) {
            fail(new Error(msg.error.message || 'Codex initialize Fehler'));
            return;
          }
          if (!initializedSent) {
            initializedSent = true;
            child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'initialized', params: {} })}\n`);
            child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'account/rateLimits/read', id: 2, params: {} })}\n`);
            child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'model/list', id: 3, params: {} })}\n`);
          }
        } else if (msg.id === 2) {
          if (msg.error) {
            fail(new Error(msg.error.message || 'Codex account/rateLimits/read Fehler'));
            return;
          }
          rateLimitsResult = msg.result;
          hasRateLimits = true;
          if (!hasModels && !graceTimer) {
            graceTimer = setTimeout(() => {
              succeed({ rateLimitsResult, modelsResult: null });
            }, 2500);
          }
          maybeFinish();
        } else if (msg.id === 3) {
          modelsResult = msg.error ? null : (msg.result || null);
          hasModels = true;
          maybeFinish();
        }
      }
    });

    child.on('exit', (code) => {
      if (!settled) {
        if (hasRateLimits) {
          succeed({ rateLimitsResult, modelsResult });
          return;
        }
        const detail = stderrBuf.trim() ? `: ${stderrBuf.trim()}` : '';
        fail(new Error(`codex app-server beendet (Code ${code})${detail}`));
      }
    });

    const initReq = {
      jsonrpc: '2.0',
      method: 'initialize',
      id: 1,
      params: {
        clientInfo: { name: 'ai-usage-dashboard', version: '1.0.0' }
      }
    };
    child.stdin.write(`${JSON.stringify(initReq)}\n`);
  });
}

/**
 * Collects live quota usage from OpenAI Codex CLI.
 * @returns {Promise<object>}
 */
export async function collectCodex() {
  const fetchedAt = new Date().toISOString();
  try {
    const { rateLimitsResult, modelsResult } = await readCodexViaRpc(15000);
    return parseCodexRateLimits(rateLimitsResult, fetchedAt, modelsResult);
  } catch (err) {
    const msg = err?.message || '';
    const isMissingCli = err?.code === 'ENOENT' ||
      /not recognized|nicht gefunden|command not found|entweder falsch geschrieben|cannot find/i.test(msg);
    if (isMissingCli) {
      return createProviderResult({
        id: 'codex',
        name: 'Codex',
        subtitle: 'OpenAI',
        status: 'not_installed',
        statusMessage: 'CLI "codex" nicht gefunden. Installiere sie oder deaktiviere diesen Anbieter unter „Anbieter“.',
        source: 'codex (not installed)',
        fetchedAt,
        planTier: null,
        groups: [],
        meta: { cliName: 'codex', installed: false }
      });
    }
    return createProviderResult({
      id: 'codex',
      name: 'Codex',
      subtitle: 'OpenAI',
      status: 'error',
      statusMessage: msg || 'Fehler beim Auslesen von Codex CLI',
      source: 'codex app-server (account/rateLimits/read)',
      fetchedAt,
      planTier: null,
      groups: []
    });
  }
}
