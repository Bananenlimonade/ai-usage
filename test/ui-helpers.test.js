import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const __filename = fileURLToPath(import.meta.url);
const PROJECT_ROOT = path.resolve(path.dirname(__filename), '..');
const CARDS_PATH = path.join(PROJECT_ROOT, 'dashboard', 'cards.js');
const CHART_PATH = path.join(PROJECT_ROOT, 'dashboard', 'chart.js');
const I18N_PATH = path.join(PROJECT_ROOT, 'dashboard', 'i18n.js');
const NOTIFICATIONS_PATH = path.join(PROJECT_ROOT, 'dashboard', 'notifications.js');

function loadCardsModule(extraSandbox = {}) {
  const code = fs.readFileSync(CARDS_PATH, 'utf8');
  const sandbox = {
    window: {},
    ...extraSandbox
  };
  vm.runInNewContext(code, sandbox);
  return sandbox.window.AiUsageCards;
}

function loadChartModule(extraSandbox = {}) {
  const code = fs.readFileSync(CHART_PATH, 'utf8');
  const sandbox = {
    window: {},
    ...extraSandbox
  };
  vm.runInNewContext(code, sandbox);
  return sandbox.window.AiUsageChart;
}

function loadI18nModule(extraSandbox = {}) {
  const code = fs.readFileSync(I18N_PATH, 'utf8');
  const sandbox = {
    window: {},
    ...extraSandbox
  };
  vm.runInNewContext(code, sandbox);
  return sandbox.window.AiUsageI18n;
}

function loadNotificationsModule(extraSandbox = {}) {
  const code = fs.readFileSync(NOTIFICATIONS_PATH, 'utf8');
  const sandbox = {
    window: {},
    ...extraSandbox
  };
  vm.runInNewContext(code, sandbox);
  return sandbox.window.AiUsageNotifications;
}

class FakeTextNode {
  constructor(text) {
    this.textContent = String(text);
  }
}

class FakeElement {
  constructor(tagName) {
    this.tagName = String(tagName).toLowerCase();
    this.className = '';
    this.attributes = {};
    this.style = {};
    this.children = [];
    this.listeners = {};
    this.classList = {
      add: (...cls) => {
        const set = new Set(this.className.split(/\s+/).filter(Boolean));
        for (const c of cls) set.add(c);
        this.className = Array.from(set).join(' ');
      },
      remove: (...cls) => {
        const drop = new Set(cls);
        this.className = this.className.split(/\s+/).filter((c) => c && !drop.has(c)).join(' ');
      },
      toggle: (cls, force) => {
        const has = this.hasClass(cls);
        const want = force === undefined ? !has : Boolean(force);
        if (want) this.classList.add(cls);
        else this.classList.remove(cls);
        return want;
      },
      contains: (cls) => this.hasClass(cls)
    };
  }

  setAttribute(key, value) {
    const str = String(value);
    this.attributes[key] = str;
    if (key === 'style') {
      for (const decl of str.split(';')) {
        const idx = decl.indexOf(':');
        if (idx === -1) continue;
        const prop = decl.slice(0, idx).trim();
        const val = decl.slice(idx + 1).trim();
        if (prop) this.style[prop] = val;
      }
    }
  }

  getAttribute(key) {
    return Object.hasOwn(this.attributes, key) ? this.attributes[key] : null;
  }

  appendChild(child) {
    this.children.push(child);
    return child;
  }

  addEventListener(type, fn) {
    if (!this.listeners[type]) this.listeners[type] = [];
    this.listeners[type].push(fn);
  }

  dispatchEvent(type, ev = {}) {
    for (const fn of this.listeners[type] || []) {
      fn(ev);
    }
  }

  contains(target) {
    if (target === this) return true;
    for (const child of this.children) {
      if (child instanceof FakeElement && child.contains(target)) {
        return true;
      }
    }
    return false;
  }

  replaceChildren(...nodes) {
    this.children = [...nodes];
  }

  get textContent() {
    return this.children.map((c) => c.textContent).join('');
  }

  set textContent(val) {
    this.children = [new FakeTextNode(val)];
  }

  hasClass(cls) {
    return this.className.split(/\s+/).filter(Boolean).includes(cls);
  }

  findAll(predicate, results = []) {
    for (const child of this.children) {
      if (child instanceof FakeElement) {
        if (predicate(child)) results.push(child);
        child.findAll(predicate, results);
      }
    }
    return results;
  }

  querySelectorAll(selector) {
    if (selector === '[data-pace-reset-at][data-pace-window-mins]') {
      return this.findAll((node) => (
        node.getAttribute('data-pace-reset-at') !== null &&
        node.getAttribute('data-pace-window-mins') !== null
      ));
    }
    if (selector.startsWith('.')) {
      const cls = selector.slice(1);
      return this.findAll((node) => node.hasClass(cls));
    }
    return this.findAll((node) => node.tagName === selector.toLowerCase());
  }
}

function createFakeEl() {
  return function el(tag, attrs = {}, ...children) {
    const node = new FakeElement(tag);
    for (const [key, value] of Object.entries(attrs)) {
      if (value === null || value === undefined) continue;
      if (key === 'className') {
        node.className = value;
      } else {
        node.setAttribute(key, String(value));
      }
    }
    for (const child of children) {
      if (child === null || child === undefined) continue;
      node.appendChild(
        typeof child === 'string' || typeof child === 'number'
          ? new FakeTextNode(String(child))
          : child
      );
    }
    return node;
  };
}

function createFakeSvgEl() {
  return function svgEl(tag, attrs = {}, ...children) {
    const node = new FakeElement(tag);
    for (const [key, value] of Object.entries(attrs)) {
      if (value === null || value === undefined) continue;
      if (key === 'class' || key === 'className') {
        node.className = value;
      } else {
        node.setAttribute(key, String(value));
      }
    }
    for (const child of children) {
      if (child) node.appendChild(child);
    }
    return node;
  };
}

