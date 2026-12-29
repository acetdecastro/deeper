# DEEPER — Stale-Client & Cache Hazard Analysis

**Conclusion:** A **database-only reset is NOT sufficient** for DEEPER's v1.0 launch. Without a server-authoritative `worldGeneration` contract and Cloud Run instance recycling, existing browsers and warm server instances will silently corrupt or re-populate the freshly reset `0 m` world.

---

## 1. Local Rehearsal Proof (Why DB-Only Reset Fails)

Verified directly in `ops/launch/test-launch-tools.sh` (Case 22) against a disposable `postgres:16-alpine` fixture running all 7 repository migrations:

1. Seeded fixture at `300 m` with submission `sub-seed-001` (`42` raw power, `synthetic-dev-uid-001`).
2. Executed atomic DB-only reset (`world_state.total_depth_meters = 0`, `contributions` truncated).
3. Simulated a returning browser retrying its persisted `unresolvedSubmission` (`sub-seed-001`, `42` raw power) via `public.record_dig_raw`.
4. **Observed result:** `already_applied = false`, `accepted_delta_meters = 42`, `world_total_depth_meters = 42`. Because `contributions` was cleared, the database had no memory of `sub-seed-001` and accepted pre-launch work as brand-new v1.0 depth.

---

## 2. Scenario-by-Scenario Stale-Client Matrix

| # | Scenario | Current Behavior After DB-Only Reset | Risk Level | Required Mitigation |
| --- | --- | --- | --- | --- |
| 1 | **Open tab during cutover** | Tab polls `GET /api/world` every 5 s; local store keeps high `drillLevel`/`droneLevel`/`capacitorLevel`/`ore` and keeps auto-syncing raw power into `0 m` Crust. | **Critical** | `worldGeneration` mismatch detection on `GET /api/world` and `POST /api/dig` triggers clean local reset (or reload prompt). |
| 2 | **Backgrounded mobile Safari/Chrome tab waking later** | Tab wakes, calculates offline earnings across the cutover window (`lastAccountedAt` -> `now`), and auto-syncs accumulated raw power immediately. | **Critical** | Client checks `worldGeneration` before applying offline earnings or submitting; discards pre-generation offline accrual. |
| 3 | **Returning browser with high local equipment & ore** | `deeper:save:v2` persists `drillLevel`, `droneLevel`, `capacitorLevel`, `ore`. Tester starts v1.0 with endgame rig and earns massive raw power immediately. | **Critical** | `worldGeneration` stored in `deeper:save:v2`; mismatch resets local economy to Level 0 / 0 Ore. |
| 4 | **Persisted `pendingRawPower` from pre-launch** | Auto-sync immediately flushes pre-launch `pendingRawPower` into the fresh `0 m` world (at 1x Crust resistance instead of 10x Mantle!). | **Critical** | Rejected by server if `worldGeneration` mismatches; cleared locally on generation rollover. |
| 5 | **Persisted `unresolvedSubmission` retried after reset** | Because `contributions` & `dig_zero_receipts` were truncated, the server treats the retried `submissionId` as **brand new** (`already_applied = false`) and adds pre-launch meters to v1.0. | **Critical** | Require `worldGeneration` on `POST /api/dig`; reject missing/old generation with `409 WORLD_GENERATION_MISMATCH` so client drops stale `unresolvedSubmission`. |
| 6 | **Legacy `deeper:save:v1` auto-migration on load** | `persistence.ts` migrates `v1` -> `v2` preserving `ore`, upgrades, and `legacyDeltaMeters` unresolved submission. | **High** | Any migrated `v1` save has no `worldGeneration` -> treated as stale generation and cleanly reset on first server contact. |
| 7 | **Server `worldCache.ts` monotonic protection** | `mergeWorldState()` refuses to overwrite `cached.data.total_depth_meters` (e.g. `44,009 m`) with a lower DB value (`0 m`). Warm Cloud Run instances serve stale pre-launch depth **indefinitely**. | **Critical** | Deploy/recycle Cloud Run revision after DB reset (and key cache by `worldGeneration` in future contract). |
| 8 | **Server `communityCache.ts` 15m leaderboard & 60s activity caches** | Warm instances continue serving pre-launch top 10 leaderboard for up to 15 minutes and merge pre-launch activity events for up to 60 seconds. | **High** | Recycle Cloud Run instances after DB reset; key community caches by `worldGeneration`. |
| 9 | **In-flight `POST /api/dig` racing with DB reset** | Request arriving milliseconds before reset succeeds in old world; request arriving milliseconds after reset (without generation check) writes pre-launch power into `0 m` world. | **High** | Take maintenance/cutover gate (or bump `world_generation` atomically inside the reset transaction) so pre-cutover clients get `409` immediately after commit. |
| 10 | **Returning Google-linked user** | Firebase Auth restores their UID. Under Option B, `GET /api/profile` returns their callsign/flag with `totalMeters = 0`; under Option C, `GET /api/profile` returns `null` (`"New Miner"`). Local save must still reset if from prior generation. | **Medium** | Generation check runs independently of auth provider; preserves Google auth link while resetting local expedition state. |
| 11 | **Returning anonymous guest user** | Firebase Auth restores anonymous UID from `firebaseLocalStorageDb`. Same profile behavior as above; local economy must reset on generation mismatch. | **Medium** | Generation check resets `deeper:save:v2` without signing out Firebase Auth. |
| 12 | **Signed-out browser (`signedOut: true` in `deeper:save:v2`)** | User previously signed out; local save holds `signedOut: true` marker. | **Low** | Generation rollover must clear stale economy fields without silently signing a signed-out user back in. |
| 13 | **Multi-tab ownership (`deeper:game` lock & `deeper:commits` IndexedDB)** | Secondary tab holds stale in-memory state while primary tab resets `deeper:save:v2`. | **Medium** | Primary tab bumps `deeper:commits` sequence when applying generation reset; secondary tab adopts reset state via existing visibility/commit ledger or reloads. |
| 14 | **Client `confirmedGlobalDepthMeters` & Mantle/Crust visuals** | `deeper:save:v2` holds `confirmedGlobalDepthMeters >= 35,000` (Mantle). Until fresh `GET /api/world` resolves, client renders Mantle briefly or computes 10x resistance estimate. | **Medium** | On generation mismatch, immediately reset `confirmedGlobalDepthMeters = 0` so client transitions cleanly back to Crust (`0 m`). |
| 15 | **Old cached SPA bundle (pre-generation-aware JS)** | A user with an old browser tab open never sends `worldGeneration` on `POST /api/dig`. | **High** | Server rejects `POST /api/dig` requests with missing/mismatched `worldGeneration` (`409` or `426`), forcing the user to reload into the v1.0 bundle. |
