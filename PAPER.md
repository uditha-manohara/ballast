# Ballast: Deadline-Aware Adaptive Concurrency Control with a Late-Rate Deadband

**Uditha Manohara Prasad**  
December 2026

*Independent technical report. Not peer reviewed. Code and text are MIT licensed.*

---

## Abstract

A service needs a limit on how many requests may be in flight at once. A limit that is too low rejects work the service could finish on time. A limit that is too high builds a queue, and requests start to miss their deadlines. Fixed limits fail when capacity changes. Adaptive limits compare latency with its own past, or react when timeouts occur.

Ballast is a small adaptive concurrency limiter that uses the application deadline directly. Every 250 ms window it reads the 90th-percentile (p90) latency and the share of completions that finished late. Below 80% of the deadline it probes upward by one. Inside the guard band from 80% to 100% it holds. When more than 20% of completions are late it cuts the limit in proportion to the overshoot, `D / p90`. The 20% cut threshold is a *late-rate deadband*: it treats a narrow late tail as a property of the workload, not as congestion.

I evaluate Ballast in a deterministic queue simulator against eight fixed limits, AIMD, Vegas, and Gradient2 on six workloads, with eight seeds per point (816 simulations). Ballast has the highest mean on-time rate: 86.1%, against 80.8% for Vegas, 76.4% for AIMD, 72.2% for Gradient2, and 83.7% for the best fixed limit chosen in hindsight for each workload. On a capacity dip Ballast finishes 78.1% on time, 10.9 points above the best fixed limit. On heavy-tailed service it finishes 87.7% on time; without the deadband the same controller falls to 29.4%, and AIMD falls to 35.4%. Ballast is not first on every workload: a well-chosen fixed limit or AIMD is 0.3 to 1.5 points ahead on three mostly stationary workloads. The results come from a simulator, not a production service, and the baselines are windowed adaptations. The paper states these limits in full.

---

## 1. Introduction

Concurrency limits are load-shedding tools. A server that accepts more work than it can process does not finish more useful work; it makes every request slower. Little's law [2] relates the number of requests in a system to the arrival rate and the time each request spends there. A limiter turns that relationship into a control knob: it keeps the number of in-flight requests near what the service can finish in time, and rejects or queues the rest.

Fixed limits are easy to reason about and hard to operate. The correct limit depends on the service, on the request mix, and on the capacity available at that minute. When capacity drops from eight workers to three, a fixed limit of sixteen builds a queue whose delay is far beyond the request deadline. When traffic rises, a fixed limit that was safe can leave workers idle.

Adaptive limiters remove the fixed constant. TCP Vegas adjusts a congestion window from the difference between the observed round-trip time and its minimum [1]. Netflix's concurrency-limits library applies delay-based and loss-based rules to server concurrency: Vegas estimates queue use from a no-load latency ratio, Gradient2 compares short- and long-term average latency, and AIMD adds to the limit when requests succeed and multiplies it down on a drop or timeout [3, 4]. Envoy and Uber's Cinnamon Auto-Tuner implement related latency-based controllers [5, 6].

Those controllers model congestion through latency *relative to the service's own past latency*, or through failures. A deadline is a different signal. The application already knows how long a request may take. A request that finishes in 90 ms is equally good whether the service's clean latency is 20 ms or 60 ms. A request that finishes in 125 ms is late under a 120 ms deadline even if the service has never been faster.

This report makes three contributions:

1. **A deadline-zone rule.** Ballast sets the limit from where the window's p90 latency sits relative to the deadline: probe below 80% of the deadline, hold between 80% and 100%, and cut above it in proportion to `D / p90`.
2. **A late-rate deadband.** A controller that cuts on any late completion can collapse when the service time itself has a heavy tail. Ballast cuts only when more than 20% of completions in the window are late. This preserves throughput when some lateness is unavoidable and still reacts when lateness is broad.
3. **An open, reproducible benchmark.** The release includes a deterministic simulator, six workloads, eight fixed limits, three adaptive baselines, an ablation, 22 tests, stored results, and a browser lab that imports the same engine.

The novelty is deliberately narrow. Delay-based and loss-based adaptive concurrency control are prior art, as are deadline-aware admission and load shedding. The claim is that a deadline-zone rule with a late-rate deadband is a useful, simple combination, and that its behaviour can be measured openly. No formal stability proof is given.

