(() => {
  const IS_FILE_MODE = window.location.protocol === 'file:';
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const PROVIDER_WEB_LINKS = {
    antigravity: {
      href: 'https://antigravity.google.com/remote?settingsOpen=true&settingsScreen=Models',
      label: 'antigravity.google.com (Models) ↗'
    },
    codex: { href: 'https://chatgpt.com/codex/settings/usage', label: 'chatgpt.com/codex/settings/usage ↗' },
    claude: { href: 'https://claude.ai/settings/usage', label: 'claude.ai/settings/usage ↗' }
  };

  let currentSnapshot = null;
  let activeLang = window.AiUsageI18n?.resolveInitialLang?.() || 'de';
  let i18n = window.AiUsageI18n?.createTranslator?.(activeLang) || {
    lang: activeLang,
    locale: activeLang === 'de' ? 'de-DE' : 'en-US',
    t: (k) => k,
    localizeBucketLabel: (s) => String(s || ''),
    localizeDescription: (s) => (s || null),
    localizeStatusMessage: (s) => (s || null)
  };
  let activeRange = window.AiUsageChart?.loadActiveRange?.() || '24h';
  const hiddenSeries = window.AiUsageChart?.loadHiddenSeries?.() || new Set();
  let isRefreshing = false;
  let removedPanelOpen = false;
  let removedFilter = 'all';

  const dom = {
    modePill: document.getElementById('mode-pill'),
    syncStatus: document.getElementById('sync-status'),
    refreshBtn: document.getElementById('refresh-btn'),
    removedModelsBtn: document.getElementById('removed-models-btn'),
    themeBtn: document.getElementById('theme-btn'),
    langBtn: document.getElementById('lang-btn'),
    summaryStrip: document.getElementById('summary-strip'),
    providersGrid: document.getElementById('providers-grid'),
    removedModelsPanel: document.getElementById('removed-models-panel'),
    removedModelsTitle: document.getElementById('removed-models-title'),
    removedModelsSubtitle: document.getElementById('removed-models-subtitle'),
    removedFilterTabs: document.getElementById('removed-filter-tabs'),
    removedModelsList: document.getElementById('removed-models-list'),
    historyTitle: document.getElementById('history-title'),
    rangeTabs: document.getElementById('range-tabs'),
    historySubtitle: document.getElementById('history-subtitle'),
    historyLegend: document.getElementById('history-legend'),
    historyChartWrap: document.getElementById('history-chart-wrap'),
    footerInfo: document.getElementById('footer-info')
  };

  function el(tag, attrs = {}, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs)) {
      if (value === null || value === undefined) continue;
      if (key === 'className') {
        node.className = value;
      } else if (key.startsWith('data-')) {
        node.setAttribute(key, String(value));
      } else if (key === 'onClick') {
        node.addEventListener('click', value);
      } else {
        node.setAttribute(key, String(value));
      }
    }
    for (const child of children) {
      if (child === null || child === undefined) continue;
      node.appendChild(typeof child === 'string' || typeof child === 'number'
        ? document.createTextNode(String(child))
        : child);
    }
    return node;
  }

  function svgEl(tag, attrs = {}, ...children) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [key, value] of Object.entries(attrs)) {
      if (value === null || value === undefined) continue;
      node.setAttribute(key, String(value));
    }
    for (const child of children) {
      if (child) node.appendChild(child);
    }
    return node;
  }

  function getBucketUsedPercent(bucket) {
    const raw = Number.isFinite(bucket?.usedPercent)
      ? bucket.usedPercent
      : 100 - Number(bucket?.remainingPercent ?? 100);
    if (!Number.isFinite(raw)) return 0;
    return Math.min(100, Math.max(0, Math.round(raw * 10) / 10));
  }

  function getTone(usedPercent) {
    if (usedPercent <= 50) return 'ok';
    if (usedPercent <= 80) return 'warn';
    return 'crit';
  }

  function formatCountdown(isoString) {
    if (!isoString) return i18n.t('ready');
    const targetMs = Date.parse(isoString);
    if (!Number.isFinite(targetMs)) return i18n.t('unknown');
    const diffSec = Math.floor((targetMs - Date.now()) / 1000);
    if (diffSec <= 0) return i18n.t('resetReached');

    const days = Math.floor(diffSec / 86400);
    const hours = Math.floor((diffSec % 86400) / 3600);
    const mins = Math.floor((diffSec % 3600) / 60);
    const secs = diffSec % 60;

    if (days > 0) return i18n.t('resetInDays', { d: days, h: hours, m: mins });
    if (hours > 0) return i18n.t('resetInHours', { h: hours, m: mins, s: String(secs).padStart(2, '0') });
    return i18n.t('resetInMins', { m: mins, s: String(secs).padStart(2, '0') });
  }

  function formatResetClock(isoString) {
    if (!isoString) return '';
    const date = new Date(isoString);
    if (!Number.isFinite(date.getTime())) return '';
    return date.toLocaleString(i18n.locale, {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  function formatShortDate(isoString) {
    if (!isoString) return '';
    const date = new Date(isoString);
    if (!Number.isFinite(date.getTime())) return '';
    const sameYear = date.getFullYear() === new Date().getFullYear();
    return date.toLocaleDateString(i18n.locale, sameYear
      ? { day: '2-digit', month: '2-digit' }
      : { day: '2-digit', month: '2-digit', year: '2-digit' });
  }

  function formatFullDateTime(isoString) {
    if (!isoString) return i18n.t('unknown');
    const date = new Date(isoString);
    if (!Number.isFinite(date.getTime())) return i18n.t('unknown');
    return date.toLocaleString(i18n.locale, {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  function formatRelativeSync(isoString) {
    if (!isoString) return i18n.t('unknown');
    const ms = Date.parse(isoString);
    if (!Number.isFinite(ms)) return i18n.t('unknown');
    const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
    const clock = new Date(ms).toLocaleTimeString(i18n.locale, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    if (diffSec < 5) return i18n.t('relJustNow', { clock });
    if (diffSec < 60) return i18n.t('relSecondsAgo', { n: diffSec, clock });
    const mins = Math.floor(diffSec / 60);
    if (mins < 60) return i18n.t('relMinutesAgo', { n: mins, clock });
    const hours = Math.floor(mins / 60);
    return i18n.t('relHoursAgo', { n: hours, clock });
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    dom.themeBtn.textContent = theme === 'dark' ? i18n.t('themeToLight') : i18n.t('themeToDark');
    try {
      localStorage.setItem('ai-usage-theme', theme);
    } catch { /* ignore */ }
  }

  function initTheme() {
    let saved = 'dark';
    try {
      saved = localStorage.getItem('ai-usage-theme') || 'dark';
    } catch { /* ignore */ }
    applyTheme(saved === 'light' ? 'light' : 'dark');
    dom.themeBtn.addEventListener('click', () => {
      const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      applyTheme(next);
    });
  }

  function setRefreshLoading(loading) {
    isRefreshing = loading;
    dom.refreshBtn.disabled = loading;
    dom.refreshBtn.classList.toggle('is-loading', loading);
    const labelEl = dom.refreshBtn.querySelector('.btn-label');
    if (labelEl) {
      if (loading) {
        labelEl.textContent = IS_FILE_MODE ? i18n.t('refreshBusyFile') : i18n.t('refreshBusyLive');
      } else {
        labelEl.textContent = IS_FILE_MODE ? i18n.t('refreshIdleFile') : i18n.t('refreshIdleLive');
      }
    }
  }

  function initModeUi() {
    if (IS_FILE_MODE) {
      dom.modePill.textContent = i18n.t('modeStatic');
      dom.modePill.className = 'pill pill-muted';
      dom.footerInfo.textContent = i18n.t('footerStatic');
    } else {
      dom.modePill.textContent = i18n.t('modeLive');
      dom.modePill.className = 'pill pill-live';
      dom.footerInfo.textContent = i18n.t('footerLive');
    }
    setRefreshLoading(false);
  }

  function applyStaticTranslations() {
    document.documentElement.lang = activeLang;

    if (dom.langBtn) {
      dom.langBtn.textContent = i18n.t('langToggleLabel');
      dom.langBtn.setAttribute('title', i18n.t('langToggleTitle'));
      dom.langBtn.setAttribute('aria-label', i18n.t('langToggleAriaLabel'));
    }

    const currentTheme = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
    dom.themeBtn.textContent = currentTheme === 'dark' ? i18n.t('themeToLight') : i18n.t('themeToDark');
    dom.themeBtn.setAttribute('aria-label', i18n.t('themeAriaLabel'));

    dom.summaryStrip.setAttribute('aria-label', i18n.t('summaryAriaLabel'));
    dom.providersGrid.setAttribute('aria-label', i18n.t('providersAriaLabel'));
    dom.removedModelsPanel.setAttribute('aria-label', i18n.t('removedPanelTitle'));
    dom.removedFilterTabs.setAttribute('aria-label', i18n.t('removedFilterAriaLabel'));
    dom.rangeTabs.setAttribute('aria-label', i18n.t('rangeAriaLabel'));

    if (dom.removedModelsTitle) {
      dom.removedModelsTitle.textContent = i18n.t('removedPanelTitle');
    }
    if (dom.historyTitle) {
      dom.historyTitle.textContent = i18n.t('historyPanelTitle');
    }
    dom.historySubtitle.textContent = i18n.t('historyPanelSubtitle');

    const rangeLabelKeys = { '24h': 'range24h', '7d': 'range7d', '30d': 'range30d' };
    dom.rangeTabs.querySelectorAll('.seg-btn').forEach((btn) => {
      const r = btn.getAttribute('data-range');
      if (r && rangeLabelKeys[r]) {
        btn.textContent = i18n.t(rangeLabelKeys[r]);
      }
    });

    initModeUi();
    if (!currentSnapshot) {
      dom.removedModelsBtn.textContent = i18n.t('removedModelsBtn', { count: 0 });
      dom.syncStatus.textContent = i18n.t('syncWaiting');
    }
  }

  function renderSummary(providers) {
    dom.summaryStrip.replaceChildren();
    for (const p of providers) {
      const allBuckets = (p.groups || []).flatMap((g) => g.buckets || []);
      let dotClass = 'dot-muted';
      let valText = i18n.t('summaryWaiting');

      if (p.status === 'error') {
        dotClass = 'dot-crit';
        valText = i18n.t('summaryError');
      } else if (allBuckets.length > 0) {
        const maxUsed = Math.max(...allBuckets.map(getBucketUsedPercent));
        const tone = getTone(maxUsed);
        dotClass = `dot-${tone}`;
        valText = allBuckets.length === 1
          ? i18n.t('summaryUsedSingle', { pct: maxUsed })
          : i18n.t('summaryUsedMax', { pct: maxUsed });
      }

      dom.summaryStrip.appendChild(
        el('div', { className: 'summary-chip' },
          el('span', { className: `dot ${dotClass}` }),
          el('strong', {}, p.name),
          el('span', { className: 'summary-val' }, valText)
        )
      );
    }
  }

  function renderStatusBadge(provider) {
    if (provider.status === 'ok') {
      if (provider.planTier) {
        const planClass = window.AiUsageCards?.getPlanBadgeClass?.(provider.planTier) || 'pill-muted';
        return el('span', { className: `pill ${planClass}` }, provider.planTier);
      }
      return el('span', { className: 'pill pill-ok' }, i18n.t('statusActive'));
    }
    if (provider.status === 'stale') {
      return el('span', { className: 'pill pill-warn' }, i18n.t('statusStale'));
    }
    if (provider.status === 'error') {
      return el('span', { className: 'pill pill-crit' }, i18n.t('statusError'));
    }
    return el('span', { className: 'pill pill-muted' }, provider.planTier || i18n.t('statusWaiting'));
  }

  function renderEmptyState() {
    document.title = i18n.t('pageTitleEmpty');
    dom.syncStatus.textContent = i18n.t('syncNoSnapshot');
    dom.summaryStrip.replaceChildren();
    dom.providersGrid.replaceChildren(
      el('div', { className: 'card', style: 'grid-column: 1 / -1;' },
        el('h2', { className: 'card-title' }, i18n.t('emptyStateTitle')),
        el('p', { className: 'card-sub', style: 'margin-top: 6px;' }, i18n.t('emptyStateBody'))
      )
    );
  }

  function renderRemovedModelsMenu(providers, modelsCatalog) {
    const providerNames = new Map(providers.map((p) => [p.id, p.name]));
    const catalogProviders = modelsCatalog?.providers || {};

    let totalTracked = 0;
    const allRemoved = [];
    for (const [providerId, entriesMap] of Object.entries(catalogProviders)) {
      if (!entriesMap || typeof entriesMap !== 'object') continue;
      for (const entry of Object.values(entriesMap)) {
        if (!entry || !entry.name) continue;
        totalTracked++;
        if (entry.status === 'removed') {
          allRemoved.push({
            ...entry,
            providerId,
            providerName: providerNames.get(providerId) || providerId
          });
        }
      }
    }

    allRemoved.sort((a, b) => Date.parse(b.removedAt || 0) - Date.parse(a.removedAt || 0));

    dom.removedModelsBtn.textContent = i18n.t('removedModelsBtn', { count: allRemoved.length });
    dom.removedModelsBtn.classList.toggle('btn-has-removed', allRemoved.length > 0);
    dom.removedModelsBtn.setAttribute('aria-expanded', String(removedPanelOpen));
    dom.removedModelsPanel.classList.toggle('is-hidden', !removedPanelOpen);

    if (!removedPanelOpen) return;

    dom.removedModelsSubtitle.textContent = allRemoved.length === 0
      ? i18n.t('removedSubtitleNone', { total: totalTracked })
      : i18n.t('removedSubtitleSome', { removed: allRemoved.length, total: totalTracked });

    const presentProviders = [];
    const seenPid = new Set();
    for (const item of allRemoved) {
      if (!seenPid.has(item.providerId)) {
        seenPid.add(item.providerId);
        presentProviders.push({ id: item.providerId, name: item.providerName });
      }
    }

    if (removedFilter !== 'all' && !seenPid.has(removedFilter)) {
      removedFilter = 'all';
    }

    dom.removedFilterTabs.replaceChildren();
    if (allRemoved.length > 0) {
      const tabs = [{ id: 'all', name: i18n.t('filterAll') }, ...presentProviders];
      for (const t of tabs) {
        dom.removedFilterTabs.appendChild(
          el('button', {
            type: 'button',
            className: `seg-btn ${removedFilter === t.id ? 'is-active' : ''}`,
            onClick: () => {
              removedFilter = t.id;
              renderRemovedModelsMenu(providers, modelsCatalog);
            }
          }, t.name)
        );
      }
    }

    const filtered = removedFilter === 'all'
      ? allRemoved
      : allRemoved.filter((item) => item.providerId === removedFilter);

    dom.removedModelsList.replaceChildren();
    if (filtered.length === 0) {
      dom.removedModelsList.appendChild(
        el('div', { className: 'chart-empty' }, i18n.t('removedEmpty'))
      );
      return;
    }

    for (const item of filtered) {
      dom.removedModelsList.appendChild(
        el('div', { className: 'removed-row' },
          el('div', { className: 'removed-row-main' },
            el('span', { className: 'pill pill-muted' }, item.providerName),
            el('strong', {}, item.name),
            item.groupName ? el('span', { className: 'removed-row-group' }, item.groupName) : null
          ),
          el('div', { className: 'removed-row-dates' },
            el('span', {}, i18n.t('removedFirstSeen', { dt: formatFullDateTime(item.firstSeenAt) })),
            el('span', {}, i18n.t('removedLastSeen', { dt: formatFullDateTime(item.lastSeenAt) })),
            el('span', {}, i18n.t('removedSince', { dt: formatFullDateTime(item.removedAt) }))
          )
        )
      );
    }
  }

  function renderHistory(history) {
    window.AiUsageChart?.renderHistoryChart({
      legendEl: dom.historyLegend,
      chartWrapEl: dom.historyChartWrap,
      history,
      activeRange,
      hiddenSeries,
      onToggleSeries: (id) => {
        if (hiddenSeries.has(id)) hiddenSeries.delete(id);
        else hiddenSeries.add(id);
        window.AiUsageChart?.saveHiddenSeries?.(hiddenSeries);
        renderHistory(history);
      },
      el,
      svgEl,
      i18n
    });
  }

  function syncRangeTabsUi() {
    dom.rangeTabs.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.classList.toggle('is-active', btn.getAttribute('data-range') === activeRange);
    });
  }

  function renderSnapshot(snapshot) {
    if (!snapshot || !Array.isArray(snapshot.providers)) {
      renderEmptyState();
      return;
    }
    currentSnapshot = snapshot;
    dom.syncStatus.setAttribute('data-generated-at', snapshot.generatedAt || '');
    dom.syncStatus.textContent = i18n.t('syncStatus', {
      rel: formatRelativeSync(snapshot.generatedAt),
      ms: snapshot.syncDurationMs ?? '-'
    });

    const allBuckets = snapshot.providers.flatMap((p) => (p.groups || []).flatMap((g) => g.buckets || []));
    const activeValues = allBuckets.map(getBucketUsedPercent).filter((v) => Number.isFinite(v));
    document.title = activeValues.length > 0
      ? i18n.t('pageTitleMax', { pct: Math.max(...activeValues) })
      : i18n.t('pageTitleEmpty');

    renderSummary(snapshot.providers);
    window.AiUsageCards?.renderProviders(dom.providersGrid, snapshot.providers, snapshot.modelsCatalog, {
      el,
      i18n,
      getTone,
      formatCountdown,
      formatResetClock,
      formatShortDate,
      formatFullDateTime,
      providerWebLinks: PROVIDER_WEB_LINKS,
      renderStatusBadge
    });
    renderRemovedModelsMenu(snapshot.providers, snapshot.modelsCatalog);
    renderHistory(snapshot.history);
  }

  function reloadStaticScript() {
    document.querySelectorAll('script[data-dynamic-snapshot="1"]').forEach((s) => s.remove());
    const script = document.createElement('script');
    script.src = `../data/snapshot.js?t=${Date.now()}`;
    script.setAttribute('data-dynamic-snapshot', '1');
    script.onload = () => setRefreshLoading(false);
    script.onerror = () => setRefreshLoading(false);
    document.body.appendChild(script);
  }

  async function handleRefresh() {
    if (isRefreshing) return;
    setRefreshLoading(true);

    if (IS_FILE_MODE) {
      reloadStaticScript();
      return;
    }

    try {
      const res = await fetch('/api/refresh', { method: 'POST' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      renderSnapshot(data);
    } catch (err) {
      dom.syncStatus.textContent = i18n.t('refreshFailed', { err: err.message });
    } finally {
      setRefreshLoading(false);
    }
  }

  async function pollSilent() {
    if (isRefreshing) return;
    if (IS_FILE_MODE) {
      reloadStaticScript();
      return;
    }
    try {
      const res = await fetch('/api/snapshot', { cache: 'no-store' });
      if (res.ok) {
        renderSnapshot(await res.json());
      }
    } catch { /* ignore transient poll failure */ }
  }

  function tickCountdowns() {
    const resetNodes = document.querySelectorAll('[data-reset-at]');
    for (const node of resetNodes) {
      const iso = node.getAttribute('data-reset-at');
      if (iso) {
        node.textContent = formatCountdown(iso);
      }
    }
    window.AiUsageCards?.updatePaceMarkers?.(dom.providersGrid);

    const genIso = dom.syncStatus.getAttribute('data-generated-at');
    if (genIso && currentSnapshot) {
      dom.syncStatus.textContent = i18n.t('syncStatus', {
        rel: formatRelativeSync(genIso),
        ms: currentSnapshot.syncDurationMs ?? '-'
      });
    }
  }

  window.__onAiUsageSnapshot = (data) => {
    renderSnapshot(data);
  };

  initTheme();
  applyStaticTranslations();
  syncRangeTabsUi();

  if (dom.langBtn) {
    dom.langBtn.addEventListener('click', () => {
      activeLang = activeLang === 'de' ? 'en' : 'de';
      window.AiUsageI18n?.saveLang?.(activeLang);
      i18n = window.AiUsageI18n?.createTranslator?.(activeLang) || i18n;
      applyStaticTranslations();
      if (currentSnapshot) {
        renderSnapshot(currentSnapshot);
      } else {
        renderEmptyState();
      }
    });
  }

  dom.refreshBtn.addEventListener('click', handleRefresh);

  dom.removedModelsBtn.addEventListener('click', () => {
    removedPanelOpen = !removedPanelOpen;
    if (currentSnapshot) {
      renderRemovedModelsMenu(currentSnapshot.providers, currentSnapshot.modelsCatalog);
    } else {
      dom.removedModelsBtn.setAttribute('aria-expanded', String(removedPanelOpen));
      dom.removedModelsPanel.classList.toggle('is-hidden', !removedPanelOpen);
    }
  });

  dom.rangeTabs.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-range]');
    if (!btn) return;
    activeRange = btn.getAttribute('data-range') || '24h';
    window.AiUsageChart?.saveActiveRange?.(activeRange);
    syncRangeTabsUi();
    if (currentSnapshot) {
      renderHistory(currentSnapshot.history);
    }
  });

  window.addEventListener('storage', (ev) => {
    const chart = window.AiUsageChart;
    const i18nMod = window.AiUsageI18n;
    let shouldRender = false;
    let langChanged = false;

    if (i18nMod && (ev.key === i18nMod.LANG_STORAGE_KEY || ev.key === null)) {
      const nextLang = i18nMod.resolveInitialLang();
      if (nextLang !== activeLang) {
        activeLang = nextLang;
        i18n = i18nMod.createTranslator(activeLang);
        applyStaticTranslations();
        langChanged = true;
      }
    }
    if (chart && (ev.key === chart.HIDDEN_SERIES_STORAGE_KEY || ev.key === null)) {
      const nextHidden = chart.loadHiddenSeries();
      hiddenSeries.clear();
      for (const id of nextHidden) {
        hiddenSeries.add(id);
      }
      shouldRender = true;
    }
    if (chart && (ev.key === chart.ACTIVE_RANGE_STORAGE_KEY || ev.key === null)) {
      activeRange = chart.loadActiveRange();
      syncRangeTabsUi();
      shouldRender = true;
    }

    if (langChanged) {
      if (currentSnapshot) {
        renderSnapshot(currentSnapshot);
      } else {
        renderEmptyState();
      }
    } else if (shouldRender && currentSnapshot) {
      renderHistory(currentSnapshot.history);
    }
  });

  if (window.__AI_USAGE_SNAPSHOT__) {
    renderSnapshot(window.__AI_USAGE_SNAPSHOT__);
  } else if (!IS_FILE_MODE) {
    pollSilent();
  } else {
    renderEmptyState();
  }

  setInterval(tickCountdowns, 1000);
  setInterval(pollSilent, 60000);
})();
