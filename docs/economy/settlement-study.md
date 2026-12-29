# Processing order, waiting and integrity

## Identical effort

Before changing any curve I called the reviewed C2 Quote and applyTicks in sequence with 5,000 different accounts at time zero, 10 accepted raw each. First = **1.666666660 m**, last = **0.000333432 m**, ratio **4,998.519×**. The first 50 capture **49.468%** of depth for 1% of work. Their share is harmonic because a growing distinct count prices each successive sender more dearly.

All cases below have 5,000 accounts. Each cell is median first-to-last geological ratio / first 1% share. Ordered is deterministic. Randomized simultaneous ties give identical position statistics under every policy. Latency spreads arrivals 75–1,499 ms. Offset uses 1,700–3,124 ms across a bucket boundary. Stagger uses a minute. Twenty seeded trials per randomized cell. A repeated identity's position changes, but shuffling transfers the advantage. For example account zero gets 0.000335–0.001738 m across the random simultaneous trials.

| Policy | Together | Latency | Offset | Stagger |
|---|---|---|---|---|
| C2 | 4,999 / 49.47% | 4,999 / 49.47% | 4,999 / 49.47% | 4,999 / 49.47% |
| Count floor 25 | 200 / 26.81% | 200 / 26.81% | 200 / 26.81% | 200 / 26.81% |
| Smooth √(N² + 25²) | 200 / 23.99% | 200 / 23.99% | 200 / 23.99% | 200 / 23.99% |
| Closed 500 ms | 1 / 1% | 3.35 / 1.77% | 4.77 / 2.28% | 122 / 20.70% |
| Closed 2 s | 1 / 1% | 1 / 1% | 4.77 / 2.66% | 30.39 / 7.59% |
| Proposed prices, serial | 6,120 / 50.70% | 6,120 / 50.70% | 6,120 / 50.70% | 6,120 / 50.70% |
| **Personal raw score under proposal** | **1 / 1%** | **1 / 1%** | **1 / 1%** | **1 / 1%** |

The first five pricing rows use the original 6× taper. Closing a window prices all arrived positive work with the observed membership at its end, divides distance by effort and introduces up to one window of additional delay. No future roster is supplied. Raw-only ranking works independently of the curve. The larger marginal geological disparity in the proposed row comes partly from integer price rounding at tiny counts. **This recommendation removes the personal advantage while leaving the shared order effect unresolved.** If individual geological attribution must remain competitive or visible as a personal reward, do not adopt serial repricing as a fairness fix.

| Latency case | P10 / P50 / P90 millimeters | Median added wait |
|---|---|---|
| Original | 0.370 / 0.667 / 3.328 | 0 |
| 500 ms | 0.333 / 0.511 / 1.116 | 240 ms |
| 2 s | 0.333 / 0.333 / 0.333 | 1,216 ms |
| Proposed | 0.908 / 1.633 / 8.152 | 0 |

A floor is dangerous for small starts. Repricing proposed accepted histories at a minimum 25 participants moves median viral Crust from 11.07 to 39.42 h at 100 scheduled. On three 1,000-player simultaneous traces the 2 s alternative changes median Crust from 18.67 to 19.20 h. Distributed shifts 7.39 to 7.42 h. These are first-crossing sensitivities, not full feedback simulations. Batching needs durable staged receipts, a reliable close operation and restart-safe apportionment during scale-to-zero. Keep the simpler ongoing settlement unless product requires personal meter attribution.

## Delaying the same accepted work

Ten exact 100-account histories per row, new seeds. Move one already accepted packet along the recorded server quote history at a time. Compare identical raw using the entry quote and the last posted price by the delayed time. Exclude delays reaching or passing world end. Ratios are median volume-weighted delayed / immediate yield, worst is the maximum single 24 h ratio. Returns isolate packets after offline earnings.

| Traffic | 6 h | 24 h | 24 h returns | Worst | Eligible / excluded at 24 h |
|---|---|---|---|---|---|
| Distributed | 0.992 | 0.977 | 0.980 | 2.34 | 182,106 / 7,743 |
| Simultaneous | 0.997 | 0.989 | 0.984 | 4.33 | 183,449 / 7,678 |
| Decline | 1.014 | 1.096 | 1.084 | 2.55 | 33,190 / 520 |
| Viral | 0.978 | 0.934 | 0.951 | 1.25 | 173,394 / 7,945 |

