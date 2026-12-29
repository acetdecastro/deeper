# Fairness, recognition and continuity

These are C2 experiments on the synthetic [launch study](launch-resilience.md). The server would determine eligibility, ordering and receipt value. No timing test relies on a device-provided price or timestamp.

## Who gets credit?

Three full distributed rosters per size, pooled over 60 days or until finish. Early means arrival before hour six. Yield is credited meters per million accepted raw. Offline share is of generated work. First = at least one meter on first positive receipt. Tier V columns give percent of people.

| N | Cohort | People | Yield | Offline % | First % | Meter V | Raw V | Hybrid V |
|---|---|---|---|---|---|---|---|---|
| 10 | all | 30 | 42368.91 | 81.74 | 10 | 100 | 23.333 | 23.333 |
| 10 | early | 14 | 42752.07 | 78.02 | 21.429 | 100 | 28.571 | 28.571 |
| 10 | late | 16 | 41883.54 | 86.451 | 0 | 100 | 18.75 | 18.75 |
| 10 | regular | 11 | 42085.646 | 83.534 | 9.091 | 100 | 54.545 | 54.545 |
| 10 | casual | 17 | 41789.309 | 91.003 | 5.882 | 100 | 0 | 0 |
| 10 | dedicated | 1 | 44744.355 | 56.445 | 100 | 100 | 100 | 100 |
| 10 | passive | 1 | 40916.741 | 97.715 | 0 | 100 | 0 | 0 |
| 100 | all | 300 | 4326.316 | 73.998 | 3.667 | 100 | 10.333 | 10.333 |
| 100 | early | 155 | 4352.467 | 68.862 | 7.097 | 100 | 17.419 | 17.419 |
| 100 | late | 145 | 4257.167 | 87.577 | 0 | 100 | 2.759 | 2.759 |
| 100 | regular | 94 | 4329.504 | 83.351 | 6.383 | 100 | 11.702 | 11.702 |
| 100 | casual | 167 | 4214.099 | 90.912 | 0 | 100 | 0 | 0 |
| 100 | dedicated | 17 | 4382.472 | 56.198 | 17.647 | 100 | 100 | 100 |
| 100 | passive | 19 | 4285.782 | 97.816 | 0 | 100 | 0 | 0 |
| 100 | extreme | 3 | 4454.924 | 19.665 | 66.667 | 100 | 100 | 100 |
| 1000 | all | 3000 | 435.775 | 73.456 | 0.267 | 100 | 7.833 | 7.833 |
| 1000 | early | 1505 | 438.414 | 68.236 | 0.532 | 100 | 15.548 | 15.548 |
| 1000 | late | 1495 | 428.435 | 87.97 | 0 | 100 | 0.067 | 0.067 |
| 1000 | regular | 903 | 436.802 | 83.351 | 0.554 | 100 | 1.55 | 1.55 |
| 1000 | casual | 1703 | 424.24 | 90.838 | 0 | 100 | 0 | 0 |
| 1000 | dedicated | 191 | 440.706 | 56.646 | 1.047 | 100 | 100 | 100 |
| 1000 | passive | 173 | 430.25 | 97.855 | 0 | 100 | 0 | 0 |
| 1000 | extreme | 30 | 446.567 | 19.553 | 3.333 | 100 | 100 | 100 |

Meter tiers use 1, 5, 10, 25, 100 m. Raw and hybrid tiers use 1, 500, 10,000, 250,000 and 25 million accepted units. Hybrid also needs 1, 2, 3, 5, 10 distinct positive sessions respectively and unlocks at most one tier per receipt. One visit with many successful batches counts once. For the entire inherited meter milestone series (1 through 1 million in engine.ts), counts for 3,000 entrants at N=1,000 are 3,000 each through 1,000 m, then 1,188 at 2,500, 1,124 at 5,000, 565 at 10,000, 30 each at 25,000 and 50,000, zero at 100,000 and one million. At N=10, 10 of 30 reach one million.

At N=1,000 all 3,000 reach hybrid IV, only 235 reach V. The fifth-tier counts match raw-only here. Adding participation does little to separate regulars once they have many visits. No casual or passive participant at this size attains V. The first four need more differentiation before a lifetime ladder is locked. A late arrival in this table is a later first-day entrant. Dedicated players have more slots and thus earlier first arrivals. The early-versus-late gap is confounded by mix and effort, not a causal estimate. At identical accepted effort raw recognition is population-independent by construction. Geological yield falls about 97× between the 10 and 1,000 samples. Keep meters as an expedition record rather than a permanent competitive score.

## Inactive identities and recovery

