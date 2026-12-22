# Ballast benchmark tables

Generated 2026-12-22 on Node v26.13.0. Means over 8 seeds.
Each simulation is 60 s at 1 ms resolution. Deadline is stated per scenario.
On-time = completed with latency <= deadline. Rejected = turned away at the limit before service.

## Summary across scenarios

| Controller | Mean on-time across scenarios | Best scenario | Weakest scenario |
| --- | ---: | --- | --- |
| Ballast | 86.14% | Steady load (98.3%) | Fast flapping (70.7%) |
| Fixed 12 | 81.28% | Steady load (95.9%) | Fast flapping (56.9%) |
| Fixed 16 | 81.12% | Steady load (98.6%) | Fast flapping (57.8%) |
| Vegas | 80.77% | Steady load (98.7%) | Fast flapping (64.5%) |
| Fixed 8 | 77.00% | Quiet then surge (85.4%) | Fast flapping (63.4%) |
| AIMD | 76.45% | Steady load (98.8%) | Heavy-tailed service (35.4%) |
| Fixed 24 | 76.27% | Steady load (98.9%) | Fast flapping (57.3%) |
| Gradient2 | 72.17% | Steady load (97.9%) | Fast flapping (57.7%) |
| Fixed 32 | 69.93% | Steady load (98.0%) | Quiet then surge (53.8%) |
| Fixed 6 | 65.72% | Quiet then surge (75.6%) | Fast flapping (57.1%) |
| Fixed 4 | 49.03% | Quiet then surge (59.6%) | Heavy-tailed service (44.9%) |
| Fixed 2 | 26.47% | Quiet then surge (33.9%) | Heavy-tailed service (23.2%) |

## Steady load

One service with 8 workers and constant load just under its capacity. The limit should find a safe operating point without over-queueing.

- Deadline: 120 ms
- Capacity: 0s: 8
- Arrival rate: 0s: 170/s
- Service time: 0s: 40 ms

| Controller | On-time | Goodput (req/s) | Late | Rejected | p95 latency (ms) | p99 latency (ms) | Mean limit |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Fixed 2 | 24.89% | 42.2 | 0.00% | 75.10% | 65.5 | 79.8 | 2.00 |
| Fixed 4 | 47.93% | 81.3 | 0.00% | 52.04% | 65.4 | 80.4 | 4.00 |
| Fixed 6 | 67.88% | 115.2 | 0.01% | 32.07% | 65.4 | 80.6 | 6.00 |
| Fixed 8 | 83.50% | 141.7 | 0.01% | 16.44% | 65.4 | 80.8 | 8.00 |
| Fixed 12 | 95.93% | 162.7 | 0.02% | 3.99% | 73.3 | 88.9 | 12.00 |
| Fixed 16 | 98.63% | 167.3 | 0.08% | 1.22% | 82.6 | 99.3 | 16.00 |
| Fixed 24 | 98.87% | 167.7 | 0.92% | 0.14% | 96.8 | 119.0 | 24.00 |
| Fixed 32 | 97.99% | 166.2 | 1.93% | 0.01% | 102.0 | 128.9 | 32.00 |
| AIMD | 98.81% | 167.6 | 0.41% | 0.70% | 90.5 | 111.0 | 20.71 |
| Vegas | 98.66% | 167.4 | 0.60% | 0.67% | 91.8 | 114.1 | 21.48 |
| Gradient2 | 97.94% | 166.2 | 1.55% | 0.44% | 98.9 | 126.1 | 28.67 |
| Ballast | 98.32% | 166.8 | 1.22% | 0.38% | 97.3 | 122.3 | 25.64 |

Best fixed limit in hindsight: **fixed-24** (98.87% on-time).

## Capacity dip

Capacity drops from 8 to 3 workers for 20 seconds, then recovers. Offered load stays at 170 req/s. The controller must cut fast and recover fast.

- Deadline: 120 ms
- Capacity: 0s: 8 → 20s: 3 → 40s: 8
- Arrival rate: 0s: 170/s
- Service time: 0s: 40 ms

| Controller | On-time | Goodput (req/s) | Late | Rejected | p95 latency (ms) | p99 latency (ms) | Mean limit |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Fixed 2 | 24.89% | 42.2 | 0.00% | 75.10% | 65.5 | 79.8 | 2.00 |
| Fixed 4 | 45.56% | 77.3 | 0.01% | 54.40% | 72.0 | 88.8 | 4.00 |
| Fixed 6 | 59.21% | 100.4 | 0.18% | 40.57% | 90.9 | 109.1 | 6.00 |
| Fixed 8 | 67.15% | 113.9 | 2.69% | 30.11% | 116.6 | 137.0 | 8.00 |
| Fixed 12 | 64.36% | 109.2 | 13.70% | 21.88% | 171.6 | 194.6 | 12.00 |
| Fixed 16 | 65.77% | 111.6 | 14.16% | 20.00% | 228.3 | 251.9 | 16.00 |
| Fixed 24 | 65.75% | 111.6 | 15.04% | 19.13% | 339.5 | 367.1 | 24.00 |
| Fixed 32 | 64.71% | 109.8 | 16.20% | 19.01% | 453.8 | 483.3 | 32.00 |
| AIMD | 77.48% | 131.5 | 2.10% | 20.35% | 107.4 | 156.4 | 14.88 |
| Vegas | 77.08% | 130.8 | 2.99% | 19.87% | 111.1 | 229.8 | 16.64 |
| Gradient2 | 63.07% | 107.0 | 17.58% | 19.28% | 469.5 | 609.1 | 34.12 |
| Ballast | 78.06% | 132.4 | 1.83% | 20.04% | 108.8 | 135.3 | 16.72 |

