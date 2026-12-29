# DEEPER v1.0 • proposed economy and engineering handoff

**Recommend one package for approval.** Keep C2's immediate population response, give everyone equal personal credit per accepted raw unit, and reserve meters for the shared expedition. Use the 7× opening curve with the revised personal economy and a 0.35 geological price multiplier. Give each expedition a fresh Workshop. This is a research decision, with no release authorization.

The [calibration and player study](final-calibration.md) and [fairness and integrity study](settlement-study.md) explain where this recommendation misses targets. See [reproduction](final-method.md) for the exact runs. Product must approve replacing competitive meters, the treatment of past claims and the imperfect opening before implementation.

## Canonical values

| Item | Rule |
|---|---|
| New expedition | Depth 0 m, ore 0, levels 0/0/0, zero new pending and expedition effort. No preloaded production. Preserve prior-generation records separately. |
| Drill | 75 ore base, 100 levels. An allowed manual dig gives 1 + 0.65 × level ore and the same raw power. Preserve the existing manual limiter. |
| Auto-Rig | 200 base, 100 levels. One ore and one raw per second per level online. |
| Core Capacitor | 250 base, 5 levels. Offline retention = 3,600 × (1 + level) seconds, maximum 21,600. |
| Price | For each next level use floor(base × 1.16^currentLevel), no purchase at cap. Deduct ore only. No recurring costs or other equipment. |
| Offline | One accrual per unaccounted interval, with old levels. Seconds = min(max(0, elapsed milliseconds / 1,000), retention). For ore and raw each, round(seconds × rig level) to six decimals, then multiply by 0.065 and round again. No manual earnings while away. |
| Accounting | Nonnegative fixed-point millionths for local earnings. For a nonnegative value round via floor(x × 1,000,000 + 0.5) / 1,000,000. Accrue through the purchase time before changing levels. Online segments at a constant rate use elapsed ms / 1,000. Do not round individual animation frames down. |
| Sync | Immediate local effects. Check at 1 s intervals from session start for ≥1 whole raw. After first eligibility schedule once at +5,000 ms. If auth is later, wait for settled matching identity. Spread automatic sends by uniform 0–2,000 ms after readiness, sampled once per attempt. Existing eligible backlog on return can submit immediately. Preserve departure flush, manual 10 s cooldown, 300 s periodic sync, maximum 1,000,000 whole raw per batch, five sequential batches at 350 ms spacing and existing fair-play limits. Leave fractions pending. |
| World | Crust [0, 35,000), Mantle [35,000, 2,900,000), Core [2,900,000, 6,371,000). No time gates. |
| Recognition | 1 permanent effort unit per verified raw and 1 expedition ranking unit per verified raw applied to this open expedition. Order by descending accepted raw, equal values share competition rank (1 + number strictly ahead). No meter-priced rewards. A completion mark goes once to every account with positive applied work when that generation closes. |

### Ordered world settlement

1. Authenticate, validate generation, identity, amount and limits. Resolve committed duplicate IDs first within that account and generation. For new valid work determine allowable whole raw under existing server checks. Only positive new world work may change the active count. Use server settlement time and exact stored depth. No device timestamps, kit or projected attendance enter pricing.
2. Expire participants with last positive settlement ≤ now − 86,400 s. Refresh or insert this UID once. Let N be this generation's distinct remaining count including the sender. Start S at 1. For each positive settlement set S = max(1, min(50000, N), prior S × 0.98^h) with h = nonnegative elapsed server milliseconds since the previous positive settlement / 3,600,000. Preserve the unrounded value using binary64, persist its time and count in the same serial order. First elapsed time can be zero. Replays never renew membership.
3. At start depth d use F = 2 + 5 × (1 − d / 35000) in Crust, 2 in Mantle and 3 in Core. Price P = max(1, floor(F × S × 0.35 + 0.5)). Keep S fixed for this payment. Within a layer use the entry quote for the entire part, even along the taper.
4. Store integer ticks with U = 536,870,912 ticks/m. Ticks per raw = max(1, floor(U / P + 0.5)). Apply min(available whole raw, ceil(ticks remaining in layer / ticks per raw)). Credit the full consumed raw personally. Clamp depth to the boundary, then reprice remaining whole units at the next layer. A boundary can clip less than one raw unit of distance. Preserve every whole surplus unit at center for closing settlement. Max world ticks fit signed 64 bits. Validate multiplication ranges and price ties with shared fixtures before rollout.
5. Publish personal raw and the resulting collective depth. Show a separate pending amount until confirmation. Never convert a rounded public depth difference back to points. The individual meter deltas remain internal audit data. Preserve historical meter records as originally earned. Do not infer historical raw from old meters.

