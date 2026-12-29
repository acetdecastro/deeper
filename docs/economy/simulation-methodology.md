# Reproducing the expedition study

From the repository root at this revision with Node 24 (tested on 24.22.3) and existing locked development dependencies installed, use a fresh output directory outside the checkout.

```sh
d=tools/economy-simulator/model-export
out=$(mktemp -d)
node_modules/.bin/tsx "$d/cli.ts" "$d/study.json" "$out"
echo "$out/index.html"
node_modules/.bin/tsx --test "$d/checks.ts"
node_modules/.bin/tsc --noEmit --target es2023 --module esnext --moduleResolution bundler --strict --skipLibCheck "$d"/*.ts
# Optional migration equivalence check with a local Docker socket and cached postgres:16-alpine
node_modules/.bin/tsx "$d/sql-check.ts"
```

Open index.html locally. Its selectors narrow available combinations. Player profile filters cohort results, global curves remain world-wide. Use newcomer for controlled starting depths, strategy for individual purchase policies and sensitivity for economy comparisons. Export buttons work offline. results.json contains config, defaults, marks, tier list, curve schema and all runs. runs.csv is one row per run in JSON order. profiles.csv joins by zero-based run index. No network, credentials or database are used by the CLI. The optional SQL test runs the migration's own allowance block against 670 samples in a read-only transaction inside an isolated disposable container with networking disabled. It creates no tables and loads no game data.

The existing deployment ignore rule for directories ending in -export excludes the entire tool. Git also ignores this directory, so explicitly stage any new source files by name with git add -f. Keep generated data external. The six review notes are ordinary documentation. No root build or runtime hooks.

## Designing a study

Copy study.json outside the tree. Reduce cases first. For example, retain the existing profiles, variants and mix, set days to 14 and replace cases with this list.

```json
[
  {"name":"trial","sizes":[10,100],"pattern":"rotation","variants":["current","longer"]},
  {"name":"solo","size":1,"behavior":"regular","starts":[0,2900000],"strategies":["balanced","long"]}
]
```

Run the same command with that input path and another empty output folder. Append --exact for the reference tap loop on small panels. Choose unique case names. Use sizes or size (default 1), behaviors or behavior (default mix), strategies or strategy (default native), variants (default current), starts (default 0), resets (default fresh), pattern (default stable), optional days and mix. Behaviors and variants accept the string "all". Arrays form a Cartesian product with seeds. Supported limits include 1–730 whole days, 1–100,000 registered, distinct unsigned 32-bit seeds, starting depth below center. Weights sum to one. Expect cost to increase with active time. Large studies retain all summaries in memory.

Economy fields override [baseline formulas](current-economy-audit.md). Growth replaces 1.15. Drill changes the per-level increment above base 1. Drone changes per-level production. Offline scales only return earnings. Resistance is a vector of three positive integer costs. Conversion prices each whole meter at max(1, round(resistance / conversion)). This restricts comparisons to discrete raw units. Current settings call game functions for costs, batching, excavation, retention and fixed arithmetic. All variants retain current server credits so incompatibilities are visible.

## Synthetic attendance and decisions

537 runs, 179 combinations paired across seeds 17, 83 and 401. No player analytics. Daily budgets are uniform minutes, session counts uniform inclusive integers, rates uniform per session in actions/s. Review seconds and independent purchase probability control bulk shopping. Sync is the intended interval in seconds after success, with shorter intervals modeling manual requests. Visit applies only in rotation.

|Type|Mix|Minutes|Sessions|Rate|Review / probability|Policy|Sync|Visit|
|---|---|---|---|---|---|---|---|---|
|Casual|55%|2–5|1|0.65–2.1|35 / .58|balanced|300|.38|
|Regular|30%|10–15|2–4|1.6–3.8|12 / .85|balanced|300|.74|
|Dedicated|7%|30–60|5–8|3–5.5|8 / .98|long|120|.93|
|Extreme|1%|120–180|8–12|6|5 / 1|long|60|.98|
|Passive|7%|1–3|3–5|0.4–1.25|10 / .95|rig|300|.83|

