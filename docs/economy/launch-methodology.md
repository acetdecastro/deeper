# Reproducing the launch study

Base 3ddff6a1095dd98b403674474fa855768223c1f7. Run in this revision with Node 24 (tested 24.22.3), dependencies installed from the lockfile and Bash. No accounts or remote data. Use fresh external directories. Commands below build the deliverable, including an HTML file that works offline.

```bash
set -eu
cd tools/economy-simulator/model-export
t=../../../node_modules/.bin/tsx
d=$(mktemp -d)
mkdir "$d/out"
"$t" calibrate.ts > "$d/pilot.txt"
for i in 0 1 2 3; do
  "$t" panels.ts "$d/p$i.jsonl" "$i" 4 &
  jobs52[$i]=$!
done
for pid in "${jobs52[@]}"; do wait "$pid"; done
"$t" history.ts "$d/history.jsonl"
"$t" fairness.ts "$d/fair.jsonl"
"$t" load-study.ts "$d/network.jsonl"
"$t" sweep.ts "$d/sweep.jsonl"
"$t" publish.ts "$d/out" "$d/history.jsonl" "$d/fair.jsonl" "$d/network.jsonl" "$d/sweep.jsonl" "$d"/p*.jsonl
"$t" --test checks.ts pacing-checks.ts launch-checks.ts
../../../node_modules/.bin/tsc --noEmit --target es2024 --module esnext --moduleResolution bundler --strict --skipLibCheck *.ts
echo "$d/out"
```

For a separate baseline reproduction on the reviewed tree, copy model-export alongside itself to a temporary ignored folder. In engine.ts plan replace the offset range (p.span - p.duration) with (d === 0 ? Math.min(Number(process.env.W), p.span - p.duration) : p.span - p.duration). Throw the numeric receipt time t immediately after updating depth in pacing.ts when depth reaches 35000. Run experiment({ name: 'stable', variant, size: 5000, seed, days: 1 }) for C and quick with W in milliseconds and record that thrown time. See launch-reference.json for [variant, seconds, seed, milliseconds]. The new tests also compare ordinary runs directly against the original pacing engine.

## Inputs and controls

* study.json fixes the existing behavior model. Casual / regular / dedicated / extreme / passive mix 55 / 30 / 7 / 1 / 7 percent. Stable rosters return daily. Daily active minutes are divided among visits at equal intervals, with a common seeded starting offset. Arrival limits change the day-zero offset and hence that day's slot alignment. Later days use the same draws. Distributed means the original random offset in the first feasible slot, not uniform over 24 hours for frequent players. No demand response, churn model, clock cheating or bots inferred.
* launch.json lists counts, windows in seconds (0 together, −1 original), horizon and C2 parameters. Seeds begin at 1001 in every cell. Each static window uses 10 seeds at 100, one at each size ≥10,000 and three otherwise. The five additional attendance paths use ten seeds each at 250, with the lowest numbered IDs present to preserve returning state. Viral starts at 5%, then 20%, 60%, 100%. Influencer starts at 10% with the others arriving in ten seconds on day index 3. Spikes use 10% except full ten-second bursts on days 1, 5 and 10. Decline halves every two days to 5%. Round nearest with at least one. Return starts together with kit 60/60/5 and 50 million prior raw each, no opening ore.
* All five use A personal settings in pace.json, the inherited action, purchase, sync and fair-play model. The first eligible check is at one second, then delay 30 s for C and 5 s for others. Session entry with existing eligible pending can submit immediately. The isolated study keeps these rules separate from the app.
* C and quick are frozen. Half-smoothed distinct session starters in the trailing day extrapolated by max(1, day / elapsed), clamped to ¼–4 times prior and 1–50,000. Update each minute for hour one, then every 15 min. Rounded price is scale times 12 in Crust before hour 12, then 1 in Crust, 2 in Mantle and 3 in Core. Precision 2^20 ticks per meter. The launch panel label fast means quick with one-second updates in hour one, separate from the older pace.json sensitivity named fast. Authenticated starts are a proxy in this ideal transport experiment, which assumes all sessions work. A server sees arrivals only after authentication.
* Bounded replaces extrapolation with current distinct positive payers over 24 h, including this payer, capped at 50,000. Same time discount. C2 uses the same observations with a decaying peak and depth taper. Both use 2^29 ticks. Thus this is a comparison of packages. Precision also changes versus C. See [pricing](v1-launch-proposal.md).

## Experimental units and limitations

321 paired cases × five controllers. The 12 exact controls are additional validation, excluded from the main 309. Each delay has its own engine run. Identical accepted input flows feed the four 5 s variants until their distinct endpoints. A neutral counter of one tick per whole raw with a guard against hitting center isolates pricing from transport. Prices never affect equipment purchases, eligibility or earned ore here. Geology splits and last-receipt leftovers are calculated separately per controller. No rejected input occurred in the panels or account histories. Histories also run C2 directly with actual depth and account settlement. All separate service experiments re-evaluate the allowance at processing time.

Every day-zero participant is individually simulated. For static rosters above 250, from day one onward retain the first 250 seeded histories and their own prior events. Multiply distinct counts, accepted volumes and requests by N / 250, applying a grouped quote per packet. This preserves day-zero timing but changes later variance, transaction granularity and population history. Exact controls use all identities throughout. Error at larger sizes is unknown. Shared 250-person continuations explain similar estimates across large populations. No sampling for traffic changes, service or account studies. Service experiments cover first visits only, independently of the longitudinal calendar.

Times in raw exports are milliseconds unless labeled hours or window seconds. Summary arrays use min, P10, median, P90, max by linear interpolation at (n−1)q on observed crossings only. Null means unreached. One run repeats one value, never an uncertainty interval. No extrapolation of censored finishes or statistical independence across windows. Engine-level missing first times may be −1. Percentages in the narrative use observed denominators, with per-seed medians where specified.

* results.json includes source configs, fixture, panels, service, pressure, journeys with people and generation saves, and sweep. Curves are [elapsed ms, rounded scale, quoted raw/m, depth m] on the first payment, crossings and sampled receipts roughly a minute, hour and day apart. They are illustrative lines between observations. Dashboard JSON is a smaller selection with seed 1001 curves. The archive has the full observations.
* expeditions.csv gives individual crossings (crust = Mantle entry, core = Core entry), raw, residual and requests. summary.csv aggregates these. network.csv contains first-visit trials. pressure.csv contains hourly fixed-depth controls. chains.csv includes both standalone and linked account runs, people.csv has per-world account records, recognition.csv has pooled tier shares, strategy.csv has paired timing tests, sweep.csv has exploratory settings. Arrays use pipes. Match by event, window, size, seed and applicable model or generation keys. Historical account rows and scenarios reuse identities and must not be counted as independent people.