function createTestCtx(el) {
  return {
    el,
    getTone: (usedPct) => (usedPct <= 50 ? 'ok' : usedPct <= 80 ? 'warn' : 'crit'),
    formatCountdown: (iso) => (iso ? `cd:${iso}` : 'Bereit'),
    formatResetClock: (iso) => (iso ? `clk:${iso}` : ''),
    formatShortDate: (iso) => (iso ? iso.slice(0, 10) : ''),
    formatFullDateTime: (iso) => (iso ? `full:${iso}` : 'Unbekannt'),
    providerWebLinks: {
      antigravity: { href: 'https://antigravity.example', label: 'Antigravity ↗' },
      codex: { href: 'https://codex.example', label: 'Codex ↗' },
      claude: { href: 'https://claude.example', label: 'Claude ↗' }
    },
    renderStatusBadge: (p) => el('span', { className: 'pill' }, p.planTier || p.status)
  };
}

test('computeTimeRemainingPercent returns 50 for halfway point in 300-min window', () => {
  const { computeTimeRemainingPercent } = loadCardsModule();
  const nowMs = Date.parse('2026-12-16T00:00:00.000Z');
  const resetsAt = '2026-12-16T02:30:00.000Z';

  assert.equal(computeTimeRemainingPercent(resetsAt, 300, nowMs), 50);
  assert.equal(computeTimeRemainingPercent(resetsAt, '300', nowMs), 50);
  assert.equal(computeTimeRemainingPercent('2026-12-16T01:40:00.000Z', 300, nowMs), 33.3);
});

test('computeTimeRemainingPercent clamps expired resets to 0 and future-beyond-window to 100', () => {
  const { computeTimeRemainingPercent } = loadCardsModule();
  const nowMs = Date.parse('2026-12-16T00:00:00.000Z');

  assert.equal(computeTimeRemainingPercent('2026-12-15T23:45:00.000Z', 300, nowMs), 0);
  assert.equal(computeTimeRemainingPercent('2026-12-16T00:00:00.000Z', 300, nowMs), 0);
  assert.equal(computeTimeRemainingPercent('2026-12-16T08:00:00.000Z', 300, nowMs), 100);
});

test('computeTimeRemainingPercent returns null for missing resetsAt or invalid/non-positive windowMinutes', () => {
  const { computeTimeRemainingPercent } = loadCardsModule();
  const nowMs = Date.parse('2026-12-16T00:00:00.000Z');
  const resetsAt = '2026-12-16T02:30:00.000Z';

  assert.equal(computeTimeRemainingPercent(null, 300, nowMs), null);
  assert.equal(computeTimeRemainingPercent(undefined, 300, nowMs), null);
  assert.equal(computeTimeRemainingPercent('', 300, nowMs), null);
  assert.equal(computeTimeRemainingPercent('not-a-date', 300, nowMs), null);

  assert.equal(computeTimeRemainingPercent(resetsAt, 0, nowMs), null);
  assert.equal(computeTimeRemainingPercent(resetsAt, -60, nowMs), null);
  assert.equal(computeTimeRemainingPercent(resetsAt, null, nowMs), null);
  assert.equal(computeTimeRemainingPercent(resetsAt, undefined, nowMs), null);
  assert.equal(computeTimeRemainingPercent(resetsAt, NaN, nowMs), null);
  assert.equal(computeTimeRemainingPercent(resetsAt, 'invalid', nowMs), null);
  assert.equal(computeTimeRemainingPercent(resetsAt, Infinity, nowMs), null);
});

test('computeTimeElapsedPercent returns elapsed window percentage and mirrors remainingPercent bounds', () => {
  const { computeTimeElapsedPercent } = loadCardsModule();
  const nowMs = Date.parse('2026-12-16T00:00:00.000Z');

  assert.equal(computeTimeElapsedPercent('2026-12-16T02:30:00.000Z', 300, nowMs), 50);
  assert.equal(computeTimeElapsedPercent('2026-12-16T01:00:00.000Z', 300, nowMs), 80);
  assert.equal(computeTimeElapsedPercent('2026-12-15T23:45:00.000Z', 300, nowMs), 100);
  assert.equal(computeTimeElapsedPercent('2026-12-16T08:00:00.000Z', 300, nowMs), 0);

  assert.equal(computeTimeElapsedPercent(null, 300, nowMs), null);
  assert.equal(computeTimeElapsedPercent('2026-12-16T02:30:00.000Z', 0, nowMs), null);
  assert.equal(computeTimeElapsedPercent('not-a-date', 300, nowMs), null);
});

