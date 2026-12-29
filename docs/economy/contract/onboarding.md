# First rig and settlement evidence

## One recommendation

Offer a clearly priced **15 Ore first Auto-Rig**, paid deliberately in the Workshop. Show “First Auto-Rig · 15 Ore · Next level 232 Ore” before purchase. Keep it available without a deadline. Do not auto-buy, grant Ore, substitute a lower growth curve, or change other costs. This is the preferred v1.0 playtest configuration. Confirm first-purchase acceptance with human players before unrestricted launch. The opportunity belongs to level zero of each fresh kit. A global once-per-account subsidy would require synchronized equipment authority and is not the model tested.

A reproduced the 200-Ore medians. B at 75 substantially helps casual players, but **0/30 passive players** owned a rig before the first exit. That result justified C, the only additional alternative. Fifteen is an earned opening purchase reachable with 15 initial accepted manual actions at level zero. It leaves 13/30 short passive visitors without first-return earnings. It also makes automation available before Drill, well before the earlier 2–5 minute goal. Test whether that trade is enjoyable and whether players understand that the second level is much more expensive.

### Paired player outcomes

Seeds 4101–4130 for every profile, identical schedules across arms. A/B/C change only the first rig price. Level two is always 232, level three 269, subsequent prices use the standard exact formula. Regular and casual buy the cheapest eligible next level, breaking a tie toward Drill. Passive saves for the rig until capped. Dedicated and extreme optimize estimated daily output per price. Assumed purchases are not measured human choices. Profiles, visit spacing and review probabilities come from study.json and engine.ts.

Times are elapsed median **seconds**, conditional on purchase by day seven. A dash means no purchase observed. Choice is first sampled moment with two simultaneously affordable alternatives. Set is time to own all three kinds, a second proxy for commitment. Neither measures comprehension. Exit and day are counts out of 30 owning a rig before departure and by day-one end. Zero is count with zero offline Ore on a first return at any tested gap. Return columns are **mean Ore including zeroes** after an independent 1, 8 or 24 h absence from the first exit with no intervening play. Eight and 24 coincide under the six-hour cap. These counterfactual returns do not change the normal day-seven trace. Shares give pooled cumulative manual / online / offline percentages. Levels are day-seven medians Drill / rig / capacitor. Raw is median generated power before verification.

| Price | Profile | Drill | Rig | Choice | Set | Exit | Day | Zero | 1 h | 8 & 24 h | Shares % | Levels | Raw |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 200 | casual | 105.0 | 86610.0 | 86435.0 | 172835.0 | 0 | 0 | 30 | 0 | 0 | 21.1/13.7/65.2 | 32.0/25.0/5.0 | 109732 |
| 200 | regular | 36.0 | 156.0 | 120.0 | 228.0 | 27 | 30 | 3 | 709.8 | 2535 | 25.4/11.6/63.0 | 49.0/43.0/5.0 | 1447269 |
| 200 | passive | — | 172825.0 | 172812.56 | — | 0 | 0 | 30 | 0 | 0 | 0.8/11.8/87.4 | 0.0/28.0/0.0 | 86816 |
| 200 | dedicated | 24.0 | 128.0 | 76.0 | 176.0 | 30 | 30 | 0 | 2956.2 | 11419.2 | 52.1/16.1/31.8 | 57.0/51.0/4.0 | 5016543 |
| 200 | extreme | 15.0 | 130.0 | 55.0 | 175.0 | 30 | 30 | 0 | 4851.6 | 12261.6 | 76.4/15.2/8.4 | 69.0/57.0/2.0 | 20106286 |
| 75 | casual | 105.0 | 175.0 | 70.0 | 129722.5 | 22 | 22 | 8 | 171.6 | 171.6 | 19.9/13.7/66.4 | 33.0/26.0/5.0 | 123121 |
| 75 | regular | 36.0 | 60.0 | 36.0 | 210.0 | 30 | 30 | 0 | 772.2 | 2706.6 | 25.4/11.6/63.0 | 49.0/43.0/5.0 | 1450807 |
| 75 | passive | — | 61220.0 | 54745.0 | — | 0 | 19 | 30 | 0 | 0 | 0.5/11.7/87.7 | 0.0/31.0/0.0 | 129923 |
| 75 | dedicated | 24.0 | 64.0 | 24.0 | 176.0 | 30 | 30 | 0 | 2964 | 11450.4 | 52.1/16.1/31.8 | 57.0/51.0/4.0 | 5017226 |
| 75 | extreme | 15.0 | 70.0 | 15.0 | 175.0 | 30 | 30 | 0 | 4859.4 | 12285 | 76.4/15.2/8.4 | 69.0/57.0/2.0 | 20107024 |
| 15 | casual | 105.0 | 35.0 | 140.0 | 86627.5 | 28 | 28 | 2 | 218.4 | 218.4 | 19.4/13.6/67.0 | 33.0/27.0/5.0 | 136301 |
| 15 | regular | 36.0 | 12.0 | 102.0 | 192.0 | 30 | 30 | 0 | 865.8 | 3244.8 | 25.4/11.6/63.0 | 49.0/43.0/5.0 | 1458025 |
| 15 | passive | — | 30.0 | 28800.0 | — | 17 | 30 | 13 | 132.6 | 132.6 | 0.5/11.7/87.8 | 0.0/32.0/0.0 | 150419 |
| 15 | dedicated | 24.0 | 8.0 | 84.0 | 164.0 | 30 | 30 | 0 | 3049.8 | 11770.2 | 52.1/16.1/31.8 | 57.0/51.0/4.0 | 5020851 |
| 15 | extreme | 15.0 | 5.0 | 60.0 | 170.0 | 30 | 30 | 0 | 4875 | 12331.8 | 76.4/15.2/8.4 | 69.0/57.0/2.0 | 20108156 |