Fixed Core price probe, hours 0–96. With 100 distinct hourly contributors, 900 idle sessions add nothing. Another 900 submissions from the same IDs per hour leave price 300 unchanged. Adding 900 distinct one-unit accounts every 12 hours (same accounts returning) raises price to 3,000 and cuts honest yield by 90%. Positive participation alone is weak abuse resistance. Dropping from 100 to 10 at hour 6 holds price 300 through hour 28. At hour 29 only ten remain counted but the envelope still costs 294. By hour 71 price is 126, then 300 when all return at hour 72. Pending units can change value markedly in either direction.

## Waiting for cheaper work

Ten seeds at 100. Volume ratios above one favor delaying. Each cell except worst and counts is a median over seeds. Last two columns price identical packets under a 24 h high and a permanent high. Cost of the permanent high is shown as immediate yield relative to C2.

| Traffic | Lag h | Eligible | Excluded | Improved % | Delayed / now | Worst | Offline | 24 h high | Permanent | Yield kept |
|---|---|---|---|---|---|---|---|---|---|---|
| launch | 1 | 189443 | 234 | 47.057 | 0.997 | 1.34 | 0.998 | 0.998 | 0.998 | 0.853 |
| launch | 6 | 187961 | 1716 | 48.365 | 0.992 | 1.75 | 0.993 | 0.995 | 0.996 | 0.852 |
| launch | 12 | 186196 | 3481 | 48.17 | 0.989 | 1.827 | 0.989 | 0.992 | 0.993 | 0.852 |
| launch | 24 | 182735 | 6942 | 42.074 | 0.981 | 2.087 | 0.982 | 0.985 | 0.988 | 0.851 |
| burst | 1 | 190346 | 250 | 48.793 | 0.999 | 1.882 | 0.999 | 1 | 1 | 0.387 |
| burst | 6 | 188861 | 1735 | 50.08 | 0.997 | 2.46 | 0.995 | 1.001 | 1 | 0.387 |
| burst | 12 | 187138 | 3458 | 49.495 | 0.994 | 2.905 | 0.991 | 1.001 | 1 | 0.386 |
| burst | 24 | 183641 | 6955 | 42.623 | 0.99 | 3.705 | 0.987 | 1 | 1 | 0.385 |
| decline | 1 | 29478 | 20 | 40.412 | 0.994 | 1.34 | 0.994 | 0.999 | 0.99 | 0.118 |
| decline | 6 | 29437 | 61 | 61.839 | 1.004 | 1.75 | 1.002 | 1.011 | 0.985 | 0.118 |
| decline | 12 | 29379 | 119 | 71.844 | 1.02 | 1.827 | 1.02 | 1.028 | 0.984 | 0.119 |
| decline | 24 | 29241 | 257 | 74.473 | 1.066 | 2.167 | 1.063 | 1.067 | 0.984 | 0.12 |
| spikes | 1 | 44589 | 42 | 10.219 | 0.972 | 1.75 | 0.965 | 0.979 | 0.993 | 0.222 |
| spikes | 6 | 44424 | 207 | 31.829 | 0.969 | 2.056 | 0.959 | 0.98 | 0.984 | 0.222 |
| spikes | 12 | 44197 | 434 | 41.826 | 0.974 | 2.4 | 0.968 | 0.986 | 0.978 | 0.223 |
| spikes | 24 | 43798 | 833 | 58.761 | 0.993 | 1.667 | 0.989 | 0.994 | 0.975 | 0.225 |
| viral24 | 1 | 183750 | 240 | 44.997 | 0.997 | 2.1 | 0.997 | 0.997 | 0.997 | 0.912 |
| viral24 | 6 | 182190 | 1800 | 45.562 | 0.982 | 2.75 | 0.983 | 0.984 | 0.984 | 0.912 |
| viral24 | 12 | 180448 | 3542 | 45.678 | 0.969 | 3 | 0.969 | 0.971 | 0.971 | 0.912 |
| viral24 | 24 | 176995 | 6995 | 39.363 | 0.95 | 1.833 | 0.953 | 0.949 | 0.949 | 0.912 |
| influencer | 1 | 179999 | 347 | 45.848 | 0.998 | 1.75 | 0.998 | 0.999 | 0.999 | 0.89 |
| influencer | 6 | 178583 | 1763 | 48.43 | 0.989 | 2.056 | 0.989 | 0.991 | 0.992 | 0.89 |
| influencer | 12 | 176793 | 3553 | 48.069 | 0.978 | 2.4 | 0.978 | 0.982 | 0.984 | 0.89 |
| influencer | 24 | 173337 | 7009 | 41.115 | 0.96 | 2.824 | 0.961 | 0.966 | 0.97 | 0.89 |