test('renderProviders renders used percentages, elapsed pace markers, hierarchy order, and model catalogs', () => {
  const { renderProviders } = loadCardsModule();
  const el = createFakeEl();
  const ctx = createTestCtx(el);
  const container = new FakeElement('section');

  const halfwayIso = new Date(Date.now() + 150 * 60000).toISOString();
  const sixtyLeftIso = new Date(Date.now() + 60 * 60000).toISOString();
  const expiredIso = new Date(Date.now() - 10 * 60000).toISOString();

  const providers = [
    {
      id: 'antigravity',
      name: 'Antigravity',
      subtitle: 'Google AI Pro',
      status: 'ok',
      planTier: 'Pro',
      groups: [
        {
          id: 'gemini',
          name: 'Gemini Models',
          description: 'Should be suppressed when models exist',
          models: ['Gemini 4 Neon'],
          buckets: [
            {
              id: 'b1',
              label: '5-Stunden-Limit',
              windowMinutes: 300,
              remainingPercent: 70,
              resetsAt: halfwayIso,
              isExpired: false
            },
            {
              id: 'b2',
              label: 'Abgelaufen',
              windowMinutes: 300,
              remainingPercent: 25,
              resetsAt: expiredIso,
              isExpired: true
            }
          ]
        },
        {
          id: 'no-models',
          name: 'Limits Only',
          description: 'Shown when no models',
          models: [],
          buckets: [
            {
              id: 'b3',
              label: 'Behind Pace',
              windowMinutes: 300,
              remainingPercent: 30,
              resetsAt: halfwayIso,
              isExpired: false
            },
            {
              id: 'b4',
              label: 'Asymmetric On Pace',
              windowMinutes: 300,
              remainingPercent: 60,
              resetsAt: sixtyLeftIso,
              isExpired: false
            }
          ]
        }
      ]
    },
    {
      id: 'codex',
      name: 'Codex',
      source: 'codex-cli',
      status: 'stale',
      statusMessage: 'Cached data',
      groups: [],
      meta: {
        credits: { hasCredits: true, unlimited: false, balance: '12.50' },
        availableModels: ['GPT-6-Luna']
      }
    }
  ];

  const modelsCatalog = {
    providers: {
      antigravity: {
        'Gemini 4 Neon': {
          name: 'Gemini 4 Neon',
          status: 'active',
          firstSeenAt: '2026-12-01T10:00:00.000Z',
          lastSeenAt: '2026-12-16T00:00:00.000Z',
          reappearedAt: '2026-12-15T12:00:00.000Z'
        },
        'Old Model': {
          name: 'Old Model',
          status: 'removed',
          firstSeenAt: '2026-11-01T10:00:00.000Z',
          lastSeenAt: '2026-12-01T10:00:00.000Z',
          removedAt: '2026-12-02T10:00:00.000Z'
        }
      }
    }
  };

  renderProviders(container, providers, modelsCatalog, ctx);
  assert.equal(container.children.length, 2);

  const agCard = container.children[0];
  const groups = agCard.querySelectorAll('.group-block');
  assert.equal(groups.length, 2);

  // First group: hierarchy order is header -> bucket-rows -> group-models-footer
  const firstGroup = groups[0];
  assert.equal(firstGroup.children[0].hasClass('group-header'), true);
  assert.equal(firstGroup.children[0].querySelectorAll('.group-desc').length, 0);
  assert.equal(firstGroup.children[0].querySelectorAll('.model-tags').length, 0);
  assert.equal(firstGroup.children[1].hasClass('bucket-row'), true);
  assert.equal(firstGroup.children[2].hasClass('bucket-row'), true);
  assert.equal(firstGroup.children[3].hasClass('group-models-footer'), true);
  assert.equal(firstGroup.children[3].querySelectorAll('.model-tag').length, 1);

  const tag = firstGroup.children[3].querySelectorAll('.model-tag')[0];
  assert.match(tag.getAttribute('title'), /Erstmals gesehen:/);
  assert.match(tag.getAttribute('title'), /Zuletzt gesehen:/);
  assert.match(tag.getAttribute('title'), /Wieder verfügbar seit:/);

  // Used percentage text, bar widths, tones, and elapsed pace markers
  const firstPcts = firstGroup.querySelectorAll('.bucket-pct');
  assert.equal(firstPcts[0].textContent, '30% verbraucht');
  assert.equal(firstPcts[0].hasClass('tone-ok'), true);
  assert.equal(firstPcts[1].textContent, '75% verbraucht');
  assert.equal(firstPcts[1].hasClass('tone-warn'), true);

  const firstFills = firstGroup.querySelectorAll('.progress-fill');
  assert.equal(firstFills[0].style.width, '30%');
  assert.equal(firstFills[0].hasClass('fill-ok'), true);
  assert.equal(firstFills[1].style.width, '75%');
  assert.equal(firstFills[1].hasClass('fill-warn'), true);

  const tracks = firstGroup.querySelectorAll('.progress-track');
  assert.equal(tracks[0].querySelectorAll('.progress-clip').length, 1);
  assert.equal(tracks[0].querySelectorAll('.pace-marker').length, 1);
  assert.equal(tracks[0].querySelectorAll('.pace-marker')[0].style.left, '50%');
  assert.match(tracks[0].getAttribute('title'), /^Verbraucht: 30% · Zeit verstrichen: 50% \(im Soll\)$/);
  assert.equal(tracks[1].querySelectorAll('.pace-marker').length, 0);
  assert.equal(tracks[1].getAttribute('title'), null);

  // Second group: no models -> group-desc rendered, no footer, faster burn + asymmetric elapsed marker
  const secondGroup = groups[1];
  assert.equal(secondGroup.querySelectorAll('.group-desc').length, 1);
  assert.equal(secondGroup.querySelectorAll('.group-models-footer').length, 0);

  const secondPcts = secondGroup.querySelectorAll('.bucket-pct');
  assert.equal(secondPcts[0].textContent, '70% verbraucht');
  assert.equal(secondPcts[0].hasClass('tone-warn'), true);
  assert.equal(secondPcts[1].textContent, '40% verbraucht');
  assert.equal(secondPcts[1].hasClass('tone-ok'), true);

  const secondTracks = secondGroup.querySelectorAll('.progress-track');
  assert.equal(secondTracks[0].querySelectorAll('.progress-fill')[0].style.width, '70%');
  assert.equal(secondTracks[0].querySelectorAll('.pace-marker')[0].style.left, '50%');
  assert.match(secondTracks[0].getAttribute('title'), /^Verbraucht: 70% · Zeit verstrichen: 50% \(höherer Verbrauch als Zeitverlauf\)$/);

  assert.equal(secondTracks[1].querySelectorAll('.progress-fill')[0].style.width, '40%');
  assert.equal(secondTracks[1].querySelectorAll('.pace-marker')[0].style.left, '80%');
  assert.match(secondTracks[1].getAttribute('title'), /^Verbraucht: 40% · Zeit verstrichen: 80% \(im Soll\)$/);

  // Removed inline sits right before card-footer
  const agTail = agCard.children.slice(-2);
  assert.equal(agTail[0].hasClass('removed-inline'), true);
  assert.equal(agTail[1].hasClass('card-footer'), true);

  // Codex fallback availableModels + banner + credits
  const codexCard = container.children[1];
  assert.equal(codexCard.querySelectorAll('.banner-warn').length, 1);
  assert.match(codexCard.querySelectorAll('.group-name')[0].textContent, /Verfügbare Modelle/);
  assert.match(codexCard.querySelectorAll('.card-footer')[0].textContent, /Credits: \$12\.50/);
});

