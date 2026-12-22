// Markdown tables generated from benchmark results.

export function renderTables(data) {
  const lines = [];
  const scenarioNames = data.scenarios.map((scenario) => scenario.name);
  lines.push('# Ballast benchmark tables');
  lines.push('');
  lines.push(`Generated ${data.meta.generatedAt} on Node ${data.meta.node}. Means over ${data.meta.seeds.length} seeds.`);
  lines.push(`Each simulation is ${data.meta.durationMs / 1000} s at ${data.meta.tickMs} ms resolution. Deadline is stated per scenario.`);
  lines.push('On-time = completed with latency <= deadline. Rejected = turned away at the limit before service.');
  lines.push('');

  lines.push('## Summary across scenarios');
  lines.push('');
  lines.push('| Controller | Mean on-time across scenarios | Best scenario | Weakest scenario |');
  lines.push('| --- | ---: | --- | --- |');
  const controllerRows = data.controllers.map((controller) => {
    const rates = data.scenarios.map((scenario) => ({
      name: scenario.name,
      value: data.results[scenario.id][controller.id].successRate,
    }));
    const best = rates.reduce((a, b) => (b.value > a.value ? b : a));
    const worst = rates.reduce((a, b) => (b.value < a.value ? b : a));
    return {
      label: controller.label,
      average: data.averages[controller.id],
      best,
      worst,
    };
  }).sort((a, b) => b.average - a.average);
  for (const row of controllerRows) {
    lines.push(`| ${row.label} | ${(row.average * 100).toFixed(2)}% | ${row.best.name} (${(row.best.value * 100).toFixed(1)}%) | ${row.worst.name} (${(row.worst.value * 100).toFixed(1)}%) |`);
  }
  lines.push('');

  for (const scenario of data.scenarios) {
    lines.push(`## ${scenario.name}`);
    lines.push('');
    lines.push(scenario.description);
    lines.push('');
    lines.push(`- Deadline: ${scenario.deadlineMs} ms`);
    lines.push(`- Capacity: ${scenario.summary.capacity}`);
    lines.push(`- Arrival rate: ${scenario.summary.arrival}`);
    lines.push(`- Service time: ${scenario.summary.service}`);
    lines.push('');
    lines.push('| Controller | On-time | Goodput (req/s) | Late | Rejected | p95 latency (ms) | p99 latency (ms) | Mean limit |');
    lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
    for (const controller of data.controllers) {
      const r = data.results[scenario.id][controller.id];
      lines.push(
        `| ${controller.label} | ${(r.successRate * 100).toFixed(2)}% | ${r.goodput.toFixed(1)} | `
        + `${(r.lateRate * 100).toFixed(2)}% | ${(r.rejectRate * 100).toFixed(2)}% | `
        + `${r.p95LatencyMs.toFixed(1)} | ${r.p99LatencyMs.toFixed(1)} | ${r.meanLimit.toFixed(2)} |`,
      );
    }
    lines.push('');
    const oracle = data.bestFixed[scenario.id];
    if (oracle.id) {
      lines.push(`Best fixed limit in hindsight: **${oracle.id}** (${(oracle.successRate * 100).toFixed(2)}% on-time).`);
      lines.push('');
    }
  }

  lines.push('## Ablation: on-time rate (%) by scenario');
  lines.push('');
  lines.push('Each row removes or replaces one rule of Ballast. Higher is better.');
  lines.push('');
  lines.push(`| Variant | ${scenarioNames.join(' | ')} | Mean |`);
  lines.push(`| --- | ${scenarioNames.map(() => '---:').join(' | ')} | ---: |`);
  for (const variant of data.ablation.variants) {
    const cells = data.scenarios.map((scenario) => {
      const r = data.ablation.results[scenario.id][variant.id];
      return `${(r.successRate * 100).toFixed(1)}`;
    });
    lines.push(`| ${variant.label} | ${cells.join(' | ')} | ${(data.ablation.average[variant.id] * 100).toFixed(2)} |`);
  }
  lines.push('');
  lines.push('## Reproduce');
  lines.push('');
  lines.push('```bash');
  lines.push('npm run experiments');
  lines.push('```');
  lines.push('');
  return lines.join('\n');
}
