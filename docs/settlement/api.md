# Version 1 HTTP contract

The version is explicit in the route. All paths here begin with /api/v1. Strict JSON bodies. All reads and writes are no-store. Only world and community are public. Send the Firebase ID token in Authorization Bearer on every private request. Ignore unknown response fields. Treat unknown versions, mismatched IDs or partitions, lost responses and malformed successes as unresolved. Never send credentials or UIDs in a URL.

## Wire shapes

See [examples](examples.json) and the runtime allowlists in server/expedition.ts. Decimal means canonical unsigned base-10 **string**, no leading zeros except zero itself. Read using BigInt. Milliseconds are epoch UTC. UUIDs and submission IDs are opaque strings. Generation is a positive int32 number. Each bounded raw amount is a JSON integer from 0 through 1,000,000.

* GET /world → {world}. World = id earth, worldGeneration, contractVersion (0 on legacy, 1 on v1), phase open or closed, depthTicks and worldRevision as decimals, total_depth_meters as integer floor, updated_at as ISO timestamp. A generation decrease is stale. Within a generation never install a lower revision.
* GET /profile → {world,profile,budget}. Profile nullable. Appearance = publicPlayerId UUID, displayName string, countryCode nullable string. Profile adds decimal accountRevision, historicalMeters (legacy only), expeditionDigPower, lifetimeDigPower and positiveSessions, plus integer rerollCooldownSeconds. Budget nullable. Private advisory fields are verified and revision as decimals, manual and rig as remaining floating credit numbers and creditAt as ISO timestamp. Revisions are independent. No budget or profile is a valid initial state.
* POST /profile → same shape. Body {contractVersion: 1, worldGeneration, action: "reroll"} or {contractVersion: 1, worldGeneration, action: "set_country", countryCode} with ISO alpha-2 or null. Cooldown still applies. Country and callsign remain account metadata.
* POST /dig → profile shape plus alreadyApplied boolean and receipt. Body {contractVersion: 1, worldGeneration, submissionId, rawPower}. Use an unpadded unique ID 1–128 characters and 1…1,000,000 whole raw subject to the existing server setting. Receipt = contractVersion 1, worldGeneration, kind raw, submissionId, requestedRawPower, appliedRawPower, surplusRawPower, deferredRawPower, verifiedRawPower, nullable claimId and eventId UUIDs, nullable claimReason and claimStatus, decimal deltaTicks, settledMs and receiptRevision. Only a positive applied amount has an event. Only a deferred amount has a claim. alreadyApplied identifies an exact replay, including zero receipts.
* GET /receipts?worldGeneration=2&submissionId=example → profile shape plus receipt and receiptPhase (open, closed or archived). Query the original generation even after a transition. GET /history?before=123 → profile shape plus receipts array, newest first, max 50. Omit before initially, then send the last receiptRevision exclusively. These are v1 dispositions only. Historical v0 reservations retain their original unversioned /api/dig protocol and original unit, with exact ID, UID and request amount.
* GET /community → {world,totalUniqueDiggers,leaderboard,recentActivity}. Total is a decimal count of all positive contributors in this generation. Top 20 rows have appearance plus decimal expeditionDigPower and rank. Rank is one plus the number strictly ahead. Stable public ID orders equal scores for display only. Latest 20 positive rows have appearance, eventId, integer appliedDigPower and decimal settledMs. No private IDs, budgets, contact information or personal geological yield.

## Owner receipts and deferred claims

The same validated receipt appears in settlement, exact replay, lookup and each history row. The authenticated server passes the verified UID to SQL. SQL checks ownership before returning a disposition. Neither the UID nor a client-supplied owner field is part of this contract.

* Match the submission ID and original generation on POST and lookup. A dig also requires the exact requested raw amount. Version 1 accepts only kind `raw`. A recovering client must compare the looked-up amount, version and kind against its durable reservation before retiring it.
* Requested is positive. Requested equals applied + surplus + deferred. Verified equals applied + surplus. Each amount stays within the wire bounds. Applied is positive exactly when the event UUID is present and the tick delta is positive. Otherwise both the event and geological credit are absent (`null` and `"0"`). Each applied unit can yield at most 536,870,912 ticks because price starts at one or higher. Clipping can reduce that yield. Surplus requires positive excavation and closure in the originating expedition.
* Receipt revisions start at one and may have gaps. Revisions, settlement times and tick deltas must be canonical decimal strings within the nonnegative PostgreSQL bigint range. Compare revisions numerically. The owner history cursor is exclusive, with at most 50 rows per response. Reject a malformed page as a whole and retain the previous cursor.
* The receipt's generation identifies the original expedition. An exact replay of generation 2 can return its immutable receipt with a closed generation 2 world or an open generation 23,505 world. Lookup reports `receiptPhase` as `closed` or `archived` respectively. The current world, account and current-generation budget have independent freshness checks. Never apply an old receipt's amount again to a newer snapshot.
* A positive deferred partition requires a claim UUID. Only the allowance ceiling can defer work in v1. Hono derives the two fixed owner fields from that immutable partition after validation. All three claim fields are explicitly null when deferred is zero. There is no mutable claim table or additional write. The public projections omit submission IDs, claims, private budgets and deferred amounts.

Example owner receipt fields for an offer of 12,000 at age zero, with the full exchange in [examples.json](examples.json).

