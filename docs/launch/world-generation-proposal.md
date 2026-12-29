# DEEPER — Minimal Server-Authoritative `world_generation` Proposal

**Status:** Design specification only (no production code or SQL migrations modified in Phase 6A.0).  
**Goal:** Prevent stale browsers, old tabs, and warm server caches from corrupting a freshly reset v1.0 world — using the smallest possible additive change that also stays compatible with future expedition resets.

---

## 1. Core Design

Add a single server-authoritative monotonic integer `world_generation` (default `1` for pre-launch dev; bumped to `2` atomically during the v1.0 pre-launch reset) to `public.world_state`.

### 1.1 Database Schema (Future Additive Migration)
- `ALTER TABLE public.world_state ADD COLUMN IF NOT EXISTS world_generation INTEGER NOT NULL DEFAULT 1 CHECK (world_generation >= 1);`
- Update `public.record_dig_raw(...)` to accept an optional `p_expected_generation INTEGER DEFAULT NULL` (or validate in the same locked transaction against `world_state.world_generation`):
  - Acquire `SELECT total_depth_meters, world_generation ... FROM public.world_state WHERE id = 'earth' FOR UPDATE`.
  - If `p_expected_generation IS NULL OR p_expected_generation <> v_world_generation`, raise a dedicated SQLSTATE error (e.g., `P0005 WORLD_GENERATION_MISMATCH`).
  - Because this check runs **inside the `FOR UPDATE` lock**, even an in-flight dig racing with the reset transaction cannot sneak pre-launch power into generation `2`.

### 1.2 Server API & Cache Contract (`server/`)
- **`GET /api/world`**: Include `worldGeneration: number` alongside `total_depth_meters` and `updated_at`.
- **`server/worldCache.ts`**: Update `mergeWorldState(incoming)` so monotonic depth protection applies **only within the same `worldGeneration`**. If `incoming.world_generation > cached.data.world_generation`, replace the cache unconditionally even though `total_depth_meters` dropped to `0`!
- **`server/communityCache.ts`**: Track `worldGeneration` on cached leaderboard and activity snapshots; if a newer `worldGeneration` is observed, invalidate cached leaderboard/activity snapshots and appearance overrides immediately.
- **`POST /api/dig`**:
  - Require `worldGeneration: z.number().int().positive()` in the request body (Zod schema).
  - Forward `expectedGeneration` to `record_dig_raw`.
  - On missing or mismatched generation (`P0005`), return **HTTP `409 Conflict`** with `{ error: 'WORLD_GENERATION_MISMATCH', currentWorldGeneration, world }` (non-retryable by the old submission loop).

### 1.3 Client Save & Sync Contract (`src/`)
- **`SavePayloadV2` (`src/services/persistence.ts`)**: Add optional `worldGeneration?: number`.
- **On `GET /api/world` or `409 WORLD_GENERATION_MISMATCH`**:
  - Compare `server.worldGeneration` with local `saved.worldGeneration`.
  - If `saved.worldGeneration !== server.worldGeneration`:
    1. Hold existing `deeper:game` tab lock and advance `deeper:commits` IndexedDB ledger.
    2. Reset local expedition fields to clean starting values (`ore: 0`, `pendingRawPower: 0`, `totalContributedMeters: 0`, `confirmedGlobalDepthMeters: world.total_depth_meters`, `drillLevel: 0`, `droneLevel: 0`, `capacitorLevel: 0`, `unresolvedSubmission: null`, `lastAccountedAt: now`, `worldGeneration: server.worldGeneration`).
    3. Preserve Firebase Auth session, `signedOut` flag (if user was signed out), and UI preference (`deeper:ui:cinematic`).
    4. Trigger a fresh `loadProfile()` for the current UID so callsign/totals match the new generation.
    5. Display a brief non-blocking notice: *"A new global expedition has begun — your rig has been reset to 0 m."*
- **Legacy clients (pre-generation JS bundles)**:
  - Do not send `worldGeneration` on `POST /api/dig` -> server returns `409 WORLD_GENERATION_MISMATCH` -> permanent `4xx` stops automatic retry loops (already hardened in Phase 2B). User reloads and receives the generation-aware v1.0 bundle.

---

## 2. Rollback & Future Reuse

- **Safe rollout ordering:** Deploy generation-aware server/client code (running at `world_generation = 1`) **before** the launch reset window. Verify live clients receive `worldGeneration: 1` and submit with `worldGeneration: 1`. Only then execute the atomic reset transaction setting `total_depth_meters = 0, world_generation = 2`.
- **Rollback safety:** If the reset is aborted or restored from backup before v1.0 traffic opens, `world_generation` returns to `1`. Note that once any client has already observed `world_generation = 2` and reset its local save, rolling the DB back to `1` cannot restore that client's local `localStorage`. Therefore, the reset window should only be opened when launch readiness is confirmed.
- **Future expedition completion resets:** The same `world_generation` integer cleanly supports future Season 2 / Expedition 2 resets without inventing a second mechanism, though future seasons may additionally archive prior-expedition hall-of-fame records in a separate table (out of scope for v1.0 cutover).

---

## 3. Proposed Future File Change Inventory (For Later Authorized Application PR)

| File | Minimal Proposed Change |
| --- | --- |
| `sql/migrations/<timestamp>_world_generation.sql` | Additive column `world_state.world_generation` (default `1`) + `record_dig_raw` generation guard (`P0005`). |
| `server/sqlConnect.ts` | Include `world_generation` in `WorldState`, pass `p_expected_generation` to `record_dig_raw`, map `P0005` error. |
| `server/worldCache.ts` | Allow `incoming.world_generation > cached.data.world_generation` to bypass monotonic depth guard. |
| `server/communityCache.ts` | Invalidate leaderboard/activity caches when `worldGeneration` advances. |
| `server/index.ts` | Return `worldGeneration` from `GET /api/world`; require `worldGeneration` on `POST /api/dig` and return HTTP `409` on mismatch. |
| `src/game/types.ts` & `src/services/persistence.ts` | Persist optional `worldGeneration` in `SavePayloadV2`. |
| `src/services/sync.ts` & `src/stores/gameStore.ts` | Send `worldGeneration` on dig sync; handle `worldGeneration` change and HTTP `409` with clean local expedition reset. |
| `tests/` | Add unit/integration tests for generation mismatch rejection, cache rollover, and client local reset. |