Move each already accepted packet individually along the same recorded price history. Compare equal raw times ticks per unit at its initial quote and the last quote posted by the delayed time. Skip delays reaching or exceeding the endpoint. Offline is the volume ratio on receipts following new offline accrual. The high-price alternatives take maxima of observed prices, including the current price, over a day or from inception. These are marginal historical sensitivities, ignoring the marginal miner's own effect on price, within-packet layer splits, resubmission feasibility, budget limits, modified completion date, quote gaps and collective behavioral response. Worst is the maximum individual ratio, not a typical payoff.

A one-day wait in decline gains 6.6% at the median, including 6.3% on offline returns. A permanent high closes that incentive at the cost of 88% of immediate geological yield in decline. A day high still permits a gain. At constant population, legacy prices on either side of hour 12 in Crust can change twelvefold. C2 removes that cliff but its depth taper also rewards waiting. No simulation establishes strategy-proof pricing. See the proposal for the distinction between permanent and expedition credit.

## Linked worlds

Ten paired chains per policy, 100 recurring accounts. Five-value crossing summaries as in the launch tables. Balances, new awards and cumulative tier V accounts are medians per world. First generation shared across policies.

| Kit | Roll | World | Crust h | Finish d | Pending raw | Idle raw | Carry raw | New awards | Tier V |
|---|---|---|---|---|---|---|---|---|---|
| fresh | False | 1 | 3.241 / 5.829 / 10.881 / 21.728 / 24.06 | 23.767 / 24.482 / 27.437 / 34.387 / 35.114 | 39399.743 | 23725800 | 0 | 411 | 11 |
| fresh | False | 2 | 3.241 / 5.829 / 10.881 / 21.728 / 24.06 | 23.767 / 24.482 / 27.437 / 34.387 / 35.114 | 39399.743 | 23725800 | 0 | 28 | 37 |
| fresh | False | 3 | 3.241 / 5.829 / 10.881 / 21.728 / 24.06 | 23.767 / 24.482 / 27.437 / 34.387 / 35.114 | 39399.743 | 23725800 | 0 | 0 | 37 |
| fresh | True | 2 | 0.005 / 0.015 / 0.083 / 0.281 / 0.473 | 21.499 / 22.077 / 24.788 / 31.218 / 31.565 | 130466.614 | 23718240 | 23768454.746 | 28 | 37 |
| fresh | True | 3 | 0.005 / 0.015 / 0.083 / 0.281 / 0.473 | 21.508 / 22.072 / 24.778 / 31.225 / 31.54 | 137966.468 | 23720400 | 23796295.774 | 0 | 37 |
| bounded | False | 2 | 2.645 / 4.773 / 9.931 / 19.072 / 21.856 | 23.617 / 24.336 / 27.28 / 34.181 / 34.878 | 77227.173 | 23771880 | 0 | 28 | 37 |
| bounded | False | 3 | 2.645 / 4.773 / 9.931 / 19.072 / 21.856 | 23.617 / 24.336 / 27.28 / 34.181 / 34.878 | 77227.173 | 23771880 | 0 | 0 | 37 |
| bounded | True | 2 | 0.005 / 0.015 / 0.083 / 0.281 / 0.473 | 21.497 / 22.074 / 24.786 / 31.217 / 31.561 | 44908.386 | 23718240 | 23768454.746 | 28 | 37 |
| bounded | True | 3 | 0.005 / 0.015 / 0.083 / 0.281 / 0.473 | 21.483 / 22.075 / 24.802 / 31.225 / 31.578 | 122038.791 | 23718240 | 23838961.469 | 0 | 37 |
| all | False | 2 | 0.338 / 0.357 / 0.821 / 2.947 / 6.273 | 19.978 / 20.458 / 23.111 / 28.799 / 29.388 | 141711.822 | 25457400 | 0 | 28 | 37 |
| all | False | 3 | 0.312 / 0.34 / 0.772 / 2.683 / 5.978 | 19.055 / 19.526 / 22.053 / 27.453 / 27.972 | 107796.034 | 26462160 | 0 | 0 | 37 |
| all | True | 2 | 0.005 / 0.015 / 0.083 / 0.281 / 0.473 | 18.521 / 18.966 / 21.413 / 26.901 / 27.106 | 95452.087 | 25403040 | 23768454.746 | 28 | 37 |
| all | True | 3 | 0.005 / 0.015 / 0.083 / 0.281 / 0.473 | 17.593 / 18.066 / 20.347 / 25.599 / 25.745 | 135425.079 | 26351280 | 25565952.794 | 0 | 37 |