```json
{
  "requestedRawPower": 12000,
  "verifiedRawPower": 4096,
  "appliedRawPower": 4096,
  "surplusRawPower": 0,
  "deferredRawPower": 7904,
  "claimId": "00000000-0000-4000-8000-000000000002",
  "claimReason": "ALLOWANCE_EXCEEDED",
  "claimStatus": "UNRESOLVED"
}
```

An ordinary fully applied offer has the following fields.

```json
{
  "requestedRawPower": 10,
  "verifiedRawPower": 10,
  "appliedRawPower": 10,
  "surplusRawPower": 0,
  "deferredRawPower": 0,
  "claimId": null,
  "claimReason": null,
  "claimStatus": null
}
```

`UNRESOLVED` describes the deferred claim on a **settled** receipt. The deferred portion is unverified and earns zero lifetime, competitive and geological credit. Preserve it as history only. Never add it back to pending, retry it under a new ID or convert it after a wait. There is no automatic redemption, administrative credit or award. Any future evidence-backed correction needs independent authorization and a separate linked operation. The original receipt stays immutable.

## Error and recovery policy

HTTP 200 is a complete disposition including held or zero amounts. 400 INVALID_PAYLOAD quarantines the original input. 401 UNAUTHORIZED allows one refresh for the same owner. 404 NOT_FOUND on lookup is indistinguishable from foreign ownership and never proves cancellation. A disabled route can itself return 404. 409 DUPLICATE_SUBMISSION preserves the original reservation for inspection. 409 WORLD_GENERATION_MISMATCH includes currentWorldGeneration, re-read world and archive stale claims without rebinding. 409 EXCAVATION_COMPLETE freezes new sends. 426 REFRESH_REQUIRED requires a supported build. Legacy refused writes receive 409 REFRESH_REQUIRED. 429 RATE_LIMITED or REROLL_COOLDOWN carries Retry-After seconds. 503 STALE_SNAPSHOT means discard and refresh. 503 RECONCILE_BEFORE_RETRY, other transport failures and lost ACKs require owner lookup then identical retry only. Never infer a debit from recent activity.

### Recovery at the SQL boundary

Only the structured PostgREST `code` and the matching RPC's controlled message identify an exception. Parse parameters only within that code. Transport status, occurrences of SQLSTATE text in other fields and ordinary unique-index failures cannot establish a submission conflict. The server never forwards SQL details, hints or internal identifiers.

| PostgreSQL code | Controlled message | API result |
|---|---|---|
| 23505 | `Conflict` on settlement | 409 `DUPLICATE_SUBMISSION` |
| P0005 | `REFRESH_REQUIRED:<generation>` | 409 `WORLD_GENERATION_MISMATCH` and the positive int32 generation, including 23505 |
| P0005 | `REFRESH_REQUIRED` on a legacy write | 409 `REFRESH_REQUIRED` |
| P0006 | `Closed` on settlement | 409 `EXCAVATION_COMPLETE` |
| P0004 | `REROLL_COOLDOWN:<seconds>` on reroll | 429 `REROLL_COOLDOWN`, Retry-After as positive int32 seconds |
| P0007 | `Paused` on a v1 write | 503 `ADMISSION_PAUSED` |

For paused admission stop new writes, preserve the reservation and keep owner lookup available. On resumption reconcile by the original generation and ID before any identical retry. A paused response cannot rule out another attempt having committed. A cooldown can exceed 60 seconds when transaction time predates a competing reroll.

For an ambiguous settlement outcome, including a mismatched or malformed success, return 503 `RECONCILE_BEFORE_RETRY`. Unrecognized, missing and unreadable database errors take the same path. Preserve the reservation, perform authenticated lookup and use only a bounded identical retry when appropriate. An explicit null lookup yields 404. A missing receipt field is a malformed response. Neither authorizes discarding or replacing the reservation. Never advance a snapshot revision from a mismatched acknowledgement.

## 5B.2 client handoff

Persist one reservation inside pending before dispatch. On a matched disposition retire exactly requested × 1,000,000 micro-units once in the owner revision, retain new earnings and fractional pending, and separately retain claim references. Stop on partial. A stale snapshot cannot annul the receipt. Recheck UID, generation, ownership and durable writer revision after every await. Preserve unknown saves when offline. Missing generation means 1, never a reason to erase the kit. On transition archive the old slot and journal handoff before publishing the new slot. Restore only the exact owner's archive. No automatic transfer of pending power.

For the later playtest start with zero Ore and levels. Drill, Auto-Rig and Capacitor bases 75/200/250, limits 100/100/5. Floor base × 29^level / 25^level once. Explicit first rig override 15, then 232 and 269. No timer, grant or refund. Each accepted dig earns 1 + 0.65 × Drill. Preserve the three-token, six-per-second bucket. Each rig earns one/s online and 6.5% offline, capped across the whole gap at 1 + capacitor hours. Ore purchases never affect credit. Human playtesting remains required. Use the pinned contract's 5 s eligibility, 0–2 s dispatch jitter, bounded retries, and conservative budget sizing. None of this alters current client behavior.

## 5B.3 recognition handoff

Show expedition scores and shared ranks using server values. Label historical meters separately. Surplus enters lifetime only. The settlement captures positive session evidence using the 30-minute inactivity gap. Private tier awards and presentation remain later work. Use eventId to deduplicate activity. Never derive historical power from distance. Versioned projections bypass the legacy payload caches. Each process observes a generation/revision high-water mark on committed responses, rejecting late reads. Always apply client-side revision checks across instances, including to snapshots arriving with a replay or metadata edit. No client should use a public cache to resolve a private reservation.