test('updatePaceMarkers recalculates elapsed marker positions and hides out-of-range markers', () => {
  const { updatePaceMarkers } = loadCardsModule();
  const root = new FakeElement('div');

  const halfwayMarker = new FakeElement('div');
  halfwayMarker.setAttribute('data-pace-reset-at', new Date(Date.now() + 150 * 60000).toISOString());
  halfwayMarker.setAttribute('data-pace-window-mins', '300');

  const eightyElapsedMarker = new FakeElement('div');
  eightyElapsedMarker.setAttribute('data-pace-reset-at', new Date(Date.now() + 60 * 60000).toISOString());
  eightyElapsedMarker.setAttribute('data-pace-window-mins', '300');

  const expiredMarker = new FakeElement('div');
  expiredMarker.setAttribute('data-pace-reset-at', new Date(Date.now() - 5 * 60000).toISOString());
  expiredMarker.setAttribute('data-pace-window-mins', '300');

  const beyondWindowMarker = new FakeElement('div');
  beyondWindowMarker.setAttribute('data-pace-reset-at', new Date(Date.now() + 500 * 60000).toISOString());
  beyondWindowMarker.setAttribute('data-pace-window-mins', '300');

  root.appendChild(halfwayMarker);
  root.appendChild(eightyElapsedMarker);
  root.appendChild(expiredMarker);
  root.appendChild(beyondWindowMarker);

  updatePaceMarkers(root);

  assert.equal(halfwayMarker.style.display, '');
  assert.equal(halfwayMarker.style.left, '50%');
  assert.equal(eightyElapsedMarker.style.display, '');
  assert.equal(eightyElapsedMarker.style.left, '80%');
  assert.equal(expiredMarker.style.display, 'none');
  assert.equal(beyondWindowMarker.style.display, 'none');
});

test('AiUsageChart plots remainingPercent and renders flat 100% series behind active series', () => {
  const { renderHistoryChart } = loadChartModule();

  const el = createFakeEl();
  const svgEl = createFakeSvgEl();
  const legendEl = new FakeElement('div');
  const chartWrapEl = new FakeElement('div');

  const nowSec = Math.floor(Date.now() / 1000);
  const t1 = nowSec - 600;
  const t2 = nowSec - 60;

  const history = {
    series: {
      active_first: {
        providerName: 'Antigravity',
        groupName: 'Gemini Models',
        label: '5-Stunden-Limit',
        points: [
          [t1, 37.7],
          [t2, 37.7]
        ]
      },
      flat_unused: {
        providerName: 'Codex',
        groupName: 'Codex Limits',
        label: 'Monats-Limit (30 Tage)',
        points: [
          [t1, 100],
          [t2, 100]
        ]
      }
    }
  };

  renderHistoryChart({
    legendEl,
    chartWrapEl,
    history,
    activeRange: '24h',
    hiddenSeries: new Set(),
    onToggleSeries: () => {},
    el,
    svgEl
  });

  const paths = chartWrapEl.querySelectorAll('path');
  assert.equal(paths.length, 2);

  // Flat 100% remaining is drawn first with dashed subtle styling along y=16.0 (top 100% gridline)
  assert.equal(paths[0].getAttribute('stroke-dasharray'), '6 4');
  assert.match(paths[0].getAttribute('d'), /^M42\.0,16\.0 L860\.0,16\.0$/);

  // Active series (37.7% remaining) is drawn second as solid line at y=143.1
  assert.equal(paths[1].getAttribute('stroke-dasharray'), null);
  assert.match(paths[1].getAttribute('d'), /^M42\.0,143\.1 L860\.0,143\.1$/);
});

test('getPlanBadgeClass assigns distinct tier classes and preserves status fallback', () => {
  const { getPlanBadgeClass } = loadCardsModule();

  assert.equal(getPlanBadgeClass('Free'), 'pill-plan-free');
  assert.equal(getPlanBadgeClass('free'), 'pill-plan-free');
  assert.equal(getPlanBadgeClass('Plus'), 'pill-plan-plus');
  assert.equal(getPlanBadgeClass('Edu'), 'pill-plan-plus');
  assert.equal(getPlanBadgeClass('Pro'), 'pill-plan-pro');
  assert.equal(getPlanBadgeClass('Google AI Pro'), 'pill-plan-pro');
  assert.equal(getPlanBadgeClass('Max'), 'pill-plan-max');
  assert.equal(getPlanBadgeClass('Ultra'), 'pill-plan-max');
  assert.equal(getPlanBadgeClass('Google AI Ultra'), 'pill-plan-max');
  assert.equal(getPlanBadgeClass('Pro Max'), 'pill-plan-max');
  assert.equal(getPlanBadgeClass('Team'), 'pill-plan-org');
  assert.equal(getPlanBadgeClass('Business'), 'pill-plan-org');
  assert.equal(getPlanBadgeClass('Enterprise'), 'pill-plan-org');
  assert.equal(getPlanBadgeClass('ChatGPT'), 'pill-muted');
  assert.equal(getPlanBadgeClass(null), 'pill-ok');
  assert.equal(getPlanBadgeClass(''), 'pill-ok');
});

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, val) => map.set(key, String(val))
  };
}