Each linked generation uses the same seeded attendance and account mix to isolate the handoff. All accounts return. Lifetime accepted effort, positive visits, meters and awards persist. A fresh kit starts empty. Bounded retains at most 5 drill, 5 drone and 1 capacitor level with no saved bank. All retains every level and bank. Old balances remain recorded in the archived save. At cutoff include unsubmitted work and the unused tail of the last receipt. Price offline accrual once from the last activity through a 12 h intermission with the old kit and its cap. No further intermission generation. Roll adds that idle amount to spendable ore and offers pending plus idle exactly once for new-world metering. Prior pending ore was already earned. Archive isolates both items without crediting unconfirmed effort. No real uncertain network IDs are resolved in these chains.

Even fresh equipment with roll reduces median second-world Crust to about five minutes. Full kit with archive gives about 49 minutes. Keeping a visible old-world claim and independently settling it is essential. Simply zeroing the balances would be loss. Hybrid also has zero median new awards by the third fresh generation. Returning veterans will need a separate source of renewable recognition.

## First visit

Simultaneous mix. Seed medians of percentages and per-run quantiles, durations in seconds. Accepted and seen require server processing and return acknowledgment respectively before departure. P90 wait measures queueing. Peak is attempts in a sliding second.

| N | Service | Delay | Seeds | Accepted % | Seen % | Left % | Accept P50 | Seen P50 | Seen P90 | P90 wait | Requests | Peak | Peak processed |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 5000 | local | 5 | 3 | 100 | 100 | 0 | 6 | 6 | 6 | 0 | 12262 | 5000 | 5000 |
| 5000 | local | 30 | 3 | 96.46 | 96.46 | 3.54 | 31 | 31 | 31 | 0 | 11928 | 4833 | 4833 |
| 5000 | auth | 5 | 3 | 100 | 100 | 0 | 6 | 6 | 8.16 | 0 | 12262 | 3825 | 3825 |
| 5000 | auth | 30 | 3 | 96.46 | 96.46 | 3.54 | 31 | 31 | 31 | 0 | 11928 | 4833 | 4833 |
| 5000 | latency | 5 | 3 | 100 | 100 | 0 | 6.075 | 7.585 | 8.716 | 0 | 12248 | 5000 | 5000 |
| 5000 | latency | 30 | 3 | 96.44 | 96.1 | 3.9 | 31.075 | 32.587 | 33.714 | 0 | 11902 | 4833 | 4833 |
| 5000 | outage | 5 | 3 | 93.26 | 93.26 | 6.74 | 96.075 | 97.591 | 98.714 | 0 | 21348 | 5000 | 4684 |
| 5000 | outage | 30 | 3 | 93.26 | 93.26 | 6.74 | 61.075 | 62.591 | 63.714 | 0 | 16412 | 4833 | 4663 |
| 5000 | limited | 5 | 3 | 96.74 | 96.74 | 3.26 | 30.46 | 30.46 | 50.845 | 37.936 | 12095 | 5000 | 100 |
| 5000 | limited | 30 | 3 | 93.92 | 93.92 | 6.08 | 55.01 | 55.01 | 74.404 | 36.551 | 11796 | 4833 | 100 |
| 5000 | combined | 5 | 3 | 99.94 | 99.84 | 0.16 | 11.073 | 12.556 | 16.575 | 6.627 | 12236 | 3825 | 500 |
| 5000 | combined | 30 | 3 | 95.46 | 95.34 | 4.66 | 35.879 | 37.383 | 41.301 | 7.277 | 11854 | 4833 | 500 |
| 50000 | local | 5 | 1 | 100 | 100 | 0 | 6 | 6 | 6 | 0 | 122469 | 50000 | 50000 |
| 50000 | local | 30 | 1 | 96.192 | 96.192 | 3.808 | 31 | 31 | 31 | 0 | 118760 | 48225 | 48225 |
| 50000 | auth | 5 | 1 | 100 | 100 | 0 | 6 | 6 | 8.135 | 0 | 122469 | 38251 | 38251 |
| 50000 | auth | 30 | 1 | 96.192 | 96.192 | 3.808 | 31 | 31 | 31 | 0 | 118760 | 48225 | 48225 |
| 50000 | latency | 5 | 1 | 100 | 100 | 0 | 6.075 | 7.583 | 8.716 | 0 | 122335 | 50000 | 50000 |
| 50000 | latency | 30 | 1 | 96.174 | 95.824 | 4.176 | 31.075 | 32.583 | 33.716 | 0 | 118499 | 48225 | 48225 |
| 50000 | outage | 5 | 1 | 93.068 | 93.068 | 6.932 | 96.075 | 97.587 | 98.717 | 0 | 212938 | 50000 | 46684 |
| 50000 | outage | 30 | 1 | 93.068 | 93.068 | 6.932 | 61.075 | 62.587 | 63.717 | 0 | 163657 | 48225 | 46534 |
| 50000 | limited | 5 | 1 | 45.384 | 45.384 | 54.616 | 125.935 | 125.935 | 276.497 | 422.951 | 79380 | 50000 | 100 |
| 50000 | limited | 30 | 1 | 41.704 | 41.704 | 58.296 | 141.395 | 141.395 | 287.268 | 406.758 | 77443 | 48225 | 100 |
| 50000 | combined | 5 | 1 | 94.766 | 94.678 | 5.322 | 55.169 | 56.716 | 97.451 | 75.626 | 119441 | 38251 | 500 |
| 50000 | combined | 30 | 1 | 93.28 | 93.214 | 6.786 | 78.978 | 80.49 | 118.987 | 72.997 | 116984 | 48225 | 500 |

