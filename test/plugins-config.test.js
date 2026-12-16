import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { findExecutableInPath } from '../src/cli-resolve.js';
import { collectAntigravity } from '../src/collectors/antigravity.js';
import { collectClaude } from '../src/collectors/claude.js';
import { loadConfig, normalizeProviderMode, normalizeProviderOrder, resolveProviderEnabled, saveConfig, sortByProviderOrder } from '../src/config.js';
import { createNotInstalledResult, getProviderPlugins } from '../src/providers/registry.js';
import { createProviderResult } from '../src/schema.js';
import { createServer } from '../src/server.js';
import { runSync } from '../src/sync.js';

function createMockPlugins({ installedMap = {}, collectMap = {} } = {}) {
  return [
    {
      id: 'antigravity',
      name: 'Antigravity',
      subtitle: 'Google AI',
      cliName: 'agy',
      webLink: { href: 'https://antigravity.example', label: 'Antigravity' },
      detectInstalled: () => Boolean(installedMap.antigravity),
      collect: collectMap.antigravity || (() => createProviderResult({
        id: 'antigravity',
        name: 'Antigravity',
        subtitle: 'Google AI Pro',
        status: 'ok',
        planTier: 'Google AI Pro',
        groups: []
      }))
    },
    {
      id: 'codex',
      name: 'Codex',
      subtitle: 'OpenAI',
      cliName: 'codex',
      webLink: { href: 'https://codex.example', label: 'Codex' },
      detectInstalled: () => Boolean(installedMap.codex),
      collect: collectMap.codex || (() => createProviderResult({
        id: 'codex',
        name: 'Codex',
        subtitle: 'OpenAI · Free',
        status: 'ok',
        planTier: 'Free',
        groups: []
      }))
    }
  ];
}

