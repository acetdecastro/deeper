# Implementation sequence and release gates

Start from reconciled main. Future paths below are relative to that checkout. Keep the current Hono process, SQL Connect, Firebase, PostgreSQL and browser ownership model. One contract version in server configuration and a generation-specific enablement record suffice. Use local fixtures first. A version-aware build may be staged with writes off. Never run two prices for the same world, mirror a real debit into a second ledger or change the generation to roll back code.

For every phase keep the complete unit, isolated E2E, strict type and production build gates, including auth, startup, transfer, visibility, account and rollout scripts. Named suites below highlight additional risk. Use append-only migrations and locked, reconciled backfills. Compare record counts and sums by owner and generation before enabling reads. Preserve raw originals. Rehearse recovery from a copy in isolation. Any incompatible failure pauses new settlement while preserving receipt lookup, durable pending work and authenticated recovery.

## 5B.1 • Server foundation

* In server/index.ts, sqlConnect.ts, worldCache.ts and communityCache.ts add the [versioned decoders and cache keys](migration.md). Add new sql/migrations files in order for generation and owner ledgers, constraints and indexes, then a restricted settlement RPC, authenticated receipt lookup and versioned read projections. Implement [numerics](numbers.md) and [transaction ordering](settlement.md) together. Include terminal freeze and isolated old-ID lookup now. No client pricing or equipment RPC.
* Keep existing SQL signatures and privileges for legacy reconciliation. Inventory both receipt tables, preflight cross-table ID collisions, assign legacy provenance, validate unique constraints and reconcile aggregates before cutover. Keep legacy writes confined to their old open world. Retain the exact flag-off behavior until a coordinated release. The initial data decision in #16 remains separate.
* Preserve budget, auth, community, startup and identitySync. Replay fixtures through the actual RPC. Race separate connections on one ID, different owners, two devices spending one allowance, last tick and rollover. Inject failure after each write, lost ACKs, stale cache fills and expired tokens. Verify grants, deferred lookup, integer limits, private data exclusion and lock latency. Ship additive schema first. Disable new writes on mismatch, retain compatible readers and never restore pre-debit counters.
* Begin after numerical and policy review. Client fixtures and read-only mockups may proceed against frozen JSON while the server is tested. Require measured contention results before launch.

## 5B.2 • Client economy and delivery

* Implement the three prices and fixed-point simulation in src/game/{config,types,format,manualDig}.ts, economy/upgrades.ts and engine/simulation.ts under src/game. Wire src/components/{Workshop,SyncPanel,WelcomeBackBanner}.tsx, src/App.tsx, src/stores/gameStore.ts and src/services/{sync,persistence,ownership,commitLedger,saveVisibility,account}.ts. Use 5B.1 world/profile, dig and receipt APIs. No new database objects.
* Migrate owned and parked saves per [transition journal](migration.md), including fractions, reserved IDs, receipt references and cooldowns. Preserve prior bytes. Never reprice purchased levels. Use the accepted 15/232/269 playtest prices and require human validation before unrestricted launch. No automatic retroactive rebate. Do not enter the new generation until compatible reads, saves and write fencing work together.
* Keep engine, manualDig, ownership, tutorial and identitySync tests. Add crash-at-each-step restoration, unknown ID on reload, expired forecast, offline cursor replay, same-UID correction, partial settlement, hidden flush, stale writer, sign-out, crossing a layer and multi-device contention. Validate the 15 s and first-session targets on real supported test hardware.
* Gate by server version and world. Release with 5B.3 terminology ready. On failure retain the new decoder, disable dispatch and present pending state. Never downgrade a migrated save. Workshop layout and retry tests can proceed separately with common fixtures.

## 5B.3 • Recognition surfaces

* Apply the [surface inventory](migration.md) in src/components, src/launch/Launch.tsx, src/tutorial/Guide.tsx, src/services/community.ts, gameStore.ts and server/communityCache.ts. Add indexed generation score and activity views in a new migration if absent. Use versioned community, activity and profile projections. Preserve distance history separately. No meter-based score import.
* Keep community, HUD, tutorial, account and launch coverage. Test equal ranks across pages and layers, fractional world progress, empty boards, stale read after rollover, nullable profiles and private-field redaction. Check labels and accessibility across supported sizes.
* Mock in parallel with 5B.2 after the API freezes. Enable only after aggregate parity and cache invalidation. Hide unavailable panels or show dated history on rollback. Never present old scores as new rankings.

## 5C • Achievements and discoveries

* Extend the 5B.1 SQL transaction with UID session state, unique award and discovery events, and immutable event references. Expose tiers and IDs through profile, dig and history. Add a semantic consumer in src/game/progression and gameStore.ts. Agree on IDs with separate art and audio owners. No new polling.
* Preserve notifications, audio and community tests. Add 1,799,999/1,800,000 ms, cross-device, late delivery, zero, replay, skipped thresholds, one-tier limit and multiple layer events. Seed only from verified ordered evidence under explicit approval. Never infer sessions from totals.
* Start event fixture work alongside UI. Require approved rules before enabling awards. Keep recording positive settlement facts from day one. Suppress presentation on rollback, retain earned awards and resume from unique IDs.

## 5D • Completion

* Consume closed world and receipt state in src/components/{GlobalExcavation,WorldTab,DigTab}.tsx, gameStore.ts and src/services/sync.ts. Add owner result and public summary projections over the immutable terminal record through history and world reads. Add a generation-keyed final standings snapshot by migration if needed. Preserve 5B.1 closure even without a results screen.
* Keep rendering, launch, account and identitySync. Race exact finish, excess, lost last ACK, multiple devices, cached open reads, returning offline and private share content. No fabricated historical winners. Require reviewed eligibility and 5B.3 scores. Preview closed fixtures alongside 5C. Enable results only on confirmed closure. Fall back to read-only completion without reopening Earth.

## 5E • Continuity

* Extend server/sqlConnect.ts, server/index.ts, both caches and SQL history projections with generation selection, historical supplements and audited transition preconditions. Add generation indexes to archived results. Extend src/main.tsx, gameStore.ts, persistence.ts, commitLedger.ts, ownership.ts and saveVisibility.ts with resumable slot selection. Preserve original receipt keys, account data and completion snapshots. Reject stale mutations and offer owner-only reconciliation.
* Preserve ownership, auth, transfer, rollout and launch suites. Test two closed generations, wrong-owner recovery, stale offline builds, missing archives, linked guests, interrupted sign-out, quota failure, transition crash recovery, stale caches and replay after archival.
* Design recovery fixtures alongside 5B.1. Require 5D closure evidence, a separately approved operator procedure and a recoverable backup before any transition. Default disabled. Stop publication on disagreement. After publication pause writes and repair forward using the journal. Never rewind generation, recycle IDs or start an automatic reset.
