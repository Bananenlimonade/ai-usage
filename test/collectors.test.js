import assert from 'node:assert/strict';
import test from 'node:test';
import { parseAntigravityUsage } from '../src/collectors/antigravity.js';
import { parseClaudeData, parseClaudeModelsText, parseClaudePtyUsageText, parseClaudeResetText } from '../src/collectors/claude.js';
import { parseCodexRateLimits } from '../src/collectors/codex.js';

test('parseAntigravityUsage normalizes groups and sorts 5h before weekly', () => {
  const sample = {
    status: 'SUCCESS',
    command: {
      name: 'usage',
      data: {
        description: 'Overview',
        groups: [
          {
            name: 'Gemini Models',
            description: 'Models within this group: Gemini 4 Neon, Gemini 4 Carbon',
            buckets: [
              {
                id: 'gemini-weekly',
                name: 'Weekly Limit Remaining',
                window: 'weekly',
                remaining_fraction: 0.58444,
                reset_time: '2026-12-18T14:37:39Z'
              },
              {
                id: 'gemini-5h',
                name: 'Five Hour Limit Remaining',
                window: '5h',
                remaining_fraction: 0.83658,
                reset_time: '2026-12-16T01:39:32Z'
              }
            ]
          }
        ]
      }
    }
  };

  const res = parseAntigravityUsage(sample, '2026-12-15T22:00:00.000Z');
  assert.equal(res.id, 'antigravity');
  assert.equal(res.status, 'ok');
  assert.equal(res.planTier, 'Google AI Pro');
  assert.equal(res.groups.length, 1);
  assert.deepEqual(res.groups[0].models, ['Gemini 4 Neon', 'Gemini 4 Carbon']);
  assert.equal(res.groups[0].description, null);
  assert.deepEqual(res.meta.availableModels, ['Gemini 4 Neon', 'Gemini 4 Carbon']);

  const buckets = res.groups[0].buckets;
  assert.equal(buckets.length, 2);
  assert.equal(buckets[0].id, 'antigravity:gemini-5h');
  assert.equal(buckets[0].window, '5h');
  assert.equal(buckets[0].remainingPercent, 83.7);
  assert.equal(buckets[0].usedPercent, 16.3);
  assert.equal(buckets[1].id, 'antigravity:gemini-weekly');
  assert.equal(buckets[1].window, 'weekly');
  assert.equal(buckets[1].remainingPercent, 58.4);
});

test('parseCodexRateLimits handles single-window free plan', () => {
  const rpcResult = {
    ordinaryUsageAllowed: true,
    rateLimits: {
      limitId: 'codex',
      primary: {
        usedPercent: 12.4,
        windowDurationMins: 43200,
        resetsAt: 1799754773
      },
      secondary: null,
      credits: { hasCredits: false, unlimited: false, balance: null },
      spendControlReached: false,
      planType: 'free'
    },
    rateLimitsByLimitId: {
      codex: {
        limitId: 'codex',
        primary: {
          usedPercent: 12.4,
          windowDurationMins: 43200,
          resetsAt: 1799754773
        },
        secondary: null,
        credits: { hasCredits: false, unlimited: false, balance: null },
        spendControlReached: false,
        planType: 'free'
      }
    },
    accountId: 'should-not-leak'
  };

  const modelsResult = {
    data: [
      { id: 'gpt-6-luna', displayName: 'GPT-6-Luna', hidden: false },
      { id: 'gpt-5.6-luna', displayName: 'GPT-5.6-Luna', hidden: false },
      { id: 'internal-hidden', displayName: 'Internal Hidden', hidden: true }
    ]
  };

  const res = parseCodexRateLimits(rpcResult, '2026-12-15T22:00:00.000Z', modelsResult);
  assert.equal(res.status, 'ok');
  assert.equal(res.planTier, 'Free');
  assert.equal(res.subtitle, 'OpenAI · Free');
  assert.equal(res.groups[0].buckets.length, 1);
  assert.deepEqual(res.groups[0].models, ['GPT-6-Luna', 'GPT-5.6-Luna']);
  assert.deepEqual(res.meta.availableModels, ['GPT-6-Luna', 'GPT-5.6-Luna']);

  const b = res.groups[0].buckets[0];
  assert.equal(b.id, 'codex:codex:monthly');
  assert.equal(b.window, 'monthly');
  assert.equal(b.remainingPercent, 87.6);
  assert.equal(b.usedPercent, 12.4);
  assert.equal(b.resetsAt, new Date(1799754773 * 1000).toISOString());
  assert.equal(JSON.stringify(res).includes('should-not-leak'), false);
});

