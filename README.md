# Ballast

**Deadline-aware adaptive concurrency control.**

Ballast is a small limiter that sets how many requests may run at once, using the request deadline as its target. It has no dependencies, runs in Node and the browser from the same engine, and comes with a deterministic simulator, six workloads, an eight-seed benchmark, a paper, tests, and a browser lab.

> Independent research prototype. Not peer reviewed. Simulator results only.

## Headline results

Six simulated workloads (60 s each, 1 ms ticks), twelve controllers, eight seeds per point, 816 simulations. "On-time" means the request finished within its 120 ms deadline.

| Controller | Mean on-time | Kind |
| --- | ---: | --- |
| **Ballast** | **86.14%** | deadline zones + late-rate deadband |
| Fixed 12 | 81.28% | best fixed limit on average |
| Fixed 16 | 81.12% | fixed |
| Vegas | 80.77% | adaptive baseline |
| Fixed 8 | 77.00% | fixed |
| AIMD | 76.45% | adaptive baseline |
| Fixed 24 | 76.27% | fixed |
| Gradient2 | 72.17% | adaptive baseline |

Key points from `results/tables.md`:

- **Capacity dip** (8 → 3 → 8 workers): Ballast 78.06% on time, against 67.15% for the best fixed limit, 77.48% for AIMD, 63.07% for Gradient2. Ballast's p95 latency is 109 ms; Fixed 16's is 228 ms and Gradient2's is 470 ms.
- **Heavy-tailed service** (log-normal σ = 0.7, about 6% of single-request service times exceed the deadline even with no queue): Ballast 87.70%, against 88.69% for the best fixed limit, 69.62% for Vegas, and 35.42% for AIMD. Removing the late-rate deadband drops Ballast to 29.4% on this workload.
- **Not first everywhere.** On steady load, quiet-then-surge, and heavy-tailed service, a well-chosen fixed limit or AIMD is 0.3 to 1.5 points ahead of Ballast. The paper reports this openly.
- **Ablation.** Full Ballast 86.14% mean; no late-rate deadband 75.10%; no guard band 85.36%; fixed 0.75 cut 86.10%; no deadband, no guard, fixed cut 74.86%. The proportional cut is neutral against a fixed cut in these tests; the deadband is the rule with the largest effect.

Read [PAPER.md](PAPER.md) for the method, prior art, and full limitations. Raw numbers are in [results/results.json](results/results.json) and tables in [results/tables.md](results/tables.md).

## How it works

Every 250 ms, Ballast reads the last window of completions and updates one integer limit `L` (start 8, bounds 1–64):

```text
if no completions: hold

late_share = late / completions
if late_share > 0.20:                       # broad lateness
    L = max(1, floor(L * clamp(D / p90, 0.5, 0.9)))
else if p90 > 0.80 * D:                     # guard band
    hold L
else if inflight * 2 >= L:                  # clean and busy
    L = min(64, L + 1)
```

- **Clean band** (`p90 ≤ 0.8D`): probe up by one when the limiter is busy.
- **Guard band** (`0.8D < p90 ≤ D`): hold. There is room for the current tail, but no evidence that more concurrency fits.
- **Broad lateness** (more than 20% of completions are late): cut in proportion to `D / p90`, clamped to `[0.5, 0.9]`.
- **Late-rate deadband** (`0.20`): a narrow late tail does not trigger a cut. This stops the limit collapsing when some lateness is caused by heavy service times and cannot be fixed by concurrency.

Default parameters: `softFraction = 0.8`, `lateDeadband = 0.2`, `proportionalCut = true`, `initialLimit = 8`, `min = 1`, `max = 64`, window 250 ms, deadline 120 ms in all workloads.

Prior art: TCP Vegas, Netflix's concurrency-limits (Vegas, Gradient2, AIMD), Envoy's adaptive concurrency filter, Uber's Cinnamon Auto-Tuner, and Little's law. The baselines here are independent JavaScript adaptations to 250 ms windows, not production ports. Ballast's narrow contribution is the deadline-zone rule, the late-rate deadband, and an open benchmark.

## Quick start

Requires Node.js 22 or newer. No dependencies, so no install step is needed.