Each registered slot gets a stable type. On zero-based day d schedule round(N × fraction) nested slots. Stable schedules all. Organic min(1,.01+.025d), decline .05+.95×2^(−d/2), viral min(1,.001×3^d), spike .001 except 1 on day 2, abandonment 2^(−d/7), late .1 through day 1 then 1. Rotation samples each slot independently by visit probability. Club is all dedicated. Passive-heavy is 90% passive and 10% casual. These are eligible panels from day zero, growth represents activation. DAU counts unique visitors that day until termination. Peak counts simultaneous open sessions. Missed visits lose earnings beyond retention. Automatic return collection follows the game.

Mulberry32 streams use seed XOR integer products of slot, day and session in engine.ts. Sessions split the budget evenly, start at a random offset within the first equal spacing window and repeat every window. Solo starts at midnight. Heavy players therefore tend to appear earlier, which can shorten measured Crust. Interday gaps vary. This ignores time zones, queues, human reaction delays and changes in motivation. Three paired seeds describe variability within these assumptions only. Ranges are descriptive, never confidence intervals.

A successful review buys repeatedly until the next preferred item is unaffordable. None saves all. Drill, rig and capacitor prioritize in orders D/R/C, R/C/D and C/R/D through their caps. Balanced picks the cheapest, deferring capacitor until a rig exists. ROI maximizes immediate extra raw/s divided by cost. Long maximizes estimated next cycle output increase per cost, using session taps, online rig time, capped expected gap and additional collectible hours for capacitors. Inefficient maximizes cost divided by one plus that increase. These heuristics have no knowledge of future receipts or actual next visit.

## Event model and limits

A minimum heap orders each individual's next session, purchase review or sync by millisecond then slot ID. No averaging across players. For each constant segment count taps on [start,end) by differences of ceilings at period ceil(1000/rate), minimum 167 ms. Integrate passive time at the current rate. Exact mode sends every scheduled action through the real token bucket. Nine paired ten-player three-day fixtures spanning all three starting layers and seeds had zero difference in every summary, cohort, sampled curve and DAU value. Both modes share event timing. This equivalence does not cover bursts, irregular taps, dropped frames or the game's tick phase. The analytical count relies on spacing at least one refill apart.

Assume immediate settled authentication at first entry, successful ownership, exact world visibility, zero request latency and continuous passive accrual. Check first eligibility on one-second ticks, wait 30 s, then follow the profile cadence. Attempt on return and exit, with up to five sequential batches during play, 350 ms apart. Treat visits as separate sessions. A per-player rolling window defers excess attempts. Settle against the current serialized world. Increasing unique sequence numbers reject duplicates. No transport failures, stale polls, real replay queue or distributed limiter. The simulation stops on the final receipt or horizon, leaving unsubmitted raw pending. Throughput under stress is unconstrained. See [layer and reset assumptions](expedition-duration-analysis.md).

Time fields are milliseconds. World marks are elapsed from day zero. Personal milestones start at first visit. Missing events are null in JSON and blank in CSV. Quantiles use sorted index ceil((n−1)q), with player event times conditional on attainment. Distribution lists min, P10, P25, P50, P75, P90, P99 and max including zeroes. Top share takes ceil(n/10). Short uses a millisecond binary search for local affordability in each interval at the depth observed at interval end. This can overcount near crossings. Dominance samples the first event with cumulative passive above manual. Gap averages time between successive purchases including simultaneous ones. Net ROI = (earned − actions − spent) / spent. High means drill or rig ≥60, maxed means all 205 levels. Meter attribution retires manual and passive proportionally to pending mix, since receipts do not identify sources. Exact world marks come from settlement. Curves sample each minute for hour one, then half-hourly through day one, three-hourly through week one and daily thereafter, plus the endpoint.

See [upgrades](upgrade-balance-analysis.md), [achievements](milestone-recommendations.md) and [the v1 decision](v1-balance-recommendation.md). All recommendations require approval.