### Permanent achievements

Keep cumulative thresholds of 1 / 500 / 10,000 / 250,000 / 25,000,000 verified raw with 1 / 2 / 3 / 5 / 10 positive visits respectively. Use account-wide server time. Count the first positive settlement and another only after at least 30 minutes without a positive settlement. Duplicate IDs and opening tabs add no visits. At most one next tier per new positive receipt if both cumulative conditions hold. No expiry, daily requirement or streak. First acknowledgment means recognition of participation. It is not proof of engagement. The 30-minute definition is a proposed implementation rule. Earlier research used scheduled visits. Test saturation and accessibility before locking it.

## Integrity and lifecycle

* Treat each submission as immutable under (UID, generation, ID). Persist exact offered amount, consumed raw, refused or deferred balance, resulting depth and status. A matching retry gets the original decision. A different payload under that key is invalid. Check ownership again after waits. Preserve the generation and unresolved ID through reload, sign-out, new-device recovery and the legacy ownership bridge. Store the account snapshot and pending subtraction together, retaining in-flight earnings.
* Keep current admission and anti-abuse checks. A malformed, forged or unauthorized claim gets no credit. A rate limit or pre-admission overload gets no settlement. Honor Retry-After as a minimum. Otherwise use 30, 60, 120, then 300 seconds with ±10% jitter, capped at 300 seconds unless the server requires longer. Stop automatic retries after four failed retries per foreground episode. Show a pending state and allow a deliberate retry or resume on reconnect. Never loop on invalid input.
* On uncertain commit, query or replay the same ID. On partial allowance, record the excess separately as **unverified deferred**, visible to the owner. It earns no meters or points. Do not periodically resubmit it as fresh earnings. Only independently verified work may be released through a unique settlement linked to the original claim, bounded by its unused amount. A budget shortfall alone cannot prove validity. A safe server evidence rule for these releases is a launch blocker. Keep a dispute path and historical audit instead of inferring validity from client time.
* At completion close the generation and freeze rankings and completion marks atomically. Archive equipment, ore, save revision, pending and deferred balances, unacknowledged IDs, last accounted time, receipts and account history. Retain UID, callsign, country, lifetime effort, achievements, prior participation and completion marks. Never reset a save based solely on a client-observed depth.
* On re-entry first resolve old committed IDs. Compute remaining old offline production once up to the authoritative close, bounded by the old kit's cap and existing validation. No production between generations. Freeze old ore in history. Verify outstanding old raw separately, including the unused terminal tail. Credit eligible late amounts once to lifetime effort and that world's historical supplement. They do not reopen rankings, change the completion roster or move new geology. Do not duplicate ore that has already been earned. Preserve unverified and fractional tails as explicit historical claims. Do not round up or transfer fractions to the next expedition.
* Open a fresh save under the same owner with a versioned handoff record pointing to the archive. Publication must be atomic or restartable under the same key. Keep unmapped legacy saves intact until migration can prove identity and source generation. The isolated ledger tests cover routing and idempotency. They do not establish distributed transaction safety or prove the origin of offline work.

## Decision register

| Status | Decision |
|---|---|
| Recommended for v1.0 | Three upgrades and prices above, C2 response, immediate collective conversion, raw ranking, automatic sync with bounded jitter, separate generation archives. |
| Product approval | Accept shorter distributed Crust, replace current competitive meter semantics, approve visit definition, late claim treatment, final fractions and frozen rankings. Decide if slow casual starts are acceptable. |
| Real playtesting and engineering verification | Validate tap enjoyment and strategic choice, passive onboarding, long late-game gaps, 15 s visibility, mobile recovery and verified claim release. Benchmark single-instance contention, capacity, retry bursts and cold start. Require ledger conservation and replay tests under faults. |
| Deferred beyond v1.0 | Shared quote batching, coordinated withholding countermeasures beyond recognition separation, additional achievement tracks and equipment carryover. No production changes in this PR. |