test('AiUsageChart persists hidden series and active range in storage safely', () => {
  const chart = loadChartModule();
  const storage = createMemoryStorage();

  // Default state on empty storage
  assert.deepEqual([...chart.loadHiddenSeries(storage)], []);
  assert.equal(chart.loadActiveRange(storage), '24h');

  // Round-trip hidden series with deduplication and filtering of blank/non-string values
  chart.saveHiddenSeries(['claude:five_hour', 'codex:monthly', 'claude:five_hour', '', '   ', 42], storage);
  assert.deepEqual([...chart.loadHiddenSeries(storage)], ['claude:five_hour', 'codex:monthly']);

  // Tolerates corrupt JSON or non-array payloads
  storage.setItem(chart.HIDDEN_SERIES_STORAGE_KEY, '{broken-json');
  assert.deepEqual([...chart.loadHiddenSeries(storage)], []);
  storage.setItem(chart.HIDDEN_SERIES_STORAGE_KEY, JSON.stringify({ not: 'an-array' }));
  assert.deepEqual([...chart.loadHiddenSeries(storage)], []);

  // Persists valid ranges and rejects invalid values
  chart.saveActiveRange('7d', storage);
  assert.equal(chart.loadActiveRange(storage), '7d');
  chart.saveActiveRange('30d', storage);
  assert.equal(chart.loadActiveRange(storage), '30d');
  chart.saveActiveRange('toString', storage);
  assert.equal(chart.loadActiveRange(storage), '30d');
  storage.setItem(chart.ACTIVE_RANGE_STORAGE_KEY, '999d');
  assert.equal(chart.loadActiveRange(storage), '24h');

  // Handles null and throwing storage without throwing
  assert.deepEqual([...chart.loadHiddenSeries(null)], []);
  assert.equal(chart.loadActiveRange(null), '24h');
  const throwingStorage = {
    getItem() { throw new Error('SecurityError'); },
    setItem() { throw new Error('QuotaExceededError'); }
  };
  assert.doesNotThrow(() => chart.saveHiddenSeries(new Set(['a']), throwingStorage));
  assert.doesNotThrow(() => chart.saveActiveRange('7d', throwingStorage));
  assert.deepEqual([...chart.loadHiddenSeries(throwingStorage)], []);
  assert.equal(chart.loadActiveRange(throwingStorage), '24h');
});

test('renderHistoryChart excludes restored hiddenSeries paths and marks hidden legend chips', () => {
  const chart = loadChartModule();
  const storage = createMemoryStorage();
  chart.saveHiddenSeries(new Set(['hidden_series']), storage);
  const restoredHidden = chart.loadHiddenSeries(storage);

  const el = createFakeEl();
  const svgEl = createFakeSvgEl();
  const legendEl = new FakeElement('div');
  const chartWrapEl = new FakeElement('div');

  const nowSec = Math.floor(Date.now() / 1000);
  const history = {
    series: {
      visible_series: {
        providerName: 'Antigravity',
        groupName: 'Gemini Models',
        label: '5-Stunden-Limit',
        points: [
          [nowSec - 600, 70],
          [nowSec - 60, 60]
        ]
      },
      hidden_series: {
        providerName: 'Claude Code',
        groupName: 'Claude Code Limits',
        label: '5-Stunden-Limit',
        points: [
          [nowSec - 600, 20],
          [nowSec - 60, 10]
        ]
      }
    }
  };

  chart.renderHistoryChart({
    legendEl,
    chartWrapEl,
    history,
    activeRange: '24h',
    hiddenSeries: restoredHidden,
    onToggleSeries: () => {},
    el,
    svgEl
  });

  const chips = legendEl.querySelectorAll('.legend-chip');
  assert.equal(chips.length, 2);
  assert.equal(chips[0].hasClass('is-hidden-series'), false);
  assert.equal(chips[0].getAttribute('aria-pressed'), 'true');
  assert.equal(chips[1].hasClass('is-hidden-series'), true);
  assert.equal(chips[1].getAttribute('aria-pressed'), 'false');

  // Only the visible series renders a path; the hidden one is excluded
  const paths = chartWrapEl.querySelectorAll('path');
  assert.equal(paths.length, 1);
});

