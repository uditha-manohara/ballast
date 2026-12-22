// Ballast: deadline-aware adaptive concurrency control.
//
// This file holds three things:
//   1. Limit controllers (fixed, AIMD, Vegas, Gradient2, Ballast).
//   2. A deterministic, tick-based queue simulator.
//   3. Six load scenarios used by the benchmark and the browser lab.
//
// The same file is imported by Node (experiments, tests, server) and by the
// browser demo. No external dependencies.

// ---------------------------------------------------------------------------
// Math and random utilities
// ---------------------------------------------------------------------------

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function gaussian(rng) {
  let u = 0;
  let v = 0;
  while (u === 0) u = rng();
  while (v === 0) v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function percentile(sorted, q) {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1));
  return sorted[index];
}

function average(values) {
  if (values.length === 0) return 0;
  let sum = 0;
  for (const value of values) sum += value;
  return sum / values.length;
}

// ---------------------------------------------------------------------------
// Limit controllers
// ---------------------------------------------------------------------------

// Fixed limit: no feedback. Included as a baseline family.
export class FixedLimit {
  constructor(limit) {
    this.id = `fixed-${limit}`;
    this.limit = limit;
    this.initialLimit = limit;
  }

  update() {
    return this.limit;
  }
}

// Loss-based AIMD, adapted from Netflix's AIMD limit (backoffRatio = 0.9,
// timeout = deadline here) to a 250 ms update window. Late requests count as
// drops. The limit grows by one only when the controller is not app-limited.
export class AimbLimit {
  constructor({ initialLimit = 8, min = 1, max = 64, backoff = 0.9 } = {}) {
    this.id = 'aimd';
    this.initialLimit = initialLimit;
    this.min = min;
    this.max = max;
    this.backoff = backoff;
    this.limit = initialLimit;
  }

  update(stats) {
    let limit = this.limit;
    if (stats.late > 0) {
      limit = Math.max(this.min, Math.floor(limit * this.backoff));
    } else if (stats.completions > 0 && stats.inflight * 2 >= limit) {
      limit = Math.min(this.max, limit + 1);
    }
    this.limit = limit;
    return limit;
  }
}

// Delay-based Vegas, adapted from Netflix's VegasLimit to window samples.
// queue_use = limit * (1 - rtt_noload / rtt).
export class VegasLimit {
  constructor({ initialLimit = 8, min = 1, max = 64 } = {}) {
    this.id = 'vegas';
    this.initialLimit = initialLimit;
    this.min = min;
    this.max = max;
    this.estimated = initialLimit;
    this.limit = initialLimit;
    this.minRtt = 0;
  }

  update(stats) {
    const n = stats.completions;
    if (n === 0) return this.limit;

    const rtt = stats.meanLatency;
    if (this.minRtt === 0) {
      this.minRtt = rtt;
      return this.limit;
    }
    // Slow upward drift lets the no-load baseline follow a real service shift.
    this.minRtt = Math.min(this.minRtt * 1.001, rtt);
    if (rtt < this.minRtt) this.minRtt = rtt;

    const limit = Math.floor(this.estimated);
    if (stats.inflight * 2 < limit) {
      this.limit = limit;
      return limit;
    }

    const queue = Math.ceil(limit * (1 - this.minRtt / rtt));
    const root = Math.max(1, Math.floor(Math.log10(Math.max(10, limit))));
    const alpha = 3 * root;
    const beta = 6 * root;
    const threshold = root;
    const step = root;

    let next = this.estimated;
    if (stats.late > 0) {
      next = this.estimated - step;
    } else if (queue <= threshold) {
      next = this.estimated + beta;
    } else if (queue < alpha) {
      next = this.estimated + step;
    } else if (queue > beta) {
      next = this.estimated - step;
    }
    this.estimated = Math.max(this.min, Math.min(this.max, next));
    this.limit = Math.floor(this.estimated);
    return this.limit;
  }
}

// Delay-gradient limit, adapted from Netflix's Gradient2Limit to window
// samples: gradient = clamp(tolerance * longRtt / shortRtt, 0.5, 1).
// longRtt uses the same 600-sample equivalent exponential average.
export class GradientLimit {
  constructor({
    initialLimit = 8, min = 1, max = 64, tolerance = 1.5, queueSize = 4, smoothing = 0.2,
  } = {}) {
    this.id = 'gradient2';
    this.initialLimit = initialLimit;
    this.min = min;
    this.max = max;
    this.tolerance = tolerance;
    this.queueSize = queueSize;
    this.smoothing = smoothing;
    this.estimated = initialLimit;
    this.limit = initialLimit;
    this.longRtt = 0;
  }