---

## 2. Related work

**TCP Vegas (1994).** Brakmo, O'Malley and Peterson estimate the bottleneck queue as the expected throughput times the difference between actual and minimum round-trip time. Vegas increases the congestion window when the estimated queue is small and decreases it when the queue is large [1]. The same delay-based reasoning appears in server concurrency limiters.

**Netflix concurrency-limits.** Netflix's library and blog post describe server concurrency as a queueing problem and apply Little's law [2, 3, 4]. The library's limit algorithms include:

- **Vegas:** `queue_use = limit * (1 - rtt_noload / rtt)`. It increases by `log10` steps when queue use is small and decreases when it is large; alpha and beta scale with `log10(limit)`. The no-load RTT is re-probed periodically and otherwise set to the minimum observed RTT.
- **Gradient2:** `gradient = clamp(tolerance * longRtt / shortRtt, 0.5, 1.0)` and `newLimit = limit * gradient + queueSize`, smoothed into the current limit. The long RTT is an exponential average; the tolerance default is 1.5, queue size default is 4, and smoothing default is 0.2.
- **AIMD:** additive increase while requests succeed, multiplicative decrease with a default ratio of 0.9 on a drop or timeout.

**Envoy and Uber Cinnamon.** Envoy ships an adaptive concurrency HTTP filter with a gradient controller [5]. Uber's Cinnamon Auto-Tuner describes an adaptive concurrency controller deployed on production services, based on the Vegas idea with automatic parameter selection [6]. Both show that adaptive limits are practical; both focus on latency relative to a learned baseline.

**Deadline-based admission and load shedding.** A known alternative to concurrency limits is to reject work whose deadline can no longer be met. The deadline in Ballast plays a different role: it is the target of the concurrency loop, not a per-request admission decision. Requests in this simulator are rejected only when the limit is full; there is no deadline-aware admission policy inside the server queue. Combining Ballast with such a policy is left for future work.

Ballast differs from the delay-based controllers in one main way: it does not estimate a no-load latency or a latency gradient. It compares the window's p90 latency with the fixed application deadline. Its deadband exists because a deadline can be unattainable for a fixed share of requests without any congestion.

---

## 3. Ballast

### 3.1 Inputs and state

Ballast runs one control loop per service (or per limit). It reads completed requests in fixed windows of `W = 250 ms`. For each window it computes:

- `n`: number of completions;
- `p90`: the 90th-percentile latency of those completions;
- `late`: number of completions with latency greater than the deadline `D`;
- `inflight`: requests currently in flight at the moment of the update.

State is one integer concurrency limit `L`, with bounds `1 ≤ L ≤ 64`. The initial limit is `L = 8`. The update uses these default parameters:

| Parameter | Symbol | Default | Meaning |
| --- | --- | --- | --- |
| Guard fraction | `g` | 0.8 | Soft target `0.8 D` |
| Late-rate deadband | `δ` | 0.20 | Minimum late share that triggers a cut |
| Cut ratio bounds | `[r_min, r_max]` | `[0.5, 0.9]` | Clamp on `D / p90` |
| Window | `W` | 250 ms | Feedback and update interval |
| Initial limit | `L_0` | 8 | Starting concurrency limit |
| Bounds | `[L_min, L_max]` | `[1, 64]` | Allowed limit range |

### 3.2 Update rule

At each window boundary, after completions for the window are recorded:

```
if n == 0:
    return L

late_share = late / n

if late_share > δ:                          # broad lateness
    ratio = clamp(D / p90, 0.5, 0.9)
    L = max(1, floor(L * ratio))
else if p90 > g * D:                        # guard band
    L = L                                    # hold
else if inflight * 2 >= L:                  # clean and busy
    L = min(64, L + 1)                       # probe upward
```

The three branches are the three zones:

- **Clean (`p90 ≤ 0.8 D`).** The slow tail still has at least 20% of the deadline as room. If the limiter is busy (`inflight * 2 >= L`), the controller adds one request. If the limiter is idle, it does not grow: low in-flight count means the offered load, not the limit, is the constraint.
- **Guard (`0.8 D < p90 ≤ D`, late share ≤ δ).** There is room for a small queue, but no evidence that more in-flight work would fit. The limit is held. Any late completions in this zone must be narrow enough to stay under the deadband.
- **Broad lateness (`late_share > δ`).** More than one in five completions missed the deadline. The controller shrinks the limit by `D / p90`, clamped to `[0.5, 0.9]`. If the observed tail is 1.5× the deadline, the ratio is about 0.67; if it is 3× the deadline, the ratio floors at 0.5. The cut is applied once per window; the next window measures the result.

