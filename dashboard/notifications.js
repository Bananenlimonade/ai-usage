(() => {
  'use strict';

  const root = typeof window !== 'undefined' ? window : globalThis;

  const NOTIFICATIONS_STORAGE_KEY = 'ai-usage-notifications';
  const RESET_NOTIFY_MIN_PREV_USED = 50;
  const RESET_NOTIFY_MAX_NEXT_USED = 15;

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
   * Resolves a bucket's used percentage in [0, 100] rounded to 1 decimal.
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
   * Loads opt-in reset notification preference from Web Storage (default: false).
   * @param {Storage|null} [storage]
   * @returns {boolean}
   */
  function loadNotificationsEnabled(storage) {
    try {
      const store = resolveStorage(storage);
      if (!store) return false;
      const val = String(store.getItem(NOTIFICATIONS_STORAGE_KEY) || '').trim().toLowerCase();
      return val === 'on' || val === 'true' || val === '1';
    } catch {
      return false;
    }
  }

  /**
   * Persists reset notification preference (`'on'` or `'off'`) to Web Storage.
   * @param {boolean} enabled
   * @param {Storage|null} [storage]
   */
  function saveNotificationsEnabled(enabled, storage) {
    try {
      const store = resolveStorage(storage);
      if (!store) return;
      store.setItem(NOTIFICATIONS_STORAGE_KEY, enabled ? 'on' : 'off');
    } catch { /* ignore */ }
  }

  /**
   * Extracts a lookup map of normalized bucket states keyed by `bucket.id`.
   * @param {object|null|undefined} snapshot
   * @returns {Map<string, object>}
   */
  function extractBucketStateMap(snapshot) {
    const map = new Map();
    for (const p of snapshot?.providers || []) {
      for (const g of p?.groups || []) {
        for (const b of g?.buckets || []) {
          if (!b?.id) continue;
          map.set(b.id, {
            bucketId: b.id,
            providerId: p.id,
            providerName: p.name || p.id,
            label: b.label || '',
            usedPercent: resolveUsedPercent(b),
            resetsAt: b.resetsAt || null,
            isExpired: Boolean(b.isExpired)
          });
        }
      }
    }
    return map;
  }

  /**
   * Detects buckets that transitioned from high consumption to freshly reset between snapshots.
   * @param {object|null|undefined} prevSnapshot
   * @param {object|null|undefined} nextSnapshot
   * @param {Set<string>} [notifiedKeys]
   * @returns {Array<object>}
   */
  function detectResetEvents(prevSnapshot, nextSnapshot, notifiedKeys = new Set()) {
    if (!prevSnapshot || !nextSnapshot) return [];
    const prevMap = extractBucketStateMap(prevSnapshot);
    const nextMap = extractBucketStateMap(nextSnapshot);
    const events = [];

    for (const [bucketId, next] of nextMap.entries()) {
      const prev = prevMap.get(bucketId);
      if (!prev) continue;
      if (
        prev.usedPercent >= RESET_NOTIFY_MIN_PREV_USED &&
        next.usedPercent <= RESET_NOTIFY_MAX_NEXT_USED &&
        next.usedPercent < prev.usedPercent
      ) {
        const key = `${bucketId}|${prev.resetsAt || 'snapshot'}`;
        if (notifiedKeys.has(key)) continue;
        notifiedKeys.add(key);
        events.push({
          type: 'reset',
          key,
          providerId: next.providerId,
          providerName: next.providerName,
          bucketId,
          label: next.label || prev.label,
          prevUsed: prev.usedPercent,
          nextUsed: next.usedPercent
        });
      }
    }

    return events;
  }

  /**
   * Detects high-consumption buckets whose reset timestamp has just been reached while dashboard is open.
   * @param {object|null|undefined} snapshot
   * @param {number} [nowMs=Date.now()]
   * @param {Set<string>} [notifiedKeys]
   * @param {number} [baselineMs=0]
   * @returns {Array<object>}
   */
  function detectTimerReachedEvents(snapshot, nowMs = Date.now(), notifiedKeys = new Set(), baselineMs = 0) {
    if (!snapshot) return [];
    const stateMap = extractBucketStateMap(snapshot);
    const events = [];

    for (const b of stateMap.values()) {
      if (b.isExpired || b.usedPercent < RESET_NOTIFY_MIN_PREV_USED || !b.resetsAt) {
        continue;
      }
      const targetMs = Date.parse(b.resetsAt);
      if (!Number.isFinite(targetMs)) continue;
      if (targetMs <= nowMs && targetMs > baselineMs) {
        const key = `${b.bucketId}|${b.resetsAt}`;
        if (notifiedKeys.has(key)) continue;
        notifiedKeys.add(key);
        events.push({
          type: 'timer_reset',
          key,
          providerId: b.providerId,
          providerName: b.providerName,
          bucketId: b.bucketId,
          label: b.label,
          prevUsed: b.usedPercent,
          nextUsed: 0
        });
      }
    }

    return events;
  }

  /**
   * Returns true when a newly polled snapshot differs from the currently rendered one.
   * @param {object|null|undefined} prevSnapshot
   * @param {object|null|undefined} nextSnapshot
   * @returns {boolean}
   */
  function hasSnapshotChanged(prevSnapshot, nextSnapshot) {
    if (!prevSnapshot || !nextSnapshot) return true;
    if (prevSnapshot.generatedAt !== nextSnapshot.generatedAt) return true;
    const prevOrder = JSON.stringify(prevSnapshot.config?.providerOrder || []);
    const nextOrder = JSON.stringify(nextSnapshot.config?.providerOrder || []);
    if (prevOrder !== nextOrder) return true;
    const prevIds = (prevSnapshot.providers || []).map((p) => p?.id || '').join(',');
    const nextIds = (nextSnapshot.providers || []).map((p) => p?.id || '').join(',');
    return prevIds !== nextIds;
  }

  root.AiUsageNotifications = {
    NOTIFICATIONS_STORAGE_KEY,
    RESET_NOTIFY_MIN_PREV_USED,
    RESET_NOTIFY_MAX_NEXT_USED,
    loadNotificationsEnabled,
    saveNotificationsEnabled,
    extractBucketStateMap,
    detectResetEvents,
    detectTimerReachedEvents,
    hasSnapshotChanged
  };
})();
