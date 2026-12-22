// Ballast Load Lab — browser demo.
// Imports the same simulator and controllers that the Node experiments use.

import {
  SCENARIOS, CONTROLLERS, getScenario, makeController, simulate,
} from '/src/ballast.js';

const COLOR = {
  ballast: '#55dcc7',
  baseline: '#b9a7ff',
  capacity: '#e9c27c',
  deadline: '#ff7d62',
  late: '#ff7d62',
  rejected: '#6f8c97',
  unfinished: '#3a5561',
  cleanBand: 'rgba(85, 220, 199, 0.07)',
  guardBand: 'rgba(233, 194, 124, 0.11)',
  grid: 'rgba(234, 243, 242, 0.11)',
  axis: '#87a5ad',
  text: '#eaf3f2',
  text2: '#c3d7d8',
  faint: '#6f8c97',
  track: 'rgba(234, 243, 242, 0.07)',
  fixed: '#7d9aa4',
  adaptive: '#b9a7ff',
};

const SVG_NS = 'http://www.w3.org/2000/svg';
const BASELINE_CHIPS = {
  aimd: 'loss backoff',
  vegas: 'latency ratio',
  gradient2: 'latency gradient',
};

const state = {
  scenarioId: 'dip',
  baselineId: 'vegas',
  seed: 11,
  results: null,
};

const byId = (id) => document.getElementById(id);
const pct = (value) => `${(value * 100).toFixed(1)}%`;
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

// ---------------------------------------------------------------------------
// SVG helpers
// ---------------------------------------------------------------------------

function svgNode(tag, attributes = {}, text = null) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (value !== null && value !== undefined) node.setAttribute(name, String(value));
  }
  if (text !== null) node.textContent = text;
  return node;
}

function renderLegend(container, items) {
  container.replaceChildren();
  for (const item of items) {
    const wrap = document.createElement('span');
    wrap.className = 'legend-item';
    const swatch = document.createElement('span');
    swatch.className = 'legend-swatch';
    if (item.band) {
      swatch.classList.add('band');
      swatch.style.background = item.color;
    } else if (item.dash) {
      swatch.classList.add('dashed');
      swatch.style.color = item.color;
    } else {
      swatch.style.background = item.color;
    }
    wrap.append(swatch, document.createTextNode(item.name));
    container.append(wrap);
  }
}

