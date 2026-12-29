# DEEPER — Minimal Server-Authoritative `world_generation` Proposal

**Status:** Design specification only (no production code or SQL migrations modified in Phase 6A.0 / 6A.0.1).  
**Goal:** Prevent stale browsers, old tabs, and warm server caches from corrupting a freshly reset v1.0 world — using the smallest possible additive change that preserves backward compatibility during initial rollout and stays compatible with future expedition resets.

---

## 1. Core Design

Add a single server-authoritative monotonic integer `world_generation` (default `1` for pre-launch dev; bumped to `2` atomically during the v1.0 pre-launch reset) to `public.world_state`.

### 1.1 Database Schema (Future Additive Migration)
- `ALTER TABLE public.world_state ADD COLUMN IF NOT EXISTS world_generation INTEGER NOT NULL DEFAULT 1 CHECK (world_generation >= 1);`
- Update `public.record_dig_raw(...)` while preserving backward compatibility for existing callers during staged rollout:
  - Keep existing `record_dig_raw(TEXT, TEXT, INTEGER, BIGINT DEFAULT NULL)` signature compatibility by adding an optional trailing parameter `p_expected_generation INTEGER DEFAULT NULL` (or replacing cleanly in an atomic migration with default `NULL`).
  - Inside the `SELECT total_depth_meters, world_generation ... FROM public.world_state WHERE id = 'earth' FOR UPDATE` row lock:
    - When `world_generation = 1` (pre-cutover initial rollout): a `NULL` or `1` value may be accepted during the brief rolling-deployment transition window, **or** once v1.0 deployment is verified (`world_generation >= 2`), any `NULL` or mismatched `p_expected_generation <> v_world_generation` raises a dedicated SQLSTATE error (`P0005 WORLD_GENERATION_MISMATCH`).
    - Because validation executes **inside the `FOR UPDATE` lock**, an in-flight dig racing with the reset transaction can never slip pre-launch power into generation `2`.

---

## 2. Initial Generation Migration vs. Actual Public Reset

**Critical Distinction:** Deploying generation-aware code (`world_generation = 1`) must **not** discard legitimate pre-launch saves that predate generation metadata.

- **Initial migration (`server.worldGeneration === 1`, local `saved.worldGeneration === undefined`):**
  - Treat missing `worldGeneration` in an existing `deeper:save:v2` (or migrated `v1`) save as **belonging to generation `1`**.
  - Stamp `worldGeneration: 1` onto the save in-place while preserving all local progression (`ore`, `drillLevel`, `droneLevel`, `capacitorLevel`, `pendingRawPower`, `unresolvedSubmission`).
  - Do **not** reset local saves during initial generation-aware deployment.
- **Actual public reset (`server.worldGeneration >= 2`):**
  - A local save with `saved.worldGeneration === undefined` (never visited during generation `1` rollout) or `saved.worldGeneration < server.worldGeneration` (e.g., `1 < 2`) is strictly **older** than the active expedition and triggers the approved expedition transition.

---

## 3. Monotonic Generation Handling Rules

Clients must treat `worldGeneration` strictly monotonically:

1. **Newer authoritative server generation (`server.worldGeneration > local.worldGeneration`):** Trigger the approved expedition transition (reset local expedition state to clean starting values and stamp `local.worldGeneration = server.worldGeneration`).
2. **Equal generation (`server.worldGeneration === local.worldGeneration`):** Preserve normal progress and continue regular polling/syncing.
3. **Older or stale server generation (`server.worldGeneration < local.worldGeneration`):** **Never** reset or regress newer local progress (for example, if a stale CDN/proxy or rolling instance briefly responds with `worldGeneration: 1` after the client already transitioned to `2`). Ignore the stale response and wait for a fresh `>= local.worldGeneration` response.
4. **Ambiguous or unavailable generation (`server.worldGeneration` missing, non-integer, `< 1`, or network offline):** **Fail safely** — never silently discard or overwrite local saves. Continue offline play safely and re-evaluate once a valid authoritative `worldGeneration` is received.

---

## 4. Local Save, Identity & Concurrency Handling

