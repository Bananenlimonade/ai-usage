import { isAgyInstalled, isClaudeInstalled, isCodexInstalled } from '../cli-resolve.js';
import { collectAntigravity } from '../collectors/antigravity.js';
import { collectClaude } from '../collectors/claude.js';
import { collectCodex } from '../collectors/codex.js';
import { createProviderResult } from '../schema.js';

export const PROVIDER_PLUGINS = [
  {
    id: 'antigravity',
    name: 'Antigravity',
    subtitle: 'Google AI',
    cliName: 'agy',
    webLink: {
      href: 'https://antigravity.google.com/remote?settingsOpen=true&settingsScreen=Models',
      label: 'antigravity.google.com (Models) ↗'
    },
    detectInstalled: () => isAgyInstalled(),
    collect: () => collectAntigravity()
  },
  {
    id: 'codex',
    name: 'Codex',
    subtitle: 'OpenAI',
    cliName: 'codex',
    webLink: {
      href: 'https://chatgpt.com/codex/settings/usage',
      label: 'chatgpt.com/codex/settings/usage ↗'
    },
    detectInstalled: () => isCodexInstalled(),
    collect: () => collectCodex()
  },
  {
    id: 'claude',
    name: 'Claude Code',
    subtitle: 'Anthropic',
    cliName: 'claude',
    webLink: {
      href: 'https://claude.ai/settings/usage',
      label: 'claude.ai/settings/usage ↗'
    },
    detectInstalled: () => isClaudeInstalled(),
    collect: ({ dataDir, forceClaude } = {}) => collectClaude({ dataDir, forceClaude })
  }
];

/**
 * Returns all registered provider plugin definitions.
 * @returns {Array<object>}
 */
export function getProviderPlugins() {
  return PROVIDER_PLUGINS;
}

/**
 * Returns registered provider plugin IDs in display order.
 * @returns {string[]}
 */
export function getProviderPluginIds() {
  return PROVIDER_PLUGINS.map((p) => p.id);
}

/**
 * Builds a normalized `not_installed` result for an enabled plugin whose CLI is missing.
 * @param {object} plugin
 * @param {string} [fetchedAt]
 * @returns {object}
 */
export function createNotInstalledResult(plugin, fetchedAt = new Date().toISOString()) {
  const cliName = plugin.cliName || plugin.id;
  return createProviderResult({
    id: plugin.id,
    name: plugin.name,
    subtitle: plugin.subtitle || '',
    status: 'not_installed',
    statusMessage: `CLI "${cliName}" nicht gefunden. Installiere sie oder deaktiviere diesen Anbieter unter „Anbieter“.`,
    source: `${cliName} (not installed)`,
    fetchedAt,
    planTier: null,
    groups: [],
    meta: {
      cliName,
      installed: false
    }
  });
}
