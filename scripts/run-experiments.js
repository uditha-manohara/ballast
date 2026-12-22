// Run the full benchmark and write results/results.json and results/tables.md.
// Usage: npm run experiments

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runAllExperiments } from '../src/experiments.js';
import { renderTables } from '../src/tables.js';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(scriptDir, '..');
const resultsDir = path.join(root, 'results');

const data = runAllExperiments();
fs.mkdirSync(resultsDir, { recursive: true });
fs.writeFileSync(path.join(resultsDir, 'results.json'), JSON.stringify(data, null, 2) + '\n');
fs.writeFileSync(path.join(resultsDir, 'tables.md'), renderTables(data));

console.log(`Ran ${data.meta.simulations} simulations in ${data.meta.runtimeMs} ms on Node ${data.meta.node}.`);
console.log('');
const ranked = [...data.controllers].sort((a, b) => data.averages[b.id] - data.averages[a.id]);
console.log('Mean on-time rate across all scenarios:');
for (const controller of ranked) {
  console.log(`  ${controller.label.padEnd(11)} ${(data.averages[controller.id] * 100).toFixed(2)}%`);
}
console.log('');
for (const scenario of data.scenarios) {
  console.log(`${scenario.name} (${scenario.short}), deadline ${scenario.deadlineMs} ms`);
  const rows = data.controllers.map((controller) => ({
    name: controller.label,
    ...data.results[scenario.id][controller.id],
  }));
  rows.sort((a, b) => b.successRate - a.successRate);
  for (const row of rows) {
    console.log(
      `  ${row.name.padEnd(11)} on-time ${(row.successRate * 100).toFixed(2).padStart(6)}%`
      + `  goodput ${row.goodput.toFixed(1).padStart(5)}/s`
      + `  late ${(row.lateRate * 100).toFixed(1).padStart(5)}%`
      + `  rej ${(row.rejectRate * 100).toFixed(1).padStart(5)}%`
      + `  p95 ${row.p95LatencyMs.toFixed(0).padStart(4)} ms`
      + `  mean limit ${row.meanLimit.toFixed(1).padStart(4)}`,
    );
  }
  console.log(`  best fixed in hindsight: ${data.bestFixed[scenario.id].id} (${(data.bestFixed[scenario.id].successRate * 100).toFixed(2)}%)`);
  console.log('');
}
console.log('Ablation (mean on-time rate across scenarios):');
for (const variant of data.ablation.variants) {
  console.log(`  ${variant.label.padEnd(34)} ${(data.ablation.average[variant.id] * 100).toFixed(2)}%`);
}
console.log('');
console.log('Wrote results/results.json and results/tables.md');
