# DEEPER — Pre-Launch Data Inventory & Dependency Map

**Baseline Commit:** `fd6cc05ed46fe4eecc9a4a6a524d067f70a21b51` (`origin/main`)  
**Scope:** Repository-verified inventory of all persisted PostgreSQL, server-memory, authentication, and browser-local data categories relevant to the one-time v1.0 pre-launch reset.

---

## 1. Repository-Confirmed PostgreSQL Schema (`sql/migrations/*.sql`)

All four tables live in the `public` schema, have Row-Level Security (`RLS`) enabled, and have `REVOKE ALL ON TABLE ... FROM PUBLIC` enforced. Access is restricted to the trusted backend role via Firebase SQL Connect / PostgREST.

### 1.1 Tables

| Table | Primary Key | Key Columns | Constraints / Defaults | Role in Launch Reset |
| --- | --- | --- | --- | --- |
| `public.world_state` | `id TEXT` | `total_depth_meters BIGINT`, `updated_at TIMESTAMPTZ` | Default `id = 'earth'`, `total_depth_meters = 0`, seeded single row `('earth', 0)`. Used as global `SELECT ... FOR UPDATE` serialization lock. | **Must remain present** with row `id = 'earth'`; reset `total_depth_meters = 0`, `updated_at = now()`. |
| `public.players` | `player_uid TEXT` (Firebase UID) | `public_player_id UUID UNIQUE`, `display_name TEXT UNIQUE`, `country_code TEXT NULL`, `total_meters BIGINT`, `last_reroll_at TIMESTAMPTZ NULL`, `lifetime_raw_power BIGINT`, `manual_credit DOUBLE PRECISION`, `drone_credit DOUBLE PRECISION`, `credit_at TIMESTAMPTZ NULL`, `created_at`, `updated_at` | `total_meters >= 0`, `lifetime_raw_power >= 0`, `manual_credit >= 0`, `drone_credit >= 0`; `public_player_id DEFAULT gen_random_uuid()`. Partial leaderboard index `players_leaderboard_idx (total_meters DESC, created_at ASC, public_player_id ASC) WHERE total_meters > 0`. | **Policy-dependent:** Options A & B preserve identity columns and zero expedition/budget columns; Option C truncates `players`. |
| `public.contributions` | `submission_id TEXT` | `player_uid TEXT NOT NULL`, `delta_meters INTEGER`, `requested_delta_meters INTEGER`, `requested_raw_power INTEGER`, `accepted_raw_power INTEGER`, `rejected_raw_power INTEGER`, `event_id UUID UNIQUE`, `created_at TIMESTAMPTZ` | `delta_meters > 0`, `rejected_raw_power >= 0`, `event_id DEFAULT gen_random_uuid()`. Indexes: `contributions_player_uid_idx`, `contributions_event_id_idx` (unique), `contributions_recent_activity_idx (created_at DESC, event_id DESC) WHERE delta_meters > 0`. | **Cleared in all options.** Also serves as idempotency ledger for accepted digs. |
| `public.dig_zero_receipts` | `submission_id TEXT` | `player_uid TEXT NOT NULL`, `requested_raw_power INTEGER`, `rejected_raw_power INTEGER`, `created_at TIMESTAMPTZ` | `requested_raw_power > 0`, `rejected_raw_power >= 0`. Index: `dig_zero_receipts_player_uid_idx`. | **Cleared in all options.** Durable idempotency ledger for zero-meter outcomes. |

### 1.2 Database Functions (`sql/migrations/*.sql`)

