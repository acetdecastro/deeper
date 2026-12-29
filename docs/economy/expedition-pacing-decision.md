# Phase 5A.1 • which world would we launch?

**None is ready for unrestricted launch.** The most promising research direction is C with an earlier first receipt. A is the simplest controlled pilot with a narrow operating range. The safest public decision is to withhold an irreversible shared launch until late credit, overfill and event ownership have a reviewed specification. All proposed settings below are simulator inputs. No balance, price, save or server change ships here.

Read the [population tables](population-comparison.md), [entry and milestone evidence](first-session-and-achievements.md), [persistence and equipment study](lifecycle-and-agency.md) and [protocol](pacing-methodology.md). These are synthetic attendance models with deliberately paired schedules. A dash indicates no observation.

## What the evidence supports

The 26,382 rows include 22,500 controlled newcomer trials, 480 successive-generation observations and deliberately time-limited runs. They are not 26,382 independent complete worlds. The five-second pilot is listed as quick in the tables.

* **Strongest candidate for further validation — C.** At 1,000 scheduled, all 30 paired C runs hit both calendar goals. Median completion was 26.93 days with P10–P90 of 25.75–27.82. Crust lasted 16.31 hours and 82.1% experienced it. The single 50,000-slot observation took 26.66 days, with 14.65 hours of Crust. The estimate for ten scheduled was 30.85 days among 29 finishes. Only 11 of 30 solo worlds finished in 60 days. A conditional median alone disguises that failure.
* **Simplest option — A near 25 scheduled for a limited study.** Median completion was 14.61 days, but Crust lasted only 6.39 hours. Just 4/30 trials met both timing targets. Ten scheduled took 32.73 days among finishers, and 50 took 8.12. The sampled points suggest a narrow range between ten and 50. No reliable fixed operating band was demonstrated.
* **Composition defeats headcount.** With 100 registered, C took 11.24 days for a dedicated-heavy group and 40.44 for a casual-heavy one. A passive-heavy world needed 53.73 days among 27 finishes. Even the viral activation schedule left Crust open for 80.85 hours because so few people started. A true surge from ten to 100 gave a median 27.74 days. The first day's activation curve matters.
* **Safest launch decision — defer production tuning.** Whole-meter B permanently rejected raw in 1,543 of 4,500 controlled entry trials. C had no observed rejection in the main panels or entry cells, but only 4,056 of 4,500 newcomers confirmed before exit. Quick reached 4,500 of 4,500 across all 15 cells with no rejection. At 100 scheduled, 24/30 quick runs hit both timing goals, the same count as C. Test this configuration in the lab with realistic authentication and network latency before considering public use.
* **Personal progression still misses the brief.** Active newcomers typically bought their first upgrade in 5–35 seconds. A passive rig saver waited about 9.6 hours. C’s level-50+ manual share was 22.7% at 100 scheduled. Preserve independent personal effort recognition. The stricter badge pilot yielded 14.7% tier V overall for C but no casual recipients. Neither extreme supports locking the art thresholds.

## Compared rules

All worlds start empty unless explicitly testing late entry. The geological thresholds stay at 35,000, 2,900,000 and 6,371,000 m.

