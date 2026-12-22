import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BallastLimit, FixedLimit, SCENARIOS, getScenario, makeController,
  mulberry32, simulate, simulateAverage,
} from '../src/ballast.js';

const windowStats = (overrides = {}) => ({
  completions: 40,
  late: 0,
  rejected: 0,
  arrivals: 40,
  meanLatency: 60,
  p90: 60,
  maxLatency: 90,
  inflight: 8,
  deadlineMs: 120,
  windowMs: 250,
  timeMs: 250,
  ...overrides,
});

test('RNG is deterministic and stays in [0, 1)', () => {
  const a = mulberry32(42);
  const b = mulberry32(42);
  for (let i = 0; i < 100; i++) {
    const value = a();
    assert.equal(value, b());
    assert.ok(value >= 0 && value < 1);
  }
});

test('Ballast probes up by one on a clean window', () => {
  const controller = new BallastLimit();
  assert.equal(controller.update(windowStats()), 9);
  assert.equal(controller.probes, 1);
});

test('Ballast holds inside the guard band', () => {
  const controller = new BallastLimit();
  // Soft target is 0.8 * 120 = 96 ms. 100 ms is inside the guard band.
  assert.equal(controller.update(windowStats({ p90: 100 })), 8);
  assert.equal(controller.cuts, 0);
});

test('Ballast does not grow when the limiter is app-limited', () => {
  const controller = new BallastLimit();
  assert.equal(controller.update(windowStats({ inflight: 2 })), 8);
});

test('Ballast ignores an empty window', () => {
  const controller = new BallastLimit();
  assert.equal(controller.update(windowStats({ completions: 0 })), 8);
});

test('Ballast holds when lateness is narrow (below the deadband)', () => {
  const controller = new BallastLimit();
  // 6 of 40 completions late = 15%, below the 20% deadband.
  const next = controller.update(windowStats({ late: 6, p90: 150 }));
  assert.equal(next, 8);
  assert.equal(controller.cuts, 0);
});

test('Ballast cuts in proportion to the overshoot on broad lateness', () => {
  const controller = new BallastLimit();
  // 50% late, p90 = 180 ms. ratio = 120 / 180 = 0.667. floor(8 * 0.667) = 5.
  const next = controller.update(windowStats({ late: 20, p90: 180 }));
  assert.equal(next, 5);
  assert.equal(controller.cuts, 1);
});

test('Ballast clamps its cut ratio between 0.5 and 0.9', () => {
  const huge = new BallastLimit();
  assert.equal(huge.update(windowStats({ late: 30, p90: 1000 })), 4);
  const mild = new BallastLimit();
  // 120 / 130 = 0.923, clamped to 0.9. floor(8 * 0.9) = 7.
  assert.equal(mild.update(windowStats({ late: 20, p90: 130 })), 7);
});

test('Ablation switches change the cut and the deadband', () => {
  const fixedCut = new BallastLimit({ proportionalCut: false });
  assert.equal(fixedCut.update(windowStats({ late: 20, p90: 180 })), 6);

  const noDeadband = new BallastLimit({ lateDeadband: 0 });
  // 6 of 40 late with p90 150: ratio 0.8, floor(8 * 0.8) = 6.
  assert.equal(noDeadband.update(windowStats({ late: 6, p90: 150 })), 6);

  const noGuard = new BallastLimit({ softFraction: 1 });
  assert.equal(noGuard.update(windowStats({ p90: 100 })), 9);
});

test('Unknown controller IDs fail loudly', () => {
  assert.throws(() => makeController('does-not-exist'), /Unknown controller/);
  assert.throws(() => getScenario('does-not-exist'), /Unknown scenario/);
});

test('Simulator is deterministic and uses common random numbers', () => {
  const a = simulate(new FixedLimit(8), 'dip', 11);
  const b = simulate(new FixedLimit(8), 'dip', 11);
  assert.deepEqual(a, b);

  const ballast = simulate(new BallastLimit(), 'dip', 11);
  // The same arrivals and service draws reach every controller.
  assert.equal(ballast.arrivals, a.arrivals);

  const c = simulate(new FixedLimit(8), 'dip', 12);
  assert.notEqual(c.onTime, a.onTime);
});

test('Outcome counts add up for every controller', () => {
  for (const id of ['fixed-8', 'aimd', 'vegas', 'gradient2', 'ballast']) {
    const result = simulate(makeController(id), 'flap', 23);
    assert.equal(result.onTime + result.late + result.rejected + result.incomplete, result.arrivals);
    assert.ok(result.successRate >= 0 && result.successRate <= 1);
    assert.ok(result.meanLimit >= 1);
    assert.ok(result.arrivals > 5000);
  }
});

test('Simulator series has one point every 500 ms', () => {
  const result = simulate(new BallastLimit(), 'steady', 11, { series: true });
  assert.equal(result.series.length, 120);
  assert.equal(result.series[0].tSec, 0.5);
  assert.equal(result.series[119].tSec, 60);
  const point = result.series[10];
  assert.ok(point.limit >= 1);
  assert.ok(point.workers >= 1);
  assert.ok(point.p90Latency >= 0);
  // Every completion in a bucket is on time or late. Rejections happen at arrival.
  assert.equal(point.onTime + point.late, point.completions);
  assert.ok(point.rejected <= point.arrivals);
  assert.ok(point.completions >= 0);
});

test('All scenarios are 60 s with a 120 ms deadline', () => {
  assert.equal(SCENARIOS.length, 6);
  for (const scenario of SCENARIOS) {
    assert.equal(scenario.durationMs, 60000);
    assert.equal(scenario.deadlineMs, 120);
  }
});

test('Ballast beats a fixed limit on the capacity dip', () => {
  const seeds = [11, 23];
  const ballast = simulateAverage(() => new BallastLimit(), 'dip', seeds).mean;
  const fixed8 = simulateAverage(() => new FixedLimit(8), 'dip', seeds).mean;
  const fixed16 = simulateAverage(() => new FixedLimit(16), 'dip', seeds).mean;
  assert.ok(ballast.successRate > fixed8.successRate + 0.05);
  assert.ok(ballast.successRate > fixed16.successRate + 0.05);
});

test('The late-rate deadband stops a collapse under heavy tails', () => {
  const seeds = [11, 23];
  const ballast = simulateAverage(() => new BallastLimit(), 'noisy', seeds).mean;
  const aimd = simulateAverage(() => makeController('aimd'), 'noisy', seeds).mean;
  const noDeadband = simulateAverage(
    () => new BallastLimit({ lateDeadband: 0 }), 'noisy', seeds,
  ).mean;
  assert.ok(ballast.successRate > 0.8);
  assert.ok(aimd.successRate < 0.6);
  assert.ok(noDeadband.successRate < ballast.successRate - 0.25);
});

test('Ballast beats the adaptive baselines on mean on-time rate', () => {
  const seeds = [11, 23];
  const scenarios = ['dip', 'flap'];
  const mean = (factory) => {
    const total = scenarios.reduce(
      (sum, id) => sum + simulateAverage(factory, id, seeds).mean.successRate, 0,
    );
    return total / scenarios.length;
  };
  const ballast = mean(() => new BallastLimit());
  const aimd = mean(() => makeController('aimd'));
  const vegas = mean(() => makeController('vegas'));
  assert.ok(ballast > aimd);
  assert.ok(ballast > vegas);
});
