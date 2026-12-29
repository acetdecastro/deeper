# DEEPER — Pre-Launch Reset Policy Options

**Purpose:** Document three candidate one-time pre-launch cutover policies for explicit product approval before v1.0 public launch. No policy is automatically selected or executed in Phase 6A.0.

**Non-Negotiable Baseline Across All Options:**
- Firebase Authentication accounts (Anonymous and Google-linked) are **never deleted**.
- `public.world_state` row `id = 'earth'` is reset to `0 m` (Crust).
- `public.contributions` and `public.dig_zero_receipts` are cleared.
- Running Cloud Run instances must be recycled/replaced so in-memory monotonic world cache and 15-minute leaderboard cache are flushed.

---

## Policy Comparison Matrix

| Dimension | Option A: World & Statistics Reset Only | Option B: Fresh Public Expedition with Retained Identities | Option C: Full Development-Data Reset (Excl. Firebase Auth) |
| --- | --- | --- | --- |
| **PostgreSQL Data Preserved** | `players` identity rows (`player_uid`, `public_player_id`, `display_name`, `country_code`, `created_at`). `world_state` row `'earth'` at `0 m`. | `players` identity rows (`player_uid`, `public_player_id`, `display_name`, `country_code`, `created_at`). `world_state` row `'earth'` at `0 m`. | `world_state` row `'earth'` at `0 m` only. Schema, functions, and RLS preserved. |
| **PostgreSQL Data Cleared** | `contributions`, `dig_zero_receipts`; `players.total_meters`, `lifetime_raw_power`, `manual_credit`, `drone_credit`, `credit_at` zeroed. | Same DB reset as Option A, **plus** server-authoritative `world_generation` incremented (requires future small application/schema change). | `contributions`, `dig_zero_receipts`, **`players`** truncated. `world_state` set to `0 m`. Also requires `world_generation` bump to neutralize stale browsers. |
| **Browser Local Economy** | **Retained** (testers keep high-level `drillLevel`, `droneLevel`, `capacitorLevel`, and `ore`). | **Reset cleanly on first contact** when client detects new `worldGeneration` (equipment, ore, pending raw power, unresolved submissions cleared). | **Reset cleanly on first contact** via `worldGeneration` bump. |
| **Player Experience** | Existing testers keep callsign/flag **and** endgame rigs, letting them blast through early Crust unfairly on launch day. | Existing testers/early Google-linked accounts keep their familiar callsign and flag, while **everyone starts equally at Level 0 / 0 Ore / 0 m**. | Returning testers receive a brand-new server-generated callsign on their first v1.0 contribution and start at Level 0 / 0 Ore / 0 m. |
| **Existing Browser Behavior** | **High risk:** retained `pendingRawPower`, offline earnings, and `unresolvedSubmission` immediately submit into the `0 m` world. | Clean generation-mismatch handoff discards stale local economy and stale `unresolvedSubmission`, keeping UI preference (`deeper:ui:cinematic`) and Auth session. | Same clean generation-mismatch handoff; client profile panel resets to `"New Miner"` until first v1.0 dig lazily creates a new `players` row. |
| **Google Account Recovery** | Google-linked accounts keep their `players` row (`display_name`, `country_code`), `total_meters = 0`. | Google-linked accounts keep their `players` row (`display_name`, `country_code`), `total_meters = 0`, and start fresh economically. | Google-linked UID still authenticates cleanly in Firebase Auth, but `GET /api/profile` returns `null` (`"New Miner"`) until their first v1.0 dig creates a fresh callsign. |
| **Anonymous Session Implications** | Anonymous Firebase UID keeps its existing callsign/flag; local save stays intact (unfair head start). | Anonymous Firebase UID keeps its existing callsign/flag; local save resets to Level 0 cleanly. | Anonymous Firebase UID remains valid in Firebase Auth; `GET /api/profile` returns `null` until first v1.0 dig. |
| **Stale Submission Risk** | **Severe.** Without `worldGeneration`, deleted `submission_id`s are re-accepted as new digs and high-level rigs flood Crust. | **Mitigated** by server-enforced `worldGeneration` check on `POST /api/dig` + client auto-reset. | **Mitigated** by server-enforced `worldGeneration` check on `POST /api/dig` + client auto-reset. |
| **Reversibility** | Reversible via verified pre-reset PostgreSQL backup (before new v1.0 writes arrive). | DB side reversible via backup; once a client resets local `deeper:save:v2` for the new generation, client local economy cannot be restored from server. | DB side reversible via backup; client local economy reset is irreversible once applied. |
| **Implementation Requirements** | SQL reset + Cloud Run restart only (no app code change, **but unsafe against stale clients**). | Requires minimal `world_generation` contract (1 additive SQL migration + small `server/` & `src/` update; see `world-generation-proposal.md`). | Same minimal `world_generation` contract required so stale browsers do not replay old saves/submissions. |
| **Operational Complexity** | Low execution complexity, **high launch-integrity risk**. | Moderate (deploy generation-aware code first, then execute atomic DB reset + generation bump + Cloud Run recycle). | Moderate (same deployment ordering as Option B, slightly simpler SQL `TRUNCATE`). |

---

## Recommendation & Current Policy Direction

**Preferred Candidate (Pending Final Explicit Authorization): Option C — Full Development-Data Reset (Excluding Firebase Auth), paired with the `world_generation` contract.**

- Option C clears all pre-launch development game data (`contributions`, `dig_zero_receipts`, `players`) and resets `world_state` to `0 m` while preserving Firebase Authentication accounts and Google authentication relationships.
- **Option B** remains documented as the alternative if product leadership explicitly elects to retain developer/early-tester callsigns and country flags while still resetting all economic progression.
- **Option A is NOT recommended** because retaining pre-launch `drillLevel`, `droneLevel`, `capacitorLevel`, `ore`, and `unresolvedSubmission` compromises v1.0 fairness and allows pre-launch submissions to be replayed into `0 m` Crust (proven in our local rehearsal suite).
- **Future expedition completion resets** (e.g., Season 2 after reaching 6,371 km) remain a separate product decision and are not coupled to this one-time pre-launch cutover.

Explicit authorization required before any production cutover:
1. Final sign-off confirming **Option C** (preferred) vs. **Option B**.
2. Authorization to implement and deploy the minimal `world_generation` contract (`docs/launch/world-generation-proposal.md`) prior to cutover.