  update(stats) {
    const n = stats.completions;
    if (n === 0) return this.limit;

    const shortRtt = stats.meanLatency;
    if (this.longRtt === 0) this.longRtt = shortRtt;
    else {
      const alpha = Math.min(0.5, n / 600);
      this.longRtt += alpha * (shortRtt - this.longRtt);
    }
    if (this.longRtt / shortRtt > 2) this.longRtt *= 0.95;

    const limit = Math.floor(this.estimated);
    if (stats.inflight < limit / 2) {
      this.limit = limit;
      return limit;
    }

    const gradient = Math.max(0.5, Math.min(1, this.tolerance * this.longRtt / shortRtt));
    let next = this.estimated * gradient + this.queueSize;
    next = this.estimated * (1 - this.smoothing) + next * this.smoothing;
    next = Math.max(this.min, Math.min(this.max, next));
    this.estimated = next;
    this.limit = Math.floor(next);
    return this.limit;
  }
}

// Ballast: the controller under test.
//
// It uses the request deadline as its target instead of a latency ratio.
// Each window falls into one of three zones:
//   clean  (p90 <= soft target): probe up by one when the limiter is busy
//   guard  (soft target < p90 <= deadline): hold the limit; no probing
//   late   (more than lateDeadband of completions are late): cut the limit
//          by deadline / p90, with a floor of 0.5 and a ceiling of 0.9
//
// The late-rate deadband keeps the controller stable when a fixed share of
// requests is late for reasons no concurrency limit can fix (for example a
// heavy service-time tail). A single slow request is not congestion. Broad
// lateness is. The guard band stops growth before requests start to miss.
export class BallastLimit {
  constructor({
    initialLimit = 8,
    min = 1,
    max = 64,
    softFraction = 0.8,
    lateDeadband = 0.2,
    proportionalCut = true,
  } = {}) {
    this.id = 'ballast';
    this.initialLimit = initialLimit;
    this.min = min;
    this.max = max;
    this.softFraction = softFraction;
    this.lateDeadband = lateDeadband;
    this.proportionalCut = proportionalCut;
    this.limit = initialLimit;
    this.cuts = 0;
    this.probes = 0;
  }

  update(stats) {
    const n = stats.completions;
    if (n === 0) return this.limit;

    const deadline = stats.deadlineMs;
    const signal = stats.p90;
    const soft = deadline * this.softFraction;
    const lateFraction = stats.late / n;
    let limit = this.limit;

    if (lateFraction > this.lateDeadband) {
      // Broad lateness: cut in proportion to how far the tail is over.
      const ratio = this.proportionalCut
        ? Math.max(0.5, Math.min(0.9, deadline / signal))
        : 0.75;
      limit = Math.max(this.min, Math.floor(limit * ratio));
      this.cuts++;
    } else if (signal > soft) {
      // Guard band: hold steady, no probing.
    } else if (stats.inflight * 2 >= limit) {
      limit = Math.min(this.max, limit + 1);
      this.probes++;
    }

    this.limit = limit;
    return limit;
  }
}

// ---------------------------------------------------------------------------
// Controller catalogue
// ---------------------------------------------------------------------------

export const CONTROLLERS = [
  { id: 'fixed-2', label: 'Fixed 2', group: 'fixed', make: () => new FixedLimit(2) },
  { id: 'fixed-4', label: 'Fixed 4', group: 'fixed', make: () => new FixedLimit(4) },
  { id: 'fixed-6', label: 'Fixed 6', group: 'fixed', make: () => new FixedLimit(6) },
  { id: 'fixed-8', label: 'Fixed 8', group: 'fixed', make: () => new FixedLimit(8) },
  { id: 'fixed-12', label: 'Fixed 12', group: 'fixed', make: () => new FixedLimit(12) },
  { id: 'fixed-16', label: 'Fixed 16', group: 'fixed', make: () => new FixedLimit(16) },
  { id: 'fixed-24', label: 'Fixed 24', group: 'fixed', make: () => new FixedLimit(24) },
  { id: 'fixed-32', label: 'Fixed 32', group: 'fixed', make: () => new FixedLimit(32) },
  { id: 'aimd', label: 'AIMD', group: 'adaptive', make: () => new AimbLimit() },
  { id: 'vegas', label: 'Vegas', group: 'adaptive', make: () => new VegasLimit() },
  { id: 'gradient2', label: 'Gradient2', group: 'adaptive', make: () => new GradientLimit() },
  { id: 'ballast', label: 'Ballast', group: 'ballast', make: () => new BallastLimit() },
];