test('parseCodexRateLimits handles two-window plus plan and credits', () => {
  const rpcResult = {
    rateLimits: {
      limitId: 'codex',
      primary: { usedPercent: 40, windowDurationMins: 300, resetsAt: 1799000000 },
      secondary: { usedPercent: 15, windowDurationMins: 10080, resetsAt: 1799500000 },
      credits: { hasCredits: true, unlimited: false, balance: 24.5 },
      planType: 'plus'
    }
  };

  const res = parseCodexRateLimits(rpcResult);
  assert.equal(res.planTier, 'Plus');
  assert.equal(res.groups[0].buckets.length, 2);
  assert.equal(res.groups[0].buckets[0].window, '5h');
  assert.equal(res.groups[0].buckets[0].remainingPercent, 60);
  assert.equal(res.groups[0].buckets[1].window, 'weekly');
  assert.equal(res.groups[0].buckets[1].remainingPercent, 85);
  assert.equal(res.meta.credits.balance, 24.5);
});

test('parseClaudeResetText parses relative, time-only, and month-day timestamps', () => {
  const nowMs = Date.parse('2026-12-15T22:00:00.000Z');

  assert.equal(parseClaudeResetText('in 2h 15m', nowMs), '2026-12-16T00:15:00.000Z');
  // 2026-12-15 22:00Z is 23:00 CET (Europe/Berlin, UTC+1); next 3:59am Europe/Berlin is 02:59Z on Dec 16
  assert.equal(parseClaudeResetText('3:59am (Europe/Berlin)', nowMs), '2026-12-16T02:59:00.000Z');
  // Dec 18, 2pm Europe/Berlin (UTC+1) -> 13:00Z
  assert.equal(parseClaudeResetText('Dec 18, 2pm (Europe/Berlin)', nowMs), '2026-12-18T13:00:00.000Z');
  // Year rollover: on Dec 30, Jan 2 resolves to next year
  const dec30 = Date.parse('2026-12-30T12:00:00.000Z');
  assert.equal(parseClaudeResetText('Jan 2, 10am (UTC)', dec30), '2027-01-02T10:00:00.000Z');
  assert.equal(parseClaudeResetText('unbekannt'), null);
});

test('parseClaudePtyUsageText parses multi-line TUI, single-line output, % left, and latest redraw', () => {
  const nowMs = Date.parse('2026-12-15T22:00:00.000Z');

  const multiLine = `
    Settings: Status Usage
    Current session
    ██████████ 18% used
    Resets 3:59am (Europe/Berlin)
    Current week (all models)
    ███ 42% used
    Resets Dec 18, 2pm (Europe/Berlin)
    Extra usage
    Not enabled
  `;

  const resMulti = parseClaudePtyUsageText(multiLine, nowMs);
  assert.equal(resMulti.buckets.length, 2);
  assert.equal(resMulti.buckets[0].id, 'claude:five_hour');
  assert.equal(resMulti.buckets[0].remainingPercent, 82);
  assert.equal(resMulti.buckets[0].usedPercent, 18);
  assert.equal(resMulti.buckets[0].resetsAt, '2026-12-16T02:59:00.000Z');
  assert.equal(resMulti.buckets[1].id, 'claude:seven_day');
  assert.equal(resMulti.buckets[1].remainingPercent, 58);
  assert.equal(resMulti.buckets[1].resetsAt, '2026-12-18T13:00:00.000Z');

  const singleLineAndRedraw = `
    Current session: 5% used · resets in 1h
    Current session: 8% used · resets Aug 25, 2:29pm (America/Los_Angeles)
    Current week (Sonnet only): 85% left
  `;
  const resSingle = parseClaudePtyUsageText(singleLineAndRedraw, Date.parse('2026-08-25T10:00:00.000Z'));
  assert.equal(resSingle.buckets.length, 2);
  assert.equal(resSingle.buckets[0].remainingPercent, 92);
  assert.equal(resSingle.buckets[0].resetsAt, '2026-08-25T21:29:00.000Z');
  assert.equal(resSingle.buckets[1].id, 'claude:seven_day_sonnet-only');
  assert.equal(resSingle.buckets[1].remainingPercent, 85);
  assert.equal(resSingle.buckets[1].usedPercent, 15);
});

test('parseClaudePtyUsageText parses exact split-line Claude Code v2.1.341 /usage output', () => {
  const nowMs = Date.parse('2026-12-15T23:50:00.000Z');
  const v21341Output = [
    'Settings',
    'Status Config',
    'Usage',
    'Stats',
    'Current session',
    '█████████████████████████████████┃█████████',
    '86% used',
    'Resets',
    '2:30am',
    '(Europe/Berlin)',
    '·',
    '3h',
    '19m',
    'of',
    '5h',
    'Current week (all models)',
    '██████████',
    '┃',
    '20%',
    'used',
    'Resets',
    'Dec',
    '19,',
    '4pm',
    '(Europe/Berlin)',
    '·',
    'day',
    '4',
    'of',
    '7',
    "What's contributing to your usage?",
    'Session'
  ].join('\n');

  const res = parseClaudePtyUsageText(v21341Output, nowMs);
  assert.equal(res.buckets.length, 2);

  assert.equal(res.buckets[0].id, 'claude:five_hour');
  assert.equal(res.buckets[0].remainingPercent, 14);
  assert.equal(res.buckets[0].usedPercent, 86);
  assert.equal(res.buckets[0].resetsAt, '2026-12-16T01:30:00.000Z');

  assert.equal(res.buckets[1].id, 'claude:seven_day');
  assert.equal(res.buckets[1].remainingPercent, 80);
  assert.equal(res.buckets[1].usedPercent, 20);
  assert.equal(res.buckets[1].resetsAt, '2026-12-19T15:00:00.000Z');
});