// Line or step chart with optional coloured horizontal bands and one marked line.
function renderTimeChart(container, {
  points, series, xMax = 60, yMax, yTicks, yLabel, hLine = null, bands = [], ariaLabel,
}) {
  container.replaceChildren();
  const width = 560;
  const height = 278;
  const margin = { top: 20, right: 16, bottom: 40, left: 48 };
  const plotWidth = width - margin.left - margin.right;
  const plotHeight = height - margin.top - margin.bottom;
  const xAt = (t) => margin.left + (clamp(t, 0, xMax) / xMax) * plotWidth;
  const yAt = (value) => margin.top + plotHeight - (clamp(value, 0, yMax) / yMax) * plotHeight;

  const svg = svgNode('svg', {
    viewBox: `0 0 ${width} ${height}`,
    role: 'img',
    'aria-label': ariaLabel,
  });

  // Coloured bands (clean and guard zones).
  for (const band of bands) {
    const top = yAt(band.to);
    const bottom = yAt(band.from);
    svg.append(svgNode('rect', {
      x: margin.left, y: top, width: plotWidth, height: Math.max(0, bottom - top), fill: band.fill,
    }));
  }

  // Horizontal grid and y labels.
  for (const tick of yTicks) {
    const y = yAt(tick);
    svg.append(svgNode('line', {
      x1: margin.left, x2: width - margin.right, y1: y, y2: y,
      stroke: tick === 0 ? 'rgba(234,243,242,0.3)' : COLOR.grid, 'stroke-width': 1,
    }));
    svg.append(svgNode('text', {
      x: margin.left - 8, y: y + 3.5, 'text-anchor': 'end',
      'font-family': 'ui-monospace, Menlo, Consolas, monospace', 'font-size': 11, fill: COLOR.axis,
    }, String(Math.round(tick))));
  }

  // X ticks every 10 seconds.
  for (const tick of [0, 10, 20, 30, 40, 50, 60]) {
    const x = xAt(tick);
    svg.append(svgNode('line', {
      x1: x, x2: x, y1: margin.top + plotHeight, y2: margin.top + plotHeight + 4,
      stroke: 'rgba(234,243,242,0.35)', 'stroke-width': 1,
    }));
    svg.append(svgNode('text', {
      x, y: margin.top + plotHeight + 19, 'text-anchor': 'middle',
      'font-family': 'ui-monospace, Menlo, Consolas, monospace', 'font-size': 11, fill: COLOR.axis,
    }, `${tick}s`));
  }

  svg.append(svgNode('text', {
    x: margin.left, y: 12,
    'font-family': 'ui-monospace, Menlo, Consolas, monospace', 'font-size': 10,
    fill: COLOR.axis, 'letter-spacing': '0.07em',
  }, yLabel.toUpperCase()));
  svg.append(svgNode('text', {
    x: margin.left + plotWidth / 2, y: height - 5, 'text-anchor': 'middle',
    'font-family': 'ui-monospace, Menlo, Consolas, monospace', 'font-size': 10,
    fill: COLOR.axis, 'letter-spacing': '0.07em',
  }, 'TIME (S)'));

  // Optional marked line (the deadline).
  if (hLine) {
    const y = yAt(hLine.value);
    svg.append(svgNode('line', {
      x1: margin.left, x2: width - margin.right, y1: y, y2: y,
      stroke: hLine.color, 'stroke-width': 1.6, 'stroke-dasharray': '6 4', opacity: 0.95,
    }));
    svg.append(svgNode('text', {
      x: width - margin.right - 2, y: Math.max(margin.top + 10, y - 6), 'text-anchor': 'end',
      'font-family': 'ui-monospace, Menlo, Consolas, monospace', 'font-size': 10.5, fill: hLine.color,
    }, hLine.label));
  }

  // Data lines.
  for (const item of series) {
    if (!item.values || item.values.length === 0) continue;
    let d = '';
    points.forEach((point, index) => {
      const x = xAt(point.tSec);
      const y = yAt(item.values[index] ?? 0);
      if (index === 0) {
        d += `M${x.toFixed(2)},${y.toFixed(2)}`;
      } else if (item.step) {
        d += ` H${x.toFixed(2)} V${y.toFixed(2)}`;
      } else {
        d += ` L${x.toFixed(2)},${y.toFixed(2)}`;
      }
    });
    svg.append(svgNode('path', {
      d, fill: 'none', stroke: item.color,
      'stroke-width': item.width ?? 2.4,
      'stroke-linejoin': 'round', 'stroke-linecap': 'round',
      'stroke-dasharray': item.dash ?? null,
      opacity: item.opacity ?? 1,
    }));
  }

  container.append(svg);
}

