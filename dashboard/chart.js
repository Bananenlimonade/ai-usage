(() => {
  'use strict';

  const root = typeof window !== 'undefined' ? window : globalThis;

  const SERIES_COLORS = ['#38bdf8', '#22c55e', '#f59e0b', '#a855f7', '#ec4899', '#14b8a6', '#f97316'];
  const HIDDEN_SERIES_STORAGE_KEY = 'ai-usage-hidden-series';
  const ACTIVE_RANGE_STORAGE_KEY = 'ai-usage-history-range';
  const RANGE_SECONDS = {
    '24h': 86400,
    '7d': 7 * 86400,
    '30d': 30 * 86400
  };
  const W = 880;
  const H = 250;
  const pad = { top: 16, right: 20, bottom: 30, left: 42 };
  const Y_TICKS = [0, 25, 50, 75, 100];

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
   * Loads persisted hidden series IDs from Web Storage.
   * @param {Storage|null} [storage]
   * @returns {Set<string>}
   */
  function loadHiddenSeries(storage) {
    try {
      const store = resolveStorage(storage);
      if (!store) return new Set();
      const raw = store.getItem(HIDDEN_SERIES_STORAGE_KEY);
      if (!raw) return new Set();
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return new Set();
      return new Set(parsed.filter((v) => typeof v === 'string' && v.trim().length > 0));
    } catch {
      return new Set();
    }
  }

  /**
   * Persists hidden series IDs to Web Storage.
   * @param {Set<string>|string[]|null|undefined} hiddenSet
   * @param {Storage|null} [storage]
   */
  function saveHiddenSeries(hiddenSet, storage) {
    try {
      const store = resolveStorage(storage);
      if (!store) return;
      const list = Array.from(new Set(hiddenSet || []))
        .filter((v) => typeof v === 'string' && v.trim().length > 0);
      store.setItem(HIDDEN_SERIES_STORAGE_KEY, JSON.stringify(list));
    } catch { /* ignore */ }
  }

  /**
   * Loads persisted history timeframe from Web Storage.
   * @param {Storage|null} [storage]
   * @returns {'24h'|'7d'|'30d'}
   */
  function loadActiveRange(storage) {
    try {
      const store = resolveStorage(storage);
      if (!store) return '24h';
      const val = store.getItem(ACTIVE_RANGE_STORAGE_KEY);
      return val && Object.prototype.hasOwnProperty.call(RANGE_SECONDS, val) ? val : '24h';
    } catch {
      return '24h';
    }
  }

  /**
   * Persists history timeframe to Web Storage.
   * @param {string} range
   * @param {Storage|null} [storage]
   */
  function saveActiveRange(range, storage) {
    try {
      const store = resolveStorage(storage);
      if (!store) return;
      if (typeof range === 'string' && Object.prototype.hasOwnProperty.call(RANGE_SECONDS, range)) {
        store.setItem(ACTIVE_RANGE_STORAGE_KEY, range);
      }
    } catch { /* ignore */ }
  }

  const CHART_FALLBACK_MESSAGES = {
    chartEmptyNoData: 'Noch keine Verlaufsdaten aufgezeichnet.',
    chartEmptyNoVisible: 'Keine sichtbaren Messpunkte in diesem Zeitraum.',
    chartAriaLabel: 'Quota-Verlaufsdiagramm',
    chartSinglePointNote: 'Erst 1 Messpunkt vorhanden – alle 5 Minuten kommt automatisch ein neuer Punkt hinzu.'
  };

  function resolveChartI18n(i18n) {
    if (i18n && typeof i18n.t === 'function') {
      return {
        locale: i18n.locale || 'de-DE',
        t: (key) => i18n.t(key),
        localizeBucketLabel: (label) => (
          typeof i18n.localizeBucketLabel === 'function' ? i18n.localizeBucketLabel(label) : String(label || '')
        )
      };
    }
    return {
      locale: 'de-DE',
      t: (key) => CHART_FALLBACK_MESSAGES[key] || key,
      localizeBucketLabel: (label) => String(label || '')
    };
  }

  /**
   * Formats a Unix epoch timestamp (seconds) for X-axis ticks.
   * @param {number} epochSec
   * @param {string} range
   * @param {string} [locale='de-DE']
   * @returns {string}
   */
  function formatAxisTime(epochSec, range, locale = 'de-DE') {
    const d = new Date(epochSec * 1000);
    if (range === '24h') {
      return d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
    }
    return d.toLocaleDateString(locale, { day: '2-digit', month: '2-digit' });
  }

  /**
   * Maps persisted history series into display metadata and raw points.
   * @param {object|null|undefined} history
   * @param {object|null|undefined} i18n
   * @returns {Array<object>}
   */
  function mapSeriesEntries(history, i18n) {
    const seriesMap = history?.series || {};
    return Object.entries(seriesMap).map(([id, s], idx) => {
      const bucketLabel = i18n?.localizeBucketLabel ? i18n.localizeBucketLabel(s.label) : s.label;
      return {
        id,
        color: SERIES_COLORS[idx % SERIES_COLORS.length],
        label: `${s.providerName} · ${s.groupName && s.groupName !== `${s.providerName} Limits` ? `${s.groupName} · ` : ''}${bucketLabel}`,
        shortLabel: `${s.providerName} (${bucketLabel})`,
        points: Array.isArray(s.points) ? s.points : []
      };
    });
  }

  /**
   * Renders clickable legend chips for toggling series visibility.
   */
  function renderLegend(legendEl, entries, hidden, onToggleSeries, el) {
    for (const s of entries) {
      const isHidden = hidden.has(s.id);
      const chip = el('button', {
        type: 'button',
        className: `legend-chip ${isHidden ? 'is-hidden-series' : ''}`,
        'aria-pressed': String(!isHidden),
        onClick: () => {
          if (typeof onToggleSeries === 'function') {
            onToggleSeries(s.id);
          }
        }
      },
      el('span', { className: 'legend-swatch', style: `background: ${s.color}` }),
      el('span', {}, s.label));
      legendEl.appendChild(chip);
    }
  }

  /**
   * Renders horizontal gridlines, Y-axis labels, and 5 X-axis time ticks.
   */
  function renderAxesAndGrid(svg, { xMin, xMax, activeRange, xScale, yScale, svgEl, locale }) {
    for (const tick of Y_TICKS) {
      const y = yScale(tick);
      svg.appendChild(svgEl('line', {
        x1: pad.left,
        x2: W - pad.right,
        y1: y,
        y2: y,
        stroke: 'currentColor',
        'stroke-opacity': tick === 0 ? '0.2' : '0.09',
        'stroke-dasharray': tick === 0 ? null : '3 4'
      }));
      const txt = svgEl('text', {
        x: pad.left - 8,
        y: y + 4,
        'text-anchor': 'end',
        fill: 'currentColor',
        'fill-opacity': '0.55',
        'font-size': '11'
      });
      txt.textContent = `${tick}%`;
      svg.appendChild(txt);
    }

    for (let i = 0; i <= 4; i++) {
      const ts = xMin + ((xMax - xMin) * i) / 4;
      const x = xScale(ts);
      const txt = svgEl('text', {
        x,
        y: H - 8,
        'text-anchor': i === 0 ? 'start' : i === 4 ? 'end' : 'middle',
        fill: 'currentColor',
        'fill-opacity': '0.55',
        'font-size': '11'
      });
      txt.textContent = formatAxisTime(ts, activeRange, locale);
      svg.appendChild(txt);
    }
  }

  /**
   * Draws a single series polyline; flat-100% series use subtler dashed styling.
   */
  function appendSeriesPath(svg, series, isFlatFull, xScale, yScale, svgEl) {
    const coords = series.filtered.map(([ts, val]) => [xScale(ts), yScale(val)]);
    if (coords.length < 2) return;

    const linePath = coords
      .map(([x, y], idx) => `${idx === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`)
      .join(' ');

    const attrs = {
      d: linePath,
      fill: 'none',
      stroke: series.color,
      'stroke-width': isFlatFull ? '1.6' : '2.4',
      'stroke-opacity': isFlatFull ? '0.42' : '1',
      'stroke-linejoin': 'round',
      'stroke-linecap': 'round'
    };
    if (isFlatFull) {
      attrs['stroke-dasharray'] = '6 4';
    }
    svg.appendChild(svgEl('path', attrs));
  }

  /**
   * Attaches crosshair, hover dots, and floating tooltip mouse/touch handlers.
   */
  function attachHoverOverlay({
    svg,
    crosshair,
    hoverDotsGroup,
    tooltip,
    visible,
    xMin,
    xMax,
    plotW,
    plotH,
    xScale,
    yScale,
    el,
    svgEl,
    locale
  }) {
    const overlay = svgEl('rect', {
      x: pad.left,
      y: pad.top,
      width: plotW,
      height: plotH,
      fill: 'transparent',
      style: 'cursor: crosshair'
    });

    const handleMove = (clientX) => {
      const rect = svg.getBoundingClientRect();
      if (!rect.width) return;
      const svgX = ((clientX - rect.left) / rect.width) * W;
      const clampedX = Math.max(pad.left, Math.min(W - pad.right, svgX));
      const hoverTs = xMin + ((clampedX - pad.left) / plotW) * (xMax - xMin);

      let bestTs = null;
      let bestDist = Infinity;
      const matched = [];

      for (const s of visible) {
        let closest = s.filtered[0];
        let dist = Math.abs(closest[0] - hoverTs);
        for (const pt of s.filtered) {
          const d = Math.abs(pt[0] - hoverTs);
          if (d < dist) {
            dist = d;
            closest = pt;
          }
        }
        matched.push({ series: s, point: closest });
        if (dist < bestDist) {
          bestDist = dist;
          bestTs = closest[0];
        }
      }

      if (bestTs === null) return;
      const snapX = xScale(bestTs);
      crosshair.setAttribute('x1', snapX.toFixed(1));
      crosshair.setAttribute('x2', snapX.toFixed(1));
      crosshair.setAttribute('stroke-opacity', '0.4');

      hoverDotsGroup.replaceChildren(
        ...matched.map(({ series, point }) =>
          svgEl('circle', {
            class: 'chart-hover-dot',
            cx: xScale(point[0]).toFixed(1),
            cy: yScale(point[1]).toFixed(1),
            r: '4.2',
            fill: series.color
          })
        )
      );

      tooltip.replaceChildren(
        el('div', { className: 'tooltip-time' },
          new Date(bestTs * 1000).toLocaleString(locale, {
            day: '2-digit',
            month: '2-digit',
            hour: '2-digit',
            minute: '2-digit'
          })
        ),
        ...matched.map(({ series, point }) =>
          el('div', { className: 'tooltip-row' },
            el('span', { style: `color: ${series.color}` }, series.shortLabel),
            el('strong', {}, `${point[1]}%`)
          )
        )
      );

      tooltip.classList.remove('is-hidden');
      const pctX = (snapX / W) * 100;
      if (pctX > 65) {
        tooltip.style.left = 'auto';
        tooltip.style.right = `${Math.max(2, 100 - pctX + 2)}%`;
      } else {
        tooltip.style.right = 'auto';
        tooltip.style.left = `${Math.min(72, pctX + 2)}%`;
      }
      tooltip.style.top = '12px';
    };

    overlay.addEventListener('mousemove', (ev) => handleMove(ev.clientX));
    overlay.addEventListener('touchmove', (ev) => {
      if (ev.touches && ev.touches[0]) handleMove(ev.touches[0].clientX);
    }, { passive: true });
    overlay.addEventListener('mouseleave', () => {
      crosshair.setAttribute('stroke-opacity', '0');
      tooltip.classList.add('is-hidden');
      hoverDotsGroup.replaceChildren();
    });

    svg.appendChild(overlay);
  }

  /**
   * Renders the quota history legend and interactive SVG line chart.
   */
  function renderHistoryChart({
    legendEl,
    chartWrapEl,
    history,
    activeRange,
    hiddenSeries,
    onToggleSeries,
    el,
    svgEl,
    i18n
  }) {
    legendEl.replaceChildren();
    chartWrapEl.replaceChildren();

    const chartI18n = resolveChartI18n(i18n);
    const entries = mapSeriesEntries(history, chartI18n);
    if (entries.length === 0) {
      chartWrapEl.appendChild(
        el('div', { className: 'chart-empty' }, chartI18n.t('chartEmptyNoData'))
      );
      return;
    }

    const hidden = hiddenSeries || new Set();
    renderLegend(legendEl, entries, hidden, onToggleSeries, el);

    const nowSec = Math.floor(Date.now() / 1000);
    const windowSec = RANGE_SECONDS[activeRange] || RANGE_SECONDS['24h'];
    const minTsBound = nowSec - windowSec;

    const visible = entries
      .filter((s) => !hidden.has(s.id))
      .map((s) => ({
        ...s,
        filtered: s.points.filter((pt) => pt[0] >= minTsBound)
      }))
      .filter((s) => s.filtered.length > 0);

    if (visible.length === 0) {
      chartWrapEl.appendChild(
        el('div', { className: 'chart-empty' }, chartI18n.t('chartEmptyNoVisible'))
      );
      return;
    }

    let xMin = Infinity;
    let xMax = -Infinity;
    let maxPointCount = 0;
    for (const s of visible) {
      if (s.filtered.length > maxPointCount) {
        maxPointCount = s.filtered.length;
      }
      for (const pt of s.filtered) {
        if (pt[0] < xMin) xMin = pt[0];
        if (pt[0] > xMax) xMax = pt[0];
      }
    }

    if (xMax === xMin) {
      xMin -= 1800;
      xMax += 1800;
    }

    const plotW = W - pad.left - pad.right;
    const plotH = H - pad.top - pad.bottom;
    const xScale = (ts) => pad.left + ((ts - xMin) / (xMax - xMin)) * plotW;
    const yScale = (val) => pad.top + ((100 - val) / 100) * plotH;

    const svg = svgEl('svg', {
      viewBox: `0 0 ${W} ${H}`,
      class: 'chart-svg',
      role: 'img',
      'aria-label': chartI18n.t('chartAriaLabel')
    });

    renderAxesAndGrid(svg, { xMin, xMax, activeRange, xScale, yScale, svgEl, locale: chartI18n.locale });

    const flatFull = [];
    const activeSeries = [];
    for (const s of visible) {
      if (s.filtered.every((pt) => pt[1] === 100)) {
        flatFull.push(s);
      } else {
        activeSeries.push(s);
      }
    }

    // Draw flat-100% baselines behind fluctuating series to keep active lines legible.
    for (const s of flatFull) {
      appendSeriesPath(svg, s, true, xScale, yScale, svgEl);
    }
    for (const s of activeSeries) {
      appendSeriesPath(svg, s, false, xScale, yScale, svgEl);
    }

    const crosshair = svgEl('line', {
      x1: 0,
      x2: 0,
      y1: pad.top,
      y2: H - pad.bottom,
      stroke: 'currentColor',
      'stroke-opacity': '0',
      'stroke-dasharray': '3 3'
    });
    svg.appendChild(crosshair);

    const hoverDotsGroup = svgEl('g', { class: 'chart-hover-dots' });
    svg.appendChild(hoverDotsGroup);

    const tooltip = el('div', { className: 'chart-tooltip is-hidden' });
    attachHoverOverlay({
      svg,
      crosshair,
      hoverDotsGroup,
      tooltip,
      visible,
      xMin,
      xMax,
      plotW,
      plotH,
      xScale,
      yScale,
      el,
      svgEl,
      locale: chartI18n.locale
    });

    chartWrapEl.appendChild(svg);
    chartWrapEl.appendChild(tooltip);

    if (maxPointCount <= 1) {
      chartWrapEl.appendChild(
        el('p', { className: 'chart-note' }, chartI18n.t('chartSinglePointNote'))
      );
    }
  }

  root.AiUsageChart = {
    HIDDEN_SERIES_STORAGE_KEY,
    ACTIVE_RANGE_STORAGE_KEY,
    loadHiddenSeries,
    saveHiddenSeries,
    loadActiveRange,
    saveActiveRange,
    renderHistoryChart
  };
})();
