# DEEPER — v1.0 Public Launch Cutover Runbook

**Status:** Operational runbook specification (Phase 6A.0). **Not authorized for execution during Phase 6A.0.**  
**Infrastructure:** Google Cloud Starter Tier (`enhanced-coil-54flp`), Cloud Run `deeper` (`asia-east1`), Firebase SQL Connect (`asia-southeast1`), `https://deeper.cloud.run`.

---

## 1. Critical Ordering Principle: Application Deployment vs. Database Reset

**Always deploy the `world_generation`-aware v1.0 application BEFORE executing the database reset.**

Why this order is mandatory:
1. **Before reset (`world_generation = 1`):** Deploying the generation-aware app first is 100% backward-compatible with the existing pre-launch world while giving the server the ability to enforce `worldGeneration` and invalidate monotonic caches when the generation increments.
2. **During reset (atomic DB transaction):** Inside a single `ACCESS EXCLUSIVE` transaction, the database clears pre-launch data, resets `world_state.total_depth_meters = 0`, and increments `world_state.world_generation` from `1` to `2`.
3. **Immediately after reset:** Any stale browser still sending `worldGeneration = 1` (or omitting `worldGeneration`) is rejected atomically with `HTTP 409 WORLD_GENERATION_MISMATCH` and cleanly resets its local save to `0 m` / Level 0.
4. **Recycling Cloud Run instances:** Deploying a fresh revision (or updating traffic to force cold instances) immediately clears any warm instance holding pre-reset `worldCache` or 15-minute `communityCache` snapshots.

*(Never execute the DB reset while an older non-generation-aware revision is still serving `POST /api/dig`, or stale browsers will immediately re-populate `0 m` Crust with pre-launch power and replayed submissions.)*

---

## 2. Chronological 15-Step Launch Procedure

1. **Product Sign-Off:** Obtain explicit approval of the reset policy (Option C vs. Option B) and launch window (`docs/launch/reset-policy-options.md`).
2. **Freeze Release SHA:** Merge all approved v1.0 PRs (including `world_generation` contract) into `main` and pin the exact reviewed release commit SHA in a clean isolated Git worktree (per `docs/operations/deployment.md`).
3. **Run Local Release Verification:** Execute `ops/release/preflight.sh`, `npm ci`, `npm test` (Node 24), `npm run typecheck`, `npm run build`, dependency pruning, and `ops/release/verify-package.sh` (fail-fast).
4. **Apply Additive Migrations (From Exact Release Worktree):** Apply any pending additive migrations (such as `world_generation` column + updated `record_dig_raw`) from the exact pinned worktree's `sql/migrations/` directory while `world_generation` remains `1`.
5. **Deploy v1.0 Application Revision (Pre-Reset):** Deploy the verified v1.0 build to Cloud Run `deeper` (`asia-east1`) preserving all existing environment variables (omit `--set-env-vars`). Record the previous revision name for rollback.
6. **Verify Pre-Reset Live Health:** Run `ops/release/smoke-test.sh` against `https://deeper.cloud.run` and verify `GET /api/world` returns `worldGeneration: 1` and healthy assets.
7. **Record Pre-Reset Production Baseline:** Capture read-only pre-reset metrics (`world_state.total_depth_meters`, `players` count, `contributions` count & sum, `dig_zero_receipts` count, `verify_player_totals_integrity()`).
8. **Take Independent Verified Pre-Reset Backup:** Export a consistent logical PostgreSQL backup to secure external storage outside any Git repo, compute its SHA-256 checksum, and verify non-empty integrity before proceeding.
9. **Verify No Concurrent Maintenance / Cutover Operations:** Confirm single-operator ownership of the cutover window.
10. **Execute Atomic Pre-Launch Reset Transaction:** Under `ACCESS EXCLUSIVE` locks on `world_state`, `players`, `contributions`, and `dig_zero_receipts`, execute the approved policy SQL (Option C or Option B) **and** increment `world_state.world_generation = 2` in a single `BEGIN ... COMMIT` block.
11. **Flush Warm Server Caches:** Force fresh Cloud Run instances (e.g., via a no-op revision rollout or traffic shift preserving env vars) so no instance retains pre-reset monotonic `worldCache` or 15-minute `communityCache` data.
12. **Verify Post-Reset Database State:** Confirm `world_state` (`id = 'earth'`, `total_depth_meters = 0`, `world_generation = 2`), `contributions = 0`, `dig_zero_receipts = 0`, `players` state matches approved policy, `verify_player_totals_integrity()` clean, `get_community_leaderboard()` empty, `get_recent_activity()` empty.
13. **Run Post-Cutover Read-Only Production Smoke Test:** Run `ops/release/smoke-test.sh` against `https://deeper.cloud.run` and verify:
    - `GET /api/world` returns `total_depth_meters: 0`, `worldGeneration: 2`.
    - `GET /api/community` returns empty leaderboard, `totalUniqueDiggers: 0`, empty recent activity.
    - Mobile & Desktop render Crust V03 cleanly with zero console/network errors.
14. **Verify Stale-Client Handling:** Confirm an existing test browser from pre-launch automatically transitions to `worldGeneration: 2`, resets local economy to `0 m` / Level 0, and preserves Firebase Auth session without errors.
15. **Announce v1.0 Launch & Monitor:** Monitor Cloud Run logs for unexpected `5xx` errors, SQL errors, or authentication failures during the first 30 minutes of public traffic.

---

## 3. Rollback Hazard Analysis (App Rollback vs. Database Restore)

| Failure Point | Safe Rollback Action | Hazard to Avoid |
| --- | --- | --- |
| **Step 5–6 fails (v1.0 deploy unhealthy, BEFORE Step 10 reset)** | Shift Cloud Run traffic back to previous revision per `docs/operations/rollback.md`. Database is untouched (`world_generation = 1`). | Do not reverse additive migrations destructively. |
| **Step 10 fails mid-transaction** | PostgreSQL rolls back atomically; database remains at pre-reset state (`world_generation = 1`). | Never retry blindly without diagnosing the SQL error. |
| **Step 12–13 fails AFTER Step 10 reset (before public traffic)** | Restore the verified Step 8 pre-reset backup (after verifying SHA-256) and recycle Cloud Run instances so `world_generation = 1` is restored consistently. | **Never** roll back only the Cloud Run app revision while leaving the DB reset at `0 m`: the older app lacks `world_generation` checks and will accept stale pre-launch client submissions into `0 m` Crust. |
| **Issue discovered AFTER public v1.0 players have already progressed** | **Do NOT restore the pre-reset backup** (it would destroy real v1.0 player contributions). Fix forward with a targeted hotfix deployment. | Restoring a pre-launch backup after public launch causes irreversible loss of live v1.0 community progress. |