export function makeController(id) {
  const entry = CONTROLLERS.find((item) => item.id === id);
  if (!entry) throw new Error(`Unknown controller: ${id}`);
  return entry.make();
}

// ---------------------------------------------------------------------------
// Scenarios
// ---------------------------------------------------------------------------

function scheduleValue(entries, tMs) {
  const seconds = tMs / 1000;
  let value = entries[0][1];
  for (const [at, next] of entries) {
    if (seconds >= at) value = next;
    else break;
  }
  return value;
}

function scheduleText(entries, unit = '') {
  return entries.map(([at, value]) => `${at}s: ${value}${unit}`).join(' → ');
}

const DEADLINE_MS = 120;
const SIGMA = 0.3;

export const SCENARIOS = [
  {
    id: 'steady',
    name: 'Steady load',
    short: '8 workers · 170 req/s',
    description: 'One service with 8 workers and constant load just under its capacity. The limit should find a safe operating point without over-queueing.',
    durationMs: 60000,
    deadlineMs: DEADLINE_MS,
    capacity: [[0, 8]],
    arrival: [[0, 170]],
    serviceMedian: [[0, 40]],
    sigma: SIGMA,
    chartMaxLimit: 32,
    summary: {
      capacity: scheduleText([[0, 8]]),
      arrival: scheduleText([[0, 170]], '/s'),
      service: scheduleText([[0, 40]], ' ms'),
    },
  },
  {
    id: 'dip',
    name: 'Capacity dip',
    short: '8 → 3 → 8 workers',
    description: 'Capacity drops from 8 to 3 workers for 20 seconds, then recovers. Offered load stays at 170 req/s. The controller must cut fast and recover fast.',
    durationMs: 60000,
    deadlineMs: DEADLINE_MS,
    capacity: [[0, 8], [20, 3], [40, 8]],
    arrival: [[0, 170]],
    serviceMedian: [[0, 40]],
    sigma: SIGMA,
    chartMaxLimit: 32,
    summary: {
      capacity: scheduleText([[0, 8], [20, 3], [40, 8]]),
      arrival: scheduleText([[0, 170]], '/s'),
      service: scheduleText([[0, 40]], ' ms'),
    },
  },
  {
    id: 'slowdown',
    name: 'Service slowdown',
    short: '40 → 68 → 40 ms',
    description: 'Workers stay in place but each request gets slower for 20 seconds. Offered load is 130 req/s, which is above capacity during the slowdown.',
    durationMs: 60000,
    deadlineMs: DEADLINE_MS,
    capacity: [[0, 8]],
    arrival: [[0, 130]],
    serviceMedian: [[0, 40], [20, 68], [40, 40]],
    sigma: SIGMA,
    chartMaxLimit: 32,
    summary: {
      capacity: scheduleText([[0, 8]]),
      arrival: scheduleText([[0, 130]], '/s'),
      service: scheduleText([[0, 40], [20, 68], [40, 40]], ' ms'),
    },
  },
  {
    id: 'breather',
    name: 'Quiet then surge',
    short: '70 → 220 req/s',
    description: 'Load rises from 70 to 220 req/s for 15 seconds, then falls back. Capacity stays at 8 workers. The controller must not grow into a deep queue during the surge.',
    durationMs: 60000,
    deadlineMs: DEADLINE_MS,
    capacity: [[0, 8]],
    arrival: [[0, 70], [20, 220], [35, 70]],
    serviceMedian: [[0, 40]],
    sigma: SIGMA,
    chartMaxLimit: 32,
    summary: {
      capacity: scheduleText([[0, 8]]),
      arrival: scheduleText([[0, 70], [20, 220], [35, 70]], '/s'),
      service: scheduleText([[0, 40]], ' ms'),
    },
  },
  {
    id: 'noisy',
    name: 'Heavy-tailed service',
    short: 'lognormal σ = 0.7',
    description: 'Service time has a heavy right tail (log-normal, σ = 0.7). About 6% of requests take longer than the deadline even with no queue. A good controller must keep throughput instead of collapsing.',
    durationMs: 60000,
    deadlineMs: DEADLINE_MS,
    capacity: [[0, 8]],
    arrival: [[0, 140]],
    serviceMedian: [[0, 40]],
    sigma: 0.7,
    chartMaxLimit: 32,
    summary: {
      capacity: scheduleText([[0, 8]]),
      arrival: scheduleText([[0, 140]], '/s'),
      service: scheduleText([[0, 40]], ' ms median (σ = 0.7)'),
    },
  },
  {
    id: 'flap',
    name: 'Fast flapping',
    short: '8 ↔ 3 workers every 5 s',
    description: 'Capacity alternates between 8 and 3 workers every 5 seconds while offered load stays at 170 req/s. The controller must track a moving target without waiting for timeouts.',
    durationMs: 60000,
    deadlineMs: DEADLINE_MS,
    capacity: [[0, 8], [8, 3], [13, 8], [18, 3], [23, 8], [28, 3], [33, 8], [38, 3], [43, 8], [48, 3], [53, 8]],
    arrival: [[0, 170]],
    serviceMedian: [[0, 40]],
    sigma: SIGMA,
    chartMaxLimit: 32,
    summary: {
      capacity: '8 workers, 3 workers in 5 s dips every 10 s',
      arrival: scheduleText([[0, 170]], '/s'),
      service: scheduleText([[0, 40]], ' ms'),
    },
  },
];