Decline now gives 9.6% median advantage against the earlier 6.6% with different seeds and settings. Do not attribute the difference to any single parameter. Pricing at a permanent high retains only 13.6% of immediate decline yield. Keep automatic settlement, flat raw scoring and a pinned committed receipt. The same work earns exactly the same points if accepted in the same expedition. Late claims cannot steal new rankings. A player optimizing shared progress or timing a public milestone can still have an incentive. The tape ignores coordinated action, own-price effects, budget availability, layer splits inside packets, delivery risk and counterfactual changes in finish time. This is not a strategy-proofness claim.

## One-instance workload

The [Starter Tier reference](../operations/starter-tier.md) records maximum one Cloud Run instance, scale-to-zero, no startup CPU boost and SQL wake latency. We used a single FIFO bottleneck with assumed 25 / 100 / 500 payments per second and warm or 12 s initial unavailability. These are sensitivities. No production benchmarks, measured capacity, service-level guarantees or infrastructure changes.

Uniform auth delay 0.5–9 s and RTT 0.15–3 s per UID, 75 ms uplink and remaining delay on response. Reuse the same planned first-visit packet sizes and exit times. One outstanding ID per account. Recheck the existing allowance at processing time. Drop the first reply for every twentieth identity, replay its ID once after 30 s ±10% if still present. A departure send counts toward volume. A response must arrive before exit to count as seen. Some unobserved commits are eventually recovered only on return, outside this model. The single-flight assumption means replay of the immediately previous ID suffices here.

Plain sends at readiness. Jitter adds 0–2 s once to the first attempt. Pressure adds jitter and declines admission when the estimated wait exceeds 2 s. Retry after RTT + 2 s + uniform [0, min(30, 2 × 2^retryIndex)] seconds, up to six retries. This aggressive policy is a negative control. Admission bookkeeping and rejected requests consume no simulated writer time, optimistic under overload.

| Warm simultaneous mix | Mode | Peak attempts/s | Seen before exit | Seen ≤15 s | Conditional median ACK |
|---|---|---|---|---|---|
| 1,000 at 100/s | Plain | 766 | 99.3% | 70.1% | 12.84 s |
| 1,000 at 100/s | Jitter | 424 | 99.4% | 70.8% | 12.81 s |
| 5,000 at 25/s | Jitter | 2,086 | 85.0% | 3.56% | 101.97 s |
| 5,000 at 25/s | Pressure | 2,086 | 48.02% | 3.6% | 58.51 s |
| 5,000 at 100/s | Plain | 3,805 | 96.20% | 14.02% | 33.31 s |
| 5,000 at 100/s | Jitter | 2,086 | 96.26% | 14.24% | 33.30 s |
| 5,000 at 500/s | Jitter | 2,086 | 99.54% | 70.54% | 12.78 s |
| 50,000 at 100/s | Jitter | 20,532 | 42.91% | 1.41% | 126.94 s |
| 50,000 at 500/s | Jitter | 20,532 | 94.60% | 7.05% | 59.26 s |

Medians across three seeds, except one at 50,000. The shorter pressure median hides selection against unconfirmed players. At 1,000 simultaneous, 100/s cold, jitter sees 98.5% before exit but only 14.4% by 15 seconds. At 1,000 **distributed** with 100/s warm and jitter, 99.8% see confirmation with median 9.14 s and 95% by 15 s. Separate distributed 300-person profiles give 96% passive and 100% for each other profile before exit. All three layers have identical confirmation eligibility because each permitted whole unit yields positive ticks at even the maximum price. These are paired layer implications, not triple the observations. The first eligible send is targeted at +5 s, actual dispatch can be +7 s or later after authentication. The simulation measures own ACK, not observed screen frames or comprehension.

### Effort under pressure

At 50,000 simultaneous and 100/s the earlier study observed 11.29M denied raw. Under the new slower progression and different workload, jitter produces 193,959,014 generated, 88,988,044 confirmed, 638 budget-deferred and 104,970,332 pending (rounded). Of 2,500 simulated lost replies, 974 replayed within the visit. Confirmed includes 16,720 unacknowledged raw from lost replies. Do not add this subset again. Plain defers 2,345. Pressure defers zero but leaves 151,004,915 pending. Less denial can mean worse delivery. After an outage or queue delay, earned work can arrive close together and fail elapsed-time checks. The stress ledger explicitly retains the difference. It does not prove eligibility or guarantee eventual acceptance.

Prefer bounded first-send jitter with normal backoff and durable ownership. No busy retries. Preserve legitimate claims separately from invalid payloads. See [the handoff](final-economy-handoff.md) for account isolation, late claims and exact boundaries. Every service row checks generated = confirmed + deferred + pending. The model does not measure real traffic, queue memory, user abandonment, writes from other APIs or backlog clearance across sessions.