```bash
npm test              # 22 tests
npm run experiments   # rebuilds results/results.json and results/tables.md (~8 s)
npm run demo          # http://127.0.0.1:4350 (or set DEMO_PORT)
npm run check         # syntax check for source and browser code
```

The demo server binds to `127.0.0.1` only. If `results/results.json` is missing, run `npm run experiments` first.

## Browser lab

`npm run demo` starts a small zero-dependency server. The page shows:

- Six workload buttons, a baseline selector (any fixed limit, AIMD, Vegas, or Gradient2), and a seed input.
- Scorecards for Ballast and the baseline: on-time rate, goodput, p95 latency, mean limit, late, and rejected.
- Live SVG charts: limit over time with server worker count, p90 latency against the clean/guard/deadline bands, and the outcome mix.
- Static results charts from `results/results.json`: mean on-time ranking, per-workload heatmap, and the ablation.

The browser imports `/src/ballast.js` — the same simulator and controller classes the Node experiments and tests use. Nothing is sent off the page.

## Project layout

| Path | Purpose |
| --- | --- |
| `src/ballast.js` | Controllers (`FixedLimit`, `AimbLimit`, `VegasLimit`, `GradientLimit`, `BallastLimit`), simulator, six scenarios |
| `src/experiments.js` | Benchmark runner, seeds, ablation variants |
| `src/tables.js` | Markdown tables from results |
| `scripts/run-experiments.js` | Writes `results/results.json` and `results/tables.md` |
| `scripts/demo.js` | Starts the demo server |
| `src/server.js` | Static server and read-only routes |
| `public/` | Browser lab (`index.html`, `styles.css`, `app.js`, `favicon.svg`) |
| `test/` | 22 Node tests |
| `results/` | Stored benchmark results |
| `PAPER.md` | Technical report with methodology, prior art, and limitations |
| `CITATION.cff` | Citation metadata |
| `LICENSE` | MIT |

## Method in brief

Each workload is a 60 s, 1 ms tick simulation. Arrivals follow a Bernoulli draw per ms at rate `λ(t)`. Service times are log-normal with median `m(t)` and shape σ. Up to `C(t)` workers process one request each from a FIFO queue. A request is rejected at once if the in-flight count is already at the limit. It is on time if latency ≤ deadline. All controllers in a scenario and seed see the same arrivals and service draws (common random numbers). Seeds: `11, 23, 37, 41, 53, 67, 79, 97`; reported values are means over eight seeds.

Workloads: steady load, capacity dip, service slowdown, quiet then surge, heavy-tailed service, and fast flapping. All have a 120 ms deadline. See [PAPER.md](PAPER.md) Section 4 for the exact schedules and baseline adaptations.

## Tests

`npm test` runs 22 tests covering:

- Ballast's three zones, cut clamping, deadband behaviour, app-limited guard, and ablation switches.
- Simulator determinism, common random numbers, outcome-count conservation, and series bucket structure.
- Workload configuration, Ballast's advantage on the capacity dip, the heavy-tail deadband effect, and the baseline comparison.
- Experiment structure, determinism, and Markdown table generation.

The unit tests take milliseconds; the experiment tests run the full benchmark once (one seed) and finish in about 10 seconds.

## Limitations

- Simulator only; no live service, network, or production trace.
- Baselines are windowed JavaScript adaptations of published algorithms, not exact ports.
- Arrivals use one Bernoulli draw per ms; server model is a single FIFO queue with identical workers.
- All requests share one deadline; no deadline-aware admission inside the server queue.
- Parameters and workloads were tuned and evaluated on the same six scenarios and seeds; no held-out workloads.
- Low-traffic windows make p90 noisy; not tested.
- Not peer reviewed.

The paper gives the full list (Section 7).

## License and attribution

MIT License © 2026 Uditha Manohara Prasad. See [LICENSE](LICENSE).

Baseline algorithms are based on published work: TCP Vegas (Brakmo et al., 1994) and Netflix's `concurrency-limits` (Apache-2.0). No Netflix code is included; `AimbLimit`, `VegasLimit`, and `GradientLimit` in `src/ballast.js` are independent JavaScript adaptations to the simulator's window. References are in [PAPER.md](PAPER.md#references).