Best fixed limit in hindsight: **fixed-8** (67.15% on-time).

## Service slowdown

Workers stay in place but each request gets slower for 20 seconds. Offered load is 130 req/s, which is above capacity during the slowdown.

- Deadline: 120 ms
- Capacity: 0s: 8
- Arrival rate: 0s: 130/s
- Service time: 0s: 40 ms → 20s: 68 ms → 40s: 40 ms

| Controller | On-time | Goodput (req/s) | Late | Rejected | p95 latency (ms) | p99 latency (ms) | Mean limit |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Fixed 2 | 27.02% | 35.0 | 0.22% | 72.75% | 87.6 | 116.3 | 2.00 |
| Fixed 4 | 51.26% | 66.4 | 0.37% | 48.32% | 88.5 | 115.0 | 4.00 |
| Fixed 6 | 70.92% | 91.8 | 0.57% | 28.44% | 89.5 | 116.9 | 6.00 |
| Fixed 8 | 84.54% | 109.5 | 0.72% | 14.66% | 90.0 | 117.6 | 8.00 |
| Fixed 12 | 91.08% | 117.9 | 3.13% | 5.70% | 111.9 | 142.0 | 12.00 |
| Fixed 16 | 82.99% | 107.5 | 12.35% | 4.58% | 144.9 | 175.0 | 16.00 |
| Fixed 24 | 68.81% | 89.1 | 26.87% | 4.24% | 214.3 | 246.0 | 24.00 |
| Fixed 32 | 67.05% | 86.8 | 28.75% | 4.12% | 286.0 | 317.1 | 32.00 |
| AIMD | 86.83% | 112.4 | 1.26% | 11.82% | 95.0 | 128.4 | 13.65 |
| Vegas | 82.76% | 107.2 | 2.16% | 15.00% | 100.1 | 146.9 | 15.15 |
| Gradient2 | 67.46% | 87.4 | 28.48% | 3.98% | 427.3 | 502.5 | 38.15 |
| Ballast | 90.79% | 117.6 | 2.34% | 6.78% | 105.4 | 138.6 | 15.02 |

Best fixed limit in hindsight: **fixed-12** (91.08% on-time).

## Quiet then surge

Load rises from 70 to 220 req/s for 15 seconds, then falls back. Capacity stays at 8 workers. The controller must not grow into a deep queue during the surge.

- Deadline: 120 ms
- Capacity: 0s: 8
- Arrival rate: 0s: 70/s → 20s: 220/s → 35s: 70/s
- Service time: 0s: 40 ms

| Controller | On-time | Goodput (req/s) | Late | Rejected | p95 latency (ms) | p99 latency (ms) | Mean limit |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Fixed 2 | 33.91% | 36.3 | 0.00% | 66.07% | 65.9 | 81.1 | 2.00 |
| Fixed 4 | 59.60% | 63.8 | 0.00% | 40.36% | 65.8 | 80.6 | 4.00 |
| Fixed 6 | 75.63% | 80.9 | 0.01% | 24.32% | 65.6 | 80.9 | 6.00 |
| Fixed 8 | 85.36% | 91.3 | 0.01% | 14.59% | 65.8 | 80.5 | 8.00 |
| Fixed 12 | 91.84% | 98.3 | 0.04% | 8.08% | 74.4 | 89.9 | 12.00 |
| Fixed 16 | 92.84% | 99.3 | 0.22% | 6.90% | 91.4 | 107.8 | 16.00 |
| Fixed 24 | 81.67% | 87.4 | 11.78% | 6.50% | 132.8 | 149.4 | 24.00 |
| Fixed 32 | 53.79% | 57.6 | 39.73% | 6.44% | 175.4 | 192.8 | 32.00 |
| AIMD | 92.53% | 99.0 | 0.55% | 6.87% | 97.0 | 114.9 | 14.65 |
| Vegas | 92.02% | 98.5 | 0.05% | 7.89% | 77.1 | 93.5 | 14.15 |
| Gradient2 | 63.29% | 67.7 | 30.63% | 6.04% | 265.4 | 294.9 | 37.12 |
| Ballast | 91.32% | 97.7 | 1.99% | 6.65% | 110.5 | 128.5 | 17.17 |

Best fixed limit in hindsight: **fixed-16** (92.84% on-time).

## Heavy-tailed service

Service time has a heavy right tail (log-normal, σ = 0.7). About 6% of requests take longer than the deadline even with no queue. A good controller must keep throughput instead of collapsing.