| Function | Signature | Dependency & Notes |
| --- | --- | --- |
| `compute_raw_power_excavation` | `(BIGINT, INTEGER)` | `IMMUTABLE`; computes Crust (1x, 0–35,000 m), Mantle (10x, 35,000–2,900,000 m), Core (100x, 2,900,000–6,371,000 m) distance and consumed raw power. |
| `record_dig_raw` | `(TEXT, TEXT, INTEGER, BIGINT DEFAULT NULL)` | Authoritative write RPC. Locks `world_state` (`FOR UPDATE`), checks idempotency across `contributions UNION ALL dig_zero_receipts`, calculates fair-play manual/drone/offline budgets from `players`, lazily calls `ensure_player`, updates `players`, inserts `contributions` or `dig_zero_receipts`, increments `world_state.total_depth_meters`. |
| `record_dig` | `(TEXT, TEXT, INTEGER)` | Reconcile-only legacy Phase 1 RPC; returns existing `contributions` receipt if present, otherwise raises `P0003 LEGACY_PATH_DISABLED`. |
| `generate_miner_callsign` | `()` | Generates unique mining-themed callsign (`AdjectiveNoun-NN`). |
| `ensure_player` | `(TEXT)` | Lazily creates a `public.players` row with collision-retried callsign and UUID `public_player_id`. |
| `get_player_profile` | `(TEXT)` | Reads `public.players` row for authenticated UID. |
| `reroll_player_callsign` | `(TEXT)` | Enforces 60-second cooldown via `players.last_reroll_at` and updates `display_name`. |
| `update_player_country` | `(TEXT, TEXT)` | Updates or clears `players.country_code` (server validates ISO 3166-1 alpha-2 allowlist). |
| `get_community_leaderboard` | `()` | Queries `public.players WHERE total_meters > 0` ordered by `(total_meters DESC, created_at ASC, public_player_id ASC)` LIMIT 10 plus total unique diggers count. |
| `get_recent_activity` | `()` | Queries latest 10 `public.contributions WHERE delta_meters > 0` via **`INNER JOIN public.players ON p.player_uid = c.player_uid`**. |
| `verify_player_totals_integrity` | `()` | Returns a 1-row aggregate summary `(world_depth, sum_contributions, sum_players, total_players)` comparing `world_state.total_depth_meters`, `SUM(contributions.delta_meters)`, and `SUM(players.total_meters)`. |

### 1.3 Sequences & Generated Identifiers

- No PostgreSQL `SERIAL` / `BIGSERIAL` sequences exist in `public`.
- `players.public_player_id` and `contributions.event_id` use `gen_random_uuid()` (stateless UUIDv4).

---

## 2. Server In-Memory Caches & Rate-Limit State (`server/`)

All server caches are lazy, request-driven, in-memory per Cloud Run instance (no Redis, no background timers):

| Component | Source File | TTL / Retention | Reset Hazard |
| --- | --- | --- | --- |
| World state cache | `server/worldCache.ts` | `CACHE_TTL_MS = 60_000` (60 s) | **HIGH HAZARD:** `mergeWorldState()` enforces monotonic `total_depth_meters` (`cached.data.total_depth_meters > incoming.total_depth_meters`). A running instance holding pre-reset depth (e.g., `44,009 m`) **will ignore** a `0 m` DB read indefinitely until the Cloud Run instance is recycled/replaced. |
| Leaderboard cache | `server/communityCache.ts` | `LEADERBOARD_CACHE_TTL_MS = 900_000` (15 min) | Serves stale pre-launch leaderboard and `totalUniqueDiggers` for up to 15 minutes unless instances are recycled. |
| Recent activity cache | `server/communityCache.ts` | `ACTIVITY_CACHE_TTL_MS = 60_000` (60 s) | Merges incoming DB events with existing in-memory events (`mergeActivityEvents`), so pre-reset events can persist in memory until TTL expiry or instance recycle. |
| Appearance overrides | `server/communityCache.ts` | Up to 15 min / 500 entries | In-memory map keyed by `publicPlayerId`; cleared on instance recycle. |
| Per-UID dig rate limiter | `server/index.ts` | Short sliding window | Ephemeral per-instance; cleared on instance recycle. |

---

## 3. Authentication State (Firebase Authentication)

- **Firebase Anonymous Auth** and **Google Sign-In / Account Linking** (`src/services/account.ts`, `server/auth.ts`).
- Firebase Auth stores user UIDs, provider links, and refresh tokens in Google's Identity Platform (outside PostgreSQL).
- Browser Firebase Web SDK persists session state in browser IndexedDB (`firebaseLocalStorageDb`).
- **Policy Boundary:** Firebase Authentication accounts are **never deleted** by database reset tooling in Phase 6A.0 or any v1.0 cutover option.

---

## 4. Browser-Local Persistence, Ledger & Multi-Tab State (`src/`)

