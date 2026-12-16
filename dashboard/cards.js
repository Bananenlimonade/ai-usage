(() => {
  const FALLBACK_MESSAGES = {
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
    availableModelsHeading: 'Verfügbare Modelle'
  };

  function resolveI18n(ctx) {
    if (ctx?.i18n && typeof ctx.i18n.t === 'function') {
      return ctx.i18n;
    }
    return {
      t: (key, params) => {
        const tmpl = FALLBACK_MESSAGES[key] || key;
        if (!params) return tmpl;
        return tmpl.replace(/\{(\w+)\}/g, (_, k) => (params[k] !== undefined ? String(params[k]) : `{${k}}`));
      },
      localizeBucketLabel: (s) => String(s || ''),
      localizeDescription: (s) => (s || null),
      localizeStatusMessage: (s) => (s || null)
    };
  }

  /**
   * Computes percentage of the rate-limit window remaining until reset.
   * @param {string|null|undefined} resetsAt
   * @param {number|string|null|undefined} windowMinutes
   * @param {number} [nowMs=Date.now()]
   * @returns {number|null}
   */
  function computeTimeRemainingPercent(resetsAt, windowMinutes, nowMs = Date.now()) {
    if (!resetsAt) return null;
    const mins = Number(windowMinutes);
    if (!Number.isFinite(mins) || mins <= 0) return null;
    const targetMs = Date.parse(resetsAt);
    if (!Number.isFinite(targetMs)) return null;
    const windowMs = mins * 60000;
    const remainingMs = targetMs - nowMs;
    const pct = Math.min(100, Math.max(0, (remainingMs / windowMs) * 100));
    return Math.round(pct * 10) / 10;
  }

  /**
   * Computes percentage of the rate-limit window elapsed so far.
   * @param {string|null|undefined} resetsAt
   * @param {number|string|null|undefined} windowMinutes
   * @param {number} [nowMs=Date.now()]
   * @returns {number|null}
   */
  function computeTimeElapsedPercent(resetsAt, windowMinutes, nowMs = Date.now()) {
    const rem = computeTimeRemainingPercent(resetsAt, windowMinutes, nowMs);
    if (rem === null) return null;
    return Math.round((100 - rem) * 10) / 10;
  }

  /**
   * Resolves used percentage in [0, 100] rounded to 1 decimal place.
   * @param {object} bucket
   * @returns {number}
   */
  function resolveUsedPercent(bucket) {
    const raw = Number.isFinite(bucket?.usedPercent)
      ? bucket.usedPercent
      : 100 - Number(bucket?.remainingPercent ?? 100);
    if (!Number.isFinite(raw)) return 0;
    return Math.min(100, Math.max(0, Math.round(raw * 10) / 10));
  }

  /**
   * Renders model tag pills with first/last-seen and reappearance tooltips.
   * @param {string[]} models
   * @param {Record<string, object>} providerCatalog
   * @param {object} ctx
   * @returns {HTMLElement|null}
   */
  function renderModelTags(models, providerCatalog, ctx) {
    if (!Array.isArray(models) || models.length === 0) return null;
    const { el, formatShortDate, formatFullDateTime } = ctx;
    const { t } = resolveI18n(ctx);
    return el('div', { className: 'model-tags' },
      ...models.map((m) => {
        const entry = providerCatalog?.[m];
        const tooltipParts = [];
        if (entry?.firstSeenAt) {
          tooltipParts.push(t('modelTooltipFirstSeen', { dt: formatFullDateTime(entry.firstSeenAt) }));
        }
        if (entry?.lastSeenAt) {
          tooltipParts.push(t('modelTooltipLastSeen', { dt: formatFullDateTime(entry.lastSeenAt) }));
        }
        if (entry?.reappearedAt) {
          tooltipParts.push(t('modelTooltipReappeared', { dt: formatFullDateTime(entry.reappearedAt) }));
        }

        return el('span', {
          className: 'model-tag',
          title: tooltipParts.length > 0 ? tooltipParts.join(' · ') : null
        },
        m,
        entry?.firstSeenAt
          ? el('span', { className: 'model-since' }, t('modelSince', { date: formatShortDate(entry.firstSeenAt) }))
          : null);
      })
    );
  }

  /**
   * Renders a single quota bucket row including progress bar and optional pace marker.
   * @param {object} bucket
   * @param {object} ctx
   * @returns {HTMLElement}
   */
  function renderBucketRow(bucket, ctx) {
    const { el, getTone, formatCountdown, formatResetClock } = ctx;
    const i18n = resolveI18n(ctx);
    const usedPct = resolveUsedPercent(bucket);
    const tone = getTone(usedPct);
    const pctText = i18n.t('pctUsed', { pct: usedPct });
    const resetClock = formatResetClock(bucket.resetsAt);
    const bucketLabel = i18n.localizeBucketLabel(bucket.label);
    const bucketDesc = i18n.localizeDescription(bucket.description);

    const timeElapsedPct = !bucket.isExpired
      ? computeTimeElapsedPercent(bucket.resetsAt, bucket.windowMinutes)
      : null;
    const showPace = timeElapsedPct !== null && timeElapsedPct > 0 && timeElapsedPct < 100;
    const paceStatus = showPace
      ? i18n.t(usedPct <= timeElapsedPct ? 'paceOnTrack' : 'paceBehind')
      : null;

    const progressTrack = el('div', {
      className: 'progress-track',
      title: showPace
        ? i18n.t('paceTooltip', { used: usedPct, elapsed: timeElapsedPct, status: paceStatus })
        : null
    },
    el('div', { className: 'progress-clip' },
      el('div', {
        className: `progress-fill fill-${tone}`,
        style: `width: ${usedPct}%`
      })
    ),
    showPace
      ? el('div', {
          className: 'pace-marker',
          style: `left: ${timeElapsedPct}%`,
          'data-pace-reset-at': bucket.resetsAt,
          'data-pace-window-mins': bucket.windowMinutes
        })
      : null);

    return el('div', { className: 'bucket-row' },
      el('div', { className: 'bucket-top' },
        el('span', { className: 'bucket-label' }, bucketLabel),
        el('span', { className: `bucket-pct tone-${tone}` }, pctText)
      ),
      progressTrack,
      el('div', { className: 'bucket-meta' },
        el('span', { 'data-reset-at': bucket.resetsAt || '' }, formatCountdown(bucket.resetsAt)),
        el('span', {}, resetClock || (bucketDesc || ''))
      )
    );
  }

  /**
   * Renders a quota group block with header, buckets, and trailing model footer.
   * @param {object} group
   * @param {Record<string, object>} providerCatalog
   * @param {object} ctx
   * @returns {HTMLElement}
   */
  function renderGroupBlock(group, providerCatalog, ctx) {
    const { el } = ctx;
    const i18n = resolveI18n(ctx);
    const hasModels = Array.isArray(group.models) && group.models.length > 0;
    const groupDesc = i18n.localizeDescription(group.description);
    const groupEl = el('div', { className: 'group-block' },
      el('div', { className: 'group-header' },
        el('div', { className: 'group-name' }, group.name),
        !hasModels && groupDesc ? el('div', { className: 'group-desc' }, groupDesc) : null
      )
    );

    for (const bucket of group.buckets || []) {
      groupEl.appendChild(renderBucketRow(bucket, ctx));
    }

    if (hasModels) {
      groupEl.appendChild(
        el('div', { className: 'group-models-footer' },
          renderModelTags(group.models, providerCatalog, ctx)
        )
      );
    }

    return groupEl;
  }

  /**
   * Renders collapsible inline list of removed models for a provider.
   * @param {Record<string, object>} providerCatalog
   * @param {object} ctx
   * @returns {HTMLElement|null}
   */
  function renderRemovedInline(providerCatalog, ctx) {
    const { el, formatShortDate, formatFullDateTime } = ctx;
    const { t } = resolveI18n(ctx);
    const removedEntries = Object.values(providerCatalog || {})
      .filter((e) => e && e.status === 'removed')
      .sort((a, b) => (Date.parse(b.removedAt) || 0) - (Date.parse(a.removedAt) || 0));

    if (removedEntries.length === 0) return null;

    return el('details', { className: 'removed-inline' },
      el('summary', {}, t('inlineRemovedSummary', { count: removedEntries.length })),
      el('div', { className: 'removed-inline-list' },
        ...removedEntries.map((entry) =>
          el('div', {
            className: 'removed-inline-item',
            title: t('inlineRemovedTooltip', {
              first: formatFullDateTime(entry.firstSeenAt),
              last: formatFullDateTime(entry.lastSeenAt),
              removed: formatFullDateTime(entry.removedAt)
            })
          },
          el('strong', {}, entry.name),
          el('span', {}, t('inlineRemovedRow', {
            first: formatShortDate(entry.firstSeenAt),
            last: formatShortDate(entry.lastSeenAt),
            removed: formatShortDate(entry.removedAt)
          })))
        )
      )
    );
  }

  /**
   * Renders provider card footer metadata and external link.
   * @param {object} provider
   * @param {object} ctx
   * @returns {HTMLElement|null}
   */
  function renderCardFooter(provider, ctx) {
    const { el, formatResetClock, providerWebLinks } = ctx;
    const { t } = resolveI18n(ctx);
    const footerNodes = [];

    if (provider.id === 'codex' && provider.meta?.credits?.hasCredits) {
      const bal = provider.meta.credits.unlimited ? t('creditsUnlimited') : `$${provider.meta.credits.balance}`;
      footerNodes.push(el('span', {}, t('creditsLabel', { val: bal })));
    }
    if (provider.id === 'claude' && provider.meta?.capturedAt) {
      footerNodes.push(el('span', {}, t('capturedLabel', { clock: formatResetClock(provider.meta.capturedAt) })));
    }
    const webLink = providerWebLinks?.[provider.id];
    if (webLink) {
      footerNodes.push(el('a', {
        href: webLink.href,
        target: '_blank',
        rel: 'noopener noreferrer',
        className: 'card-link'
      }, webLink.label));
    }

    if (footerNodes.length === 0) return null;
    return el('div', { className: 'card-footer' }, ...footerNodes);
  }

  /**
   * Renders all provider cards into the grid container.
   * @param {HTMLElement} container
   * @param {object[]} providers
   * @param {object|null|undefined} modelsCatalog
   * @param {object} ctx
   */
  function renderProviders(container, providers, modelsCatalog, ctx) {
    const { el, renderStatusBadge } = ctx;
    const i18n = resolveI18n(ctx);
    container.replaceChildren();

    for (const p of providers || []) {
      const providerCatalog = modelsCatalog?.providers?.[p.id] || {};
      const card = el('article', { className: 'card' });

      card.appendChild(
        el('div', { className: 'card-header' },
          el('div', {},
            el('h2', { className: 'card-title' }, p.name),
            el('p', { className: 'card-sub' }, p.subtitle || p.source)
          ),
          renderStatusBadge(p)
        )
      );

      if (p.statusMessage) {
        const bannerClass = p.status === 'error'
          ? 'banner banner-crit'
          : p.status === 'stale'
            ? 'banner banner-warn'
            : 'banner banner-muted';
        card.appendChild(el('div', { className: bannerClass }, i18n.localizeStatusMessage(p.statusMessage)));
      }

      for (const group of p.groups || []) {
        card.appendChild(renderGroupBlock(group, providerCatalog, ctx));
      }

      if ((!p.groups || p.groups.length === 0) && Array.isArray(p.meta?.availableModels) && p.meta.availableModels.length > 0) {
        card.appendChild(
          el('div', { className: 'group-block' },
            el('div', { className: 'group-header' },
              el('div', { className: 'group-name' }, i18n.t('availableModelsHeading')),
              renderModelTags(p.meta.availableModels, providerCatalog, ctx)
            )
          )
        );
      }

      const removedInline = renderRemovedInline(providerCatalog, ctx);
      if (removedInline) {
        card.appendChild(removedInline);
      }

      const footer = renderCardFooter(p, ctx);
      if (footer) {
        card.appendChild(footer);
      }

      container.appendChild(card);
    }
  }

  const PLAN_TIER_RULES = [
    { pattern: /\b(ultra|max)\b/, className: 'pill-plan-max' },
    { pattern: /\b(enterprise|business|team)\b/, className: 'pill-plan-org' },
    { pattern: /\bpro\b/, className: 'pill-plan-pro' },
    { pattern: /\b(plus|edu)\b/, className: 'pill-plan-plus' },
    { pattern: /\b(free|starter|hobby|basic)\b/, className: 'pill-plan-free' }
  ];

  /**
   * Maps a subscription plan tier label to a pill modifier CSS class.
   * @param {string|null|undefined} planTier
   * @returns {string}
   */
  function getPlanBadgeClass(planTier) {
    const normalized = String(planTier || '').trim().toLowerCase();
    if (!normalized) return 'pill-ok';
    const match = PLAN_TIER_RULES.find((rule) => rule.pattern.test(normalized));
    return match ? match.className : 'pill-muted';
  }

  /**
   * Recalculates and updates all pace marker positions under the given DOM root.
   * @param {Document|Element} [root=document]
   */
  function updatePaceMarkers(root = typeof document !== 'undefined' ? document : null) {
    if (!root || typeof root.querySelectorAll !== 'function') return;
    const markers = root.querySelectorAll('[data-pace-reset-at][data-pace-window-mins]');
    for (const node of markers) {
      const pct = computeTimeElapsedPercent(
        node.getAttribute('data-pace-reset-at'),
        node.getAttribute('data-pace-window-mins')
      );
      if (pct === null || pct <= 0 || pct >= 100) {
        node.style.display = 'none';
      } else {
        node.style.display = '';
        node.style.left = `${pct}%`;
      }
    }
  }

  const target = typeof window !== 'undefined' ? window : globalThis;
  target.AiUsageCards = {
    computeTimeRemainingPercent,
    computeTimeElapsedPercent,
    getPlanBadgeClass,
    renderProviders,
    updatePaceMarkers
  };
})();
