/**
 * Clamps a numeric value to [min, max].
 * @param {number} value
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
export function clamp(value, min, max) {
  const num = Number(value);
  if (!Number.isFinite(num)) return min;
  return Math.min(max, Math.max(min, num));
}

/**
 * Rounds a number to 1 decimal place.
 * @param {number} value
 * @returns {number}
 */
export function round1(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 10) / 10;
}

/**
 * Creates a lowercase URL/ID-safe slug.
 * @param {string} text
 * @returns {string}
 */
export function slugify(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'default';
}

/**
 * Normalizes a Unix epoch (seconds or milliseconds) or ISO date string into an ISO-8601 string.
 * @param {number|string|null|undefined} value
 * @returns {string|null}
 */
export function toIsoFromEpoch(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (/^\d+(\.\d+)?$/.test(trimmed)) {
      return toIsoFromEpoch(Number(trimmed));
    }
    const parsedMs = Date.parse(trimmed);
    return Number.isFinite(parsedMs) ? new Date(parsedMs).toISOString() : null;
  }
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    const ms = value < 1e12 ? value * 1000 : value;
    const date = new Date(ms);
    return Number.isFinite(date.getTime()) ? date.toISOString() : null;
  }
  return null;
}

/**
 * Classifies a rate-limit duration into a canonical window category.
 * @param {number|null|undefined} windowMinutes
 * @param {string|null|undefined} fallbackWindow
 * @returns {'5h'|'weekly'|'monthly'|'custom'}
 */
export function classifyWindow(windowMinutes, fallbackWindow = null) {
  if (typeof fallbackWindow === 'string') {
    const norm = fallbackWindow.trim().toLowerCase();
    if (norm === '5h' || norm === 'five_hour') return '5h';
    if (norm === 'weekly' || norm === 'seven_day' || norm === '7d') return 'weekly';
    if (norm === 'monthly' || norm === '30d') return 'monthly';
  }
  const mins = Number(windowMinutes);
  if (Number.isFinite(mins) && mins > 0) {
    if (mins >= 270 && mins <= 330) return '5h';
    if (mins >= 9000 && mins <= 11520) return 'weekly';
    if (mins >= 40000 && mins <= 45000) return 'monthly';
  }
  return 'custom';
}

const WINDOW_LABELS = {
  '5h': '5-Stunden-Limit',
  weekly: 'Wochen-Limit (7 Tage)',
  monthly: 'Monats-Limit (30 Tage)'
};

/**
 * Formats a human-readable German label for a quota window.
 * @param {number|null|undefined} windowMinutes
 * @param {string|null|undefined} fallbackWindow
 * @returns {string}
 */
export function formatWindowLabel(windowMinutes, fallbackWindow = null) {
  const kind = classifyWindow(windowMinutes, fallbackWindow);
  if (WINDOW_LABELS[kind]) {
    return WINDOW_LABELS[kind];
  }
  const mins = Number(windowMinutes);
  if (Number.isFinite(mins) && mins > 0) {
    if (mins % 1440 === 0) {
      const days = mins / 1440;
      return `${days}-Tage-Limit`;
    }
    if (mins % 60 === 0) {
      const hours = mins / 60;
      return `${hours}-Stunden-Limit`;
    }
    return `${mins}-Minuten-Limit`;
  }
  return 'Nutzungslimit';
}

/**
 * Builds a normalized quota bucket object.
 * @param {object} input
 * @returns {object}
 */
export function createBucket({
  id,
  label,
  window = 'custom',
  windowMinutes = null,
  remainingPercent = 0,
  usedPercent = null,
  resetsAt = null,
  description = null,
  isExpired = false,
  isEstimated = false
}) {
  const normalizedRemaining = clamp(round1(remainingPercent), 0, 100);
  const normalizedUsed = usedPercent !== null && usedPercent !== undefined
    ? clamp(round1(usedPercent), 0, 100)
    : round1(100 - normalizedRemaining);

  return {
    id,
    label,
    window,
    windowMinutes: Number.isFinite(Number(windowMinutes)) ? Number(windowMinutes) : null,
    remainingPercent: normalizedRemaining,
    usedPercent: normalizedUsed,
    resetsAt: resetsAt ? toIsoFromEpoch(resetsAt) : null,
    description: description || null,
    isExpired: Boolean(isExpired),
    isEstimated: Boolean(isEstimated)
  };
}

/**
 * Builds a normalized provider status payload.
 * @param {object} input
 * @returns {object}
 */
export function createProviderResult({
  id,
  name,
  subtitle = '',
  status = 'ok',
  statusMessage = null,
  source = '',
  fetchedAt = new Date().toISOString(),
  planTier = null,
  groups = [],
  meta = {}
}) {
  return {
    id,
    name,
    subtitle,
    status,
    statusMessage: statusMessage || null,
    source,
    fetchedAt,
    planTier: planTier || null,
    groups,
    meta
  };
}
