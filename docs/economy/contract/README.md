# DEEPER • 5B.0 engineering decision

The [numeric contract](numbers.md), [receipt and delivery contract](settlement.md), [migration inventory](migration.md), [rollout plan](roadmap.md) and [onboarding evidence](onboarding.md) are the starting specification for 5B.1. Nothing here activates an economy, changes a save or authorizes a launch. This document supersedes conflicting 5A assumptions for future engineering.

**Recommendation for approval.** Offer the first Auto-Rig for **15 earned Ore**, once at level zero in each fresh expedition kit. Explicitly show the next cost of 232. Keep automatic conversion immediate and rank only verified Dig Power. Size new batches using the last confirmed budget, keep unsent work local, and record every partial outcome durably. Never convert deferred work into points simply because time passed.

At 75 Ore, 22/30 casual players bought before leaving but no passive players did. The one paid alternative reached 28/30 and 17/30 respectively. All 30 passive players acquired it on day one. The cost is earlier automation, including a regular median of 12 seconds. This is a simulated opportunity, not measured retention.

## Decision register

| Status | Decision or evidence needed |
|---|---|
| Accepted | Zero starting balances and kit, three items, standard 75/200/250 pricing with 1.16 growth, 0.65 Drill increment, six accepted actions/s, 1 online per rig/s, 6.5% away, one to six hours, C2 7→2 / 2 / 3, 0.35 multiplier, 24 h population, 2% hourly decay, 50,000 cap, 2²⁹ ticks/m, 5 s eligibility delay and 0–2 s dispatch jitter. Ore buys equipment. Dig Power recognizes verified effort. World Depth alone is shared distance. |
| Engineering recommendation | Use integer units and a pinned decay algorithm, a single database writer order per world, existing fair-play ceiling, one immutable receipt per ID, versioned account totals and a separate pending-claim record. No always-on worker. Keep the 30-minute participation rule and provisional tiers for integration tests. |
| Explicit product approval | First rig exception of 15, scope per fresh local kit, tolerance for very early automation, same-score ties, completion roster and surplus rules, lifetime treatment of verifiable development work, historical claim retention and support policy. Choose the initial development-data policy separately. No automatic recurring reset. |
| Human playtesting | Try the exact offer with short phone visits, an immediate exit and next-day return. Check that players see the choice, understand the jump from 15 to 232, still want to dig and can distinguish pending work from verified power. Check tier saturation, late participation and the experience of entering after Crust. |
| Real measurements | Measure authenticated p50/p95/p99, queue age, SQL row-lock time, startup, token refresh, 429s, retries, repeated IDs, response loss, deferred amounts, return clearance and first-session visibility on approved isolated infrastructure. Single-instance rates here are assumptions. |

## Launch gates

1. Obtain the product decisions above. In particular, a game with local-only equipment cannot enforce a cross-device, account-wide discount or detect every fictitious tap. Do not advertise either guarantee.
2. Demonstrate transaction safety with actual concurrent SQL clients, validate trusted budget evidence and owner-visible unresolved claims, and fault-test versioned saves, historical lookup, replay and closure. A policy to retain claims is specified. Proof that did not exist when a claim arose cannot be created retroactively.
3. Validate the cutover fence and cache behavior against the current launch proposal including the existing IndexedDB archives. Keep a compatible rollback target. Require separate authorization for any real data operation.
4. Do not promise a 5,000-player simultaneous service level. Under the shaped model even 500 writes/s reaches only 70.54% within 15 s. Establish supported capacity with measured full-stack demand and test overload behavior before public launch.

## Repository evidence

Reviewed through the GitHub heads and parent graph. PRs [17](https://github.com/acetdecastro/deeper/pull/17) (1f25ed7), [18](https://github.com/acetdecastro/deeper/pull/18) (3ddff6a), [19](https://github.com/acetdecastro/deeper/pull/19) (b52cf78) and [20](https://github.com/acetdecastro/deeper/pull/20) (81c172e) were open, stacked in order from fd6cc05. This branch starts at 81c172eef96f9880049a258a06c5b118169b63cf. Separately inspected and unit-tested origin/main 8e32033ff125b055afa8128715d989129aacf3fe, including merged #16. Its account freshness fixes, tutorial, audio and Mantle integration are absent from the research base. Future runtime implementation must start from reconciled main, never replace those files with the stacked versions.