// Horizontal bar chart. Values are fractions in [0, 1].
function renderBarChart(container, {
  items, width = 660, labelWidth = 132, valueWidth = 64, rowHeight = 30, ariaLabel,
  labelFontSize = 12,
}) {
  container.replaceChildren();
  const top = 8;
  const bottom = 6;
  const height = top + items.length * rowHeight + bottom;
  const svg = svgNode('svg', {
    viewBox: `0 0 ${width} ${height}`,
    role: 'img',
    'aria-label': ariaLabel,
  });
  const x0 = labelWidth + 10;
  const plotWidth = width - x0 - valueWidth - 10;

  items.forEach((item, index) => {
    const cy = top + index * rowHeight + rowHeight / 2;
    svg.append(svgNode('text', {
      x: labelWidth, y: cy + 4, 'text-anchor': 'end',
      'font-family': 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif',
      'font-size': labelFontSize, 'font-weight': item.strong ? 700 : 500,
      fill: item.strong ? COLOR.text : COLOR.text2,
    }, item.label));
    svg.append(svgNode('rect', {
      x: x0, y: cy - 7, width: plotWidth, height: 14, rx: 4, fill: COLOR.track,
    }));
    const barWidth = Math.max(1.5, clamp(item.value, 0, 1) * plotWidth);
    const bar = svgNode('rect', {
      x: x0, y: cy - 7, width: barWidth.toFixed(2), height: 14, rx: 4,
      fill: item.color, opacity: item.opacity ?? 1,
    });
    bar.append(svgNode('title', {}, `${item.label} · ${pct(item.value)}`));
    svg.append(bar);
    svg.append(svgNode('text', {
      x: x0 + plotWidth + 9, y: cy + 4,
      'font-family': 'ui-monospace, Menlo, Consolas, monospace',
      'font-size': 11.5, 'font-weight': item.strong ? 700 : 400,
      fill: item.strong ? COLOR.text : COLOR.text2,
    }, pct(item.value)));
  });

  container.append(svg);
}

// ---------------------------------------------------------------------------
// Lab: controls and scores
// ---------------------------------------------------------------------------

function buildScenarioTabs() {
  const host = byId('scenario-tabs');
  host.replaceChildren();
  for (const scenario of SCENARIOS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'scenario-tab';
    button.dataset.scenario = scenario.id;
    button.setAttribute('aria-pressed', String(scenario.id === state.scenarioId));
    const name = document.createElement('span');
    name.className = 'tab-name';
    name.textContent = scenario.name;
    const short = document.createElement('span');
    short.className = 'tab-short';
    short.textContent = scenario.short;
    button.append(name, short);
    button.addEventListener('click', () => {
      state.scenarioId = scenario.id;
      syncScenarioUI();
      runLab();
    });
    host.append(button);
  }
}

function buildBaselineSelect() {
  const select = byId('baseline');
  select.replaceChildren();
  for (const controller of CONTROLLERS.filter((item) => item.group !== 'ballast')) {
    const option = document.createElement('option');
    option.value = controller.id;
    option.textContent = controller.label;
    select.append(option);
  }
  select.value = state.baselineId;
}

function scenarioMetaEntries(scenario) {
  return [
    ['Deadline', `${scenario.deadlineMs} ms`],
    ['Capacity', scenario.summary.capacity],
    ['Arrivals', scenario.summary.arrival],
    ['Service', scenario.summary.service],
  ];
}

function syncScenarioUI() {
  const scenario = getScenario(state.scenarioId);
  for (const button of byId('scenario-tabs').children) {
    button.setAttribute('aria-pressed', String(button.dataset.scenario === state.scenarioId));
  }
  byId('lab-run-title').textContent = scenario.name;
  byId('lab-desc').textContent = scenario.description;
  const meta = byId('lab-meta');
  meta.replaceChildren();
  for (const [label, value] of scenarioMetaEntries(scenario)) {
    const cell = document.createElement('div');
    const key = document.createElement('span');
    key.textContent = label;
    const strong = document.createElement('strong');
    strong.textContent = value;
    cell.append(key, strong);
    meta.append(cell);
  }
}

function renderScore(prefix, result, { name, chip }) {
  if (prefix === 'base') {
    byId('base-name').textContent = name.toUpperCase();
    byId('base-chip').textContent = chip;
  }
  byId(`${prefix}-on-time`).textContent = pct(result.successRate);
  byId(`${prefix}-sub`).textContent = `${result.goodput.toFixed(1)} goodput/s · p95 ${Math.round(result.p95LatencyMs)} ms · mean limit ${result.meanLimit.toFixed(1)}`;
  byId(`${prefix}-bar`).style.width = `${clamp(result.successRate, 0, 1) * 100}%`;
  byId(`${prefix}-late`).textContent = `late ${pct(result.lateRate)}`;
  byId(`${prefix}-rej`).textContent = `rejected ${pct(result.rejectRate)}`;
}