The 200-Ore first purchase takes 156 s for regulars, 24 h 3 min 30 s for casuals and 48 h 25 s for passive visitors. B leaves all 30 passive visitors with no first-return payout and 11 without a rig by the end of day one. C gets all 30 to a rig on day one, with first-return means of 132.6 Ore passive and 218.4 casual. Regular median first Drill stays 36 s. Regular seven-day generated power rises about 0.75% between A and C. Passive production rises about 73% because automation starts earlier. Retention and engagement cannot be inferred from those increases.

### Expedition sensitivity only

Twelve paired unsampled cases per price, seeds 6101–6103, original mixture, 7× taper, multiplier 0.35, full rosters and ideal transport. Window 0 aligns first-day starts, −1 uses the original distributed schedule. Each cell is median Crust hours / completed days. All 36 finished within 60 days with zero modeled allowance denials. These small panels retain the approved research simulator's floating decay and approximate transport, not production attestations. No other controller was explored.

| Players | Window | A | B | C |
|---|---|---|---|---|
| 100 | 0 | 20.66 / 26.23 | 20.64 / 26.18 | 20.57 / 26.12 |
| 100 | -1 | 9.08 / 26.17 | 9.06 / 26.1 | 9.0 / 26.04 |
| 500 | 0 | 18.15 / 24.99 | 18.1 / 24.91 | 18.05 / 24.86 |
| 500 | -1 | 6.75 / 24.79 | 6.7 / 24.73 | 6.53 / 24.67 |

Earlier automation costs roughly 0.1 day at the median in these cells. Distributed Crust remains short. A focused onboarding choice cannot guarantee the desired opening.

### Participation test

Apply the provisional dual thresholds to positive simulated receipt times for 28 days under C, with the same 30 seeds per profile. Count work separated by at least 30 minutes since the last positive receipt, never since the prior award. No tier catch-up loop. Columns I–V count accounts reaching each tier. Median scheduled and qualifying visit counts follow.

| Profile | Scheduled | Qualifying | I | II | III | IV | V |
|---|---|---|---|---|---|---|---|
| casual | 28.0 | 28.0 | 30 | 30 | 30 | 30 | 0 |
| regular | 83.5 | 83.5 | 30 | 30 | 30 | 30 | 0 |
| passive | 111.5 | 111.5 | 30 | 30 | 30 | 30 | 0 |
| dedicated | 181.5 | 181.5 | 30 | 30 | 30 | 30 | 20 |
| extreme | 280.0 | 280.0 | 30 | 30 | 30 | 30 | 30 |

All 150 individual counts match under these widely spaced schedules. Targeted tests check 1,799,999 vs 1,800,000 ms, same UID across devices, replay, zero credit, a long absence and a very large first deposit. Keep the separation for now. It cannot distinguish someone continuously online with a long network interruption. All profiles reached IV in this fixed-attendance sample. Tier V is concentrated in dedicated and extreme cohorts. Playtest before presenting this as a durable achievement ladder.

## Capacity and recovery

Three seeds 8101–8103 at 1,000 distributed, 1,000 simultaneous and 5,000 simultaneous. One stress seed at 50,000 simultaneous. Five rates and six conditions per cell, 300 observations. Single FIFO writer, workload from the C kit, sampled visit durations unchanged, first positive check typically at 1 s, planned send 5 s later, one outstanding ID per UID. Authentication 0.5–9 s and RTT 150–3,000 ms uniform per UID, 75 ms outbound. First reply dropped for every twentieth ID, retry with the same payload. Receipt before exit means positive ACK, not merely processing. A departure attempt may settle after exit. These are simulated service rates, not measurements of Cloud Run, Firebase, PostgreSQL, browser rendering or player retention.

