(() => {
  'use strict';

  const root = typeof window !== 'undefined' ? window : globalThis;

  const LANG_STORAGE_KEY = 'ai-usage-lang';
  const SUPPORTED_LANGS = ['en', 'de'];

  const MESSAGES = {
    de: {
      pageTitleEmpty: 'AI Usage Dashboard',
      pageTitleMax: 'AI Usage · {pct}% max',
      modeStatic: 'Statisch · Auto-Sync',
      modeLive: 'Live-Server',
      footerStatic: 'Statischer Modus (file://) · Hintergrund-Sync alle 5 Min · Für Live-Refresh im Browser: npm start',
      footerLive: 'Live-Server Modus (localhost) · Sync auf Knopfdruck & alle 5 Min im Hintergrund',
      refreshIdleFile: 'Neu laden',
      refreshBusyFile: 'Lade neu…',
      refreshIdleLive: 'Jetzt aktualisieren',
      refreshBusyLive: 'Synchronisiere…',
      removedModelsBtn: 'Entfernte Modelle ({count})',
      themeToLight: 'Hell',
      themeToDark: 'Dunkel',
      themeAriaLabel: 'Farbschema wechseln',
      langToggleLabel: 'EN',
      langToggleTitle: 'Switch language to English',
      langToggleAriaLabel: 'Sprache wechseln',
      summaryAriaLabel: 'Kurzübersicht',
      providersAriaLabel: 'KI-Anbieter',
      removedPanelTitle: 'Nicht mehr verfügbare Modelle',
      historyPanelTitle: 'Quota-Verlauf (% übrig)',
      historyPanelSubtitle: 'Verlauf über gespeicherte Sync-Zeitpunkte',
      rangeAriaLabel: 'Zeitraum',
      range24h: '24 Std',
      range7d: '7 Tage',
      range30d: '30 Tage',
      removedFilterAriaLabel: 'Anbieter-Filter',
      syncWaiting: 'Warte auf Daten...',
      syncNoSnapshot: 'Noch kein Snapshot vorhanden',
      syncStatus: 'Letzter Sync: {rel} · Dauer {ms} ms',
      refreshFailed: 'Aktualisierung fehlgeschlagen: {err}',
      emptyStateTitle: 'Erster Sync erforderlich',
      emptyStateBody: 'Führe einmal "npm run sync" im Projektordner aus oder starte den Live-Server mit "npm start".',
      unknown: 'Unbekannt',
      ready: 'Bereit',
      resetReached: 'Reset erreicht',
      resetInDays: 'Reset in {d}d {h}h {m}m',
      resetInHours: 'Reset in {h}h {m}m {s}s',
      resetInMins: 'Reset in {m}m {s}s',
      relJustNow: 'gerade eben ({clock})',
      relSecondsAgo: 'vor {n}s ({clock})',
      relMinutesAgo: 'vor {n} Min ({clock})',
      relHoursAgo: 'vor {n} Std ({clock})',
      summaryWaiting: 'Wartet',
      summaryError: 'Fehler',
      summaryUsedSingle: '{pct}% verbraucht',
      summaryUsedMax: '{pct}% max verbraucht',
      statusActive: 'Aktiv',
      statusStale: 'Veraltet',
      statusError: 'Fehler',
      statusWaiting: 'Wartet',
      removedSubtitleNone: 'Alle {total} bisher erfassten Modelle sind aktuell verfügbar.',
      removedSubtitleSome: '{removed} von {total} erfassten Modellen sind derzeit nicht mehr verfügbar.',
      filterAll: 'Alle',
      removedEmpty: 'Aktuell sind alle bisher erfassten Modelle weiterhin verfügbar. Sobald ein Modell bei einem erfolgreichen Sync verschwindet, erscheint es hier mit allen Zeitstempeln.',
      removedFirstSeen: 'Erstmals: {dt}',
      removedLastSeen: 'Zuletzt: {dt}',
      removedSince: 'Nicht mehr verfügbar seit: {dt}',
      modelTooltipFirstSeen: 'Erstmals gesehen: {dt}',
      modelTooltipLastSeen: 'Zuletzt gesehen: {dt}',
      modelTooltipReappeared: 'Wieder verfügbar seit: {dt}',
      modelSince: '· seit {date}',
      pctUsed: '{pct}% verbraucht',
      paceOnTrack: 'im Soll',
      paceBehind: 'höherer Verbrauch als Zeitverlauf',
      paceTooltip: 'Verbraucht: {used}% · Zeit verstrichen: {elapsed}% ({status})',
      inlineRemovedSummary: 'Nicht mehr verfügbar ({count})',
      inlineRemovedTooltip: 'Erstmals: {first} · Zuletzt: {last} · Weg seit: {removed}',
      inlineRemovedRow: 'Erstmals {first} · Zuletzt {last} · Weg seit {removed}',
      creditsLabel: 'Credits: {val}',
      creditsUnlimited: 'Unbegrenzt',
      capturedLabel: 'Stand: {clock}',
      availableModelsHeading: 'Verfügbare Modelle',
      chartEmptyNoData: 'Noch keine Verlaufsdaten aufgezeichnet.',
      chartEmptyNoVisible: 'Keine sichtbaren Messpunkte in diesem Zeitraum.',
      chartAriaLabel: 'Quota-Verlaufsdiagramm',
      chartSinglePointNote: 'Erst 1 Messpunkt vorhanden – alle 5 Minuten kommt automatisch ein neuer Punkt hinzu.',
      providersBtn: 'Anbieter',
      providersPanelTitle: 'Anbieter-Plugins',
      providersPanelSubtitle: '{active} von {total} aktiv · Auto blendet nicht installierte CLIs aus',
      providerInstalled: 'Installiert',
      providerNotFound: 'Nicht gefunden',
      providerModeAuto: 'Auto',
      providerModeOn: 'An',
      providerModeOff: 'Aus',
      providerStaticHint: 'Karten-Reihenfolge wird lokal im Browser gemerkt; An/Aus/Auto benötigt den Live-Server (npm start) oder data/config.json.',
      providerSaveError: 'Einstellung konnte nicht gespeichert werden: {err}',
      statusNotInstalled: 'Nicht installiert',
      noActiveProvidersTitle: 'Keine aktiven KI-Anbieter',
      noActiveProvidersBody: 'Es wurde aktuell keine unterstützte CLI gefunden oder alle Anbieter sind deaktiviert. Öffne „Anbieter“, um den Status zu prüfen oder einen Anbieter manuell einzuschalten.',
      openProvidersBtn: 'Anbieter konfigurieren',
      cardDragHint: 'Ziehen zum Umsortieren',
      moveUpLabel: 'Nach oben',
      moveDownLabel: 'Nach unten',
      notifyBtnOn: 'Meldungen: An',
      notifyBtnOff: 'Meldungen: Aus',
      notifyBtnTitle: 'Benachrichtigung bei Limit-Reset ein-/ausschalten',
      notifyBlockedHint: 'Browser-Meldungen blockiert – Hinweise erscheinen stattdessen im Dashboard.',
      notifyResetTitle: 'Limit zurückgesetzt',
      notifyResetBody: '{provider} · {label} ist wieder verfügbar.',
      toastDismiss: 'Schließen'
    },
    en: {
      pageTitleEmpty: 'AI Usage Dashboard',
      pageTitleMax: 'AI Usage · {pct}% max',
      modeStatic: 'Static · Auto-Sync',
      modeLive: 'Live Server',
      footerStatic: 'Static mode (file://) · Background sync every 5 min · For live browser refresh: npm start',
      footerLive: 'Live Server mode (localhost) · Sync on demand & every 5 min in background',
      refreshIdleFile: 'Reload',
      refreshBusyFile: 'Reloading…',
      refreshIdleLive: 'Refresh now',
      refreshBusyLive: 'Syncing…',
      removedModelsBtn: 'Removed models ({count})',
      themeToLight: 'Light',
      themeToDark: 'Dark',
      themeAriaLabel: 'Switch theme',
      langToggleLabel: 'DE',
      langToggleTitle: 'Sprache auf Deutsch wechseln',
      langToggleAriaLabel: 'Switch language',
      summaryAriaLabel: 'Summary',
      providersAriaLabel: 'AI Providers',
      removedPanelTitle: 'Unavailable models',
      historyPanelTitle: 'Quota history (% remaining)',
      historyPanelSubtitle: 'History across saved sync snapshots',
      rangeAriaLabel: 'Timeframe',
      range24h: '24h',
      range7d: '7 days',
      range30d: '30 days',
      removedFilterAriaLabel: 'Provider filter',
      syncWaiting: 'Waiting for data...',
      syncNoSnapshot: 'No snapshot available yet',
      syncStatus: 'Last sync: {rel} · Duration {ms} ms',
      refreshFailed: 'Refresh failed: {err}',
      emptyStateTitle: 'Initial sync required',
      emptyStateBody: 'Run "npm run sync" once in the project folder or start the live server with "npm start".',
      unknown: 'Unknown',
      ready: 'Ready',
      resetReached: 'Reset reached',
      resetInDays: 'Resets in {d}d {h}h {m}m',
      resetInHours: 'Resets in {h}h {m}m {s}s',
      resetInMins: 'Resets in {m}m {s}s',
      relJustNow: 'just now ({clock})',
      relSecondsAgo: '{n}s ago ({clock})',
      relMinutesAgo: '{n}m ago ({clock})',
      relHoursAgo: '{n}h ago ({clock})',
      summaryWaiting: 'Waiting',
      summaryError: 'Error',
      summaryUsedSingle: '{pct}% used',
      summaryUsedMax: '{pct}% max used',
      statusActive: 'Active',
      statusStale: 'Stale',
      statusError: 'Error',
      statusWaiting: 'Waiting',
      removedSubtitleNone: 'All {total} tracked models are currently available.',
      removedSubtitleSome: '{removed} of {total} tracked models are currently no longer available.',
      filterAll: 'All',
      removedEmpty: 'All tracked models are currently still available. As soon as a model disappears on a successful sync, it will appear here with all timestamps.',
      removedFirstSeen: 'First seen: {dt}',
      removedLastSeen: 'Last seen: {dt}',
      removedSince: 'Unavailable since: {dt}',
      modelTooltipFirstSeen: 'First seen: {dt}',
      modelTooltipLastSeen: 'Last seen: {dt}',
      modelTooltipReappeared: 'Available again since: {dt}',
      modelSince: '· since {date}',
      pctUsed: '{pct}% used',
      paceOnTrack: 'on pace',
      paceBehind: 'burning faster than elapsed time',
      paceTooltip: 'Used: {used}% · Time elapsed: {elapsed}% ({status})',
      inlineRemovedSummary: 'No longer available ({count})',
      inlineRemovedTooltip: 'First seen: {first} · Last seen: {last} · Removed since: {removed}',
      inlineRemovedRow: 'First seen {first} · Last seen {last} · Removed {removed}',
      creditsLabel: 'Credits: {val}',
      creditsUnlimited: 'Unlimited',
      capturedLabel: 'Captured: {clock}',
      availableModelsHeading: 'Available models',
      chartEmptyNoData: 'No history data recorded yet.',
      chartEmptyNoVisible: 'No visible data points in this timeframe.',
      chartAriaLabel: 'Quota history chart',
      chartSinglePointNote: 'Only 1 data point recorded so far — a new point is added automatically every 5 minutes.',
      providersBtn: 'Providers',
      providersPanelTitle: 'Provider plugins',
      providersPanelSubtitle: '{active} of {total} active · Auto hides uninstalled CLIs',
      providerInstalled: 'Installed',
      providerNotFound: 'Not found',
      providerModeAuto: 'Auto',
      providerModeOn: 'On',
      providerModeOff: 'Off',
      providerStaticHint: 'Card order is saved locally in your browser; toggling On/Off/Auto requires the Live Server (npm start) or editing data/config.json.',
      providerSaveError: 'Failed to save setting: {err}',
      statusNotInstalled: 'Not installed',
      noActiveProvidersTitle: 'No active AI providers',
      noActiveProvidersBody: 'No supported CLI was detected or all providers are currently disabled. Open "Providers" to check detection status or enable a provider manually.',
      openProvidersBtn: 'Configure providers',
      cardDragHint: 'Drag to reorder',
      moveUpLabel: 'Move up',
      moveDownLabel: 'Move down',
      notifyBtnOn: 'Alerts: On',
      notifyBtnOff: 'Alerts: Off',
      notifyBtnTitle: 'Toggle quota reset notifications',
      notifyBlockedHint: 'Browser notifications blocked — alerts appear inside the dashboard instead.',
      notifyResetTitle: 'Quota limit reset',
      notifyResetBody: '{provider} · {label} is available again.',
      toastDismiss: 'Dismiss'
    }
  };

  function resolveStorage(storageArg) {
    try {
      const store = storageArg === undefined ? root.localStorage : storageArg;
      if (!store || typeof store.getItem !== 'function' || typeof store.setItem !== 'function') {
        return null;
      }
      return store;
    } catch {
      return null;
    }
  }

  /**
   * Detects preferred dashboard language (`'de'` or `'en'`) from browser navigator settings.
   * Defaults to `'en'` when no German preference comes first.
   * @param {Navigator|null|undefined} [nav]
   * @returns {'en'|'de'}
   */
  function detectBrowserLang(nav) {
    try {
      const n = nav === undefined ? root.navigator : nav;
      const list = Array.isArray(n?.languages) && n.languages.length > 0
        ? n.languages
        : (n?.language ? [n.language] : []);
      for (const entry of list) {
        const primary = String(entry || '').trim().toLowerCase().split(/[-_]/)[0];
        if (primary === 'de' || primary === 'en') {
          return primary;
        }
      }
      return 'en';
    } catch {
      return 'en';
    }
  }

  /**
   * Loads explicitly saved UI language override from Web Storage, or null if unset.
   * @param {Storage|null} [storage]
   * @returns {'en'|'de'|null}
   */
  function loadSavedLang(storage) {
    try {
      const store = resolveStorage(storage);
      if (!store) return null;
      const val = store.getItem(LANG_STORAGE_KEY);
      return SUPPORTED_LANGS.includes(val) ? val : null;
    } catch {
      return null;
    }
  }

  /**
   * Persists UI language selection in Web Storage.
   * @param {'en'|'de'} lang
   * @param {Storage|null} [storage]
   */
  function saveLang(lang, storage) {
    try {
      const store = resolveStorage(storage);
      if (!store || !SUPPORTED_LANGS.includes(lang)) return;
      store.setItem(LANG_STORAGE_KEY, lang);
    } catch { /* ignore */ }
  }

  /**
   * Resolves initial language: explicit user override first, otherwise browser language.
   * @param {{ storage?: Storage|null, navigator?: Navigator|null }} [opts]
   * @returns {'en'|'de'}
   */
  function resolveInitialLang({ storage, navigator: nav } = {}) {
    return loadSavedLang(storage) || detectBrowserLang(nav);
  }

  /**
   * Returns Intl locale string for a dashboard language code.
   * @param {string} lang
   * @returns {'de-DE'|'en-US'}
   */
  function getLocale(lang) {
    return lang === 'de' ? 'de-DE' : 'en-US';
  }

  /**
   * Formats a template string by substituting `{key}` placeholders.
   * @param {string} template
   * @param {Record<string, string|number>} [params]
   * @returns {string}
   */
  function formatMessage(template, params) {
    if (!params) return template;
    return template.replace(/\{(\w+)\}/g, (_, key) => (
      Object.prototype.hasOwnProperty.call(params, key) ? String(params[key]) : `{${key}}`
    ));
  }

  const BUCKET_LABEL_MAP_EN = {
    '5-Stunden-Limit': '5-hour limit',
    'Wochen-Limit': 'Weekly limit',
    'Wochen-Limit (7 Tage)': 'Weekly limit (7 days)',
    'Monats-Limit (30 Tage)': 'Monthly limit (30 days)',
    Nutzungslimit: 'Usage limit'
  };

  /**
   * Translates canonical German backend bucket labels when rendering in English.
   * @param {string|null|undefined} label
   * @param {string} [lang='de']
   * @returns {string}
   */
  function localizeBucketLabel(label, lang = 'de') {
    const str = String(label || '');
    if (lang !== 'en' || !str) return str;
    if (Object.prototype.hasOwnProperty.call(BUCKET_LABEL_MAP_EN, str)) {
      return BUCKET_LABEL_MAP_EN[str];
    }
    let m = str.match(/^Wochen-Limit\s*\((.+)\)$/);
    if (m) return `Weekly limit (${m[1]})`;
    m = str.match(/^(\d+)-Tage-Limit$/);
    if (m) return `${m[1]}-day limit`;
    m = str.match(/^(\d+)-Stunden-Limit$/);
    if (m) return `${m[1]}-hour limit`;
    m = str.match(/^(\d+)-Minuten-Limit$/);
    if (m) return `${m[1]}-minute limit`;
    return str;
  }

  /**
   * Translates canonical German bucket/group descriptions when rendering in English.
   * @param {string|null|undefined} desc
   * @param {string} [lang='de']
   * @returns {string|null}
   */
  function localizeDescription(desc, lang = 'de') {
    if (!desc) return null;
    const str = String(desc);
    if (lang !== 'en') return str;
    if (str === 'Zeitfenster seit letztem Sync abgelaufen (Reset erreicht)') {
      return 'Window elapsed since last sync (reset reached)';
    }
    const modelMatch = str.match(/^Modell:\s*(.+)$/);
    if (modelMatch) return `Model: ${modelMatch[1]}`;
    return str;
  }

  const STATUS_MESSAGE_MAP_EN = {
    'Keine aktiven Rate-Limit-Fenster gemeldet.': 'No active rate-limit windows reported.',
    'Letzte Claude-Daten sind zurückgesetzt – aktualisiere erneut für frische Werte.': 'Previous Claude quota window has reset — refresh for updated values.',
    'Daten älter als 6 Stunden – wird beim nächsten Sync aktualisiert.': 'Data older than 6 hours — will update on next sync.',
    'Nicht bei Claude.ai angemeldet (claude auth login).': 'Not signed in to Claude.ai (claude auth login).',
    'Claude /usage aktuell rate-limitiert – nächster automatischer Versuch in 30 Min (oder direkt über claude.ai/settings/usage).': 'Claude /usage currently rate-limited — next automatic retry in 30 min (or check claude.ai/settings/usage).'
  };

  /**
   * Translates known German collector status banners into English when needed.
   * @param {string|null|undefined} msg
   * @param {string} [lang='de']
   * @returns {string|null}
   */
  function localizeStatusMessage(msg, lang = 'de') {
    if (!msg) return null;
    const str = String(msg);
    if (lang !== 'en') return str;
    if (Object.prototype.hasOwnProperty.call(STATUS_MESSAGE_MAP_EN, str)) {
      return STATUS_MESSAGE_MAP_EN[str];
    }
    let m = str.match(
      /^Einmalig nötig: Starte 'claude' im Ordner (.+?), wähle 'Yes, I trust this folder' und schließe mit \/exit – danach liest der Sync '\/usage' automatisch im Hintergrund aus\.$/
    );
    if (m) {
      return `One-time setup required: run 'claude' in ${m[1]}, choose 'Yes, I trust this folder', and exit with /exit — afterwards background sync reads '/usage' automatically.`;
    }
    m = str.match(
      /^Claude (.+?) aktiv – automatischer '\/usage'-Abruf wartet auf Verbindung \(oder direkt via claude\.ai\/settings\/usage\)\.$/
    );
    if (m) {
      return `Claude ${m[1]} active — automatic '/usage' probe waiting for connection (or check claude.ai/settings/usage).`;
    }
    m = str.match(/^CLI "([^"]+)" nicht gefunden\. Installiere sie oder stelle den Anbieter auf Auto\/Aus\.$/);
    if (m) {
      return `CLI "${m[1]}" not found. Install it or set this provider to Auto/Off.`;
    }
    return str;
  }

  /**
   * Creates a bound translator object for the requested language (`'en'` or `'de'`).
   * @param {'en'|'de'} [lang='de']
   */
  function createTranslator(lang = 'de') {
    const activeLang = SUPPORTED_LANGS.includes(lang) ? lang : 'de';
    const dict = MESSAGES[activeLang] || MESSAGES.en;
    return {
      lang: activeLang,
      locale: getLocale(activeLang),
      t: (key, params) => {
        const template = Object.prototype.hasOwnProperty.call(dict, key)
          ? dict[key]
          : (Object.prototype.hasOwnProperty.call(MESSAGES.en, key) ? MESSAGES.en[key] : key);
        return formatMessage(template, params);
      },
      localizeBucketLabel: (label) => localizeBucketLabel(label, activeLang),
      localizeDescription: (desc) => localizeDescription(desc, activeLang),
      localizeStatusMessage: (msg) => localizeStatusMessage(msg, activeLang)
    };
  }

  root.AiUsageI18n = {
    LANG_STORAGE_KEY,
    SUPPORTED_LANGS,
    detectBrowserLang,
    loadSavedLang,
    saveLang,
    resolveInitialLang,
    getLocale,
    localizeBucketLabel,
    localizeDescription,
    localizeStatusMessage,
    createTranslator
  };
})();
