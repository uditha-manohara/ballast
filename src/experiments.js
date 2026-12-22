// Deterministic benchmark for the Ballast concurrency controller.
//
// Every controller sees the same arrivals and service times for a given seed
// (common random numbers). Each configuration is repeated over SEEDS and the
// reported numbers are means over seeds.

import {
  CONTROLLERS, SCENARIOS, BallastLimit, simulateAverage,
} from './ballast.js';

export const SEEDS = [11, 23, 37, 41, 53, 67, 79, 97];

const ABLATION_VARIANTS = [
  { id: 'ballast-full', label: 'Ballast (full)', make: () => new BallastLimit() },
  { id: 'no-deadband', label: 'No late-rate deadband', make: () => new BallastLimit({ lateDeadband: 0 }) },
  { id: 'no-guard', label: 'No guard band', make: () => new BallastLimit({ softFraction: 1 }) },
  { id: 'fixed-cut', label: 'Fixed 0.75 cut', make: () => new BallastLimit({ proportionalCut: false }) },
  {
    id: 'plain',
    label: 'No deadband, no guard, fixed cut',
    make: () => new BallastLimit({ lateDeadband: 0, softFraction: 1, proportionalCut: false }),
  },
];

const METRIC_KEYS = [
  'successRate', 'goodput', 'lateRate', 'rejectRate', 'p50LatencyMs',
  'p95LatencyMs', 'p99LatencyMs', 'meanLatencyMs', 'meanLimit',
];

function meanSuccess(results, controllerId, scenarioList) {
  if (scenarioList.length === 0) return 0;
  let sum = 0;
  for (const scenario of scenarioList) sum += results[scenario.id][controllerId].successRate;
  return sum / scenarioList.length;
}

export function runAllExperiments({
  seeds = SEEDS,
  scenarioIds = null,
  controllerIds = null,
} = {}) {
  const started = Date.now();
  const scenarios = scenarioIds
    ? SCENARIOS.filter((scenario) => scenarioIds.includes(scenario.id))
    : SCENARIOS;
  const controllers = controllerIds
    ? CONTROLLERS.filter((controller) => controllerIds.includes(controller.id))
    : CONTROLLERS;

  let simulations = 0;
  const results = {};

  for (const scenario of scenarios) {
    results[scenario.id] = {};
    for (const controller of controllers) {
      const run = simulateAverage(controller.make, scenario, seeds);
      simulations += seeds.length;
      results[scenario.id][controller.id] = run.mean;
    }
  }

  // Best fixed limit per scenario, chosen in hindsight (an oracle baseline).
  const bestFixed = {};
  const fixedControllers = controllers.filter((controller) => controller.group === 'fixed');
  for (const scenario of scenarios) {
    let bestId = null;
    let best = -1;
    for (const controller of fixedControllers) {
      const value = results[scenario.id][controller.id].successRate;
      if (value > best) {
        best = value;
        bestId = controller.id;
      }
    }
    bestFixed[scenario.id] = { id: bestId, successRate: best };
  }

  // Mean on-time rate across every scenario in this run.
  const averages = {};
  for (const controller of controllers) {
    averages[controller.id] = meanSuccess(results, controller.id, scenarios);
  }

  // Ablation: which Ballast rule matters? Run all variants on every scenario.
  const ablation = {
    variants: ABLATION_VARIANTS.map(({ id, label }) => ({ id, label })),
    results: {},
    average: {},
  };
  for (const scenario of scenarios) {
    ablation.results[scenario.id] = {};
    for (const variant of ABLATION_VARIANTS) {
      const run = simulateAverage(variant.make, scenario, seeds);
      simulations += seeds.length;
      ablation.results[scenario.id][variant.id] = run.mean;
    }
  }
  for (const variant of ABLATION_VARIANTS) {
    let sum = 0;
    for (const scenario of scenarios) {
      sum += ablation.results[scenario.id][variant.id].successRate;
    }
    ablation.average[variant.id] = scenarios.length ? sum / scenarios.length : 0;
  }

  const meta = {
    generatedAt: new Date().toISOString().slice(0, 10),
    node: process.version,
    runtimeMs: Date.now() - started,
    seeds,
    simulations,
    windowMs: 250,
    tickMs: 1,
    durationMs: scenarios[0]?.durationMs ?? 60000,
    metricKeys: METRIC_KEYS,
    note: 'Means over seeds. Simulator only; no live network was used.',
  };

  return {
    meta,
    scenarios: scenarios.map((scenario) => ({
      id: scenario.id,
      name: scenario.name,
      short: scenario.short,
      description: scenario.description,
      deadlineMs: scenario.deadlineMs,
      durationMs: scenario.durationMs,
      summary: scenario.summary,
    })),
    controllers: controllers.map(({ id, label, group }) => ({ id, label, group })),
    bestFixed,
    averages,
    results,
    ablation,
  };
}
