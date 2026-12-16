import fs from 'node:fs';
import path from 'node:path';
import { getDataDir } from './cli-resolve.js';
import { writeFileAtomic } from './store.js';

export const VALID_PROVIDER_MODES = ['auto', 'enabled', 'disabled'];

/**
 * Normalizes a provider activation mode (`'auto' | 'enabled' | 'disabled'`).
 * Also accepts booleans (`true` -> `'enabled'`, `false` -> `'disabled'`).
 * @param {unknown} value
 * @returns {'auto'|'enabled'|'disabled'}
 */
export function normalizeProviderMode(value) {
  if (value === true) return 'enabled';
  if (value === false) return 'disabled';
  const norm = String(value ?? '').trim().toLowerCase();
  if (VALID_PROVIDER_MODES.includes(norm)) {
    return norm;
  }
  return 'auto';
}

/**
 * Resolves whether a provider plugin should run and be shown given its mode and CLI install state.
 * @param {'auto'|'enabled'|'disabled'} mode
 * @param {boolean} isInstalled
 * @returns {boolean}
 */
export function resolveProviderEnabled(mode, isInstalled) {
  const normalized = normalizeProviderMode(mode);
  if (normalized === 'enabled') return true;
  if (normalized === 'disabled') return false;
  return Boolean(isInstalled);
}

/**
 * Normalizes an ordered list of provider IDs, filtering unknowns and appending missing canonical IDs.
 * @param {unknown} order
 * @param {string[]} [knownIds]
 * @returns {string[]}
 */
export function normalizeProviderOrder(order, knownIds = []) {
  const known = Array.isArray(knownIds) ? knownIds : [];
  const allowedSet = known.length > 0 ? new Set(known) : null;
  const seen = new Set();
  const normalized = [];

  for (const raw of Array.isArray(order) ? order : []) {
    if (typeof raw !== 'string') continue;
    const id = raw.trim();
    if (!id || seen.has(id)) continue;
    if (allowedSet && !allowedSet.has(id)) continue;
    seen.add(id);
    normalized.push(id);
  }

  for (const id of known) {
    if (!seen.has(id)) {
      seen.add(id);
      normalized.push(id);
    }
  }

  return normalized;
}

/**
 * Returns a new array ordered by matching `.id` positions in `providerOrder`.
 * Items absent from `providerOrder` keep their relative order at the end.
 * @template {{ id?: string }} T
 * @param {T[]} items
 * @param {string[]} providerOrder
 * @returns {T[]}
 */
export function sortByProviderOrder(items, providerOrder) {
  const list = Array.isArray(items) ? items : [];
  const order = Array.isArray(providerOrder) ? providerOrder : [];
  if (list.length <= 1 || order.length === 0) {
    return [...list];
  }
  const rank = new Map(order.map((id, idx) => [id, idx]));
  return list
    .map((item, idx) => ({ item, idx }))
    .sort((a, b) => {
      const ra = rank.has(a.item?.id) ? rank.get(a.item.id) : Number.MAX_SAFE_INTEGER;
      const rb = rank.has(b.item?.id) ? rank.get(b.item.id) : Number.MAX_SAFE_INTEGER;
      return ra !== rb ? ra - rb : a.idx - b.idx;
    })
    .map((entry) => entry.item);
}

/**
 * Loads provider configuration from `data/config.json`, filling defaults for unknown or missing keys.
 * @param {string} [dataDir]
 * @param {string[]} [providerIds]
 * @returns {{ version: number, providerOrder: string[], providers: Record<string, 'auto'|'enabled'|'disabled'> }}
 */
export function loadConfig(dataDir = getDataDir(), providerIds = []) {
  const configPath = path.join(dataDir, 'config.json');
  let raw = null;
  try {
    if (fs.existsSync(configPath)) {
      raw = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    }
  } catch {
    raw = null;
  }

  const rawProviders = raw && typeof raw.providers === 'object' && raw.providers !== null
    ? raw.providers
    : {};

  const ids = providerIds.length > 0 ? providerIds : Object.keys(rawProviders);
  const providers = {};
  for (const id of ids) {
    providers[id] = Object.prototype.hasOwnProperty.call(rawProviders, id)
      ? normalizeProviderMode(rawProviders[id])
      : 'auto';
  }

  const providerOrder = normalizeProviderOrder(raw?.providerOrder, ids);

  return {
    version: 1,
    providerOrder,
    providers
  };
}

/**
 * Merges and persists provider configuration atomically in `data/config.json`.
 * @param {{ providers?: Record<string, unknown>, providerOrder?: unknown }} partialOrFullConfig
 * @param {string} [dataDir]
 * @param {string[]} [providerIds]
 * @returns {{ version: number, providerOrder: string[], providers: Record<string, 'auto'|'enabled'|'disabled'> }}
 */
export function saveConfig(partialOrFullConfig, dataDir = getDataDir(), providerIds = []) {
  const existing = loadConfig(dataDir, providerIds);
  const incoming = partialOrFullConfig && typeof partialOrFullConfig.providers === 'object' && partialOrFullConfig.providers !== null
    ? partialOrFullConfig.providers
    : {};

  const allowedSet = providerIds.length > 0 ? new Set(providerIds) : null;
  const nextProviders = { ...existing.providers };

  for (const [id, mode] of Object.entries(incoming)) {
    if (allowedSet && !allowedSet.has(id)) continue;
    nextProviders[id] = normalizeProviderMode(mode);
  }

  const knownForOrder = providerIds.length > 0 ? providerIds : Object.keys(nextProviders);
  const providerOrder = Array.isArray(partialOrFullConfig?.providerOrder)
    ? normalizeProviderOrder(partialOrFullConfig.providerOrder, knownForOrder)
    : normalizeProviderOrder(existing.providerOrder, knownForOrder);

  const normalized = {
    version: 1,
    providerOrder,
    providers: nextProviders
  };

  writeFileAtomic(path.join(dataDir, 'config.json'), JSON.stringify(normalized, null, 2));
  return normalized;
}
