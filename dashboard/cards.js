(() => {
  const target = typeof window !== 'undefined' ? window : globalThis;
  const PROVIDER_ORDER_STORAGE_KEY = 'ai-usage-provider-order';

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
    availableModelsHeading: 'Verfügbare Modelle',
    cardDragHint: 'Ziehen zum Umsortieren'
  };

  function resolveStorage(storageArg) {
    try {
      const store = storageArg === undefined ? target.localStorage : storageArg;
      if (!store || typeof store.getItem !== 'function' || typeof store.setItem !== 'function') {
        return null;
      }
      return store;
    } catch {
      return null;
    }
  }

  /**
   * Loads persisted provider ID order from Web Storage.
   * @param {Storage|null} [storage]
   * @returns {string[]}
   */
  function loadProviderOrder(storage) {
    try {
      const store = resolveStorage(storage);
      if (!store) return [];
      const raw = store.getItem(PROVIDER_ORDER_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      const seen = new Set();
      const order = [];
      for (const item of parsed) {
        if (typeof item !== 'string') continue;
        const id = item.trim();
        if (id && !seen.has(id)) {
          seen.add(id);
          order.push(id);
        }
      }
      return order;
    } catch {
      return [];
    }
  }

  /**
   * Persists provider ID order to Web Storage.
   * @param {string[]|null|undefined} order
   * @param {Storage|null} [storage]
   */
  function saveProviderOrder(order, storage) {
    try {
      const store = resolveStorage(storage);
      if (!store) return;
      const seen = new Set();
      const list = [];
      for (const item of Array.isArray(order) ? order : []) {
        if (typeof item !== 'string') continue;
        const id = item.trim();
        if (id && !seen.has(id)) {
          seen.add(id);
          list.push(id);
        }
      }
      store.setItem(PROVIDER_ORDER_STORAGE_KEY, JSON.stringify(list));
    } catch { /* ignore */ }
  }

  /**
   * Returns a new array sorted by matching `.id` positions in `order`.
   * @template {{ id?: string }} T
   * @param {T[]} items
   * @param {string[]} order
   * @returns {T[]}
   */
  function sortByProviderOrder(items, order) {
    const list = Array.isArray(items) ? items : [];
    const rankOrder = Array.isArray(order) ? order : [];
    if (list.length <= 1 || rankOrder.length === 0) {
      return [...list];
    }
    const rank = new Map(rankOrder.map((id, idx) => [id, idx]));
    return list
      .map((item, idx) => ({ item, idx }))
      .sort((a, b) => {
        const ra = rank.has(a.item?.id) ? rank.get(a.item.id) : Number.MAX_SAFE_INTEGER;
        const rb = rank.has(b.item?.id) ? rank.get(b.item.id) : Number.MAX_SAFE_INTEGER;
        return ra !== rb ? ra - rb : a.idx - b.idx;
      })
      .map((entry) => entry.item);
  }

  /**
   * Moves `draggedId` to the position currently occupied by `targetId` and returns the new ID array.
   * @param {string[]} ids
   * @param {string} draggedId
   * @param {string} targetId
   * @returns {string[]}
   */
  function reorderProviderIds(ids, draggedId, targetId) {
    const next = Array.isArray(ids) ? [...ids] : [];
    if (!draggedId || !targetId || draggedId === targetId) return next;
    const fromIdx = next.indexOf(draggedId);
    const toIdx = next.indexOf(targetId);
    if (fromIdx === -1 || toIdx === -1) return next;
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    return next;
  }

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

    const providerList = Array.isArray(providers) ? providers : [];
    const isReorderable = providerList.length > 1 && typeof ctx.onReorderProviders === 'function';
    let draggedId = null;
    const renderedCards = [];

    const clearDragClasses = () => {
      for (const c of renderedCards) {
        c.classList?.remove('is-dragging');
        c.classList?.remove('is-drag-over');
      }
    };

    for (const p of providerList) {
      const providerCatalog = modelsCatalog?.providers?.[p.id] || {};
      const card = el('article', {
        className: `card${isReorderable ? ' card-draggable' : ''}`,
        'data-provider-id': p.id,
        draggable: isReorderable ? 'true' : null
      });
      renderedCards.push(card);

      const titleNode = isReorderable
        ? el('div', { className: 'card-title-row' },
            el('span', {
              className: 'card-drag-handle',
              'aria-hidden': 'true',
              title: i18n.t('cardDragHint')
            }, '⋮⋮'),
            el('h2', { className: 'card-title' }, p.name)
          )
        : el('h2', { className: 'card-title' }, p.name);

      card.appendChild(
        el('div', { className: 'card-header' },
          el('div', {},
            titleNode,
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

      if (isReorderable && typeof card.addEventListener === 'function') {
        card.addEventListener('dragstart', (ev) => {
          if (ev?.target?.closest?.('a, button, summary, input')) {
            ev.preventDefault?.();
            return;
          }
          draggedId = p.id;
          card.classList?.add('is-dragging');
          if (ev?.dataTransfer) {
            ev.dataTransfer.effectAllowed = 'move';
            ev.dataTransfer.setData?.('text/plain', p.id);
          }
        });

        card.addEventListener('dragover', (ev) => {
          if (!draggedId || draggedId === p.id) return;
          ev?.preventDefault?.();
          if (ev?.dataTransfer) {
            ev.dataTransfer.dropEffect = 'move';
          }
          for (const c of renderedCards) {
            if (c !== card) c.classList?.remove('is-drag-over');
          }
          card.classList?.add('is-drag-over');
        });

        card.addEventListener('dragleave', (ev) => {
          if (!ev?.relatedTarget || !card.contains?.(ev.relatedTarget)) {
            card.classList?.remove('is-drag-over');
          }
        });

        card.addEventListener('drop', (ev) => {
          ev?.preventDefault?.();
          const sourceId = draggedId || ev?.dataTransfer?.getData?.('text/plain') || '';
          draggedId = null;
          clearDragClasses();
          if (sourceId && sourceId !== p.id) {
            ctx.onReorderProviders(sourceId, p.id);
          }
        });

        card.addEventListener('dragend', () => {
          draggedId = null;
          clearDragClasses();
        });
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

  target.AiUsageCards = {
    PROVIDER_ORDER_STORAGE_KEY,
    loadProviderOrder,
    saveProviderOrder,
    sortByProviderOrder,
    reorderProviderIds,
    computeTimeRemainingPercent,
    computeTimeElapsedPercent,
    getPlanBadgeClass,
    renderProviders,
    updatePaceMarkers
  };
})();