function renderOutcomeChart(ballast, baseline, baselineLabel) {
  const container = byId('chart-outcome');
  container.replaceChildren();
  renderLegend(byId('legend-outcome'), [
    { name: 'On time', color: COLOR.ballast },
    { name: 'Late', color: COLOR.late },
    { name: 'Rejected', color: COLOR.rejected },
    { name: 'Unfinished', color: COLOR.unfinished },
  ]);

  const rows = [
    { label: 'Ballast', result: ballast },
    { label: baselineLabel, result: baseline },
  ];
  const width = 880;
  const left = 130;
  const right = 26;
  const top = 8;
  const rowGap = 16;
  const barHeight = 30;
  const height = top * 2 + rows.length * barHeight + (rows.length - 1) * rowGap + 26;
  const plotWidth = width - left - right;
  const svg = svgNode('svg', {
    viewBox: `0 0 ${width} ${height}`,
    role: 'img',
    'aria-label': `Outcome mix: Ballast ${pct(ballast.successRate)} on time, ${pct(ballast.lateRate)} late, ${pct(ballast.rejectRate)} rejected; ${baselineLabel} ${pct(baseline.successRate)} on time, ${pct(baseline.lateRate)} late, ${pct(baseline.rejectRate)} rejected.`,
  });

  rows.forEach((row, index) => {
    const y = top + index * (barHeight + rowGap);
    const r = row.result;
    const segments = [
      { key: 'onTime', value: r.successRate, color: COLOR.ballast },
      { key: 'late', value: r.lateRate, color: COLOR.late },
      { key: 'rejected', value: r.rejectRate, color: COLOR.rejected },
      { key: 'unfinished', value: Math.max(0, 1 - r.successRate - r.lateRate - r.rejectRate), color: COLOR.unfinished },
    ];
    svg.append(svgNode('text', {
      x: left - 12, y: y + barHeight / 2 + 4, 'text-anchor': 'end',
      'font-family': 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif',
      'font-size': 13, 'font-weight': 600, fill: COLOR.text,
    }, row.label));

    let cursor = left;
    for (const segment of segments) {
      const segWidth = clamp(segment.value, 0, 1) * plotWidth;
      if (segWidth <= 0.2) continue;
      const rect = svgNode('rect', {
        x: cursor.toFixed(2), y, width: segWidth.toFixed(2), height: barHeight,
        fill: segment.color,
      });
      rect.append(svgNode('title', {}, `${row.label} · ${segment.key} ${pct(segment.value)}`));
      svg.append(rect);
      if (segWidth > 46) {
        svg.append(svgNode('text', {
          x: (cursor + segWidth / 2).toFixed(2), y: y + barHeight / 2 + 4, 'text-anchor': 'middle',
          'font-family': 'ui-monospace, Menlo, Consolas, monospace', 'font-size': 11,
          'font-weight': 700, fill: segment.key === 'late' || segment.key === 'rejected' ? '#06161f' : '#04202a',
        }, `${(segment.value * 100).toFixed(1)}%`));
      }
      cursor += segWidth;
    }
  });

  // Percentage ticks under the last bar.
  const ticksY = top + rows.length * (barHeight + rowGap) - rowGap + 18;
  for (const tick of [0, 25, 50, 75, 100]) {
    const x = left + (tick / 100) * plotWidth;
    svg.append(svgNode('text', {
      x, y: ticksY, 'text-anchor': tick === 0 ? 'start' : tick === 100 ? 'end' : 'middle',
      'font-family': 'ui-monospace, Menlo, Consolas, monospace', 'font-size': 10, fill: COLOR.axis,
    }, `${tick}%`));
  }
  container.append(svg);
}

