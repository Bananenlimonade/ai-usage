import fs from 'node:fs';
import path from 'node:path';
import { getDataDir } from './cli-resolve.js';

const THIRTY_DAYS_SEC = 30 * 86400;
const SEVEN_DAYS_SEC = 7 * 86400;
const TWO_DAYS_SEC = 48 * 3600;

/**
 * Atomically writes text content to targetPath using a temporary sibling file and rename.
 * @param {string} targetPath
 * @param {string} content
 */
export function writeFileAtomic(targetPath, content) {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 7)}.tmp`;
  fs.writeFileSync(tmpPath, content, 'utf8');
  fs.renameSync(tmpPath, targetPath);
}

/**
 * Compacts time-series points `[epochSec, value]` with tiered retention:
 * - <= 48h: keep all points
 * - 2-7d: keep >= 30min spacing or >= 2% change
 * - 7-30d: keep >= 120min spacing or >= 3% change
 * - > 30d: drop
 * @param {Array<[number, number]>} points
 * @param {number} [nowSec]
 * @returns {Array<[number, number]>}
 */
export function compactPoints(points, nowSec = Math.floor(Date.now() / 1000)) {
  if (!Array.isArray(points) || points.length === 0) return [];
  const cutoff = nowSec - THIRTY_DAYS_SEC;

  const sorted = points
    .filter((pt) => Array.isArray(pt) && pt.length >= 2 && Number.isFinite(pt[0]) && Number.isFinite(pt[1]) && pt[0] >= cutoff)
    .sort((a, b) => a[0] - b[0]);

  const kept = [];
  let lastKeptTs = -Infinity;
  let lastKeptVal = NaN;

  for (const [ts, val] of sorted) {
    const age = nowSec - ts;
    if (age <= TWO_DAYS_SEC) {
      kept.push([ts, val]);
      lastKeptTs = ts;
      lastKeptVal = val;
      continue;
    }

    const minGap = age <= SEVEN_DAYS_SEC ? 1800 : 7200;
    const minDelta = age <= SEVEN_DAYS_SEC ? 2 : 3;

    if (
      kept.length === 0 ||
      ts - lastKeptTs >= minGap ||
      Math.abs(val - lastKeptVal) >= minDelta
    ) {
      kept.push([ts, val]);
      lastKeptTs = ts;
      lastKeptVal = val;
    }
  }

  return kept;
}

/**
 * Loads the persisted history JSON file or returns an empty initial structure.
 * @param {string} [dataDir]
 * @returns {{ version: number, series: Record<string, object> }}
 */
export function loadHistory(dataDir = getDataDir()) {
  const historyPath = path.join(dataDir, 'history.json');
  try {
    if (!fs.existsSync(historyPath)) {
      return { version: 1, series: {} };
    }
    const parsed = JSON.parse(fs.readFileSync(historyPath, 'utf8'));
    if (parsed && typeof parsed === 'object' && parsed.series && typeof parsed.series === 'object') {
      return { version: 1, series: parsed.series };
    }
  } catch { /* fall back to empty */ }
  return { version: 1, series: {} };
}

/**
 * Loads the persisted model availability catalog or returns an empty initial structure.
 * @param {string} [dataDir]
 * @returns {{ version: number, providers: Record<string, Record<string, object>> }}
 */
export function loadModelsCatalog(dataDir = getDataDir()) {
  const catalogPath = path.join(dataDir, 'models-history.json');
  try {
    if (!fs.existsSync(catalogPath)) {
      return { version: 1, providers: {} };
    }
    const parsed = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
    if (parsed && typeof parsed === 'object' && parsed.providers && typeof parsed.providers === 'object') {
      return { version: 1, providers: parsed.providers };
    }
  } catch { /* fall back to empty */ }
  return { version: 1, providers: {} };
}

/**
 * Updates model first-seen, last-seen, removed, and reappeared timestamps across providers.
 * @param {object} catalog
 * @param {object[]} providers
 * @param {string} [generatedAt]
 * @returns {{ version: number, providers: Record<string, Record<string, object>> }}
 */
export function updateModelsCatalog(catalog, providers, generatedAt = new Date().toISOString()) {
  const next = {
    version: 1,
    providers: structuredClone(catalog?.providers || {})
  };

  for (const provider of providers || []) {
    if (!provider?.id) continue;
    const observed = new Map();

    for (const group of provider.groups || []) {
      for (const rawName of group.models || []) {
        const name = String(rawName || '').trim();
        if (name && !observed.has(name)) {
          observed.set(name, {
            name,
            groupId: group.id || null,
            groupName: group.name || null
          });
        }
      }
    }

    for (const rawName of provider.meta?.availableModels || []) {
      const name = String(rawName || '').trim();
      if (name && !observed.has(name)) {
        observed.set(name, {
          name,
          groupId: null,
          groupName: null
        });
      }
    }

    if (observed.size === 0) {
      continue;
    }

    const providerCatalog = next.providers[provider.id] || (next.providers[provider.id] = {});

    for (const { name, groupId, groupName } of observed.values()) {
      const existing = providerCatalog[name];
      if (!existing) {
        providerCatalog[name] = {
          name,
          groupId,
          groupName,
          firstSeenAt: generatedAt,
          lastSeenAt: generatedAt,
          status: 'active',
          removedAt: null,
          reappearedAt: null
        };
      } else {
        existing.lastSeenAt = generatedAt;
        if (groupId !== null) existing.groupId = groupId;
        if (groupName !== null) existing.groupName = groupName;
        if (existing.status === 'removed') {
          existing.status = 'active';
          existing.removedAt = null;
          existing.reappearedAt = generatedAt;
        }
      }
    }

    if (provider.status === 'ok') {
      for (const [modelName, entry] of Object.entries(providerCatalog)) {
        if (!observed.has(modelName) && entry.status === 'active') {
          entry.status = 'removed';
          entry.removedAt = generatedAt;
        }
      }
    }
  }

  return next;
}

/**
 * Loads the latest snapshot JSON file or returns null if unavailable.
 * @param {string} [dataDir]
 * @returns {object|null}
 */
export function loadSnapshot(dataDir = getDataDir()) {
  const snapshotPath = path.join(dataDir, 'snapshot.json');
  try {
    if (!fs.existsSync(snapshotPath)) return null;
    return JSON.parse(fs.readFileSync(snapshotPath, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * Writes snapshot.json and executable snapshot.js atomically from a prepared snapshot object.
 * @param {object} snapshot
 * @param {string} [dataDir]
 * @returns {object}
 */
function writeSnapshotFiles(snapshot, dataDir = getDataDir()) {
  const snapshotJsonText = JSON.stringify(snapshot, null, 2);
  const snapshotJsText = [
    '// Auto-generated by ai-usage sync',
    `window.__AI_USAGE_SNAPSHOT__ = ${snapshotJsonText};`,
    "if (typeof window.__onAiUsageSnapshot === 'function') {",
    '  window.__onAiUsageSnapshot(window.__AI_USAGE_SNAPSHOT__);',
    '}',
    ''
  ].join('\n');

  writeFileAtomic(path.join(dataDir, 'snapshot.json'), snapshotJsonText);
  writeFileAtomic(path.join(dataDir, 'snapshot.js'), snapshotJsText);
  return snapshot;
}

/**
 * Updates only snapshot.json and snapshot.js without mutating history or models catalog.
 * @param {object} snapshot
 * @param {string} [dataDir]
 * @returns {object}
 */
export function writeSnapshotOnly(snapshot, dataDir = getDataDir()) {
  return writeSnapshotFiles(snapshot, dataDir);
}

/**
 * Appends current provider bucket values to history, compacts old entries,
 * and writes history.json, snapshot.json, and snapshot.js atomically.
 * @param {object} snapshotCore
 * @param {string} [dataDir]
 * @returns {object}
 */
export function saveSnapshotAndHistory(snapshotCore, dataDir = getDataDir()) {
  const parsedMs = Date.parse(snapshotCore.generatedAt || '');
  const nowSec = Number.isFinite(parsedMs)
    ? Math.floor(parsedMs / 1000)
    : Math.floor(Date.now() / 1000);

  const history = loadHistory(dataDir);

  for (const provider of snapshotCore.providers || []) {
    for (const group of provider.groups || []) {
      for (const bucket of group.buckets || []) {
        if (bucket.isEstimated || !Number.isFinite(bucket.remainingPercent)) {
          continue;
        }
        const existing = history.series[bucket.id] || {
          providerId: provider.id,
          providerName: provider.name,
          groupName: group.name,
          label: bucket.label,
          window: bucket.window,
          points: []
        };

        existing.providerId = provider.id;
        existing.providerName = provider.name;
        existing.groupName = group.name;
        existing.label = bucket.label;
        existing.window = bucket.window;
        if (!Array.isArray(existing.points)) {
          existing.points = [];
        }

        const lastPoint = existing.points[existing.points.length - 1];
        const isDuplicateRecent = Boolean(
          lastPoint &&
          Math.abs(nowSec - lastPoint[0]) < 30 &&
          lastPoint[1] === bucket.remainingPercent
        );
        if (!isDuplicateRecent) {
          existing.points.push([nowSec, bucket.remainingPercent]);
        }

        history.series[bucket.id] = existing;
      }
    }
  }

  for (const [seriesId, series] of Object.entries(history.series)) {
    series.points = compactPoints(series.points, nowSec);
    if (series.points.length === 0) {
      delete history.series[seriesId];
    }
  }

  const generatedAt = snapshotCore.generatedAt || new Date().toISOString();
  const modelsCatalog = updateModelsCatalog(loadModelsCatalog(dataDir), snapshotCore.providers, generatedAt);

  const snapshot = {
    version: snapshotCore.version || 1,
    generatedAt,
    syncDurationMs: snapshotCore.syncDurationMs,
    providers: snapshotCore.providers,
    ...(Array.isArray(snapshotCore.providerPlugins) ? { providerPlugins: snapshotCore.providerPlugins } : {}),
    ...(snapshotCore.config ? { config: snapshotCore.config } : {}),
    history,
    modelsCatalog
  };

  writeFileAtomic(path.join(dataDir, 'history.json'), JSON.stringify(history, null, 2));
  writeFileAtomic(path.join(dataDir, 'models-history.json'), JSON.stringify(modelsCatalog, null, 2));
  return writeSnapshotFiles(snapshot, dataDir);
}
