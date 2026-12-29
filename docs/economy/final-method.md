# Reproduction and interpretation

Start at the Phase 5A.3 revision based on PR #19, b52cf78de623e080a33481f3a818aeae3e3f3abe. Node 24 (tested 24.22.3), lockfile dependencies, Python 3.10+ standard library, Bash and two fresh external directories. From repository root run

```bash
root=$(mktemp -d)
sim=tools/economy-simulator/model-export
bash "$sim/run-final.sh" "$root/raw" "$root/report"
node_modules/.bin/tsx --test "$sim"/{checks,pacing-checks,launch-checks,final-checks}.ts
node_modules/.bin/tsc --noEmit --target es2024 --module esnext --moduleResolution bundler --strict --skipLibCheck "$sim"/*.ts
# Requires the local postgres:16-alpine Docker image. No network or persistent DB.
node_modules/.bin/tsx "$sim/sql-check.ts"
npm test
npm run typecheck
npm run build
```

Open the generated index.html offline. See [calibration](final-calibration.md), [settlement](settlement-study.md) and [implementation handoff](final-economy-handoff.md). The older launch and pacing commands still use the prior defaults. No generated results are runtime inputs.

## Comparison design

* balance.ts defines isolated variants. study.json and pace.json supply the 5A.2 mix, purchase policies, per-profile schedules, budget and limiter assumptions. No future population knowledge. Three shards per configuration, assigned by case index modulo three. Original kit scale 1, proposed kit scale 0.40 (file prefix final) and proposed kit scale 0.35 (tuned). Each prices the same underlying accepted work separately for factors 6, 7, 8, 8.5, 9 and 10 until its own endpoint. Seed 901 and 902 pilot cases at 100 compare four other curves at scale 1. Unfinished worlds at day 60 have null finish. Aggregate durations exclude those worlds. Success counts include misses.
* 972 main rows = 3 packages × 6 factors × 9 rosters/windows × seeds 1001–1003 and 3101–3103. All are calibration data. Together compresses the original day-zero first-slot offsets to zero, including alignment of subsequent slots on day zero. Distributed preserves the original feasible random slot offset. Viral uses 5%, 20%, 60%, 100% of 250 on successive days, retaining lower-numbered identities. No simulated response to disappointment, behavior change, attendance gaps beyond the prescribed schedule or market data.
* As in 5A.2 all identities are simulated for day zero. Only 5,000 uses a weighted continuation. Retain the first 250 histories after day zero, scaling distinct identities and raw by 20 at each subsequent event. The resulting finish estimates share sampled history and price grouped packets. See the earlier [sampling sensitivity](launch-resilience.md). A neutral 2^-20 counter per allowed raw separates common transport from price conversion. No neutral counter reached its endpoint and no main or validation row had budget rejection. The 46 additional runs use direct full-account depth settlement, seeds 6101–6110 at 100 and 6101–6103 at 1,000. The former include decline to a 5% floor (half-life two days) and viral. Tape-based alternatives reprice up to Crust exit only and use the original event history.
* Order probes span 10, 100 and 5,000 accounts, six price or attribution policies, ordered once plus four randomized conditions with seeds 1001–1020. Windows are fixed half-open intervals aligned to the server experiment origin. Closed-window simulations aggregate only receipts in the elapsed bucket. The concentration numerator uses the first ceil(N/100) in arrival order. With only ten players that is 10% of accounts. Distinct count floor and smooth cases are opening probes only. Quote-change waiting comparisons reuse the earlier timing procedure with new receipts.
* First-visit capacity runs use seeds 8101–8103, except 50,000 uses seed 8101. The profiles at 300 and mixes at 1,000 include simultaneous and distributed. Larger mixes use simultaneous. A 12 s unavailability from time zero is tested at 100/s only. The other cells are warm. Work is synthetic, including failed responses. First confirmation is an ACK arriving during the visit. Service does not change independent long-run calendar estimates. First-session simulations use +5 s with the dispatch jitter sensitivity, while timing and agency studies keep ideal +5 s to avoid mixing transport and purchase effects.