function runLab() {
  const scenario = getScenario(state.scenarioId);
  const baselineEntry = CONTROLLERS.find((item) => item.id === state.baselineId)
    || CONTROLLERS.find((item) => item.id === 'vegas');
  const baselineLabel = baselineEntry.label;
  const ballastController = makeController('ballast');
  const baselineController = makeController(baselineEntry.id);

  const started = performance.now();
  const ballast = simulate(ballastController, scenario, state.seed, { series: true });
  const baseline = simulate(baselineController, scenario, state.seed, { series: true });
  const elapsed = performance.now() - started;

  renderScore('ballast', ballast, { name: 'Ballast', chip: 'deadline zones' });
  renderScore('base', baseline, {
    name: baselineLabel,
    chip: BASELINE_CHIPS[baselineEntry.group] || (baselineEntry.group === 'fixed' ? 'fixed limit' : 'baseline'),
  });

  // Limits over time.
  const limits = [
    ...ballast.series.map((point) => point.limit),
    ...baseline.series.map((point) => point.limit),
  ];
  const limitMax = Math.max(
    scenario.chartMaxLimit ?? 32,
    Math.ceil(Math.max(...limits) / 8) * 8,
  );
  const limitTicks = Array.from({ length: 5 }, (_, index) => (limitMax / 4) * index);
  renderTimeChart(byId('chart-limits'), {
    points: ballast.series,
    series: [
      { values: ballast.series.map((p) => p.limit), color: COLOR.ballast, step: true, width: 2.8 },
      { values: baseline.series.map((p) => p.limit), color: COLOR.baseline, step: true, width: 2.2 },
      { values: ballast.series.map((p) => p.workers), color: COLOR.capacity, step: true, width: 1.8, dash: '5 4' },
    ],
    yMax: limitMax,
    yTicks: limitTicks,
    yLabel: 'concurrency limit',
    ariaLabel: `Line chart of concurrency limits for Ballast and ${baselineLabel}, with server worker count, over 60 seconds.`,
  });
  renderLegend(byId('legend-limits'), [
    { name: 'Ballast limit', color: COLOR.ballast },
    { name: `${baselineLabel} limit`, color: COLOR.baseline },
    { name: 'Server workers', color: COLOR.capacity, dash: true },
  ]);

  // p90 latency vs deadline.
  const deadline = scenario.deadlineMs;
  const soft = deadline * 0.8;
  const maxLatency = Math.max(
    deadline,
    ...ballast.series.map((point) => point.p90Latency),
    ...baseline.series.map((point) => point.p90Latency),
  );
  const latencyMax = Math.max(160, Math.ceil((maxLatency * 1.08) / 40) * 40);
  const latencyTicks = Array.from({ length: 5 }, (_, index) => (latencyMax / 4) * index);
  renderTimeChart(byId('chart-latency'), {
    points: ballast.series,
    series: [
      { values: ballast.series.map((p) => p.p90Latency), color: COLOR.ballast, width: 2.6 },
      { values: baseline.series.map((p) => p.p90Latency), color: COLOR.baseline, width: 2.1 },
    ],
    yMax: latencyMax,
    yTicks: latencyTicks,
    yLabel: 'p90 latency (ms)',
    bands: [
      { from: 0, to: soft, fill: COLOR.cleanBand },
      { from: soft, to: deadline, fill: COLOR.guardBand },
    ],
    hLine: { value: deadline, label: `deadline ${deadline} ms`, color: COLOR.deadline },
    ariaLabel: `Line chart of 90th percentile latency per 500 ms bucket for Ballast and ${baselineLabel}. The deadline line is ${deadline} ms and the guard band starts at ${Math.round(soft)} ms.`,
  });
  renderLegend(byId('legend-latency'), [
    { name: 'Ballast p90', color: COLOR.ballast },
    { name: `${baselineLabel} p90`, color: COLOR.baseline },
    { name: 'Deadline', color: COLOR.deadline, dash: true },
    { name: 'Clean ≤ 0.8D', color: COLOR.cleanBand, band: true },
    { name: 'Guard ≤ D', color: COLOR.guardBand, band: true },
  ]);

  renderOutcomeChart(ballast, baseline, baselineLabel);

  byId('lab-status').textContent = `Simulated ${(scenario.durationMs / 1000).toFixed(0)} s × 2 controllers in ${elapsed.toFixed(1)} ms · seed ${state.seed} · ${scenario.deadlineMs} ms deadline · 1 ms ticks`;
}

