import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { getDataDir } from './cli-resolve.js';
import { loadConfig, resolveProviderEnabled, sortByProviderOrder } from './config.js';
import { createNotInstalledResult, getProviderPlugins } from './providers/registry.js';
import { createProviderResult } from './schema.js';
import { saveSnapshotAndHistory, writeFileAtomic } from './store.js';

const MAX_LOG_LINES = 200;

/**
 * Appends one summary line to sync.log and keeps only the latest MAX_LOG_LINES entries.
 * @param {string} dataDir
 * @param {string} line
 */
function appendSyncLog(dataDir, line) {
  try {
    const logPath = path.join(dataDir, 'sync.log');
    const existing = fs.existsSync(logPath)
      ? fs.readFileSync(logPath, 'utf8').split(/\r?\n/).filter(Boolean)
      : [];
    existing.push(line);
    const trimmed = existing.slice(-MAX_LOG_LINES);
    writeFileAtomic(logPath, `${trimmed.join('\n')}\n`);
  } catch { /* logging must never break sync */ }
}

/**
 * Collects quota data from enabled provider plugins and persists snapshot + history.
 * @param {{ dataDir?: string, quiet?: boolean, forceClaude?: boolean, plugins?: Array<object> }} [options]
 * @returns {Promise<object>}
 */
export async function runSync({
  dataDir = getDataDir(),
  quiet = false,
  forceClaude = false,
  plugins = getProviderPlugins()
} = {}) {
  const startedMs = Date.now();
  const rawPluginList = Array.isArray(plugins) ? plugins : [];
  const config = loadConfig(dataDir, rawPluginList.map((p) => p.id));
  const pluginList = sortByProviderOrder(rawPluginList, config.providerOrder);

  const evaluated = pluginList.map((plugin) => {
    const installed = Boolean(plugin.detectInstalled?.());
    const mode = config.providers[plugin.id] || 'enabled';
    const enabled = resolveProviderEnabled(mode, installed);
    return { plugin, installed, mode, enabled };
  });

  const providerPlugins = evaluated.map(({ plugin, installed, mode, enabled }) => ({
    id: plugin.id,
    name: plugin.name,
    subtitle: plugin.subtitle || '',
    cliName: plugin.cliName || plugin.id,
    webLink: plugin.webLink || null,
    installed,
    mode,
    enabled
  }));

  const activeItems = evaluated.filter((item) => item.enabled);
  const settled = await Promise.allSettled(
    activeItems.map((item) => (
      item.installed
        ? item.plugin.collect({ dataDir, forceClaude })
        : Promise.resolve(createNotInstalledResult(item.plugin))
    ))
  );

  const providers = settled.map((res, idx) => {
    const { plugin } = activeItems[idx];
    if (res.status === 'fulfilled') {
      return res.value;
    }
    return createProviderResult({
      id: plugin.id,
      name: plugin.name,
      subtitle: plugin.subtitle || '',
      status: 'error',
      statusMessage: res.reason?.message || 'Unbekannter Fehler beim Sync',
      fetchedAt: new Date().toISOString()
    });
  });

  const syncDurationMs = Date.now() - startedMs;
  const generatedAt = new Date().toISOString();
  const snapshot = saveSnapshotAndHistory({
    version: 1,
    generatedAt,
    syncDurationMs,
    providers,
    providerPlugins,
    config
  }, dataDir);

  const hasError = providers.some((p) => p.status === 'error');
  if (hasError || quiet) {
    const summary = providers.map((p) => `${p.id}=${p.status}`).join(' ');
    const errors = providers
      .filter((p) => p.status === 'error' && p.statusMessage)
      .map((p) => `${p.id}:${p.statusMessage}`)
      .join(' | ');
    const line = `[${generatedAt}] ${syncDurationMs}ms ${summary}${errors ? ` (${errors})` : ''}`;
    appendSyncLog(dataDir, line);
  }

  return snapshot;
}

/**
 * Prints a compact status summary to stdout after an interactive sync.
 * @param {object} snapshot
 */
function printSummary(snapshot) {
  console.log(`AI Usage Sync (${snapshot.syncDurationMs} ms) – ${snapshot.generatedAt}`);
  for (const p of snapshot.providers) {
    const bucketSummary = (p.groups || [])
      .flatMap((g) => g.buckets || [])
      .map((b) => `${b.label}: ${b.remainingPercent}% übrig`)
      .join(' | ');
    const detail = bucketSummary || p.statusMessage || '-';
    console.log(`  [${p.status.toUpperCase()}] ${p.name}${p.planTier ? ` (${p.planTier})` : ''}: ${detail}`);
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  const quiet = process.argv.includes('--quiet');
  const forceClaude = process.argv.includes('--force-claude') || !quiet;
  runSync({ quiet, forceClaude })
    .then((snapshot) => {
      if (!quiet) {
        printSummary(snapshot);
      }
    })
    .catch((err) => {
      console.error('Sync fehlgeschlagen:', err?.message || err);
      process.exitCode = 1;
    });
}
