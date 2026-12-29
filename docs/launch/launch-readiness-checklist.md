# DEEPER — v1.0 Launch Readiness Checklist

Every item is explicitly classified so nothing is overstated as "live-verified" during Phase 6A.0:

- **[Verified locally]** — Proven in isolated local tests/rehearsals in Phase 6A.0.
- **[Verified from repo]** — Confirmed by inspecting `main` (`fd6cc05ed46fe4eecc9a4a6a524d067f70a21b51`).
- **[Requires future live verification]** — Must be checked by an authorized operator in production/staging prior to launch.
- **[Requires product decision]** — Needs explicit product owner sign-off.
- **[Blocked / Pending PRs]** — Depends on pending engineering PRs (`#12`, `#13`, `#14`, `#15`, economy tuning, or future `world_generation` PR).

---

## 1. Product & Policy Decisions

- [ ] **[Requires product decision]** Grant final explicit authorization for the preferred pre-launch reset policy: **Option C** (full development-data reset, preserving Firebase Auth and Google links) vs. Option B. Future expedition resets remain a separate product decision. See `docs/launch/reset-policy-options.md`.
- [ ] **[Requires product decision]** Authorize implementing the minimal `world_generation` contract (`docs/launch/world-generation-proposal.md`) prior to v1.0 cutover.
- [ ] **[Requires product decision]** Confirm v1.0 launch window and write-quiescence maintenance gate (`docs/launch/v1-launch-runbook.md`).

## 2. Application & Release Readiness

- [ ] **[Blocked / Pending PRs]** Merge and verify all targeted v1.0 feature PRs (`#12` Interactive Tutorial, `#13` Obsidian Cathedral Mantle, `#14` Audio Foundation, `#15` Account Profile Freshness, economy tuning, and `world_generation` PR).
- [x] **[Verified locally]** Existing `main` test suite (`npm test`), `npm run typecheck`, and `npm run build` pass cleanly on Node 24.
- [x] **[Verified locally]** Existing PR #7 release validation suite (`ops/release/test-release-tools.sh`, 52 cases) passes cleanly.
- [ ] **[Requires future live verification]** Run `ops/release/preflight.sh` and `ops/release/verify-package.sh` against the final approved v1.0 release worktree SHA.

## 3. Authentication & Identity

- [x] **[Verified from repo]** Firebase Anonymous Auth + Google Sign-In / Account Linking flows do not store passwords or delete Firebase Auth accounts during DB resets (`src/services/account.ts`, `server/auth.ts`).
- [x] **[Verified from repo]** Multi-tab identity lock (`deeper:identity`), game lock (`deeper:game`), and IndexedDB commit ledger (`deeper:commits`) are cataloged in `docs/launch/data-inventory.md`.
- [ ] **[Requires future live verification]** Confirm Firebase Auth authorized domains (`deeper.cloud.run`), Anonymous Auth, and Google OAuth provider remain healthy in production.

## 4. Database & Reset Safety

- [x] **[Verified from repo]** All 4 PostgreSQL tables (`world_state`, `players`, `contributions`, `dig_zero_receipts`) have RLS enabled and `PUBLIC` revoked.
- [x] **[Verified locally]** Atomic transactional reset rehearsal passes for Option A/B and Option C with post-reset integrity checks (`0 m`, `0` contributions, `0` receipts, `0` leaderboard, `0` activity, `verify_player_totals_integrity()` clean).
- [x] **[Verified locally]** Logical backup (`pg_dump`), SHA-256 checksum verification, corrupt/missing backup rejection, mid-transaction rollback atomicity, and full restore parity verified in `ops/launch/test-launch-tools.sh`.
- [ ] **[Requires future live verification]** Confirm production Starter Tier backup export/restore procedure for Firebase SQL Connect (`enhanced-coil-54flp`, `asia-southeast1`).
- [ ] **[Requires future live verification]** Record live pre-reset production metrics (`total_depth_meters`, `players`, `contributions`, `dig_zero_receipts`, `verify_player_totals_integrity()`).

## 5. Infrastructure & Caching

- [x] **[Verified from repo]** `server/worldCache.ts` enforces monotonic `total_depth_meters` (60 s TTL) and `server/communityCache.ts` caches leaderboard for 15 minutes; Cloud Run instances **must** be recycled/replaced after DB reset.
- [x] **[Verified from repo]** Deployment runbooks (`docs/operations/deployment.md`, `docs/operations/rollback.md`) preserve existing Cloud Run environment variables (no destructive `--set-env-vars`).
- [ ] **[Requires future live verification]** Confirm Google Cloud Starter Tier compliance (no billing enabled, no paid upgrades, `deeper` service in `asia-east1`, custom domain `https://deeper.cloud.run` healthy).

## 6. Client Compatibility & Stale-Client Safety

- [x] **[Verified locally]** Proven in disposable Postgres fixture that a DB-only reset allows pre-reset `unresolvedSubmission` IDs to be re-accepted as new digs (`already_applied = false`).
- [ ] **[Blocked / Pending PRs]** Deploy and verify `world_generation` mismatch handling (`409 WORLD_GENERATION_MISMATCH` + clean local save reset) before executing production cutover.
- [ ] **[Requires future live verification]** Post-cutover read-only smoke test (`ops/release/smoke-test.sh`) confirming `0 m` Crust start, empty leaderboard/activity, and clean asset loading on Mobile and Desktop.