* **Current** uses the [audited client and server](current-economy-audit.md) with whole meters. No target fitting or live measurements.
* **A, fixed.** Price growth 1.18, ore and raw per action 1 + 0.9 × drill, rig output 0.5 per level per second, 40% offline effectiveness, one hour initial retention plus one per capacitor up to six hours. Fixed costs 10 / 20 / 30 raw per meter. This curbs unattended compounding and eases late resistance. A 100-slot dedicated group and a casual group still have radically different calendars. Most transparent, lowest implementation effort. Requires coordinated client and server pricing, versioned balances and new allowance validation.
* **B, responsive.** Same personal economy. Price per meter = max(1, round(scale × layer factor)), with factors 1 / 2 / 3. Every hour count distinct slots opening sessions in the trailing 24 hours. In this model every session digs immediately. Smooth halfway toward this count. Limit each move to ×0.5 through ×2, then clamp to 1–50,000. Start at 1. Whole-meter limits are therefore 1–50,000 / 2–100,000 / 3–150,000 raw. The first hourly update comes far too late during a viral launch. Medium to high implementation effort. Large minimum submissions can exceed first credit. Exclude from launch consideration under the existing allowance.
* **C, hybrid.** Same personal rules and factors as B. Extrapolate observed unique slots to a day during the first day by multiplying by 24 / elapsed hours, then use the trailing count. Update once per minute for hour one and every 15 minutes thereafter. Keep half smoothing, limit individual moves to ×0.25–4. Multiply Crust cost by 12 for the first 12 hours (maximum 600,000). This is a soft opening, with a known step down at noon. No guaranteed layer duration. Natural purchase acceleration proceeds uninterrupted.
* **C settlement** uses 1,048,576 ticks per meter. Each whole raw buys max(1, round(1,048,576 / price)) ticks. At each geological boundary charge the ceiling of outstanding ticks divided by ticks per raw and stop exactly at the line. Any unused whole raw continues under the next quote while local fractional raw stays pending. At most one raw unit of final rounding per crossing. The posted rate must be the actual tick yield. At a nominal 600,000 price, two ticks per raw imply 524,288 raw per meter. That quantization is significant at scale. Never revalue old ticks. The **quick** sensitivity changes the first eligible delay only, from 30 to five seconds. Highest complexity. Requires authoritative fractional receipts, quote history and consistent display, reconciliation and replay.
* **Gate test** freezes conversion a meter before each boundary until hour 12, day three and day seven respectively. Deferred raw stays pending and competes for ordinary allowance on a later sync. No special server queue, multiplier or retroactive settlement. This is deliberately a stress test of what can go wrong when reusing existing settlement.

## Stable medians in days

For comparison only, interpreted alongside finish counts in the population table. Low attendance and abandonment can censor outcomes, and the largest panels only have one or two seeds.

|Panel|Current|A|B|C|C Crust h|C Core d|
|---|---|---|---|---|---|---|
|1|49.00|—|19.25|19.50|48.00|27.00|
|10|10.62|32.73|30.70|30.85|18.44|12.92|
|25|5.31|14.61|28.66|29.00|17.33|12.29|
|50|3.33|8.12|28.40|28.68|17.45|12.06|
|100|2.20|4.52|26.20|26.86|16.58|11.34|
|250|1.27|2.44|26.26|27.91|16.74|11.83|
|500|0.85|1.48|23.21|27.44|16.54|11.56|
|1000|0.62|0.91|20.00|26.93|16.31|11.39|
|5000|0.32|0.35|0.11|26.64|16.31|11.25|
|10000|0.25|0.24|0.04|26.82|16.32|11.31|
|25000|0.17|0.13|0.02|26.75|16.12|11.29|
|50000|0.12|0.07|0.01|26.66|14.65|11.22|


## Controller risk

Five paired seeds per row. Minimum, P10, median, P90 and maximum of completed days. Changes count updates that moved rounded scale. Reversals are changes in movement direction. These are measures of quote instability. One-person changes and large swings both count once.