// ---------------------------------------------------------------------------
// Static results from results/results.json
// ---------------------------------------------------------------------------

function renderHeroStats(data) {
  const noisy = data.results.noisy;
  const dip = data.results.dip;
  byId('hero-num-1').textContent = pct(data.averages.ballast);
  byId('hero-note-1').textContent = `Vegas ${pct(data.averages.vegas)} · AIMD ${pct(data.averages.aimd)}`;
  byId('hero-num-2').textContent = pct(noisy.ballast.successRate);
  byId('hero-note-2').textContent = `AIMD collapses to ${pct(noisy.aimd.successRate)}`;
  byId('hero-num-3').textContent = pct(dip.ballast.successRate);
  byId('hero-note-3').textContent = `best fixed limit ${pct(data.bestFixed.dip.successRate)}`;
}

function renderMeanChart(data) {
  const groupColor = { ballast: COLOR.ballast, adaptive: COLOR.adaptive, fixed: COLOR.fixed };
  const items = [...data.controllers]
    .sort((a, b) => data.averages[b.id] - data.averages[a.id])
    .map((controller) => ({
      label: controller.label,
      value: data.averages[controller.id],
      color: groupColor[controller.group] || COLOR.fixed,
      strong: controller.id === 'ballast',
      opacity: controller.id === 'ballast' ? 1 : 0.88,
    }));
  renderBarChart(byId('chart-mean'), {
    items,
    width: 660,
    labelWidth: 100,
    valueWidth: 62,
    rowHeight: 28,
    labelFontSize: 12,
    ariaLabel: 'Horizontal bar chart of mean on-time rate across six workloads for twelve controllers, sorted high to low. Ballast has the highest rate.',
  });
}

function renderHeatmap(data) {
  const host = byId('chart-heatmap');
  host.replaceChildren();
  const columns = [
    { id: 'ballast', label: 'Ballast', value: (scenario) => data.results[scenario.id].ballast.successRate, strong: true },
    { id: 'vegas', label: 'Vegas', value: (scenario) => data.results[scenario.id].vegas.successRate },
    { id: 'aimd', label: 'AIMD', value: (scenario) => data.results[scenario.id].aimd.successRate },
    { id: 'gradient2', label: 'Gradient2', value: (scenario) => data.results[scenario.id].gradient2.successRate },
    {
      id: 'best-fixed',
      label: 'Best fixed *',
      value: (scenario) => data.bestFixed[scenario.id].successRate,
      title: (scenario) => `Best fixed limit in hindsight: ${data.bestFixed[scenario.id].id}`,
    },
  ];

  const table = document.createElement('table');
  table.className = 'heatmap';
  table.setAttribute('aria-label', 'On-time rate by workload for Ballast, Vegas, AIMD, Gradient2 and the best fixed limit chosen in hindsight.');

  const thead = document.createElement('thead');
  const headRow = document.createElement('tr');
  const corner = document.createElement('th');
  corner.scope = 'col';
  corner.textContent = 'Workload';
  headRow.append(corner);
  for (const column of columns) {
    const th = document.createElement('th');
    th.scope = 'col';
    th.textContent = column.label;
    headRow.append(th);
  }
  thead.append(headRow);
  table.append(thead);

  const tbody = document.createElement('tbody');
  for (const scenario of data.scenarios) {
    const row = document.createElement('tr');
    const th = document.createElement('th');
    th.scope = 'row';
    th.textContent = scenario.name;
    row.append(th);
    for (const column of columns) {
      const value = column.value(scenario);
      const td = document.createElement('td');
      const strength = clamp((value - 0.3) / 0.7, 0, 1);
      td.style.background = `rgba(85, 220, 199, ${(0.07 + strength * 0.5).toFixed(2)})`;
      td.textContent = (value * 100).toFixed(1);
      if (column.strong) td.classList.add('strong');
      if (column.title) td.title = column.title(scenario);
      row.append(td);
    }
    tbody.append(row);
  }
  table.append(tbody);
  host.append(table);

  const note = document.createElement('p');
  note.className = 'heatmap-note';
  note.textContent = '* Best fixed limit is selected per workload in hindsight (e.g. Fixed 24 on steady load, Fixed 8 on the capacity dip). Values are on-time percentages.';
  host.append(note);
}

