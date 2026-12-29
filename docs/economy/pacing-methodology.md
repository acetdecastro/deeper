# Phase 5A.1 • research protocol

This is a stacked study on the reviewed PR #17 head `1f25ed7f1fc3ffce33d034c3712927abc7daad35`. The [audit](current-economy-audit.md), [original protocol](simulation-methodology.md), original data definition, CLI and reports are the comparison baseline. The new observer is optional. The original 537-run results.json reproduced with SHA-256 `d266e6c8724fc2fce2b6ef92b437b1cc05254e65063da03a5d0e24dceff3e0da`. The expanded seed panel is a separate estimate.

## Reproduce locally

Use Node 24 and the existing locked development dependencies. Run from the repository root. Use a new empty external directory, including for any edited study. No game accounts, database, environment secrets or network are needed for the simulation.

```bash
set -e
d=tools/economy-simulator/model-export
tsx=node_modules/.bin/tsx
out=$(mktemp -d)
echo "$out"
"$tsx" --test "$d/checks.ts" "$d/pacing-checks.ts"
node_modules/.bin/tsc --noEmit --strict --skipLibCheck --target es2024 --module esnext --moduleResolution bundler "$d"/*.ts
"$tsx" "$d/cli.ts" "$d/study.json" "$out/original"
sha256sum "$out/original/results.json"
for i in 0 1 2 3
do
  "$tsx" "$d/trials.ts" "$out/part-$i.jsonl" "$i" 4 &
done
wait
"$tsx" "$d/compare.ts" "$out" "$out"/part-*.jsonl
"$tsx" "$d/recognition.ts" "$out/recognition.csv"
```

Open index.html. Dashboard downloads are grouped comparisons. Full results.json contains every run, group, rate series and the model definitions. runs.csv carries the top-level measurements, cohorts.csv joins on id and generation. Nested badge fields are JSON. Series columns are elapsed hours, distinct trailing participants, rounded scale. Recognition.csv replays four matched 100-slot panels for a stricter badge rule. Raw files remain external.

A single trials.ts process with only an output path runs the whole matrix. Optional arguments are zero-based shard, worker count and section (all, stable, research, pilot or stress). Use every section exactly once or all alone. Changing worker count preserves trial IDs. The join verifies IDs, design parameters and generation order. Large stress runs can take minutes and the first write may be buffered. Configure the paired design and model overrides in pace.json. Use trials.ts for additional panels and the original study.json for behavioral priors. Keep the archived inputs intact for comparisons.

## Sampling

* Default time limit 60 days. A shared world runs to 6,371,000 m or the horizon. No extrapolated finishes. Stable samples per model are 30 each at 1, 10, 25, 50, 100 and 1,000, five at 250, three at 500, two at 5,000 and one each at 10,000, 25,000 and 50,000. Large panels use individual players, with fewer seeds because of cost. No cohort weighting. Seeds start at 1001. The counts describe registered slots scheduled daily if the expedition lasts.
* Thirty paired seeds per primary 100-slot attendance pattern. Same slot types, session windows and purchase draws as the original model. Organic, viral, abandonment and influx use the original curves. At 100 slots the one-day influx rounds to zero outside day three. Treat this as a blackout test. Surge starts with ten and keeps 100 from day three. Halfway admits the remaining 50 at the first day boundary after half depth. Heavy panels use 80% of the named type, 20% regular. Returning begins at 60/60/5 with 50 million accepted historical raw. The 1,000-slot exclusion tests transfer removed mix weights to casual. They do not claim to reproduce the reviewer's exact random streams.
* Newcomer trials start at 0, 35,000 or 2,900,000 m. Five profiles × three layers × five configurations × 300 seeds, three days each. B and C use a frozen reference scale of 1,000 without competitors or controller drift. C uses its opening quote in the Crust fixture. Actual evolving exposures are measured separately. Strategy tests run 14 days per solo player, ten seeds for each of eight original legal policies, five profiles and three economic mixes.
* Persistence tests use ten 50-slot chains per policy per model. Identical attendance and purchase draws repeat to isolate carryover. A generation starts only after the previous finish. Replay history starts empty, with no offline windfall between worlds. Prior accepted raw replenishes eligibility after a modeled 12-hour intermission. All retains bank and equipment. Fresh keeps identity history and honors with no spendable balance or kit. Bounded caps inherited levels at 5/5/1 without ore. Mixed replaces odd-numbered slots with fresh identities each generation. It retains bank and equipment for the rest. Old pending remains separately reported in its original generation. This is an unresolved liability, never paid twice or treated as a rejection.
* Controller sensitivities use five seeds each. The separate hard-gate stress test pairs ten 50-player all-extreme panels. The five-second first-sync pilot covers 30 stable and 30 surge panels of 100 plus all newcomer cells. It is not a full-scale forecast.

## Accounting and timing

An entrant opens a session. A contributor has positive confirmed depth, including sub-meter credit for C. Strict first success requires a positive receipt before the planned first exit. The inclusive measure adds the background receipt. Actual first-session duration, gross ore and purchases stop at exit or completion. Time to first credit is conditional on any positive receipt, even on later visits. First purchase is a proxy for meaningful upgrading. No synthetic model measures satisfaction. Scheduled slots count distinct planned members through the last observed day. After-finish share uses remaining registered slots in completed runs under the eventual full-attendance schedule, including later activations. These are counterfactual arrivals. DAU and peak simultaneous sessions are observed independently.

Clip each session by exact receipt crossing times for exposure. A layer needs positive active time. The same player can see several. Equipment stages use the larger drill or rig level before purchase, below 10, 10–49 and 50+. Raw counts when collected. Confirmed source attribution uses the pending composition at settlement and the level at that receipt. Net ROI uses the original incremental ore convention. Average shopping gap counts distinct purchase instants, excluding same-instant bulk transactions.

Every receipt is serialized by time then player ID. Raw generated = accepted + permanently rejected + pending at cutoff. Pending includes fractional raw and any withheld balance. A gate marks blocked attempts, with deferred equal to the most recent blocked balance still unresolved. Delay sums intervals from first blocked attempt to next positive credit per player. It does not measure how long each individual raw unit waits. A new quote applies on release. No interest or guaranteed conversion. The first positive receipt clears the blocked flag. Remaining pending stays in the ledger. No second reserve account. Opening ore + generated − spending = terminal bank. Personal confirmed meters sum to the world increment. Negative settlement and backward depth are invalid.

Distributions use observed min, linearly interpolated P10, median, P90 and observed max across seeds. Missing crossings stay null. Individual runs retain the original upper order statistic for within-run medians. Percentages pool counts across trials, including zero-contribution entrants. The dashboard shows an em dash for missing denominators. Wider dispersions with one or two samples cannot establish population reliability. All outcomes are synthetic. No bots, disconnects, server queue, account churn beyond defined curves, time-zone geography, human reaction to posted prices or migration of old saves is simulated.