|Attendance|Controller|Finished|Center d|Changes|Reversals|Peak scale|Loss trials|
|---|---|---|---|---|---|---|---|
|stable|B|5/5|23.16 / 23.45 / 25.97 / 27.71 / 27.83|479.00|82.00|99.45|0|
|stable|fast|5/5|14.24 / 14.64 / 15.24 / 16.24 / 16.32|320.00|131.00|61.69|0|
|stable|slow|5/5|1.08 / 1.14 / 1.34 / 1.50 / 1.52|2.00|0.00|3.05|0|
|stable|inflated|5/5|42.56 / 43.13 / 47.64 / 50.77 / 51.03|1,004.00|154.00|199.54|0|
|stable|C|5/5|23.77 / 24.26 / 26.79 / 28.53 / 28.57|1,149.00|258.00|332.06|0|
|stable|gate|5/5|23.77 / 24.26 / 26.79 / 28.53 / 28.57|1,149.00|258.00|332.06|0|
|abandon|B|5/5|25.42 / 26.31 / 28.51 / 32.33 / 33.63|294.00|81.00|98.60|0|
|abandon|fast|5/5|14.25 / 14.69 / 16.52 / 17.17 / 17.34|321.00|130.00|56.93|0|
|abandon|slow|5/5|1.09 / 1.15 / 1.40 / 1.53 / 1.54|2.00|0.00|3.05|0|
|abandon|inflated|2/5|47.81 / 48.10 / 49.27 / 50.45 / 50.74|449.00|121.00|197.20|0|
|abandon|C|5/5|25.89 / 27.08 / 29.97 / 33.03 / 34.50|591.00|197.00|332.06|0|
|abandon|gate|5/5|25.89 / 27.08 / 29.97 / 33.03 / 34.50|591.00|197.00|332.06|0|
|influx|B|0/5|—|23.00|0.00|95.53|0|
|influx|fast|0/5|—|21.00|6.00|56.18|0|
|influx|slow|0/5|—|1.00|0.00|1.95|0|
|influx|inflated|0/5|—|23.00|0.00|191.06|0|
|influx|C|0/5|—|67.00|0.00|99.32|0|
|influx|gate|0/5|—|67.00|0.00|99.32|0|


Fast uses a six-hour window, hourly blend 0.8 and factor-three bound. Slow uses 48 hours, six-hour updates, blend 0.25 and factor 1.25. Inflated doubles B's measured participation without adding real work. A short window misses infrequent players and oscillates. A slow window can leave an opening priced for one person until much of the expedition is gone. The inflated panel illustrates the incentive to create low-effort identities or distort counts. These are combined sensitivities, not isolated causal estimates for each knob.

Under linear scaling, doubling steady attendance roughly halves meters per unit of individual raw. Inviting friends can feel punitive even though existing credit never falls. Recognize personal effort in accepted work and keep public depth distinct. Publish the next quote time, price, effective yield and history. Raising prices at settlement alone creates timing arbitrage. A promised client quote creates hoarding risk. A bounded quote lifetime and server-side receipt binding need a separate fairness review. An opening rate cliff at hour 12 encourages holding raw. The study assumes no such strategic withholding. Test a continuous taper and a smaller published set of rates before considering C in production.

## Constraints and blocked effort

In the 50-slot all-extreme paired stress, the gate extends median completion from 4.31 to 7.00 days. The median run has 50 affected people. Median cumulative resolved wait per affected player is approximately 23.8 hours. About 52.2 million raw is permanently rejected per run and 586.6 million remains tagged as withheld at the finish. That balance is part of pending. A UI label cannot solve a server credit shortfall. A true reserve would need durable acceptance, order-independent allocation, fair release pricing, account recovery and final excess treatment. Existing allowance decay is incompatible with such a queue. Do not ship this gate.

Prefer replayable geological introductions, first-person discovery records and a timeline of prior breakthroughs. This can serve entrants who missed Crust without blocking current work. It cannot recreate participation in the original shared crossing. Keep the distinction explicit. A personal replay has no modeled world earnings.

## Required decisions

1. Select an attendance envelope and whether the seven-day minimum is a hard guarantee. A fixed world cannot guarantee both immediate conversion of unlimited contributions and a minimum lifetime. Reserve policy, metered capacity or repeat events require a product choice.
2. Define confirmation. Counting fractions lets new arrivals affect the world at once, but a tiny receipt needs a readable unit. The five-second pilot is a best-case scheduling result. Test actual authentication, persistence, retries, network loss and server rate limits. Do not equate it with one whole meter or successful comprehension.
3. Keep one monotone world per generation. The server would need a validated participation signal, serialized rate epochs, server-owned credit budgets, exact ticks, immutable receipts and a visible settlement path for residual work. Do not infer legitimacy from connection counts. Establish whether a discounted rig or repriced upgrade can fairly coexist with earlier saves. Preserve UID ownership and protect pre-change pending and offline intervals. Never silently erase paid-for levels or move unresolved submissions into a different world.
4. Test recognition-only carryover with protected archives. Full retention systematically advantages veterans. Measure sustained return, perceived agency, first deliberate purchase and perceived referral fairness before choosing a manual share or a permanent ladder.