Distributed, combined service, three seeds of 300 per profile. Time quantiles are conditional on success. First award has the same timing as visible receipt.

| Profile | Seen % at 30 s | Seen % at 5 s | Seen s at 5 s | Bought % | First buy s |
|---|---|---|---|---|---|
| casual | 100 | 100 | 6.16 / 6.489 / 8.037 / 9.931 / 11.621 | 97.667 | 35 / 35 / 35 / 105 / 210 |
| regular | 100 | 100 | 6.16 / 6.489 / 8.037 / 9.931 / 11.621 | 100 | 12 / 12 / 12 / 24 / 48 |
| dedicated | 100 | 100 | 6.16 / 6.489 / 8.037 / 9.931 / 11.621 | 100 | 8 / 8 / 8 / 8 / 16 |
| extreme | 100 | 100 | 6.16 / 6.489 / 8.037 / 9.931 / 11.621 | 100 | 5 / 5 / 5 / 5 / 5 |
| passive | 42 | 100 | 6.16 / 6.489 / 8.037 / 9.931 / 11.621 | 2 | 40 / 50 / 50 / 50 / 50 |

Each service tuple is [auth min, auth max, RTT min, RTT max, initial outage, capacity/s] with times in ms, zero capacity meaning unlimited. Synthetic independent uniform draws per user, fixed within visit. Auth 0.5–9 s, RTT 0.15–3 s, combined includes both at 500/s. Latency and auth rows isolate one factor. Limited uses 100/s alone. Outage uses latency plus a 45 s launch blackout. Failed sends back off 30 then 60 s with no jitter. Attempts include retries and departure sends. A send at exit cannot count as before exit.

Replay planned first-visit packet sizes in order with one in flight per identity, waiting for authentication, scheduled time and preceding response. Shared FIFO service begins after the common minimum RTT half-leg. Remaining latency is on response. Recompute the original budget at processing time. No extension of sessions. Acknowledgment before exit is a proxy for a visible fractional change and the one-raw badge. Local feedback is immediate by assumption. Neither actual comprehension nor frame visibility was measured. firstWaveDepth and firstWaveCrust include only this cohort's initial visits under C2 pricing. They cannot predict the full expedition.

At fixed reference scale 1,000, compare exactly the same acknowledged packets at prices 6,000, 2,000 and 3,000 in Crust, Mantle and Core. Any accepted whole raw has positive ticks in every layer. These are paired layer evaluations, not three independent samples. At 5,000 together and combined service, 99.84% confirm in all three, but only 16.94 / 17.04 / 17.04% see one whole meter. 17.04% see 500 raw, conditional median 307 s. Thus a token first badge cannot stand in for deep engagement. First purchase at median 35 s is earlier than 1–3 min and only 2% of passive rig savers buy in the distributed first visit. At 50,000 together under combined service, 94.678% confirm with median ACK 56.7 s, 16.942% see 500 raw. A 100/s bottleneck fails the target badly. Combined 5,000 distributed has median peak 5/s versus 3,825/s simultaneous.

48 of 1,128 service rows have positive budget rejection. In the 50,000 limited five-second case, 502,511,881 generated raw rounds to 224,495,323 accepted, 266,728,473 pending and 11,288,085 denied. Even combined denies 484,228. Queueing and retry compression can place legitimate packets too close together under the inherited budget. Denied work is visible in the ledger, not automatically recovered. This is a risk signal under frozen packet sizes, not a production loss estimate. No credit for duplicate attempts or inference about real capacity. A first-session model omits later-device reconciliation and backlog clearance.