test('parseClaudeData handles ConPTY cache, expired rollover, untrusted_folder, and strips PII', () => {
  const nowMs = Date.parse('2026-12-15T22:00:00.000Z');

  const active = parseClaudeData({
    now: nowMs,
    authStatus: {
      loggedIn: true,
      planTier: 'pro',
      email: 'private@example.com',
      orgId: 'org-secret'
    },
    ptyCache: {
      fetchedAt: '2026-12-15T21:55:00.000Z',
      models: ['Opus 5.5', 'Sonnet 5.5', 'Fable 5.2', 'Haiku 5.5'],
      buckets: [
        {
          id: 'claude:five_hour',
          label: '5-Stunden-Limit',
          window: '5h',
          windowMinutes: 300,
          remainingPercent: 64.5,
          usedPercent: 35.5,
          resetsAt: new Date(nowMs + 3600 * 1000).toISOString()
        },
        {
          id: 'claude:seven_day',
          label: 'Wochen-Limit (7 Tage)',
          window: 'weekly',
          windowMinutes: 10080,
          remainingPercent: 88,
          usedPercent: 12,
          resetsAt: new Date(nowMs + 86400 * 1000).toISOString()
        }
      ]
    }
  });

  assert.equal(active.status, 'ok');
  assert.equal(active.planTier, 'Pro');
  assert.equal(active.source, 'claude /usage (ConPTY)');
  assert.equal(active.groups[0].buckets[0].remainingPercent, 64.5);
  assert.equal(active.groups[0].buckets[1].remainingPercent, 88);
  assert.deepEqual(active.groups[0].models, ['Opus 5.5', 'Sonnet 5.5', 'Fable 5.2', 'Haiku 5.5']);
  assert.deepEqual(active.meta.availableModels, ['Opus 5.5', 'Sonnet 5.5', 'Fable 5.2', 'Haiku 5.5']);
  assert.equal(active.meta.localStats, undefined);
  assert.equal(JSON.stringify(active).includes('private@example.com'), false);
  assert.equal(JSON.stringify(active).includes('org-secret'), false);

  const expired = parseClaudeData({
    now: nowMs,
    ptyCache: {
      fetchedAt: '2026-12-15T12:00:00.000Z',
      buckets: [
        {
          id: 'claude:five_hour',
          label: '5-Stunden-Limit',
          window: '5h',
          windowMinutes: 300,
          remainingPercent: 20,
          usedPercent: 80,
          resetsAt: new Date(nowMs - 60 * 1000).toISOString()
        }
      ]
    }
  });

  assert.equal(expired.status, 'stale');
  assert.equal(expired.groups[0].buckets[0].remainingPercent, 100);
  assert.equal(expired.groups[0].buckets[0].isExpired, true);
  assert.equal(expired.groups[0].buckets[0].isEstimated, true);

  const untrusted = parseClaudeData({
    now: nowMs,
    authStatus: { loggedIn: true, planTier: 'pro' },
    ptyCache: {
      lastAttemptAt: new Date(nowMs).toISOString(),
      buckets: [],
      lastErrorReason: 'untrusted_folder'
    }
  });

  assert.equal(untrusted.status, 'waiting');
  assert.match(untrusted.statusMessage, /Yes, I trust this folder/);
  assert.equal(untrusted.statusMessage.includes('statusLine'), false);
});

test('parseClaudeModelsText parses live Claude Code /model picker output', () => {
  const livePickerText = [
    '> /model',
    'Select model',
    'Your pick is the default for new sessions. For other models, use --model.',
    '1. Default (recommended) Opus 5.5 · For complex work and veryday tasks',
    '2. Opus 5.5 For compl x work and everyday tasks',
    '3. Sonnet 5.5 Most efficient for simpler tasks',
    '4. Fable 5.2 For your toughest challenges',
    '> 5. Haiku 5.5 √ Fas est for quick answers',
    '▸ More models',
    '◐ Medium effort (default) ←/→ to adjust',
    '↑/↓ to navigate · s to use this session only · enter to save · esc to cancel'
  ].join('\n');

  assert.deepEqual(parseClaudeModelsText(livePickerText), [
    'Opus 5.5',
    'Sonnet 5.5',
    'Fable 5.2',
    'Haiku 5.5'
  ]);
  assert.deepEqual(parseClaudeModelsText(''), []);
});
