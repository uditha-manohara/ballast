import test from 'node:test';
import assert from 'node:assert/strict';
import { runAllExperiments } from '../src/experiments.js';
import { renderTables } from '../src/tables.js';

test('A filtered experiment run returns the expected structure', () => {
  const data = runAllExperiments({
    seeds: [11],
    scenarioIds: ['dip'],
    controllerIds: ['fixed-8', 'aimd', 'ballast'],
  });
  assert.equal(data.scenarios.length, 1);
  assert.equal(data.controllers.length, 3);
  assert.deepEqual(Object.keys(data.results), ['dip']);
  assert.deepEqual(Object.keys(data.results.dip).sort(), ['aimd', 'ballast', 'fixed-8']);
  // 3 controllers + 5 ablation variants, one seed each.
  assert.equal(data.meta.simulations, 8);
  assert.ok(data.results.dip.ballast.successRate > data.results.dip['fixed-8'].successRate);
  assert.equal(data.bestFixed.dip.id, 'fixed-8');
  assert.ok(data.averages.ballast > data.averages.aimd);
  assert.equal(data.ablation.variants.length, 5);
  assert.ok(Number.isFinite(data.ablation.average['ballast-full']));
});

test('The deadband is the key rule on the heavy-tail scenario', () => {
  const data = runAllExperiments({ seeds: [11], scenarioIds: ['noisy'] });
  assert.ok(data.ablation.results.noisy['ballast-full'].successRate > 0.8);
  assert.ok(data.ablation.average['ballast-full'] > data.ablation.average['no-deadband'] + 0.25);
});

test('A full experiment run is deterministic for fixed seeds', () => {
  const full = runAllExperiments({ seeds: [11] });
  assert.equal(full.meta.simulations, 102);
  assert.equal(full.scenarios.length, 6);
  assert.equal(full.controllers.length, 12);
  assert.equal(Object.keys(full.bestFixed).length, 6);
  for (const scenario of full.scenarios) {
    for (const controller of full.controllers) {
      const r = full.results[scenario.id][controller.id];
      assert.ok(r.successRate >= 0 && r.successRate <= 1);
      assert.ok(Number.isFinite(r.goodput));
      assert.ok(Number.isFinite(r.p95LatencyMs));
      assert.ok(r.meanLimit >= 1);
    }
  }

  // Determinism check on a smaller run.
  const options = {
    seeds: [11, 23],
    scenarioIds: ['dip', 'noisy'],
    controllerIds: ['ballast', 'gradient2'],
  };
  const first = runAllExperiments(options);
  const second = runAllExperiments(options);
  assert.deepEqual(
    { ...first.meta, runtimeMs: 0 },
    { ...second.meta, runtimeMs: 0 },
  );
  assert.deepEqual(first.results, second.results);
  assert.deepEqual(first.ablation, second.ablation);
});

test('Ballast leads the adaptive baselines in the full run', () => {
  const data = runAllExperiments({ seeds: [11, 23] });
  assert.ok(data.averages.ballast > data.averages.vegas);
  assert.ok(data.averages.ballast > data.averages.aimd);
  assert.ok(data.averages.ballast > data.averages.gradient2);
  assert.ok(data.averages.ballast > data.bestFixed.noisy.successRate - 0.05);
});

test('Markdown tables include every scenario and the ablation', () => {
  const data = runAllExperiments({
    seeds: [11],
    scenarioIds: ['steady', 'noisy'],
    controllerIds: ['fixed-8', 'ballast'],
  });
  const markdown = renderTables(data);
  assert.match(markdown, /# Ballast benchmark tables/);
  assert.match(markdown, /## Summary across scenarios/);
  assert.match(markdown, /## Steady load/);
  assert.match(markdown, /## Heavy-tailed service/);
  assert.match(markdown, /## Ablation/);
  assert.match(markdown, /Ballast \(full\)/);
  assert.match(markdown, /npm run experiments/);
});