A late share above 20% implies that the p90 latency is above the deadline for any sample of reasonable size, so the cut branch and the p90 view agree. The deadband is the only place where the controller deliberately ignores late completions: a late share at or below 20% with p90 inside the guard band produces no cut.

### 3.3 Why these rules

**Why p90 and not mean latency?** The deadline is a tail promise. An average can stay low while one request in ten is late. The p90 asks whether the slow tail fits.

**Why a guard band instead of probing until the deadline?** Probing directly to the deadline leaves no room for the random burst that arrives just after the probe. Holding between 80% and 100% keeps the limit inside a region that already satisfies the deadline while avoiding repeated probe-and-cut cycles at the boundary.

**Why a proportional cut?** A capacity drop from 8 workers to 3 needs a large cut; a small queue needs a small one. A fixed multiplicative backoff either over-cuts mild congestion or under-cuts a severe drop. `D / p90` is a cheap proxy for the needed correction: the further the tail is past the deadline, the more the limit is reduced. In the experiments, a fixed 0.75 cut performs nearly the same (Section 5.4), so this rule should be read as a simple scaling, not as a proven advantage.

**Why a late-rate deadband?** Suppose service time is log-normal with median 40 ms and σ = 0.7. With no queue at all, about 5.8% of requests take longer than 120 ms. A controller that cuts on every late completion sees an unfixable signal and shrinks the limit toward 1. That converts a 6% unavoidable late tail into a 60% rejection problem. The deadband makes the controller ask whether lateness is *broad* before it trades throughput for queue reduction. The cost is that the controller can tolerate up to 20% late completions in a window before it cuts; in workloads where lateness is queue-driven, the guard band normally stops the limit before that point is reached. Section 5.4 measures both sides.

**Why a 250 ms window?** It is short enough to react within a small fraction of the 60 s test episode, and long enough to collect tens of completions at the arrival rates used here. Real deployments would need to handle low-traffic windows where `n` is small and p90 is noisy. That case is not tested here.

---

## 4. Simulator and methodology

### 4.1 Model

The simulator is a deterministic, tick-based queue model with a 1 ms tick. Time runs for 60 s in every scenario. Each request has the same deadline `D = 120 ms`.

For each tick `t`:

1. Requests whose service completes at `t` are recorded. Latency is `t - arrival`. A completion is on time when `latency ≤ D`.
2. At every multiple of 250 ms, the controller receives window statistics and returns a new integer limit for later admissions.
3. New arrivals occur with probability `λ(t) / 1000` per tick, where `λ(t)` is the arrival rate in requests per second. (This is a discrete-time Bernoulli arrival process, not a continuous-time Poisson process.)
4. If the current in-flight count is below the limit, the request is admitted to a single FIFO queue for the server. Otherwise it is rejected at once and occupies no server time.
5. Up to `C(t)` worker slots are busy. An admitted request starts when a worker is free and finishes `service` ms later. Service time is drawn from a log-normal distribution with median `m(t)` and shape σ: `service = max(1, round(m(t) * exp(σ * Z)))`, where `Z` is standard normal.

The outcome categories for a request are: on time, late (completed after the deadline), rejected (turned away at the limit before service), or unfinished (still in flight when the run ends). The main metric is the **on-time rate**: on-time completions divided by all arrivals. Secondary metrics are goodput (on-time completions per second), late rate, reject rate, p95 latency of completions, and mean limit.

### 4.2 Common random numbers

Within one scenario and seed, every controller sees exactly the same arrival decisions and service-time draws. Arrivals use a seeded PRNG before any controller decision; service time is drawn at arrival for every request, whether or not the request is admitted. Changing the controller therefore changes only which requests are admitted, not the event stream. This gives paired comparisons and removes sampling noise from the difference between two controllers.

Seeds are `11, 23, 37, 41, 53, 67, 79, 97`. Reported values are arithmetic means over the eight seeds. No confidence intervals or significance tests are reported; the stored per-seed simulator is deterministic, so anyone can extend the seed set.

### 4.3 Workloads

