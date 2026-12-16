import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { compactPoints, loadHistory, loadModelsCatalog, saveSnapshotAndHistory, updateModelsCatalog } from '../src/store.js';

test('compactPoints keeps recent points, drops >30d, and preserves sharp jumps', () => {
  const nowSec = 1_800_000_000;
  const points = [
    [nowSec - 31 * 86400, 90], // dropped (>30d)
    [nowSec - 10 * 86400, 80], // 7-30d: first kept
    [nowSec - 10 * 86400 + 300, 79], // dropped (<2h & <3% diff)
    [nowSec - 10 * 86400 + 600, 100], // kept (+21% jump = reset!)
    [nowSec - 4 * 86400, 60], // 2-7d: kept
    [nowSec - 4 * 86400 + 300, 59.5], // dropped (<30m & <2% diff)
    [nowSec - 4 * 86400 + 600, 55], // kept (-4.5% drop >= 2%)
    [nowSec - 600, 42], // <48h: kept
    [nowSec - 300, 42] // <48h: kept
  ];

  const compacted = compactPoints(points, nowSec);
  assert.deepEqual(compacted.map((p) => p[1]), [80, 100, 60, 55, 42, 42]);
});

test('saveSnapshotAndHistory writes history.json, snapshot.json, and executable snapshot.js', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-usage-store-'));
  try {
    const baseSnapshot = {
      version: 1,
      generatedAt: '2026-12-15T20:00:00.000Z',
      syncDurationMs: 120,
      providers: [
        {
          id: 'antigravity',
          name: 'Antigravity',
          status: 'ok',
          groups: [
            {
              id: 'gemini',
              name: 'Gemini Models',
              models: ['Gemini 4 Neon'],
              buckets: [
                {
                  id: 'antigravity:gemini-5h',
                  label: '5-Stunden-Limit',
                  window: '5h',
                  remainingPercent: 80,
                  isEstimated: false
                },
                {
                  id: 'claude:estimated-skip',
                  label: 'Est',
                  window: '5h',
                  remainingPercent: 100,
                  isEstimated: true
                }
              ]
            }
          ]
        }
      ]
    };

    saveSnapshotAndHistory(baseSnapshot, tmpDir);

    const secondSnapshot = structuredClone(baseSnapshot);
    secondSnapshot.generatedAt = '2026-12-15T20:05:00.000Z';
    secondSnapshot.providers[0].groups[0].buckets[0].remainingPercent = 75;
    saveSnapshotAndHistory(secondSnapshot, tmpDir);

    const history = loadHistory(tmpDir);
    assert.ok(history.series['antigravity:gemini-5h']);
    assert.equal(history.series['claude:estimated-skip'], undefined);
    assert.equal(history.series['antigravity:gemini-5h'].points.length, 2);
    assert.equal(history.series['antigravity:gemini-5h'].points[1][1], 75);

    assert.ok(fs.existsSync(path.join(tmpDir, 'snapshot.json')));
    const jsCode = fs.readFileSync(path.join(tmpDir, 'snapshot.js'), 'utf8');

    let callbackPayload = null;
    const sandbox = {
      window: {
        __onAiUsageSnapshot: (data) => {
          callbackPayload = data;
        }
      }
    };
    vm.runInNewContext(jsCode, sandbox);
    assert.equal(sandbox.window.__AI_USAGE_SNAPSHOT__.providers[0].name, 'Antigravity');
    assert.equal(callbackPayload.history.series['antigravity:gemini-5h'].points.length, 2);

    const modelsCatalog = loadModelsCatalog(tmpDir);
    assert.equal(modelsCatalog.providers.antigravity['Gemini 4 Neon'].status, 'active');
    assert.equal(modelsCatalog.providers.antigravity['Gemini 4 Neon'].firstSeenAt, '2026-12-15T20:00:00.000Z');
    assert.equal(modelsCatalog.providers.antigravity['Gemini 4 Neon'].lastSeenAt, '2026-12-15T20:05:00.000Z');
    assert.equal(callbackPayload.modelsCatalog.providers.antigravity['Gemini 4 Neon'].status, 'active');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('updateModelsCatalog tracks firstSeenAt, skips error/empty syncs, marks removals, and handles reappearance', () => {
  const t1 = '2026-12-15T20:00:00.000Z';
  const t2 = '2026-12-15T20:05:00.000Z';
  const t3 = '2026-12-15T20:10:00.000Z';
  const t4 = '2026-12-15T20:15:00.000Z';

  let catalog = updateModelsCatalog(
    { version: 1, providers: {} },
    [{
      id: 'claude',
      status: 'ok',
      groups: [{ id: 'claude-limits', name: 'Claude Code Limits', models: ['Opus 5.5', 'Sonnet 5.5'] }],
      meta: { availableModels: ['Opus 5.5', 'Sonnet 5.5'] }
    }],
    t1
  );

  assert.equal(catalog.providers.claude['Opus 5.5'].firstSeenAt, t1);
  assert.equal(catalog.providers.claude['Sonnet 5.5'].firstSeenAt, t1);

  // Error or empty sync must never mark models removed
  catalog = updateModelsCatalog(
    catalog,
    [{ id: 'claude', status: 'error', groups: [], meta: { availableModels: [] } }],
    t2
  );
  assert.equal(catalog.providers.claude['Sonnet 5.5'].status, 'active');
  assert.equal(catalog.providers.claude['Sonnet 5.5'].lastSeenAt, t1);

  // Successful sync where Sonnet 5.5 disappears
  catalog = updateModelsCatalog(
    catalog,
    [{
      id: 'claude',
      status: 'ok',
      groups: [{ id: 'claude-limits', name: 'Claude Code Limits', models: ['Opus 5.5'] }],
      meta: { availableModels: ['Opus 5.5'] }
    }],
    t3
  );
  assert.equal(catalog.providers.claude['Opus 5.5'].firstSeenAt, t1);
  assert.equal(catalog.providers.claude['Opus 5.5'].lastSeenAt, t3);
  assert.equal(catalog.providers.claude['Sonnet 5.5'].status, 'removed');
  assert.equal(catalog.providers.claude['Sonnet 5.5'].firstSeenAt, t1);
  assert.equal(catalog.providers.claude['Sonnet 5.5'].lastSeenAt, t1);
  assert.equal(catalog.providers.claude['Sonnet 5.5'].removedAt, t3);

  // Reappearance restores active status, sets reappearedAt, and keeps original firstSeenAt
  catalog = updateModelsCatalog(
    catalog,
    [{
      id: 'claude',
      status: 'ok',
      groups: [{ id: 'claude-limits', name: 'Claude Code Limits', models: ['Opus 5.5', 'Sonnet 5.5'] }],
      meta: { availableModels: ['Opus 5.5', 'Sonnet 5.5'] }
    }],
    t4
  );
  assert.equal(catalog.providers.claude['Sonnet 5.5'].status, 'active');
  assert.equal(catalog.providers.claude['Sonnet 5.5'].firstSeenAt, t1);
  assert.equal(catalog.providers.claude['Sonnet 5.5'].lastSeenAt, t4);
  assert.equal(catalog.providers.claude['Sonnet 5.5'].removedAt, null);
  assert.equal(catalog.providers.claude['Sonnet 5.5'].reappearedAt, t4);
});