| State / Mechanism | Behavior During Generation Transition (`1 -> 2`) |
| --- | --- |
| **Active V2 saves (`deeper:save:v2`)** | Reset expedition fields (`ore: 0`, `pendingRawPower: 0`, `totalContributedMeters: 0`, `confirmedGlobalDepthMeters: world.total_depth_meters`, `drillLevel: 0`, `droneLevel: 0`, `capacitorLevel: 0`, `unresolvedSubmission: null`, `lastAccountedAt: now`) and stamp `worldGeneration: server.worldGeneration`. Preserve `deeper:ui:cinematic`. |
| **Anonymous sessions** | Preserve Firebase Anonymous Auth UID in `firebaseLocalStorageDb`. Under Option C, `GET /api/profile` returns `null` (`"New Miner"`) until the player's first v1.0 dig lazily creates a fresh `public.players` row. |
| **Linked Google accounts** | Preserve Firebase Google Auth link and UID. Under Option C, the player remains signed in with Google and receives a fresh callsign on their first v1.0 contribution; under Option B, their existing callsign/flag is retained with `totalMeters = 0`. |
| **Signed-out markers (`signedOut: true` / `signOutPending: true`)** | Preserve `signedOut` / `signOutPending` state so generation rollover never silently signs a signed-out user back in. Clear stale expedition fields and stamp `worldGeneration`. |
| **Account-specific archived saves** | Currently **not present** on `main` (`fd6cc05ed46fe4eecc9a4a6a524d067f70a21b51`). If introduced in a future PR prior to v1.0, each archived save must store `worldGeneration` and follow the identical monotonic transition rule when restored. |
| **IndexedDB revision ledgers (`deeper:commits`)** | Acquire `deeper:game` lock and advance `{ writer, sequence }` monotonically when writing the transitioned save so stale tabs cannot overwrite the generation-`2` save with a pre-reset snapshot. |
| **Unresolved submissions (`unresolvedSubmission`)** | Cleared unconditionally on forward generation transition (`server > local`) or on `HTTP 409 WORLD_GENERATION_MISMATCH` with `currentWorldGeneration > local.worldGeneration`. Never replayed into the new generation. |
| **Multiple active tabs** | Only the `deeper:game` lock holder commits the generation transition and broadcasts via `deeper:commit` / `deeper:handoff`. Secondary tabs observe the advanced `deeper:commits` sequence and adopt the clean generation-`2` state (or prompt reload). |
| **Interrupted ownership handoffs** | If a handoff is interrupted mid-transition, the next tab acquiring `deeper:game` reconciles `deeper:save:v2` against `deeper:commits` and re-checks `server.worldGeneration` before permitting any dig submission. |
| **Offline clients** | While offline (`GET /api/world` unreachable), client retains its current local state without silently discarding progress. Upon reconnecting and receiving `worldGeneration: 2`, it discards pre-generation offline accrual and transitions cleanly before submitting. |
| **Interrupted generation transitions** | Write the reset `SavePayloadV2` with `worldGeneration: server.worldGeneration` atomically in a single `localStorage.setItem` after advancing `deeper:commits`. If interrupted before `setItem` completes, `local.worldGeneration` remains `< server.worldGeneration` and the transition retries idempotently on next load. |

---

## 5. Server & Rollout Compatibility

- **`record_dig_raw` signatures & overloads:** Extend the existing 4-arg function with a defaulted 5th parameter `p_expected_generation INTEGER DEFAULT NULL` (avoiding ambiguous PostgreSQL function overloads) so existing server revisions remain compatible during staged rollout.
- **Missing generation values from obsolete clients:**
  - During `world_generation = 1` (pre-cutover): server accepts `worldGeneration: 1` (and optionally logs/allows omitted `worldGeneration` during rollout).
  - Once `world_generation >= 2` (v1.0 live): `POST /api/dig` **requires** `worldGeneration === currentWorldGeneration`. Any omitted or older `worldGeneration` returns **HTTP `409 Conflict`** (`{ error: 'WORLD_GENERATION_MISMATCH', currentWorldGeneration, world }`).
  - **Honest limitation for generation-less legacy JS bundles:** An open tab running a pre-generation SPA bundle does not know how to parse `WORLD_GENERATION_MISMATCH` to auto-reset its save. The permanent `4xx` response stops its automatic retry loop (preventing spam and protecting the v1.0 database), and the user must **reload the page** to load the generation-aware v1.0 bundle.
- **Generation-aware API validation & stale cache responses:**
  - `server/worldCache.ts`: `mergeWorldState(incoming)` applies monotonic depth protection **only when `incoming.world_generation === cached.data.world_generation`**. If `incoming.world_generation > cached.data.world_generation`, replace cache immediately even though `total_depth_meters` dropped to `0`; if `incoming.world_generation < cached.data.world_generation`, ignore the stale response.
  - `server/communityCache.ts`: Stamp `worldGeneration` on leaderboard/activity snapshots and invalidate both caches + appearance overrides immediately whenever a higher `worldGeneration` is observed.
- **Old application revisions during rollback:**
  - **Before cutover (`world_generation = 1`):** Rolling back to the previous app revision is safe because the DB has not been reset and the 5th SQL parameter defaults to `NULL`.
  - **After cutover (`world_generation = 2`):** Never roll back *only* the Cloud Run app revision to a pre-generation build while leaving the DB at `world_generation = 2`, because the old app would omit `p_expected_generation` and fail every dig (or bypass generation checks if `NULL` were allowed).

---

## 6. Proposed Future File Change Inventory (For Later Authorized Application PR)

| File | Minimal Proposed Change |
| --- | --- |
| `sql/migrations/<timestamp>_world_generation.sql` | Additive `world_state.world_generation` column (default `1`) + `record_dig_raw` 5th defaulted param `p_expected_generation` with `P0005` guard. |
| `server/sqlConnect.ts` | Include `world_generation` in `WorldState`, pass `p_expected_generation`, map `P0005`. |
| `server/worldCache.ts` | Scope monotonic depth guard per `world_generation`; replace on higher generation, ignore lower. |
| `server/communityCache.ts` | Track `worldGeneration` on cached snapshots; invalidate on generation advance. |
| `server/index.ts` | Include `worldGeneration` in `GET /api/world`; validate `worldGeneration` in `POST /api/dig` and return HTTP `409` on mismatch. |
| `src/game/types.ts` & `src/services/persistence.ts` | Add optional `worldGeneration?: number` to `SavePayloadV2` with initial-migration preservation (`undefined` -> `1` when server is `1`). |
| `src/services/sync.ts` & `src/stores/gameStore.ts` | Send `worldGeneration` on dig sync; enforce monotonic generation transition and HTTP `409` handling. |
| `tests/` | Add unit/integration tests covering initial migration, monotonic rollover, stale-generation rejection, offline/multi-tab transitions, and `409` rejection of legacy requests. |