| Workload | Workers `C(t)` | Arrivals `λ(t)` | Service median `m(t)` | σ | Deadline |
| --- | --- | --- | --- | ---: | ---: |
| Steady load | 8 | 170/s | 40 ms | 0.3 | 120 ms |
| Capacity dip | 8 → 3 at 20 s → 8 at 40 s | 170/s | 40 ms | 0.3 | 120 ms |
| Service slowdown | 8 | 130/s | 40 → 68 ms at 20 s → 40 at 40 s | 0.3 | 120 ms |
| Quiet then surge | 8 | 70/s → 220/s at 20 s → 70/s at 35 s | 40 ms | 0.3 | 120 ms |
| Heavy-tailed service | 8 | 140/s | 40 ms | 0.7 | 120 ms |
| Fast flapping | 8, with 3-worker dips in 8–13 s, 18–23 s, 28–33 s, 38–43 s, 48–53 s | 170/s | 40 ms | 0.3 | 120 ms |

With σ = 0.3 the mean service time is about 41.8 ms, so 8 workers can finish about 191 requests/s and 3 workers about 72 requests/s. With σ = 0.7 the mean is about 51.1 ms, so 8 workers can finish about 157 requests/s; the 140/s arrival rate is about 89% of that capacity. About 5.8% of individual service times exceed 120 ms even with no queue.

### 4.4 Controllers

All controllers start at limit 8 and are bounded to `[1, 64]`. Fixed limits are 2, 4, 6, 8, 12, 16, 24, and 32. The adaptive baselines are adapted from the public Netflix concurrency-limits implementations [3, 4] to the simulator's 250 ms feedback window and integer limit updates:

- **AIMD.** On a window with at least one late completion, the limit is multiplied by 0.9 and floored. Otherwise, if the limiter is busy (`inflight * 2 >= limit`), the limit increases by 1. Late completions act as timeout/drop signals.
- **Vegas.** The no-load RTT baseline is the window mean latency, updated as the minimum of the previous baseline drifting upward by 0.1% per window and the current mean. `queue = ceil(limit * (1 - minRtt / meanLatency))`. The step and thresholds follow the public Vegas structure with `root = max(1, floor(log10(max(10, limit))))`: increase by `beta = 6 * root` if `queue ≤ root`, increase by `root` if `queue < alpha = 3 * root`, decrease by `root` if `queue > beta` or if a late completion occurred, otherwise hold. The controller does not grow when app-limited.
- **Gradient2.** Short RTT is the window mean latency. Long RTT is an exponential average with per-window weight `min(0.5, n / 600)`, so it is equivalent to the library's 600-sample average when samples are grouped into windows. If `long / short > 2`, the long average is multiplied by 0.95. `gradient = clamp(1.5 * longRtt / shortRtt, 0.5, 1.0)`, `candidate = limit * gradient + 4`, and the new limit is `0.8 * limit + 0.2 * candidate`, floored and bounded. The controller does not grow when app-limited.

These are independent JavaScript adaptations, not the production libraries. Window length, aggregation (mean latency vs per-request RTT), and app-limited checks can change baseline performance. The comparison should be read with that in mind.

### 4.5 Ablation variants

Five variants isolate parts of Ballast:

- **Ballast (full):** defaults above.
- **No late-rate deadband:** `δ = 0` (cuts whenever any completion is late and the cut branch applies).
- **No guard band:** guard fraction `g = 1.0` (probes whenever `p90 ≤ D`, with no hold zone).
- **Fixed 0.75 cut:** the cut ratio is always 0.75 instead of `D / p90`.
- **Plain:** no deadband, no guard band, fixed 0.75 cut.

### 4.6 Reproducibility

The simulator and controllers live in `src/ballast.js`; the benchmark runner is `scripts/run-experiments.js`; the stored results are `results/results.json` and `results/tables.md`. The final run reported here executed 816 simulations in 7,649 ms on Node v26.13.0 (2026-12-22): 12 controllers × 6 workloads × 8 seeds = 576 simulations, plus 5 ablation variants × 6 workloads × 8 seeds = 240. The project has no dependencies.

---

## 5. Results

### 5.1 Mean on-time rate

The table ranks all twelve controllers by mean on-time rate across the six workloads.