export function getScenario(id) {
  const scenario = SCENARIOS.find((item) => item.id === id);
  if (!scenario) throw new Error(`Unknown scenario: ${id}`);
  return scenario;
}

// ---------------------------------------------------------------------------
// Deterministic simulator
// ---------------------------------------------------------------------------

// Simulates one controller on one scenario for one seed.
// Unit of time: 1 ms. Time ticks start at 0 and end at durationMs - 1.
//
// Shared policy for every controller:
//   - Requests arrive with a fixed deadline of scenario.deadlineMs.
//   - At most `limit` requests may be in flight (in service or waiting for a
//     server worker). A request that arrives at the limit is rejected at once.
//   - An admitted request that waits behind other work may finish late.
//   - A completed request is on time when latency <= deadline.
//
// Controller feedback window: scenario.windowMs (default 250 ms).
// The p90 latency is the value at rank ceil(0.9 * n) in the window.
export function simulate(controller, scenarioOrId, seed, { series = false } = {}) {
  const scenario = typeof scenarioOrId === 'string' ? getScenario(scenarioOrId) : scenarioOrId;
  const rng = mulberry32(seed);
  const windowMs = scenario.windowMs ?? 250;
  const floor = scenario.floorMs ?? 1;
  const bucketMs = 500;
  const deadline = scenario.deadlineMs;

  let limit = Math.max(1, Math.floor(controller.initialLimit ?? 8));

  const serverQueue = [];
  let serverHead = 0;

  // In-service requests: { finishAt, arrival, service }.
  const active = [];

  let arrivals = 0;
  let onTime = 0;
  let late = 0;
  let rejected = 0;
  const completedLatencies = [];

  // Current controller window.
  let windowLatencies = [];
  let windowLate = 0;
  let windowRejected = 0;
  let windowArrivals = 0;

  // Chart buckets.
  let bucketArrivals = 0;
  let bucketOnTime = 0;
  let bucketLate = 0;
  let bucketRejected = 0;
  let bucketLatencies = [];
  const points = [];

  // Limit history used for the mean limit metric.
  let limitSum = limit * windowMs;
  let limitSamples = 1;

  for (let t = 0; t < scenario.durationMs; t++) {
    // 1. Finish work that is due at this tick.
    for (let i = active.length - 1; i >= 0; i--) {
      const job = active[i];
      if (job.finishAt <= t) {
        const latency = t - job.arrival;
        completedLatencies.push(latency);
        windowLatencies.push(latency);
        bucketLatencies.push(latency);
        if (latency <= deadline) {
          onTime++;
          bucketOnTime++;
        } else {
          late++;
          windowLate++;
          bucketLate++;
        }
        active.splice(i, 1);
      }
    }

    // 2. Controller update at window boundaries.
    if (t > 0 && t % windowMs === 0) {
      const sorted = windowLatencies.slice().sort((a, b) => a - b);
      const inflight = active.length + (serverQueue.length - serverHead);
      const stats = {
        completions: windowLatencies.length,
        late: windowLate,
        rejected: windowRejected,
        arrivals: windowArrivals,
        meanLatency: average(windowLatencies),
        p90: percentile(sorted, 0.9),
        maxLatency: sorted.length ? sorted[sorted.length - 1] : 0,
        inflight,
        deadlineMs: deadline,
        windowMs,
        timeMs: t,
      };
      const next = controller.update(stats);
      if (Number.isFinite(next)) limit = Math.max(1, Math.floor(next));
      limitSum += limit * windowMs;
      limitSamples++;
      windowLatencies = [];
      windowLate = 0;
      windowRejected = 0;
      windowArrivals = 0;
    }

    // 3. New arrivals (Bernoulli chance per ms, so rate is requests per second).
    const arrivalRate = scheduleValue(scenario.arrival, t) / 1000;
    if (rng() < arrivalRate) {
      const median = scheduleValue(scenario.serviceMedian, t);
      const service = Math.max(floor, Math.round(median * Math.exp(scenario.sigma * gaussian(rng))));
      const inflight = active.length + (serverQueue.length - serverHead);
      if (inflight < limit) {
        serverQueue.push({ arrival: t, service });
        arrivals++;
        windowArrivals++;
        bucketArrivals++;
      } else {
        // Rejected at the limiter. Occupies no server time.
        arrivals++;
        rejected++;
        windowRejected++;
        bucketRejected++;
      }
    }

    // 4. Start admitted requests on free server workers.
    const workers = Math.round(scheduleValue(scenario.capacity, t));
    let free = Math.max(0, workers - active.length);
    while (free > 0 && serverHead < serverQueue.length) {
      const req = serverQueue[serverHead++];
      active.push({ finishAt: t + req.service, arrival: req.arrival, service: req.service });
      free--;
    }

    // 5. Record a chart point every bucketMs.
    if (series && (t + 1) % bucketMs === 0) {
      const sorted = bucketLatencies.slice().sort((a, b) => a - b);
      points.push({
        tSec: (t + 1) / 1000,
        limit,
        workers,
        arrivalRate: scheduleValue(scenario.arrival, t),
        completions: bucketLatencies.length,
        arrivals: bucketArrivals,
        onTime: bucketOnTime,
        late: bucketLate,
        rejected: bucketRejected,
        p90Latency: percentile(sorted, 0.9),
        meanLatency: average(bucketLatencies),
      });
      bucketArrivals = 0;
      bucketOnTime = 0;
      bucketLate = 0;
      bucketRejected = 0;
      bucketLatencies = [];
    }
  }

  const sortedLatencies = completedLatencies.slice().sort((a, b) => a - b);
  const completed = completedLatencies.length;
  const unfinished = arrivals - onTime - late - rejected;
  const durationSec = scenario.durationMs / 1000;

  const metrics = {
    arrivals,
    onTime,
    late,
    rejected,
    incomplete: Math.max(0, unfinished),
    successRate: arrivals === 0 ? 0 : onTime / arrivals,
    goodput: onTime / durationSec,
    lateRate: arrivals === 0 ? 0 : late / arrivals,
    rejectRate: arrivals === 0 ? 0 : rejected / arrivals,
    p50LatencyMs: percentile(sortedLatencies, 0.5),
    p95LatencyMs: percentile(sortedLatencies, 0.95),
    p99LatencyMs: percentile(sortedLatencies, 0.99),
    meanLatencyMs: average(completedLatencies),
    meanLimit: limitSum / (limitSamples * windowMs),
    completed,
  };

  if (series) metrics.series = points;
  return metrics;
}

// Run one controller across several seeds and average each metric.
export function simulateAverage(controllerIdOrFactory, scenarioOrId, seeds) {
  const scenario = typeof scenarioOrId === 'string' ? getScenario(scenarioOrId) : scenarioOrId;
  const perSeed = seeds.map((seed) => {
    const controller = typeof controllerIdOrFactory === 'function'
      ? controllerIdOrFactory()
      : makeController(controllerIdOrFactory);
    return simulate(controller, scenario, seed);
  });

  const numericKeys = [
    'successRate', 'goodput', 'lateRate', 'rejectRate', 'p50LatencyMs',
    'p95LatencyMs', 'p99LatencyMs', 'meanLatencyMs', 'meanLimit', 'arrivals', 'onTime', 'late', 'rejected',
  ];
  const mean = {};
  const std = {};
  for (const key of numericKeys) {
    const values = perSeed.map((item) => item[key]);
    mean[key] = average(values);
    const m = mean[key];
    std[key] = Math.sqrt(average(values.map((v) => (v - m) * (v - m))));
  }
  return { mean, std, perSeed };
}