- Deadline: 120 ms
- Capacity: 0s: 8
- Arrival rate: 0s: 140/s
- Service time: 0s: 40 ms median (σ = 0.7)

| Controller | On-time | Goodput (req/s) | Late | Rejected | p95 latency (ms) | p99 latency (ms) | Mean limit |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Fixed 2 | 23.24% | 32.4 | 1.41% | 75.33% | 126.0 | 204.5 | 2.00 |
| Fixed 4 | 44.89% | 62.6 | 2.68% | 52.39% | 125.4 | 203.3 | 4.00 |
| Fixed 6 | 63.56% | 88.7 | 3.88% | 32.51% | 126.3 | 203.9 | 6.00 |
| Fixed 8 | 78.12% | 109.0 | 4.78% | 17.03% | 126.5 | 204.0 | 8.00 |
| Fixed 12 | 87.64% | 122.3 | 6.57% | 5.70% | 134.4 | 211.6 | 12.00 |
| Fixed 16 | 88.69% | 123.8 | 8.69% | 2.53% | 144.9 | 219.6 | 16.00 |
| Fixed 24 | 85.20% | 118.9 | 14.03% | 0.66% | 162.9 | 235.5 | 24.00 |
| Fixed 32 | 81.87% | 114.2 | 17.86% | 0.17% | 178.9 | 250.1 | 32.00 |
| AIMD | 35.42% | 49.4 | 2.12% | 62.44% | 125.5 | 200.0 | 3.14 |
| Vegas | 69.62% | 97.2 | 4.65% | 25.67% | 129.6 | 208.4 | 8.01 |
| Gradient2 | 83.57% | 116.6 | 15.51% | 0.82% | 170.6 | 242.3 | 28.52 |
| Ballast | 87.70% | 122.4 | 7.57% | 4.64% | 140.0 | 216.1 | 13.88 |

Best fixed limit in hindsight: **fixed-16** (88.69% on-time).

## Fast flapping

Capacity alternates between 8 and 3 workers every 5 seconds while offered load stays at 170 req/s. The controller must track a moving target without waiting for timeouts.

- Deadline: 120 ms
- Capacity: 8 workers, 3 workers in 5 s dips every 10 s
- Arrival rate: 0s: 170/s
- Service time: 0s: 40 ms

| Controller | On-time | Goodput (req/s) | Late | Rejected | p95 latency (ms) | p99 latency (ms) | Mean limit |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Fixed 2 | 24.89% | 42.2 | 0.00% | 75.10% | 65.5 | 79.8 | 2.00 |
| Fixed 4 | 44.92% | 76.2 | 0.01% | 55.04% | 73.1 | 89.6 | 4.00 |
| Fixed 6 | 57.10% | 96.9 | 0.22% | 42.64% | 93.1 | 111.1 | 6.00 |
| Fixed 8 | 63.36% | 107.5 | 3.20% | 33.39% | 119.8 | 139.3 | 8.00 |
| Fixed 12 | 56.86% | 96.5 | 17.06% | 26.01% | 175.1 | 196.4 | 12.00 |
| Fixed 16 | 57.79% | 98.0 | 17.70% | 24.44% | 233.3 | 255.6 | 16.00 |
| Fixed 24 | 57.30% | 97.2 | 19.17% | 23.45% | 344.8 | 370.3 | 24.00 |
| Fixed 32 | 54.16% | 91.9 | 22.74% | 23.02% | 457.4 | 485.5 | 32.00 |
| AIMD | 67.60% | 114.7 | 5.63% | 26.70% | 150.4 | 239.1 | 12.13 |
| Vegas | 64.47% | 109.4 | 9.67% | 25.80% | 212.3 | 284.9 | 14.77 |
| Gradient2 | 57.67% | 97.8 | 18.13% | 24.13% | 269.4 | 323.9 | 19.38 |
| Ballast | 70.67% | 119.9 | 2.76% | 26.49% | 111.9 | 233.3 | 11.78 |

Best fixed limit in hindsight: **fixed-8** (63.36% on-time).

## Ablation: on-time rate (%) by scenario

Each row removes or replaces one rule of Ballast. Higher is better.

| Variant | Steady load | Capacity dip | Service slowdown | Quiet then surge | Heavy-tailed service | Fast flapping | Mean |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Ballast (full) | 98.3 | 78.1 | 90.8 | 91.3 | 87.7 | 70.7 | 86.14 |
| No late-rate deadband | 98.8 | 78.6 | 81.1 | 92.6 | 29.4 | 70.1 | 75.10 |
| No guard band | 98.2 | 76.9 | 90.2 | 89.4 | 87.6 | 69.9 | 85.36 |
| Fixed 0.75 cut | 98.4 | 78.0 | 90.9 | 91.5 | 87.7 | 70.0 | 86.10 |
| No deadband, no guard, fixed cut | 98.6 | 77.9 | 80.7 | 92.3 | 31.1 | 68.7 | 74.86 |

## Reproduce

```bash
npm run experiments
```