| Controller | Mean on-time | Note |
| --- | ---: | --- |
| **Ballast** | **86.14%** | deadline zones + deadband |
| Fixed 12 | 81.28% | best single fixed limit on average |
| Fixed 16 | 81.12% | fixed |
| Vegas | 80.77% | adaptive baseline |
| Fixed 8 | 77.00% | fixed |
| AIMD | 76.45% | adaptive baseline |
| Fixed 24 | 76.27% | fixed |
| Gradient2 | 72.17% | adaptive baseline |
| Fixed 32 | 69.93% | fixed |
| Fixed 6 | 65.72% | fixed |
| Fixed 4 | 49.03% | fixed |
| Fixed 2 | 26.47% | fixed |

The per-workload best fixed limit, chosen in hindsight, has a mean of 83.66% across the six workloads. Ballast exceeds that oracle mean by 2.48 points, but not because it wins every workload: the oracle is a different fixed limit in each row and cannot adapt. On the capacity dip and fast flapping, every fixed limit pays for its inability to move.

### 5.2 Per-workload results

On-time rate (%). The best value in each row is bold.

| Workload | Ballast | Vegas | AIMD | Gradient2 | Best fixed in hindsight |
| --- | ---: | ---: | ---: | ---: | ---: |
| Steady load | 98.32 | 98.66 | 98.81 | 97.94 | **98.87** (Fixed 24) |
| Capacity dip | **78.06** | 77.08 | 77.48 | 63.07 | 67.15 (Fixed 8) |
| Service slowdown | 90.79 | 82.76 | 86.83 | 67.46 | **91.08** (Fixed 12) |
| Quiet then surge | 91.32 | 92.02 | 92.53 | 63.29 | **92.84** (Fixed 16) |
| Heavy-tailed service | 87.70 | 69.62 | 35.42 | 83.57 | **88.69** (Fixed 16) |
| Fast flapping | **70.67** | 64.47 | 67.60 | 57.67 | 63.36 (Fixed 8) |

Key readings:

- **Capacity dip.** Ballast finishes 78.06% on time with 1.8% late and 20.0% rejected; its p95 completion latency is 109 ms and its mean limit is 16.7. AIMD is close at 77.48% (p95 107 ms), Vegas at 77.08% (p95 111 ms). Fixed 16 finishes 65.77% on time with 14.2% late and p95 228 ms; Gradient2 falls to 63.07% with p95 470 ms. The cap for this workload is about 80%: during the 20 s dip the service can finish about 72 requests/s against 170/s of arrivals, so no controller can finish all on time.
- **Service slowdown.** Ballast adapts to 90.79%, within 0.3 points of the best fixed limit for this exact workload (Fixed 12, 91.08%). AIMD reaches 86.83%, Vegas 82.76%, Gradient2 67.46%.
- **Quiet then surge.** Ballast is 1.5 points behind the best fixed limit (Fixed 16, 92.84%) and 1.2 points behind AIMD (92.53%). It reacts to the surge without generating the high late rate that Fixed 24 (11.8% late) and Gradient2 (30.6% late) show.
- **Heavy-tailed service.** Ballast reaches 87.70%, close to the best fixed limit (Fixed 16, 88.69%) and far above the adaptive baselines. AIMD collapses to 35.42% with 62.4% rejected and a mean limit of 3.1; Vegas reaches 69.62%; Gradient2 stays at 83.57% but with 15.5% late completions.
- **Fast flapping.** Ballast is highest at 70.67%, 3.1 points above AIMD, 5.9 points above Fixed 8, and 6.2 points above Vegas. Its mean limit is 11.8; AIMD's is 12.1, but AIMD's p95 latency is 150 ms against Ballast's 112 ms.
- **Steady load.** All adaptive controllers and Fixed 16/24 are within one point of each other (Fixed 24 is highest at 98.87%). Ballast finishes 0.55 points below Fixed 24 and 0.49 below AIMD. This workload does not distinguish the good controllers.

Full tables, including goodput, late rate, reject rate, p95 and p99 latency, and mean limit for every controller and workload, are in `results/tables.md`.

### 5.3 Where the limit goes

The lab charts show the mechanism. On the capacity dip with seed 11, Ballast probes to about 26 during the first 20 s, holds near that level when the latency tail sits in the guard band, then cuts from 26 to 4 within two windows after workers drop to 3. It settles around 6 to 7 during the dip, with p90 latency near 90 to 110 ms, and climbs to 13 within two seconds of recovery. Fixed 16 stays at 16 throughout the dip, builds a queue, and finishes 14.2% of completions late. Gradient2's long-horizon average RTT lags the drop; its mean limit on this workload is 34.1 and its p95 latency is 470 ms.