## Individual experiments

| Kit | Base ore D/R/C | Growth | Drill increment | Rig/s | Offline | Retention step |
|---|---|---|---|---|---|---|
| live (existing local formulas) | 15/50/250 | 1.15 | 1 | 1 | 100% | 2 h |
| original (C2) | 15/50/250 | 1.18 | 0.9 | 0.5 | 40% | 1 h |
| active | 65/180/250 | 1.16 | 0.7 | 1 | 8% | 1 h |
| short | 65/180/250 | 1.16 | 0.7 | 1 | 12% | 0.5 h |
| lean | 65/180/250 | 1.18 | 1 | 0.8 | 10% | 1 h |
| starter | 75/75/250 | 1.16 | 0.65 | 1 | 6.5% | 1 h |
| final | 75/200/250 | 1.16 | 0.65 | 1 | 6.5% | 1 h |

These compare packages, not isolated causal coefficients except starter versus final. All retain exactly three items with caps 100/100/5. Retention is step × (1 + capacitor level). Profiles and review cadence come from study.json. The regular reference buys the cheapest next eligible equipment, considering capacitor only after acquiring a rig. Dedicated and extreme maximize estimated daily production per ore. Casual buys like regular but less often. Passive prioritizes the rig, then capacitor, then Drill. A simulated review can buy several upgrades at once. One profile's purchase policy should not be mistaken for the only way to play.

30 seeds 4101–4130. One account per personal trace, so its first daily slot starts at elapsed zero of each day. In timeline, simulate 60 days independently so day 28 remains observable. Use latest recorded event at or before each cutoff. Save visits, exits, purchases, all events in the first 30 minutes and approximately minute-spaced samples while active thereafter. Observations can lag wall time between events. Offline work posts on return only. End pairs the 30 traces cyclically with the ten full 100-player distributed validation finish times. This estimates personal outcomes at the proposed closing times, not an independent geological simulation for every kit. Focus fixes one continuous 30-minute visit. Dig and collect use one initial rig, 200 prior raw and zero ore. Collect disables taps while preserving scheduled visits and review opportunities. Strategy compares single-item priorities and current or daily marginal output per price against balanced buying, at days 1, 7, 28. Two return cases use a separate fixed 10/5/2 kit with prior 10,000 raw. New layer and return receipts are valued at fixed reference scale 1,000, not a forecast of who else is online.

## Export keys

results.json includes raw observations and sampled player trajectories. Dashboard JSON is a smaller subset. CSV arrays are JSON within cells. Distributions are min, P10, median, P90, max, using linear interpolation at (n−1)q. Times in raw rows are ms from origin unless stated otherwise. Null or −1 means unobserved. A zero timestamp is valid. One seed does not quantify uncertainty.

* worlds and pilot give crossing ms, depth m, raw, last unused whole raw tail, factor and multiplier. summary gives Crust hours and other durations in days. validation has direct crossings and alternative opening crossings. timing groups the paired lag tests by hours. orders gives per-player m distributions, first share (fraction), ID zero and extra wait. service gives counts, ACK and queue ms, raw balances and retries.
* people identifies accounts by mode, profile, kit, strategy and seed. Its stages give day 1/7/28 cumulative production where observed. In results.json an agent purchase is [time, zero-based item, drill, rig, capacitor, active ms, ore], a point is [time, manual, online, offline, drill, rig, capacitor, active ms, ore]. points.csv joins those records to milestones. progress gives pooled shares and median levels. journeys gives timing distributions and counts within 30 minutes. strategies orders columns as Drill, Rig, Capacitor, balanced, online ROI and daily ROI. Separate returns records use [time, drill, rig, capacitor, ore] for purchases. Exact purchases are recorded for timeline, focus and return modes.