function renderAblationChart(data) {
  const labels = Object.fromEntries(data.ablation.variants.map((variant) => [variant.id, variant.label]));
  const order = ['ballast-full', 'no-deadband', 'no-guard', 'fixed-cut', 'plain'];
  const items = order.map((id) => ({
    label: labels[id] || id,
    value: data.ablation.average[id],
    color: id === 'ballast-full' ? COLOR.ballast : id === 'no-deadband' ? COLOR.late : COLOR.fixed,
    strong: id === 'ballast-full',
    opacity: id === 'ballast-full' ? 1 : 0.92,
  }));
  renderBarChart(byId('chart-ablation'), {
    items,
    width: 600,
    labelWidth: 198,
    valueWidth: 60,
    rowHeight: 34,
    labelFontSize: 11,
    ariaLabel: 'Horizontal bar chart of the ablation: mean on-time rate across six workloads for the full Ballast rule and four variants. Removing the late-rate deadband cuts the mean from 86.1 to 75.1 percent.',
  });
}

function renderResults(data) {
  renderHeroStats(data);
  renderMeanChart(data);
  renderHeatmap(data);
  renderAblationChart(data);
}

async function loadResults() {
  try {
    const response = await fetch('/results/results.json', { cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    state.results = await response.json();
    renderResults(state.results);
  } catch (error) {
    for (const id of ['chart-mean', 'chart-heatmap', 'chart-ablation']) {
      const host = byId(id);
      host.replaceChildren();
      const note = document.createElement('p');
      note.className = 'chart-error';
      note.textContent = 'Could not load results/results.json. Run npm run experiments and reload.';
      host.append(note);
    }
    console.error('Ballast results failed to load', error);
  }
}

// ---------------------------------------------------------------------------
// Init
// ---------------------------------------------------------------------------

function readSeed() {
  const raw = Number(byId('seed').value);
  const seed = Number.isFinite(raw) && raw >= 1 ? Math.min(99999, Math.floor(raw)) : 11;
  byId('seed').value = String(seed);
  return seed;
}

function init() {
  buildScenarioTabs();
  buildBaselineSelect();
  syncScenarioUI();
  runLab();
  loadResults();

  byId('baseline').addEventListener('change', () => {
    state.baselineId = byId('baseline').value;
    runLab();
  });
  byId('seed').addEventListener('change', () => {
    state.seed = readSeed();
    runLab();
  });
  byId('run-lab').addEventListener('click', () => {
    state.seed = readSeed();
    runLab();
  });
  byId('new-seed').addEventListener('click', () => {
    state.seed = Math.floor(Math.random() * 9000) + 100;
    byId('seed').value = String(state.seed);
    runLab();
  });
  byId('seed').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      state.seed = readSeed();
      runLab();
    }
  });
}

init();