On heavy-tailed service, Ballast's limit settles around 14. The unavoidable service tail keeps a small share of completions late, but the share stays under the 20% deadband most of the time, so the controller does not cut toward 1. AIMD sees late completions in nearly every window and multiplies its limit down to about 3, rejecting most arrivals.

### 5.4 Ablation

Mean on-time rate across the six workloads, and on-time rate on the two workloads where the rules separate most clearly:

| Variant | Mean | Steady | Dip | Slowdown | Surge | Heavy tail | Flap |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **Ballast (full)** | **86.14** | 98.3 | 78.1 | 90.8 | 91.3 | 87.7 | 70.7 |
| No late-rate deadband | 75.10 | 98.8 | 78.6 | 81.1 | 92.6 | 29.4 | 70.1 |
| No guard band | 85.36 | 98.2 | 76.9 | 90.2 | 89.4 | 87.6 | 69.9 |
| Fixed 0.75 cut | 86.10 | 98.4 | 78.0 | 90.9 | 91.5 | 87.7 | 70.0 |
| Plain (no deadband, no guard, fixed cut) | 74.86 | 98.6 | 77.9 | 80.7 | 92.3 | 31.1 | 68.7 |

- **Deadband.** Removing it costs 11.0 points of mean on-time rate. Almost all of that loss is on heavy-tailed service, where the full controller scores 87.7% and the no-deadband version scores 29.4%. Without the deadband, the other rules are close to the plain variant. The deadband also slightly improves the mean on the flap workload; on the dip it is essentially neutral (78.1% vs 78.6% without it).
- **Guard band.** Removing it costs 0.8 points on average. The loss is concentrated on the dip (76.9% vs 78.1%), the surge (89.4% vs 91.3%), and flapping (69.9% vs 70.7%). On steady load it makes no practical difference.
- **Proportional cut.** A fixed 0.75 cut scores 86.10% against 86.14% for the `D / p90` rule. The difference is within seed noise and does not support a claim that proportional cutting is better on this benchmark. It is kept because it adapts to the size of the overshoot with no extra parameter beyond the clamp, but the ablation should be reported as neutral.

An ablation is not a proof of causality. The no-deadband variants also expose a fragility in the baseline AIMD controller: any rule that cuts on a bare late completion will do badly when some lateness cannot be fixed by concurrency.

---

## 6. Parameters and tuning

The final defaults (`g = 0.8`, `δ = 0.20`, cut clamp `[0.5, 0.9]`, window 250 ms, initial limit 8) were chosen with small pilot sweeps on the same workloads using four seeds (11, 23, 37, 41), before running the full eight-seed benchmark. Candidate guard fractions ranged from 0.7 to 1.0; candidate deadbands from 0 to 0.3. The value `δ = 0.20` balanced the heavy-tail workload against the capacity dip: smaller deadbands (0.05–0.15) raised heavy-tail performance toward 87% only at the upper end and lowered it sharply below 0.2, while larger deadbands allowed more late completions on the surge workload. `g = 0.8` was a better average trade-off than 0.7 or 0.85–1.0, though the differences on most workloads were under one point.

Because the final benchmark uses the same workloads and includes the pilot seeds, the reported Ballast numbers are slightly optimistic. They are not evaluated on held-out scenarios. This is a prototype result, not a tuned production system.

---

## 7. Limitations

