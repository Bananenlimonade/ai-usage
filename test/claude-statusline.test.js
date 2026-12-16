import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const PROJECT_ROOT = path.resolve(path.dirname(__filename), '..');
const STATUSLINE_SCRIPT = path.join(PROJECT_ROOT, 'scripts', 'claude-statusline.mjs');

test('claude-statusline captures rate_limits and preserves them when later turns omit rate_limits', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-usage-claude-hook-'));
  try {
    const env = { ...process.env, AI_USAGE_DATA_DIR: tmpDir, AI_USAGE_SKIP_BG_SYNC: '1' };

    const firstPayload = JSON.stringify({
      model: { id: 'claude-sonnet-5-5', display_name: 'Sonnet 5.5' },
      context_window: { used_percentage: 24.4 },
      rate_limits: {
        five_hour: { used_percentage: 35.5, resets_at: 1800000000 },
        seven_day: { used_percentage: 12, resets_at: 1800500000 }
      }
    });

    const out1 = execFileSync(process.execPath, [STATUSLINE_SCRIPT], {
      input: firstPayload,
      env,
      encoding: 'utf8',
      windowsHide: true
    });

    assert.equal(out1, 'Sonnet 5.5 | ctx 24% | 5h 64.5% left | 7d 88% left');

    const cachePath = path.join(tmpDir, 'claude-statusline.json');
    const cached1 = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
    assert.equal(cached1.rate_limits.five_hour.used_percentage, 35.5);
    assert.equal(cached1.rate_limits.seven_day.used_percentage, 12);
    assert.ok(cached1.rateLimitsUpdatedAt);

    // Follow-up turn using local Ollama model (no rate_limits in payload)
    const secondPayload = JSON.stringify({
      model: { id: 'ollama/qwen4', display_name: 'qwen4' },
      context_window: { used_percentage: 10 }
    });

    const out2 = execFileSync(process.execPath, [STATUSLINE_SCRIPT], {
      input: secondPayload,
      env,
      encoding: 'utf8',
      windowsHide: true
    });

    assert.equal(out2, 'qwen4 | ctx 10%');

    const cached2 = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
    assert.equal(cached2.model.id, 'ollama/qwen4');
    assert.equal(cached2.rate_limits.five_hour.used_percentage, 35.5);
    assert.equal(cached2.rate_limits.seven_day.used_percentage, 12);
    assert.equal(cached2.rateLimitsUpdatedAt, cached1.rateLimitsUpdatedAt);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
