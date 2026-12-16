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

  const SILENT_POLL_MIN_GAP_MS = 5000;
  const pageOpenedMs = Date.now();
  const notifiedResetKeys = new Set();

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
  let savedLocalOrder = window.AiUsageCards?.loadProviderOrder?.() || [];
  let notificationsEnabled = window.AiUsageNotifications?.loadNotificationsEnabled?.() || false;
  let lastSilentPollMs = 0;
  let isRefreshing = false;
  let isSavingConfig = false;
  let providersPanelOpen = false;
  let removedPanelOpen = false;
  let removedFilter = 'all';

  const dom = {
    modePill: document.getElementById('mode-pill'),
    syncStatus: document.getElementById('sync-status'),
    refreshBtn: document.getElementById('refresh-btn'),
    providersBtn: document.getElementById('providers-btn'),
    removedModelsBtn: document.getElementById('removed-models-btn'),
    notifyBtn: document.getElementById('notify-btn'),
    themeBtn: document.getElementById('theme-btn'),
    langBtn: document.getElementById('lang-btn'),
    summaryStrip: document.getElementById('summary-strip'),
    providersPanel: document.getElementById('providers-panel'),
    providersPanelTitle: document.getElementById('providers-panel-title'),
    providersPanelSubtitle: document.getElementById('providers-panel-subtitle'),
    providersPanelHint: document.getElementById('providers-panel-hint'),
    providersConfigList: document.getElementById('providers-config-list'),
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
    footerInfo: document.getElementById('footer-info'),
    toastStack: document.getElementById('toast-stack')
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

  function syncNotifyBtnUi() {
    if (!dom.notifyBtn) return;
    dom.notifyBtn.textContent = i18n.t(notificationsEnabled ? 'notifyBtnOn' : 'notifyBtnOff');
    dom.notifyBtn.setAttribute('aria-pressed', String(notificationsEnabled));
    dom.notifyBtn.setAttribute('title', i18n.t('notifyBtnTitle'));
    dom.notifyBtn.classList.toggle('btn-notify-on', notificationsEnabled);
  }

  function showToast(title, body) {
    if (!dom.toastStack) return;
    const item = el('div', { className: 'toast-item', role: 'status' },
      el('div', { className: 'toast-content' },
        el('div', { className: 'toast-title' }, title),
        body ? el('div', { className: 'toast-body' }, body) : null
      ),
      el('button', {
        type: 'button',
        className: 'toast-close',
        'aria-label': i18n.t('toastDismiss'),
        onClick: () => item.remove()
      }, '×')
    );
    dom.toastStack.appendChild(item);
    setTimeout(() => {
      item.remove();
    }, 10000);
  }

  function emitResetNotifications(events) {
    if (!notificationsEnabled || !Array.isArray(events) || events.length === 0) return;
    for (const ev of events) {
      const title = i18n.t('notifyResetTitle');
      const label = i18n.localizeBucketLabel(ev.label);
      const body = i18n.t('notifyResetBody', { provider: ev.providerName, label });
      showToast(title, body);
      if (typeof Notification === 'function' && Notification.permission === 'granted') {
        try {
          new Notification(title, { body, tag: ev.key });
        } catch { /* ignore notification dispatch errors */ }
      }
    }
  }

  function applyStaticTranslations() {
    document.documentElement.lang = activeLang;

    if (dom.langBtn) {
      dom.langBtn.textContent = i18n.t('langToggleLabel');
      dom.langBtn.setAttribute('title', i18n.t('langToggleTitle'));
      dom.langBtn.setAttribute('aria-label', i18n.t('langToggleAriaLabel'));
    }

    syncNotifyBtnUi();

    const currentTheme = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
    dom.themeBtn.textContent = currentTheme === 'dark' ? i18n.t('themeToLight') : i18n.t('themeToDark');
    dom.themeBtn.setAttribute('aria-label', i18n.t('themeAriaLabel'));

    dom.summaryStrip.setAttribute('aria-label', i18n.t('summaryAriaLabel'));
    dom.providersGrid.setAttribute('aria-label', i18n.t('providersAriaLabel'));
    if (dom.providersBtn) {
      dom.providersBtn.textContent = i18n.t('providersBtn');
    }
    if (dom.providersPanel) {
      dom.providersPanel.setAttribute('aria-label', i18n.t('providersPanelTitle'));
    }
    if (dom.providersPanelTitle) {
      dom.providersPanelTitle.textContent = i18n.t('providersPanelTitle');
    }
    if (dom.providersPanelHint) {
      dom.providersPanelHint.textContent = IS_FILE_MODE ? i18n.t('providerStaticHint') : '';
    }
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
      } else if (p.status === 'not_installed') {
        dotClass = 'dot-muted';
        valText = i18n.t('statusNotInstalled');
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
    if (provider.status === 'not_installed') {
      return el('span', { className: 'pill pill-muted' }, i18n.t('statusNotInstalled'));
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

  function buildWebLinksMap(snapshot) {
    const merged = { ...PROVIDER_WEB_LINKS };
    for (const plugin of snapshot?.providerPlugins || []) {
      if (plugin?.id && plugin?.webLink) {
        merged[plugin.id] = plugin.webLink;
      }
    }
    return merged;
  }

  function getEffectiveProviderOrder(snapshot) {
    const serverOrder = Array.isArray(snapshot?.config?.providerOrder)
      ? snapshot.config.providerOrder
      : [];
    if (IS_FILE_MODE) {
      return savedLocalOrder.length > 0 ? savedLocalOrder : serverOrder;
    }
    return serverOrder.length > 0 ? serverOrder : savedLocalOrder;
  }

  function applySortOrder(items, order) {
    return window.AiUsageCards?.sortByProviderOrder
      ? window.AiUsageCards.sortByProviderOrder(items, order)
      : [...(Array.isArray(items) ? items : [])];
  }

  async function handleProviderOrderUpdate(nextOrder) {
    if (!Array.isArray(nextOrder) || nextOrder.length === 0) return;
    savedLocalOrder = [...nextOrder];
    window.AiUsageCards?.saveProviderOrder?.(savedLocalOrder);

    if (currentSnapshot) {
      currentSnapshot.providers = applySortOrder(currentSnapshot.providers || [], savedLocalOrder);
      if (Array.isArray(currentSnapshot.providerPlugins)) {
        currentSnapshot.providerPlugins = applySortOrder(currentSnapshot.providerPlugins, savedLocalOrder);
      }
      currentSnapshot.config = {
        ...(currentSnapshot.config || { version: 1, providers: {} }),
        providerOrder: [...savedLocalOrder]
      };
      renderSnapshot(currentSnapshot);
    }

    if (IS_FILE_MODE) return;

    try {
      const res = await fetch('/api/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ providerOrder: savedLocalOrder })
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || `HTTP ${res.status}`);
      }
      renderSnapshot(data);
    } catch (err) {
      dom.syncStatus.textContent = i18n.t('providerSaveError', { err: err.message });
    }
  }

  function handleCardReorder(draggedId, targetId) {
    if (!currentSnapshot) return;
    const order = getEffectiveProviderOrder(currentSnapshot);
    const baseItems = applySortOrder(
      Array.isArray(currentSnapshot.providerPlugins) && currentSnapshot.providerPlugins.length > 0
        ? currentSnapshot.providerPlugins
        : (currentSnapshot.providers || []),
      order
    );
    const baseIds = baseItems.map((item) => item?.id).filter(Boolean);
    const nextOrder = window.AiUsageCards?.reorderProviderIds?.(baseIds, draggedId, targetId);
    if (Array.isArray(nextOrder) && nextOrder.length > 0) {
      handleProviderOrderUpdate(nextOrder);
    }
  }

  async function handleProviderModeChange(providerId, mode) {
    if (IS_FILE_MODE || isSavingConfig) return;
    isSavingConfig = true;
    renderProvidersConfigMenu(currentSnapshot?.providerPlugins);

    try {
      const res = await fetch('/api/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ providers: { [providerId]: mode } })
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || `HTTP ${res.status}`);
      }
      isSavingConfig = false;
      renderSnapshot(data);
    } catch (err) {
      isSavingConfig = false;
      dom.syncStatus.textContent = i18n.t('providerSaveError', { err: err.message });
      renderProvidersConfigMenu(currentSnapshot?.providerPlugins);
    }
  }

  function renderProvidersConfigMenu(providerPlugins) {
    if (!dom.providersPanel || !dom.providersBtn) return;

    const plugins = applySortOrder(
      Array.isArray(providerPlugins) ? providerPlugins : [],
      getEffectiveProviderOrder(currentSnapshot)
    );
    const activeCount = plugins.filter((p) => p.enabled).length;

    dom.providersBtn.setAttribute('aria-expanded', String(providersPanelOpen));
    dom.providersPanel.classList.toggle('is-hidden', !providersPanelOpen);
    if (!providersPanelOpen) return;

    if (dom.providersPanelSubtitle) {
      dom.providersPanelSubtitle.textContent = i18n.t('providersPanelSubtitle', {
        active: activeCount,
        total: plugins.length
      });
    }
    if (dom.providersPanelHint) {
      dom.providersPanelHint.classList.toggle('is-hidden', !IS_FILE_MODE);
      dom.providersPanelHint.textContent = IS_FILE_MODE ? i18n.t('providerStaticHint') : '';
    }

    dom.providersConfigList.replaceChildren();
    const modeOptions = [
      { id: 'auto', key: 'providerModeAuto' },
      { id: 'enabled', key: 'providerModeOn' },
      { id: 'disabled', key: 'providerModeOff' }
    ];

    plugins.forEach((p, idx) => {
      const currentMode = p.mode || 'auto';
      const orderControls = el('div', { className: 'segmented provider-order-btns' },
        el('button', {
          type: 'button',
          className: 'seg-btn',
          title: i18n.t('moveUpLabel'),
          'aria-label': `${p.name}: ${i18n.t('moveUpLabel')}`,
          disabled: idx === 0 ? 'disabled' : null,
          onClick: () => {
            if (idx > 0) {
              handleCardReorder(p.id, plugins[idx - 1].id);
            }
          }
        }, '↑'),
        el('button', {
          type: 'button',
          className: 'seg-btn',
          title: i18n.t('moveDownLabel'),
          'aria-label': `${p.name}: ${i18n.t('moveDownLabel')}`,
          disabled: idx === plugins.length - 1 ? 'disabled' : null,
          onClick: () => {
            if (idx < plugins.length - 1) {
              handleCardReorder(p.id, plugins[idx + 1].id);
            }
          }
        }, '↓')
      );

      const modeControls = el('div', { className: 'segmented' },
        ...modeOptions.map((opt) =>
          el('button', {
            type: 'button',
            className: `seg-btn ${currentMode === opt.id ? 'is-active' : ''}`,
            disabled: IS_FILE_MODE || isSavingConfig ? 'disabled' : null,
            onClick: () => {
              if (currentMode !== opt.id && !IS_FILE_MODE && !isSavingConfig) {
                handleProviderModeChange(p.id, opt.id);
              }
            }
          }, i18n.t(opt.key))
        )
      );

      dom.providersConfigList.appendChild(
        el('div', { className: 'provider-config-row' },
          el('div', { className: 'provider-config-main' },
            el('strong', {}, p.name),
            el('code', { className: 'provider-config-cli' }, p.cliName || p.id),
            el('span', { className: `pill ${p.installed ? 'pill-ok' : 'pill-muted'}` },
              p.installed ? i18n.t('providerInstalled') : i18n.t('providerNotFound'))
          ),
          el('div', { className: 'provider-config-controls' },
            orderControls,
            modeControls
          )
        )
      );
    });
  }

  function renderHistory(history) {
    let effectiveHistory = history;
    if (history?.series && Array.isArray(currentSnapshot?.providerPlugins)) {
      const enabledIds = new Set(
        currentSnapshot.providerPlugins.filter((p) => p.enabled).map((p) => p.id)
      );
      const filteredSeries = {};
      for (const [id, s] of Object.entries(history.series)) {
        if (!s?.providerId || enabledIds.has(s.providerId)) {
          filteredSeries[id] = s;
        }
      }
      effectiveHistory = { ...history, series: filteredSeries };
    }

    window.AiUsageChart?.renderHistoryChart({
      legendEl: dom.historyLegend,
      chartWrapEl: dom.historyChartWrap,
      history: effectiveHistory,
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
    const prevSnapshot = currentSnapshot;
    currentSnapshot = snapshot;
    const effectiveOrder = getEffectiveProviderOrder(snapshot);
    const orderedProviders = applySortOrder(snapshot.providers, effectiveOrder);
    const orderedPlugins = applySortOrder(snapshot.providerPlugins || [], effectiveOrder);

    dom.syncStatus.setAttribute('data-generated-at', snapshot.generatedAt || '');
    dom.syncStatus.textContent = i18n.t('syncStatus', {
      rel: formatRelativeSync(snapshot.generatedAt),
      ms: snapshot.syncDurationMs ?? '-'
    });

    const allBuckets = orderedProviders.flatMap((p) => (p.groups || []).flatMap((g) => g.buckets || []));
    const activeValues = allBuckets.map(getBucketUsedPercent).filter((v) => Number.isFinite(v));
    document.title = activeValues.length > 0
      ? i18n.t('pageTitleMax', { pct: Math.max(...activeValues) })
      : i18n.t('pageTitleEmpty');

    renderSummary(orderedProviders);
    if (orderedProviders.length === 0 && orderedPlugins.length > 0) {
      dom.providersGrid.replaceChildren(
        el('div', { className: 'card', style: 'grid-column: 1 / -1;' },
          el('h2', { className: 'card-title' }, i18n.t('noActiveProvidersTitle')),
          el('p', { className: 'card-sub', style: 'margin-top: 6px;' }, i18n.t('noActiveProvidersBody')),
          el('button', {
            type: 'button',
            className: 'btn btn-ghost btn-inline',
            onClick: () => {
              providersPanelOpen = true;
              renderProvidersConfigMenu(orderedPlugins);
            }
          }, i18n.t('openProvidersBtn'))
        )
      );
    } else {
      window.AiUsageCards?.renderProviders(dom.providersGrid, orderedProviders, snapshot.modelsCatalog, {
        el,
        i18n,
        getTone,
        formatCountdown,
        formatResetClock,
        formatShortDate,
        formatFullDateTime,
        providerWebLinks: buildWebLinksMap(snapshot),
        renderStatusBadge,
        onReorderProviders: handleCardReorder
      });
    }
    renderProvidersConfigMenu(orderedPlugins);
    renderRemovedModelsMenu(orderedProviders, snapshot.modelsCatalog);
    renderHistory(snapshot.history);

    if (prevSnapshot && window.AiUsageNotifications?.detectResetEvents) {
      emitResetNotifications(
        window.AiUsageNotifications.detectResetEvents(prevSnapshot, snapshot, notifiedResetKeys)
      );
    }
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

  async function pollSilent({ force = false } = {}) {
    if (isRefreshing) return;
    const nowMs = Date.now();
    if (!force && nowMs - lastSilentPollMs < SILENT_POLL_MIN_GAP_MS) {
      return;
    }
    lastSilentPollMs = nowMs;

    if (IS_FILE_MODE) {
      reloadStaticScript();
      return;
    }
    try {
      const res = await fetch('/api/snapshot', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        const changed = window.AiUsageNotifications?.hasSnapshotChanged
          ? window.AiUsageNotifications.hasSnapshotChanged(currentSnapshot, data)
          : true;
        if (changed) {
          renderSnapshot(data);
        }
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

    if (currentSnapshot && notificationsEnabled && window.AiUsageNotifications?.detectTimerReachedEvents) {
      emitResetNotifications(
        window.AiUsageNotifications.detectTimerReachedEvents(
          currentSnapshot,
          Date.now(),
          notifiedResetKeys,
          pageOpenedMs
        )
      );
    }

    const genIso = dom.syncStatus.getAttribute('data-generated-at');
    if (genIso && currentSnapshot) {
      dom.syncStatus.textContent = i18n.t('syncStatus', {
        rel: formatRelativeSync(genIso),
        ms: currentSnapshot.syncDurationMs ?? '-'
      });
    }
  }

  window.__onAiUsageSnapshot = (data) => {
    const changed = window.AiUsageNotifications?.hasSnapshotChanged
      ? window.AiUsageNotifications.hasSnapshotChanged(currentSnapshot, data)
      : true;
    if (changed) {
      renderSnapshot(data);
    }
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

  if (dom.notifyBtn) {
    dom.notifyBtn.addEventListener('click', async () => {
      notificationsEnabled = !notificationsEnabled;
      window.AiUsageNotifications?.saveNotificationsEnabled?.(notificationsEnabled);
      syncNotifyBtnUi();

      if (notificationsEnabled && typeof Notification === 'function') {
        if (Notification.permission === 'default') {
          try {
            const perm = await Notification.requestPermission();
            if (perm === 'denied') {
              showToast(i18n.t('notifyBtnOn'), i18n.t('notifyBlockedHint'));
            }
          } catch { /* ignore */ }
        } else if (Notification.permission === 'denied') {
          showToast(i18n.t('notifyBtnOn'), i18n.t('notifyBlockedHint'));
        }
      }
    });
  }

  dom.refreshBtn.addEventListener('click', handleRefresh);

  if (dom.providersBtn) {
    dom.providersBtn.addEventListener('click', () => {
      providersPanelOpen = !providersPanelOpen;
      renderProvidersConfigMenu(currentSnapshot?.providerPlugins);
    });
  }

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
    const cards = window.AiUsageCards;
    const i18nMod = window.AiUsageI18n;
    const notifyMod = window.AiUsageNotifications;
    let shouldRenderHistory = false;
    let shouldRenderAll = false;

    if (notifyMod && (ev.key === notifyMod.NOTIFICATIONS_STORAGE_KEY || ev.key === null)) {
      notificationsEnabled = notifyMod.loadNotificationsEnabled();
      syncNotifyBtnUi();
    }
    if (i18nMod && (ev.key === i18nMod.LANG_STORAGE_KEY || ev.key === null)) {
      const nextLang = i18nMod.resolveInitialLang();
      if (nextLang !== activeLang) {
        activeLang = nextLang;
        i18n = i18nMod.createTranslator(activeLang);
        applyStaticTranslations();
        shouldRenderAll = true;
      }
    }
    if (cards && (ev.key === cards.PROVIDER_ORDER_STORAGE_KEY || ev.key === null)) {
      savedLocalOrder = cards.loadProviderOrder();
      if (currentSnapshot?.config) {
        currentSnapshot.config.providerOrder = [...savedLocalOrder];
      }
      shouldRenderAll = true;
    }
    if (chart && (ev.key === chart.HIDDEN_SERIES_STORAGE_KEY || ev.key === null)) {
      const nextHidden = chart.loadHiddenSeries();
      hiddenSeries.clear();
      for (const id of nextHidden) {
        hiddenSeries.add(id);
      }
      shouldRenderHistory = true;
    }
    if (chart && (ev.key === chart.ACTIVE_RANGE_STORAGE_KEY || ev.key === null)) {
      activeRange = chart.loadActiveRange();
      syncRangeTabsUi();
      shouldRenderHistory = true;
    }

    if (shouldRenderAll) {
      if (currentSnapshot) {
        renderSnapshot(currentSnapshot);
      } else {
        renderEmptyState();
      }
    } else if (shouldRenderHistory && currentSnapshot) {
      renderHistory(currentSnapshot.history);
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      pollSilent();
    }
  });
  window.addEventListener('focus', () => {
    pollSilent();
  });

  if (window.__AI_USAGE_SNAPSHOT__) {
    renderSnapshot(window.__AI_USAGE_SNAPSHOT__);
  } else if (!IS_FILE_MODE) {
    pollSilent({ force: true });
  } else {
    renderEmptyState();
  }

  setInterval(tickCountdowns, 1000);
  setInterval(() => pollSilent({ force: true }), 60000);
})();