test('findExecutableInPath locates executables across PATH and skips missing binaries', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-usage-path-'));
  try {
    const winExe = path.join(tmpDir, 'mycli.exe');
    const posixBin = path.join(tmpDir, 'posixcli');
    fs.writeFileSync(winExe, 'stub', 'utf8');
    fs.writeFileSync(posixBin, 'stub', 'utf8');

    assert.equal(
      findExecutableInPath(['mycli'], {
        pathEnv: tmpDir,
        pathextEnv: '.EXE;.CMD',
        platform: 'win32'
      }),
      winExe
    );
    assert.equal(
      findExecutableInPath(['posixcli'], {
        pathEnv: tmpDir,
        platform: 'linux'
      }),
      posixBin
    );
    assert.equal(
      findExecutableInPath(['nonexistent-bin'], {
        pathEnv: tmpDir,
        pathextEnv: '.EXE;.CMD',
        platform: 'win32'
      }),
      null
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('config helpers normalize modes, filter unknown IDs, and persist data/config.json', () => {
  assert.equal(normalizeProviderMode('auto'), 'auto');
  assert.equal(normalizeProviderMode('ENABLED'), 'enabled');
  assert.equal(normalizeProviderMode(true), 'enabled');
  assert.equal(normalizeProviderMode(false), 'disabled');
  assert.equal(normalizeProviderMode('bogus'), 'auto');

  assert.equal(resolveProviderEnabled('auto', true), true);
  assert.equal(resolveProviderEnabled('auto', false), false);
  assert.equal(resolveProviderEnabled('enabled', false), true);
  assert.equal(resolveProviderEnabled('disabled', true), false);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-usage-cfg-'));
  try {
    const known = ['antigravity', 'codex', 'claude'];
    const initial = loadConfig(tmpDir, known);
    assert.deepEqual(initial, {
      version: 1,
      providerOrder: ['antigravity', 'codex', 'claude'],
      providers: { antigravity: 'auto', codex: 'auto', claude: 'auto' }
    });

    assert.deepEqual(
      normalizeProviderOrder(['claude', 'claude', 'unknown', 'antigravity'], known),
      ['claude', 'antigravity', 'codex']
    );

    const sortedItems = sortByProviderOrder(
      [{ id: 'antigravity' }, { id: 'codex' }, { id: 'claude' }],
      ['codex', 'claude', 'antigravity']
    );
    assert.deepEqual(sortedItems.map((i) => i.id), ['codex', 'claude', 'antigravity']);

    const saved = saveConfig({
      providerOrder: ['claude', 'antigravity', 'bogus', 'antigravity'],
      providers: {
        codex: 'disabled',
        claude: true,
        unknown_plugin: 'enabled'
      }
    }, tmpDir, known);

    assert.deepEqual(saved, {
      version: 1,
      providerOrder: ['claude', 'antigravity', 'codex'],
      providers: { antigravity: 'auto', codex: 'disabled', claude: 'enabled' }
    });

    const reloaded = loadConfig(tmpDir, known);
    assert.deepEqual(reloaded, saved);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('collectClaude and registry helpers report not_installed cleanly when CLI is missing', async () => {
  const res = await collectClaude({ isInstalled: () => false });
  assert.equal(res.status, 'not_installed');
  assert.equal(res.planTier, null);
  assert.match(res.statusMessage, /CLI "claude" nicht gefunden/);

  const plugin = getProviderPlugins()[0];
  const missing = createNotInstalledResult(plugin);
  assert.equal(missing.status, 'not_installed');
  assert.equal(missing.meta.installed, false);
  assert.equal(typeof collectAntigravity, 'function');
});

test('runSync honors auto-detection, explicit enable on missing CLI, and disabled mode without sync.log error spam', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-usage-sync-'));
  try {
    let codexCollectCalls = 0;
    const plugins = createMockPlugins({
      installedMap: { antigravity: true, codex: false },
      collectMap: {
        codex: () => {
          codexCollectCalls++;
          return createProviderResult({ id: 'codex', name: 'Codex', status: 'ok', groups: [] });
        }
      }
    });

    // 1. Default auto-detect hides uninstalled codex
    const autoSnap = await runSync({ dataDir: tmpDir, quiet: false, plugins });
    assert.equal(autoSnap.providers.map((p) => p.id).join(','), 'antigravity');
    assert.equal(codexCollectCalls, 0);
    assert.equal(fs.existsSync(path.join(tmpDir, 'sync.log')), false);

    // 2. Explicitly enable missing codex + disable installed antigravity
    saveConfig({ providers: { antigravity: 'disabled', codex: 'enabled' } }, tmpDir, ['antigravity', 'codex']);
    const overrideSnap = await runSync({ dataDir: tmpDir, quiet: false, plugins });
    assert.equal(overrideSnap.providers.length, 1);
    assert.equal(overrideSnap.providers[0].id, 'codex');
    assert.equal(overrideSnap.providers[0].status, 'not_installed');
    assert.equal(codexCollectCalls, 0);
    // not_installed must not pollute sync.log with errors
    assert.equal(fs.existsSync(path.join(tmpDir, 'sync.log')), false);

    const metaById = Object.fromEntries(overrideSnap.providerPlugins.map((p) => [p.id, p]));
    assert.equal(metaById.antigravity.mode, 'disabled');
    assert.equal(metaById.antigravity.enabled, false);
    assert.equal(metaById.codex.mode, 'enabled');
    assert.equal(metaById.codex.enabled, true);
    assert.equal(metaById.codex.installed, false);
    // 3. Reorder via config.providerOrder updates both providers and providerPlugins order in sync
    saveConfig({
      providerOrder: ['codex', 'antigravity'],
      providers: { antigravity: 'enabled', codex: 'enabled' }
    }, tmpDir, ['antigravity', 'codex']);
    const reorderedSnap = await runSync({ dataDir: tmpDir, quiet: false, plugins });
    assert.deepEqual(reorderedSnap.providers.map((p) => p.id), ['codex', 'antigravity']);
    assert.deepEqual(reorderedSnap.providerPlugins.map((p) => p.id), ['codex', 'antigravity']);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('createServer exposes GET /api/config and POST /api/config round-trip with fast providerOrder updates', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-usage-srv-'));
  let collectCalls = 0;
  const plugins = createMockPlugins({
    installedMap: { antigravity: true, codex: false },
    collectMap: {
      antigravity: () => {
        collectCalls++;
        return createProviderResult({
          id: 'antigravity',
          name: 'Antigravity',
          subtitle: 'Google AI Pro',
          status: 'ok',
          planTier: 'Google AI Pro',
          groups: []
        });
      }
    }
  });
  const server = createServer({ port: 0, dataDir: tmpDir, plugins });

  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    const getRes = await fetch(`${baseUrl}/api/config`);
    assert.equal(getRes.status, 200);
    const getBody = await getRes.json();
    assert.equal(getBody.config.providers.antigravity, 'auto');
    assert.deepEqual(getBody.config.providerOrder, ['antigravity', 'codex']);
    assert.equal(getBody.providerPlugins.length, 2);

    const postRes = await fetch(`${baseUrl}/api/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ providers: { codex: 'enabled' } })
    });
    assert.equal(postRes.status, 200);
    const snap = await postRes.json();
    assert.equal(snap.providers.length, 2);
    assert.equal(snap.providers[1].status, 'not_installed');
    assert.equal(collectCalls, 1);

    // Reorder only: must reorder providers & providerPlugins without re-running collectors
    const orderRes = await fetch(`${baseUrl}/api/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ providerOrder: ['codex', 'antigravity'] })
    });
    assert.equal(orderRes.status, 200);
    const reorderedSnap = await orderRes.json();
    assert.deepEqual(reorderedSnap.providers.map((p) => p.id), ['codex', 'antigravity']);
    assert.deepEqual(reorderedSnap.providerPlugins.map((p) => p.id), ['codex', 'antigravity']);
    assert.equal(collectCalls, 1);

    const persisted = loadConfig(tmpDir, ['antigravity', 'codex']);
    assert.equal(persisted.providers.codex, 'enabled');
    assert.deepEqual(persisted.providerOrder, ['codex', 'antigravity']);

    const badRes = await fetch(`${baseUrl}/api/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nope: true })
    });
    assert.equal(badRes.status, 400);
  } finally {
    if (server.listening) {
      await new Promise((resolve) => server.close(resolve));
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