test('AiUsageI18n detects browser language, persists overrides safely, and translates labels', () => {
  const mod = loadI18nModule();

  assert.equal(mod.detectBrowserLang({ languages: ['de-DE', 'en-US'] }), 'de');
  assert.equal(mod.detectBrowserLang({ languages: ['fr-FR', 'de-AT'] }), 'de');
  assert.equal(mod.detectBrowserLang({ languages: ['en-GB', 'de-DE'] }), 'en');
  assert.equal(mod.detectBrowserLang({ languages: ['ja-JP'] }), 'en');
  assert.equal(mod.detectBrowserLang({ language: 'de' }), 'de');
  assert.equal(mod.detectBrowserLang({ language: 'en-US' }), 'en');
  assert.equal(mod.detectBrowserLang(null), 'en');

  const storage = createMemoryStorage();
  assert.equal(mod.resolveInitialLang({ storage, navigator: { languages: ['de-DE'] } }), 'de');

  mod.saveLang('en', storage);
  assert.equal(mod.resolveInitialLang({ storage, navigator: { languages: ['de-DE'] } }), 'en');

  // Invalid language values are ignored and corrupt storage falls back to navigator
  mod.saveLang('fr', storage);
  assert.equal(mod.loadSavedLang(storage), 'en');
  storage.setItem(mod.LANG_STORAGE_KEY, 'es');
  assert.equal(mod.resolveInitialLang({ storage, navigator: { languages: ['de-DE'] } }), 'de');

  const throwingStorage = {
    getItem() { throw new Error('SecurityError'); },
    setItem() { throw new Error('QuotaExceededError'); }
  };
  assert.doesNotThrow(() => mod.saveLang('de', throwingStorage));
  assert.equal(mod.resolveInitialLang({ storage: throwingStorage, navigator: { language: 'en-US' } }), 'en');
  assert.equal(mod.resolveInitialLang({ storage: null, navigator: { language: 'de-DE' } }), 'de');

  assert.equal(mod.localizeBucketLabel('5-Stunden-Limit', 'en'), '5-hour limit');
  assert.equal(mod.localizeBucketLabel('Wochen-Limit (7 Tage)', 'en'), 'Weekly limit (7 days)');
  assert.equal(mod.localizeBucketLabel('Monats-Limit (30 Tage)', 'en'), 'Monthly limit (30 days)');
  assert.equal(mod.localizeBucketLabel('5-Stunden-Limit', 'de'), '5-Stunden-Limit');

  assert.equal(mod.localizeDescription('Modell: gpt-5-codex', 'en'), 'Model: gpt-5-codex');
  assert.equal(
    mod.localizeDescription('Zeitfenster seit letztem Sync abgelaufen (Reset erreicht)', 'en'),
    'Window elapsed since last sync (reset reached)'
  );
  assert.equal(mod.localizeDescription('Modell: gpt-5-codex', 'de'), 'Modell: gpt-5-codex');
});

test('renderProviders and renderHistoryChart support English i18n translator', () => {
  const { createTranslator } = loadI18nModule();
  const { renderProviders } = loadCardsModule();
  const { renderHistoryChart } = loadChartModule();

  const enI18n = createTranslator('en');
  const el = createFakeEl();
  const svgEl = createFakeSvgEl();
  const ctx = {
    ...createTestCtx(el),
    i18n: enI18n
  };

  const container = new FakeElement('section');
  const halfwayIso = new Date(Date.now() + 150 * 60000).toISOString();
  const providers = [
    {
      id: 'antigravity',
      name: 'Antigravity',
      subtitle: 'Google AI Pro',
      status: 'ok',
      planTier: 'Google AI Pro',
      groups: [
        {
          id: 'gemini',
          name: 'Gemini Models',
          models: ['Gemini 4 Neon'],
          buckets: [
            {
              id: 'b1',
              label: '5-Stunden-Limit',
              windowMinutes: 300,
              remainingPercent: 70,
              resetsAt: halfwayIso,
              isExpired: false
            },
            {
              id: 'b2',
              label: 'Wochen-Limit (7 Tage)',
              windowMinutes: 300,
              remainingPercent: 20,
              resetsAt: halfwayIso,
              isExpired: false
            }
          ]
        }
      ]
    },
    {
      id: 'codex',
      name: 'Codex',
      source: 'codex-cli',
      status: 'ok',
      statusMessage: 'Keine aktiven Rate-Limit-Fenster gemeldet.',
      groups: [],
      meta: {
        credits: { hasCredits: true, unlimited: true },
        availableModels: ['GPT-6-Luna']
      }
    }
  ];

  const modelsCatalog = {
    providers: {
      antigravity: {
        'Gemini 4 Neon': {
          name: 'Gemini 4 Neon',
          status: 'active',
          firstSeenAt: '2026-12-01T10:00:00.000Z',
          lastSeenAt: '2026-12-16T00:00:00.000Z'
        },
        'Old Model': {
          name: 'Old Model',
          status: 'removed',
          firstSeenAt: '2026-11-01T10:00:00.000Z',
          lastSeenAt: '2026-12-01T10:00:00.000Z',
          removedAt: '2026-12-02T10:00:00.000Z'
        }
      }
    }
  };

  renderProviders(container, providers, modelsCatalog, ctx);
  const agCard = container.children[0];
  const labels = agCard.querySelectorAll('.bucket-label');
  assert.equal(labels[0].textContent, '5-hour limit');
  assert.equal(labels[1].textContent, 'Weekly limit (7 days)');

  const pcts = agCard.querySelectorAll('.bucket-pct');
  assert.equal(pcts[0].textContent, '30% used');
  assert.equal(pcts[1].textContent, '80% used');

  const tracks = agCard.querySelectorAll('.progress-track');
  assert.match(tracks[0].getAttribute('title'), /^Used: 30% · Time elapsed: 50% \(on pace\)$/);
  assert.match(tracks[1].getAttribute('title'), /^Used: 80% · Time elapsed: 50% \(burning faster than elapsed time\)$/);

  const tag = agCard.querySelectorAll('.model-tag')[0];
  assert.match(tag.getAttribute('title'), /First seen:/);
  assert.match(tag.textContent, /· since 2026-12-01/);
  assert.equal(agCard.querySelectorAll('summary')[0].textContent, 'No longer available (1)');

  const codexCard = container.children[1];
  assert.equal(codexCard.querySelectorAll('.banner-muted')[0].textContent, 'No active rate-limit windows reported.');
  assert.equal(codexCard.querySelectorAll('.group-name')[0].textContent, 'Available models');
  assert.match(codexCard.querySelectorAll('.card-footer')[0].textContent, /Credits: Unlimited/);

  const legendEl = new FakeElement('div');
  const chartWrapEl = new FakeElement('div');
  renderHistoryChart({
    legendEl,
    chartWrapEl,
    history: { series: {} },
    activeRange: '24h',
    hiddenSeries: new Set(),
    onToggleSeries: () => {},
    el,
    svgEl,
    i18n: enI18n
  });
  assert.equal(chartWrapEl.querySelectorAll('.chart-empty')[0].textContent, 'No history data recorded yet.');

  const nowSec = Math.floor(Date.now() / 1000);
  renderHistoryChart({
    legendEl,
    chartWrapEl,
    history: {
      series: {
        s1: {
          providerName: 'Antigravity',
          groupName: 'Gemini Models',
          label: '5-Stunden-Limit',
          points: [[nowSec - 300, 80], [nowSec - 60, 70]]
        }
      }
    },
    activeRange: '24h',
    hiddenSeries: new Set(),
    onToggleSeries: () => {},
    el,
    svgEl,
    i18n: enI18n
  });
  assert.match(legendEl.querySelectorAll('.legend-chip')[0].textContent, /5-hour limit/);
});

