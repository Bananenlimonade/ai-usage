import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolveAgy } from '../cli-resolve.js';
import { clamp, createBucket, createProviderResult, round1, slugify } from '../schema.js';

const execFileAsync = promisify(execFile);

const WINDOW_ORDER = {
  '5h': 0,
  weekly: 1,
  monthly: 2,
  custom: 3
};

/**
 * Extracts a clean list of model names from an Antigravity group description.
 * @param {string|null|undefined} description
 * @returns {string[]}
 */
function extractModelsFromDescription(description) {
  if (!description || typeof description !== 'string') return [];
  const m = description.trim().match(/^Models\s+within\s+this\s+group:\s*(.+)$/i);
  if (!m) return [];
  const seen = new Set();
  const models = [];
  for (const part of m[1].split(',')) {
    const trimmed = part.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      models.push(trimmed);
    }
  }
  return models;
}

/**
 * Parses raw JSON output from `agy usage --json` into the normalized provider result.
 * @param {object} raw
 * @param {string} [fetchedAt]
 * @returns {object}
 */
export function parseAntigravityUsage(raw, fetchedAt = new Date().toISOString()) {
  const rawGroups = raw?.command?.data?.groups;
  if (!Array.isArray(rawGroups)) {
    throw new Error('Unerwartetes Antwortformat von agy usage --json');
  }

  const groups = rawGroups.map((group) => {
    const rawBuckets = Array.isArray(group?.buckets) ? group.buckets : [];
    const buckets = rawBuckets.map((bucket) => {
      const window = bucket.window === '5h'
        ? '5h'
        : bucket.window === 'weekly'
          ? 'weekly'
          : (bucket.window || 'custom');
      const windowMinutes = window === '5h' ? 300 : window === 'weekly' ? 10080 : null;
      const label = window === '5h'
        ? '5-Stunden-Limit'
        : window === 'weekly'
          ? 'Wochen-Limit'
          : (bucket.name || 'Nutzungslimit');
      const remainingPercent = clamp(round1(Number(bucket.remaining_fraction) * 100), 0, 100);

      return createBucket({
        id: `antigravity:${bucket.id || slugify(`${group.name}-${window}`)}`,
        label,
        window,
        windowMinutes,
        remainingPercent,
        usedPercent: round1(100 - remainingPercent),
        resetsAt: bucket.reset_time || null,
        description: bucket.description || null
      });
    });

    buckets.sort((a, b) => (WINDOW_ORDER[a.window] ?? 9) - (WINDOW_ORDER[b.window] ?? 9));

    const models = extractModelsFromDescription(group.description);

    return {
      id: slugify(group.name),
      name: group.name || 'Modelle',
      description: models.length > 0 ? null : (group.description || null),
      models,
      buckets
    };
  });

  const availableModels = Array.from(new Set(groups.flatMap((g) => g.models || [])));

  return createProviderResult({
    id: 'antigravity',
    name: 'Antigravity',
    subtitle: 'Google AI Pro',
    status: 'ok',
    source: 'agy usage --json',
    fetchedAt,
    planTier: 'Google AI Pro',
    groups,
    meta: {
      overview: raw?.command?.data?.description || null,
      availableModels
    }
  });
}

/**
 * Collects live quota usage from Antigravity CLI (`agy usage --json`).
 * @returns {Promise<object>}
 */
export async function collectAntigravity() {
  const fetchedAt = new Date().toISOString();
  try {
    const { stdout } = await execFileAsync(resolveAgy(), ['usage', '--json'], {
      timeout: 15000,
      windowsHide: true,
      maxBuffer: 2 * 1024 * 1024
    });
    const parsed = JSON.parse(stdout);
    if (parsed.status && parsed.status !== 'SUCCESS') {
      throw new Error(`agy usage meldete Status ${parsed.status}`);
    }
    return parseAntigravityUsage(parsed, fetchedAt);
  } catch (err) {
    if (err?.code === 'ENOENT') {
      return createProviderResult({
        id: 'antigravity',
        name: 'Antigravity',
        subtitle: 'Google AI',
        status: 'not_installed',
        statusMessage: 'CLI "agy" nicht gefunden. Installiere sie oder deaktiviere diesen Anbieter unter „Anbieter“.',
        source: 'agy (not installed)',
        fetchedAt,
        planTier: null,
        groups: [],
        meta: { cliName: 'agy', installed: false }
      });
    }
    return createProviderResult({
      id: 'antigravity',
      name: 'Antigravity',
      subtitle: 'Google AI',
      status: 'error',
      statusMessage: err?.message || 'Fehler beim Auslesen von agy usage --json',
      source: 'agy usage --json',
      fetchedAt,
      planTier: null,
      groups: []
    });
  }
}