| Storage Mechanism | Key / Name | Source File | Stored Data |
| --- | --- | --- | --- |
| `localStorage` | `deeper:save:v2` | `src/services/persistence.ts` | `SavePayloadV2`: `version`, `ore`, `pendingRawPower`, `totalContributedMeters`, `confirmedGlobalDepthMeters`, `drillLevel`, `droneLevel`, `capacitorLevel`, `lastAccountedAt`, `unresolvedSubmission` (`submissionId`, `kind`, `amount`, `playerUid`, `createdAt`), `playerUid`, `revision`, `signedOut`, `signOutPending`. |
| `localStorage` | `deeper:save:v1` | `src/services/persistence.ts` | Legacy Phase 1 save format; auto-migrated on load into `v2` if `v2` is absent. |
| `localStorage` | `deeper:save:v2:corrupted_backup` | `src/services/persistence.ts` | Backup snapshot created if `deeper:save:v2` fails JSON/schema validation. |
| `localStorage` | `deeper:commit` | `src/services/saveVisibility.ts` | Cross-tab visibility commit marker. |
| `localStorage` | `deeper:handoff` | `src/services/ownership.ts` | Tab ownership handoff wake signal. |
| `localStorage` | `deeper:active_tab` | `src/services/legacyOwnership.ts` | Legacy single-active-tab bridge marker. |
| `localStorage` | `deeper:ui:cinematic` | `src/App.tsx` | User UI layout preference (Desktop Standard vs. Cinematic mode). Should remain untouched. |
| `IndexedDB` | `deeper:commits` (store `deeper:commits`, key `'latest'`) | `src/services/commitLedger.ts` | Monotonic `{ writer, sequence }` revision ledger preventing stale tabs from overwriting newer local saves. |
| `navigator.locks` | `deeper:game`, `deeper:identity` | `src/services/ownership.ts`, `src/services/account.ts` | Ephemeral multi-tab exclusivity locks. |
| `BroadcastChannel` | `deeper:handoff`, `deeper:tab_lock` | `src/services/ownership.ts`, `src/services/legacyOwnership.ts` | Ephemeral cross-tab coordination channels. |

*Note:* Repository inspection of `main` at `fd6cc05ed46fe4eecc9a4a6a524d067f70a21b51` confirms there are **no** account-specific archived save keys in `localStorage` or `IndexedDB`.

---

## 5. Dependency Map & Referential Integrity

```mermaid
flowchart TD
  FB["Firebase Auth (External UID)"] -.->|"logical UID match (no SQL FK)"| P["public.players (PK: player_uid)"]
  FB -.->|"logical UID match (no SQL FK)"| C["public.contributions (PK: submission_id)"]
  FB -.->|"logical UID match (no SQL FK)"| Z["public.dig_zero_receipts (PK: submission_id)"]
  C -->|"soft INNER JOIN in get_recent_activity()"| P
  C -->|"aggregated into total_meters"| P
  C -->|"summed into total_depth_meters"| W["public.world_state (PK: id='earth')"]
  P -->|"queried by get_community_leaderboard()"| LB["Leaderboard Cache (15m TTL)"]
  C -->|"queried by get_recent_activity()"| ACT["Activity Cache (60s TTL)"]
  W -->|"monotonic mergeWorldState()"| WC["World Cache (60s TTL)"]
  LS["Browser localStorage (deeper:save:v2)"] -->|"unresolvedSubmission / pendingRawPower"| C
```

### Critical Consistency Rules
1. **No formal SQL foreign keys** exist between `contributions.player_uid` and `players.player_uid`, nor between `dig_zero_receipts.player_uid` and `players.player_uid`. Deleting `players` without also clearing `contributions` breaks `get_recent_activity()` (`INNER JOIN`) and fails `verify_player_totals_integrity()`.
2. **Atomic reset requirement:** `world_state`, `contributions`, `dig_zero_receipts`, and `players` (zeroing or truncating) must be mutated in a **single PostgreSQL transaction** under `ACCESS EXCLUSIVE` table locks so no concurrent `record_dig_raw` can interleave.
3. **Must remain untouched:** `world_state` row `id = 'earth'` (must exist with `total_depth_meters = 0`, never deleted), all RLS policies and `REVOKE` grants, all 9 PostgreSQL functions, Firebase Authentication accounts, and user UI preference `deeper:ui:cinematic`.

---

## 6. Repository-Confirmed Facts vs. Later Operator Verification

| Category | Status |
| --- | --- |
| Exact PostgreSQL tables, columns, indexes, RLS, functions, and constraints | **Confirmed from repository** (`sql/migrations/*.sql`). |
| Server cache TTLs and monotonic `worldCache.ts` behavior | **Confirmed from repository** (`server/worldCache.ts`, `server/communityCache.ts`). |
| Exact browser `localStorage` / `IndexedDB` / Web Lock keys | **Confirmed from repository** (`src/services/*.ts`, `src/App.tsx`). |
| Current live production row counts, exact `world_state.total_depth_meters`, and active player UIDs | **Requires future authorized operator verification** (not inspected in Phase 6A.0). |
| Whether any pending PRs (`#12`, `#13`, `#14`, `#15`) add new `localStorage` keys before v1.0 | **Requires re-verification** after those PRs merge into `main`. |
| Production Cloud Run instance scaling / revision rollout behavior during cutover | **Requires future authorized operator verification** during v1.0 launch window. |