test('localizeStatusMessage and renderProviders render not_installed cleanly in EN and DE', () => {
  const { localizeStatusMessage, createTranslator } = loadI18nModule();
  const { renderProviders } = loadCardsModule();

  const rawMsg = 'CLI "agy" nicht gefunden. Installiere sie oder deaktiviere diesen Anbieter unter „Anbieter“.';
  assert.equal(
    localizeStatusMessage(rawMsg, 'en'),
    'CLI "agy" not found. Install it or disable this provider under "Providers".'
  );
  assert.equal(
    localizeStatusMessage('CLI "agy" nicht gefunden. Installiere sie oder stelle den Anbieter auf Auto/Aus.', 'en'),
    'CLI "agy" not found. Install it or disable this provider under "Providers".'
  );
  assert.equal(localizeStatusMessage(rawMsg, 'de'), rawMsg);

  const el = createFakeEl();
  const enI18n = createTranslator('en');
  const container = new FakeElement('section');
  renderProviders(container, [{
    id: 'antigravity',
    name: 'Antigravity',
    subtitle: 'Google AI',
    status: 'not_installed',
    statusMessage: rawMsg,
    groups: []
  }], null, {
    ...createTestCtx(el),
    i18n: enI18n,
    renderStatusBadge: () => el('span', { className: 'pill pill-muted' }, enI18n.t('statusNotInstalled'))
  });

  const card = container.children[0];
  assert.equal(card.querySelectorAll('.banner-crit').length, 0);
  assert.equal(card.querySelectorAll('.banner-muted').length, 1);
  assert.equal(
    card.querySelectorAll('.banner-muted')[0].textContent,
    'CLI "agy" not found. Install it or disable this provider under "Providers".'
  );
  assert.equal(card.querySelectorAll('.pill-muted')[0].textContent, 'Not installed');
});

test('AiUsageCards persists providerOrder and supports drag-and-drop card reordering', () => {
  const {
    loadProviderOrder,
    saveProviderOrder,
    reorderProviderIds,
    sortByProviderOrder,
    renderProviders
  } = loadCardsModule();

  assert.deepEqual([...reorderProviderIds(['antigravity', 'codex', 'claude'], 'antigravity', 'claude')], ['codex', 'claude', 'antigravity']);
  assert.deepEqual([...reorderProviderIds(['antigravity', 'codex', 'claude'], 'codex', 'claude')], ['antigravity', 'claude', 'codex']);
  assert.deepEqual([...reorderProviderIds(['antigravity', 'codex', 'claude'], 'claude', 'antigravity')], ['claude', 'antigravity', 'codex']);
  assert.deepEqual([...reorderProviderIds(['antigravity', 'codex'], 'codex', 'codex')], ['antigravity', 'codex']);
  assert.deepEqual([...reorderProviderIds(['antigravity', 'codex'], 'unknown', 'antigravity')], ['antigravity', 'codex']);

  const ordered = sortByProviderOrder(
    [{ id: 'antigravity' }, { id: 'codex' }, { id: 'claude' }],
    ['claude', 'antigravity']
  );
  assert.deepEqual([...ordered].map((x) => x.id), ['claude', 'antigravity', 'codex']);

  const storage = createMemoryStorage();
  saveProviderOrder(['codex', 'codex', '', 'antigravity', 123], storage);
  assert.deepEqual([...loadProviderOrder(storage)], ['codex', 'antigravity']);

  storage.setItem('ai-usage-provider-order', '{corrupt');
  assert.deepEqual([...loadProviderOrder(storage)], []);
  assert.deepEqual([...loadProviderOrder(null)], []);

  const throwingStorage = {
    getItem() { throw new Error('SecurityError'); },
    setItem() { throw new Error('QuotaExceededError'); }
  };
  assert.doesNotThrow(() => saveProviderOrder(['codex'], throwingStorage));
  assert.deepEqual([...loadProviderOrder(throwingStorage)], []);

  const el = createFakeEl();
  const container = new FakeElement('section');
  const reorderCalls = [];

  renderProviders(container, [
    { id: 'antigravity', name: 'Antigravity', status: 'ok', groups: [] },
    { id: 'codex', name: 'Codex', status: 'ok', groups: [] }
  ], null, {
    ...createTestCtx(el),
    onReorderProviders: (draggedId, targetId) => reorderCalls.push([draggedId, targetId])
  });

  const cards = container.children;
  assert.equal(cards.length, 2);
  assert.equal(cards[0].getAttribute('draggable'), 'true');
  assert.equal(cards[0].getAttribute('data-provider-id'), 'antigravity');
  assert.equal(cards[0].querySelectorAll('.card-drag-handle').length, 1);

  const dataTransferPayload = {};
  const dt = {
    setData: (k, v) => { dataTransferPayload[k] = v; },
    getData: (k) => dataTransferPayload[k] || ''
  };
  cards[1].dispatchEvent('dragstart', { target: cards[1], dataTransfer: dt, preventDefault: () => {} });
  assert.equal(cards[1].hasClass('is-dragging'), true);

  let overDefaultPrevented = false;
  cards[0].dispatchEvent('dragover', {
    dataTransfer: dt,
    preventDefault: () => { overDefaultPrevented = true; }
  });
  assert.equal(overDefaultPrevented, true);
  assert.equal(cards[0].hasClass('is-drag-over'), true);

  cards[0].dispatchEvent('drop', {
    dataTransfer: dt,
    preventDefault: () => {}
  });
  assert.deepEqual(reorderCalls, [['codex', 'antigravity']]);
  assert.equal(cards[0].hasClass('is-drag-over'), false);
  assert.equal(cards[1].hasClass('is-dragging'), false);
});

