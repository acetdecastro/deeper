# v1.0 decision brief

**Keep the current numbers for a limited playtest. Hold an unrestricted single-world launch for a decision on expedition lifespan and post-finish play.** A group of ten daily participants gets roughly eleven days. At 1,000 scheduled daily people even the strongest slowdown tested lasts only 1.44 days. No single fixed option in this study supports both a small group and sustained participation at scale.

## Risks, ranked

1. **Critical — world exhaustion.** At 10,000 scheduled only about 4,891 arrive by the finish. New receipts then stop. Decide whether this is an intentionally brief event or an ongoing game before tuning individual upgrades.
2. **High — unequal entry.** Crust disappears in minutes and resistance climbs 100-fold. In Core a fresh passive player waits a median eight hours for confirmation. Preserve discovery access and measure first-session confirmation by starting depth.
3. **High — collection advantage.** Regular balanced play gets about 97% of week-one output from passive production. Short-session players can lose the chance to collect even once. Check whether digging still feels worthwhile.
4. **High — fairness under tuning.** The server infers plausible production from confirmed history. Faster equipment can produce ore that can never become meters. Slower equipment can leave overly generous limits.
5. **Medium — late progression and recognition.** Rising costs buy small percentage gains. Most original achievement targets are out of reach in a busy world. [Revise the thresholds](milestone-recommendations.md) before locking assets.

## Sensitivity

Median time to center. Each row through conversion varies one parameter from the [audit](current-economy-audit.md). Last three combine parameters. The last column is median permanently rejected raw for 100 scheduled. Same sessions, seeds and production server allowance across variants.

|Change|10|100|1,000|Rejected at 100|
|---|---|---|---|---|
|Production|10.67d|2.11d|14.49h|0|
|Cost growth 1.20|13.14d|2.44d|16.26h|0|
|Drill increment 0.75|11.08d|2.19d|15.13h|0|
|Rig rate 0.5|18.44d|3.22d|19.14h|0|
|Offline multiplier 0.5|18.28d|3.14d|18.77h|0|
|Core cost 200|18.09d|3.14d|19.35h|0|
|Conversion 0.5 (2 / 20 / 200)|18.72d|3.23d|19.69h|0|
|Longer|46.61d|6.63d|1.44d|0|
|Gentle entry|11.51d|2.23d|14.55h|0|
|Overdrive stress|7.68d|1.61d|11.63h|227,473,303|


Halving offline output or doubling Core cost both yield about 3.14 days at 100. Only the latter preserves the ore loop, and it doubles the raw a late arrival needs. Changing the drill alone has little effect. Overdrive (growth 1.10, drill increment 1.25, rig 1.75) is a negative control. Even a solo extreme player loses a median 44.44 million raw in seven days against the unchanged allowance. No current-economy run showed budget rejection. This is limited evidence for these schedules, with no claim about malicious clients.

## Candidate options for approval

Fresh Core entrants, solo seven-day test. Each cell gives median time to first positive receipt and median confirmed meters.

|Variant|casual|regular|dedicated|extreme|passive|
|---|---|---|---|---|---|
|current|1.22m · 127,159|48.00s · 392,873|44.00s · 500,275|41.00s · 772,610|8.01h · 111,492|
|longer|1.65m · 20,325|58.00s · 63,735|49.00s · 91,596|46.00s · 187,809|12.00h · 17,230|
|gentle-entry|56.00s · 104,782|43.00s · 333,546|39.00s · 468,960|37.00s · 944,183|6.01h · 90,302|


* **Current** keeps easy entry, established saves, full offline collections and strong rewards for frequent visits. Low complexity. Dedicated players can accelerate an already short opening. Costs eventually temper reinvestment, too late for a large panel. Use as the control.
* **Longer** uses 1.18 growth, half offline income and resistance 2 / 20 / 250. More casual players have a calendar chance to join. Dedicated play has greater relative value and compounding slows. Late confirmation and passive output suffer, particularly the twelve-hour passive wait. High complexity. Existing levels would be advantaged over new purchases. Preserve balances, version pricing and settlement together, retest budget headroom, pending fractions and old retries. Consider only for a fresh event near 100 daily players with a one-week target.
* **Gentle entry** uses 1.17 growth, half rig output and resistance 1 / 6 / 50. Faster first Core confirmation helps active and casual newcomers, but slower reinvestment reduces their week totals. Dedicated players benefit relatively from unchanged manual power. Passive players still wait hours. Lower resistance can accelerate well-equipped players despite higher costs. Medium to high complexity. No level schema change implied, but repricing owned rigs would damage trust. Protect accrued offline time and revalidate the server's passive proxy and geological conversion before any trial.

None of these requires exponential output per level. The runaway risk is the feedback between repeated collections, purchases and many concurrent players. Static resistance cannot reserve time for future arrivals.

## Decisions before implementation

Choose a target calendar and expected attendance distribution first. A reasonable **test criterion** is at least one week of opportunity at expected attendance, one day of opening exposure and first-session confirmation for at least 90% of new arrivals in each layer. None of the tested options reliably clears all three. Validate with consented playtests measuring session gaps, entry layer, raw clipped, participation before completion, and enjoyment. Rerun with measured return curves and a larger seed set. If participation remains short, separately evaluate expedition capacity or staged discovery and a recognition-preserving lifecycle. These require product approval and their own fairness review. No resets, balance changes or instrumentation ship here.
