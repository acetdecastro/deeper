# DEEPER — v1.0 Public Launch Cutover Runbook

**Status:** Operational runbook specification (Phase 6A.0 / 6A.0.1). **Not authorized for execution during Phase 6A.0.**  
**Infrastructure:** Google Cloud Starter Tier (`enhanced-coil-54flp`), Cloud Run `deeper` (`asia-east1`), Firebase SQL Connect (`asia-southeast1`), `https://deeper.cloud.run`.  
**Preferred Reset Policy (Pending Final Authorization):** **Option C** — Full development-data reset (clearing `contributions`, `dig_zero_receipts`, `players`, and resetting `world_state` to `0 m` / `world_generation = 2`) while preserving Firebase Authentication accounts and Google authentication links.

---

## 1. Core Cutover Principles

1. **Deploy generation-aware application BEFORE resetting the database:** The v1.0 generation-aware app must be live and verified at `world_generation = 1` before any reset transaction runs.
2. **Enforce write-quiescence across backup -> reset:** Never take a final pre-reset backup while live `POST /api/dig` writes are still arriving; otherwise accepted writes committed between backup and cutover would be unrecoverable if a pre-launch restore were needed.
3. **Server reset does not erase browser storage directly:** Clearing PostgreSQL tables does not delete `localStorage` (`deeper:save:v2`) or IndexedDB (`deeper:commits`) on players' devices. Client reset happens only when a generation-aware client observes `worldGeneration: 2`.
4. **Generation-less legacy clients require a reload:** An open browser tab running an older pre-generation JS bundle will **not** automatically recover on its own; its `POST /api/dig` requests will be rejected with HTTP `409 WORLD_GENERATION_MISMATCH` (halting automatic retries) until the user reloads into the v1.0 bundle.

---

## 2. Chronological 12-Step Write-Quiescence Cutover Sequence

### Phase 1 — Generation-Aware Pre-Cutover Deployment
1. **Deploy generation-aware application support:**
   - Freeze the reviewed v1.0 release SHA in an isolated Git worktree (`docs/operations/deployment.md`).
   - Run full release verification (`ops/release/preflight.sh`, `npm ci`, `npm test` on Node 24, `npm run typecheck`, `npm run build`, dependency pruning, `ops/release/verify-package.sh`).
   - Apply additive `world_generation` migration from that exact worktree's `sql/migrations/` while `world_generation` remains `1`.
   - Deploy the v1.0 Cloud Run revision preserving all existing environment variables (omit `--set-env-vars`). Record the previous revision name.
2. **Verify compatibility with the existing generation (`world_generation = 1`):**
   - Run `ops/release/smoke-test.sh` against `https://deeper.cloud.run`.
   - Confirm `GET /api/world` returns `worldGeneration: 1`, existing pre-launch saves migrate cleanly (`undefined -> 1`) without discarding data, and no `5xx` or SQL errors appear in Cloud Run logs.

### Phase 2 — Write-Quiescence, Final Backup & Recoverability Proof
3. **Suspend or safely isolate gameplay writes:**
   - Enable the authorized cutover write-quiescence gate (e.g., maintenance/read-only mode returning HTTP `503` with `Retry-After` on `POST /api/dig` and profile write endpoints while keeping `GET /api/health` and `GET /api/world` observable).
4. **Drain or retire outstanding writes:**
   - Wait for all in-flight `POST /api/dig` transactions to complete (confirm zero active `record_dig_raw` / `update_player_*` queries and confirm `world_state.total_depth_meters` and `contributions` count remain constant across two consecutive read-only checks).
   - This guarantees **zero lost accepted writes** between the final backup and the cutover transaction.
5. **Capture the final consistent backup:**
   - Record pre-reset baseline metrics (`world_state.total_depth_meters`, `players`, `contributions`, `dig_zero_receipts`, `verify_player_totals_integrity()`).
   - Export a consistent logical PostgreSQL backup outside any Git repository, generate its SHA-256 checksum, byte size, and parity manifest.
6. **Verify backup recoverability:**
   - Verify the backup checksum, manifest integrity, and restore recoverability into an isolated disposable environment before proceeding. Do **not** proceed if backup verification fails.
7. **Obtain explicit reset authorization:**
   - Confirm final product owner sign-off on the approved reset policy (preferred: **Option C**, preserving Firebase Auth) and cutover go-ahead.

### Phase 3 — Atomic Transition, Cache Invalidation & Controlled Reopen
8. **Perform the future atomic data and generation transition:**
   - Inside a single PostgreSQL transaction under `ACCESS EXCLUSIVE` locks on `world_state`, `players`, `contributions`, and `dig_zero_receipts`, execute the approved policy reset **and** increment `world_state.world_generation = 2` (`total_depth_meters = 0`).
9. **Invalidate generation-dependent caches:**
   - Recycle/replace Cloud Run instances (or roll out a fresh revision with writes still gated) so no warm instance holds stale pre-reset `worldCache`, 15-minute `communityCache`, or appearance overrides.
10. **Verify fresh state while writes remain controlled:**
    - Verify PostgreSQL post-reset invariants (`total_depth_meters = 0`, `world_generation = 2`, `contributions = 0`, `dig_zero_receipts = 0`, `players = 0` for Option C, `verify_player_totals_integrity()` clean, `get_community_leaderboard()` empty, `get_recent_activity()` empty).
    - Verify `GET /api/world` returns `total_depth_meters: 0`, `worldGeneration: 2` and `GET /api/community` returns empty leaderboard and activity feed.
11. **Reopen writes:**
    - Disable the write-quiescence gate so public v1.0 players can begin digging into `world_generation = 2` (`0 m` Crust).
12. **Run post-cutover smoke tests and monitoring:**
    - Run `ops/release/smoke-test.sh` against `https://deeper.cloud.run` (Mobile + Desktop Crust V03 verification).
    - Confirm a pre-launch test browser transitions cleanly to `worldGeneration: 2` (resetting local economy while preserving Firebase Auth).
    - Monitor Cloud Run logs for unexpected `5xx`, SQL, or auth errors for 30 minutes.

---

## 3. Rollback Hazard Analysis (App Rollback vs. Database Restore)

| Failure Point | Safe Rollback Action | Hazard to Avoid |
| --- | --- | --- |
| **Step 1–2 fails (BEFORE write-quiescence & reset)** | Roll back Cloud Run traffic to previous revision per `docs/operations/rollback.md`. Database remains at `world_generation = 1`. | Do not reverse additive migrations destructively. |
| **Step 8 fails mid-transaction** | PostgreSQL rolls back atomically; database stays intact at `world_generation = 1`. Reopen writes only after diagnosing root cause. | Never retry blindly without confirming transaction rollback. |
| **Step 10 fails (AFTER Step 8 reset, BEFORE Step 11 reopen)** | Because writes are still suspended (zero public v1.0 traffic has written to generation `2`), restore the verified Step 5 backup, recycle Cloud Run instances, verify `world_generation = 1` parity, and reopen writes. | **Never** roll back only the Cloud Run app revision while leaving the DB reset at `0 m` / `world_generation = 2`. |
| **Issue discovered AFTER Step 11 (public v1.0 players have already progressed)** | **Do NOT restore the pre-reset backup** (it would destroy real v1.0 community contributions and cannot undo browser-local resets already triggered by `worldGeneration: 2`). Fix forward with a targeted hotfix. | Restoring pre-launch data after public launch causes irreversible data loss. |