Plain sends on readiness. Jitter adds uniform 0–2 s. Shaped adds advisory sizing from the post-debit allowance projected from the prior ACK. Cold, outage and refresh are shaped with a 12 s writer unavailability, 45 s initial blackout with a correct server retry floor, or 5 s extra authentication wait respectively. Stationary service, same fixed initial visit packet schedule, no adaptive behavior, no later competing device. Held work is not offered again during the first visit in this conservative test. Normal distributed warm demand is the provisional supported scenario. The one-instance constraint, scale-to-zero and no startup CPU boost come from the repository's Starter Tier notes. No live traffic was used.

| Assumed writes/s | 1k distributed seen / within 15 s | 5k simultaneous seen / within 15 s | 5k conditional median ACK | 50k simultaneous seen / within 15 s |
|---|---|---|---|---|
| 25 | 99.8% / 95% | 85.00% / 3.56% | 101.96 s | 11.01% / 0.35% |
| 50 | 99.8% / 95% | 94.52% / 7.06% | 59.24 s | 21.86% / 0.71% |
| 100 | 99.8% / 95% | 96.26% / 14.24% | 33.30 s | 42.91% / 1.41% |
| 250 | 99.8% / 95% | 98.70% / 35.28% | 17.97 s | 84.69% / 3.54% |
| 500 | 99.8% / 95% | 99.54% / 70.54% | 12.78 s | 94.60% / 7.05% |

Medians of seed-level percentages and conditional medians. Distributed warm median ACK is 9.13–9.17 s. Any allowed whole unit yields positive ticks in every open layer, so fractional confirmation has identical eligibility there. At 5,000 and 100/s, jitter reduces peak attempts from 3,805 to 2,086 per sliding second. Shaping keeps the same first-confirmation rate as jitter alone. Cold drops visibility to 95.32% and within-15 s to 2.78%. Refresh gives 96.14% and 13.92%. Outage gives 93.10% and zero. No retry policy can turn a 100/s writer into a 5,000/s writer.

### Conservation under stress

At 50,000 and 100/s, plain defers 4,204 raw and jitter alone 3,449. Shaping defers zero while **leaving 1,061,113 raw unoffered by design**, a subset of pending. It never converts that tail into confirmed credit. The 50/s jitter case defers 1,067,616. No shaped row had an allowance denial. This does not rule out legitimate partials under unusual timing, offline work or concurrent devices.

For the shaped 100/s stress case 209,277,342.93 generated = 94,789,985 confirmed + 114,487,357.93 pending + zero deferred. Of 2,500 intentionally dropped replies 968 replay within the visit. The remaining 1,532 need lookup, with 16,820 already committed raw inside confirmed. In a separate recovery sensitivity all unknown IDs are resolved against their original receipts. After the writer drains plus eight hours, one additional allowed offer per identity can confirm 114,463,226 of the pending amount, leaving 24,131.93 pending. At 25/s that remaining balance is 4,038,532.93. No new offline accrual or second queue is included in this recovery calculation. It tests eligibility and conservation, not return latency. The experiment assumes storage survives. A deliberately competing UID-budget test verifies partial retention. Rates, fake latencies and fault scenarios do not validate actual authentication or concurrent SQL.

## Reproduction

From the PR root with lockfile dependencies, Node 24, Bash, Python 3.10+ and a local postgres:16-alpine Docker image, run the following. Both PostgreSQL checks require the local Docker socket and create only disposable networkless processes with read-only transactions.

```bash
m=tools/economy-simulator/model-export
d=$(mktemp -d)
bash "$m/contract-study.sh" "$d/report"
node_modules/.bin/tsx "$m/sql-check.ts"
node_modules/.bin/tsc --noEmit --target es2024 --module esnext --moduleResolution bundler --strict --skipLibCheck "$m"/*.ts
npm test
npm run typecheck
npm run build
```

results.json and the five CSV files are generated outside the checkout. Raw timestamps and durations are in ms, −1 means unreached, arrays in CSV are JSON. Capacity first and lag distributions are min/P10/median/P90/max, null for unavailable. Counts are per run. first in player or expedition rows is the first rig price. Levels are Drill, rig, capacitor. Return arrays correspond to 1, 8 and 24 hours. Pending excludes server-deferred work. Held and unknown are subsets, never additional production. Only shaped runs model return recovery.