1. **Simulator only.** No live service, real network, or production trace was used. The conclusions describe the model in Section 4.1, not any particular system.
2. **Simple queueing model.** One FIFO queue, identical workers, independent log-normal service times, a single deadline for every request, and instantaneous capacity changes. Real services have multiple endpoints, dependent calls, retries, priority classes, and correlated latency. Deadline-aware admission, which could reject a request once it is doomed, is not modelled inside the server queue.
3. **Arrival process.** Arrivals use a Bernoulli draw per millisecond, not a true Poisson process. At rates up to 500/s this gives at most one arrival per tick; burst loads above a few hundred per second would need a different generator.
4. **Adapted baselines.** AIMD, Vegas, and Gradient2 are windowed JavaScript adaptations of the public Netflix algorithms, not exact ports. Netflix's implementations update per RTT sample and include smoothing, probing, and exception-handling details that are simplified here. A production port could rank differently.
5. **Tuned parameters and limited seeds.** Eight seeds and six hand-written workloads are enough to see large effects (the deadband on heavy tails) but not to estimate small differences (the proportional cut versus a fixed cut). No confidence intervals or formal tests are reported.
6. **Low-traffic windows.** The p90 of a small number of completions is noisy. Ballast returns early when a window has no completions, but a service with only a few requests per second could need a larger window, a different statistic, or an event-based update. This is untested.
7. **Deadline knowledge.** Ballast needs a per-request (or per-class) deadline and latency measurements. Services without explicit deadlines would need to set one from an SLO or a baseline latency, which reintroduces some tuning.
8. **Not peer reviewed.** This is an independent technical report. Errors and omissions are the author's.

---

## 8. Conclusion

Ballast treats the request deadline as the control target for a concurrency limiter. It probes upward while the slow tail has room, holds inside a guard band, and cuts proportionally when lateness becomes broad. Its late-rate deadband is the rule that separates working from collapsing under heavy-tailed service in this benchmark: 87.7% on time with it, 29.4% without it, against 35.4% for AIMD.

On six simulated workloads, Ballast has the highest mean on-time rate (86.1%) and the best result on the capacity dip and fast flapping workloads. It trails a well-chosen fixed limit or AIMD by at most about one and a half points on the three workloads where those approaches are already close to the achievable rate. The main open questions are held-out workloads, exact baseline implementations, non-uniform deadlines, and deployment in a real service. The simulator, tests, results, and browser lab are public so those questions can be tested.

---

## References

[1] L. S. Brakmo, S. W. O'Malley, and L. L. Peterson. "TCP Vegas: New Techniques for Congestion Detection and Avoidance." *Proceedings of ACM SIGCOMM '94*, *Computer Communication Review* 24(4), 1994, pp. 24–35. DOI: 10.1145/190809.190317.

[2] J. D. C. Little. "A Proof for the Queuing Formula: L = λW." *Operations Research* 9(3), 1961, pp. 383–387. DOI: 10.1287/opre.9.3.383.

[3] Netflix Technology Blog. "Performance Under Load: Adaptive Concurrency Limits @ Netflix." 2018. https://netflixtechblog.com/performance-under-load-3e6fa9a60581

[4] Netflix. "concurrency-limits." GitHub repository, including `Gradient2Limit.java`, `VegasLimit.java`, and `AIMDLimit.java`. https://github.com/Netflix/concurrency-limits (accessed December 2026).

[5] Envoy Proxy. "Adaptive Concurrency." Envoy documentation. https://www.envoyproxy.io/docs/envoy/latest/configuration/http/http_filters/adaptive_concurrency_filter

[6] Uber Engineering. "Cinnamon Auto-Tuner: Adaptive Concurrency in the Wild." 2023. https://www.uber.com/blog/cinnamon-auto-tuner-adaptive-concurrency-in-the-wild/

---

## Appendix A: Reproducing every number

```bash
# Node.js 22 or newer. No dependencies to install.
npm test              # 22 tests
npm run experiments   # writes results/results.json and results/tables.md
npm run demo          # browser lab at http://127.0.0.1:4350
```

The experiment runner is deterministic for fixed seeds. Runtime was 7,649 ms on Node v26.13.0. The generated metadata inside `results/results.json` changes its date, runtime, and Node version when re-run; the metric values stay the same for the seeds in `SEEDS`.

## Appendix B: Source map

| File | Role |
| --- | --- |
| `src/ballast.js` | Controllers, simulator, six workload definitions, shared by Node and browser |
| `src/experiments.js` | Benchmark runner, seeds, ablation variants |
| `src/tables.js` | Markdown table generator |
| `src/server.js` | Zero-dependency static server for the demo |
| `scripts/run-experiments.js` | Runs the benchmark and writes `results/` |
| `scripts/demo.js` | Starts the demo on port 4350 (or `DEMO_PORT`) |
| `public/index.html`, `public/styles.css`, `public/app.js` | Browser load lab |
| `test/ballast.test.js`, `test/experiments.test.js` | Unit tests and engine checks |
| `results/results.json`, `results/tables.md` | Stored results |