test('AiUsageNotifications persists opt-in toggle, detects snapshot/timer resets with deduplication, and detects snapshot changes', () => {
  const notify = loadNotificationsModule();

  // Preference storage & resilience
  const storage = createMemoryStorage();
  assert.equal(notify.loadNotificationsEnabled(storage), false);
  notify.saveNotificationsEnabled(true, storage);
  assert.equal(notify.loadNotificationsEnabled(storage), true);
  notify.saveNotificationsEnabled(false, storage);
  assert.equal(notify.loadNotificationsEnabled(storage), false);
  assert.equal(notify.loadNotificationsEnabled(null), false);

  const throwingStorage = {
    getItem() { throw new Error('SecurityError'); },
    setItem() { throw new Error('QuotaExceededError'); }
  };
  assert.doesNotThrow(() => notify.saveNotificationsEnabled(true, throwingStorage));
  assert.equal(notify.loadNotificationsEnabled(throwingStorage), false);

  const makeSnap = ({ generatedAt, used5h, resets5h = '2026-12-16T12:00:00.000Z', usedWeekly = 20, order = ['claude'] }) => ({
    generatedAt,
    config: { version: 1, providerOrder: order, providers: {} },
    providers: [
      {
        id: 'claude',
        name: 'Claude Code',
        groups: [
          {
            id: 'limits',
            buckets: [
              { id: 'claude:five_hour', label: '5-Stunden-Limit', usedPercent: used5h, remainingPercent: 100 - used5h, resetsAt: resets5h, isExpired: false },
              { id: 'claude:seven_day', label: 'Wochen-Limit (7 Tage)', usedPercent: usedWeekly, remainingPercent: 100 - usedWeekly, resetsAt: '2026-12-20T12:00:00.000Z', isExpired: false }
            ]
          }
        ]
      }
    ]
  });

  // Initial load never fires notifications
  const snapHigh = makeSnap({ generatedAt: '2026-12-16T10:55:00.000Z', used5h: 85 });
  const notified = new Set();
  assert.equal(notify.detectResetEvents(null, snapHigh, notified).length, 0);

  // Drop from >= 50% to <= 15% emits reset event; minor 20% -> 0% does NOT
  const snapReset = makeSnap({
    generatedAt: '2026-12-16T11:05:00.000Z',
    used5h: 0,
    resets5h: '2026-12-16T17:00:00.000Z',
    usedWeekly: 0
  });
  const resetEvents = notify.detectResetEvents(snapHigh, snapReset, notified);
  assert.equal(resetEvents.length, 1);
  assert.equal(resetEvents[0].bucketId, 'claude:five_hour');
  assert.equal(resetEvents[0].providerName, 'Claude Code');
  assert.equal(resetEvents[0].type, 'reset');

  // Repeating identical transition must be deduplicated
  assert.equal(notify.detectResetEvents(snapHigh, snapReset, notified).length, 0);

  // Timer crossing after baselineMs notifies once and deduplicates subsequent snapshot reset
  const timerKeys = new Set();
  const baselineMs = Date.parse('2026-12-16T10:50:00.000Z');
  const beforeResetMs = Date.parse('2026-12-16T11:59:59.000Z');
  const atResetMs = Date.parse('2026-12-16T12:00:01.000Z');

  assert.equal(notify.detectTimerReachedEvents(snapHigh, beforeResetMs, timerKeys, baselineMs).length, 0);
  const timerEvents = notify.detectTimerReachedEvents(snapHigh, atResetMs, timerKeys, baselineMs);
  assert.equal(timerEvents.length, 1);
  assert.equal(timerEvents[0].type, 'timer_reset');
  assert.equal(timerEvents[0].bucketId, 'claude:five_hour');

  // Must ignore buckets already expired before baselineMs
  assert.equal(
    notify.detectTimerReachedEvents(snapHigh, atResetMs, new Set(), Date.parse('2026-12-16T12:00:00.000Z')).length,
    0
  );

  // Subsequent snapshot reset for the same bucket|resetsAt shares key and does NOT double-fire
  assert.equal(notify.detectResetEvents(snapHigh, snapReset, timerKeys).length, 0);

  // Snapshot change detection avoids redundant renders while catching timestamp or order changes
  assert.equal(notify.hasSnapshotChanged(null, snapHigh), true);
  assert.equal(notify.hasSnapshotChanged(snapHigh, makeSnap({ generatedAt: '2026-12-16T10:55:00.000Z', used5h: 85 })), false);
  assert.equal(notify.hasSnapshotChanged(snapHigh, snapReset), true);
  assert.equal(
    notify.hasSnapshotChanged(snapHigh, makeSnap({ generatedAt: '2026-12-16T10:55:00.000Z', used5h: 85, order: ['codex', 'claude'] })),
    true
  );
});
