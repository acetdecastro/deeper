# DEEPER — Backup, Verification & Recovery Strategy

**Scope:** Local rehearsal evidence and production recovery principles for DEEPER's v1.0 pre-launch reset.

> **Honest Scope Statement:** All backup, checksum, and restoration tests in Phase 6A.0 were executed against **disposable local `postgres:16-alpine` fixtures** (`--network none`). Local rehearsal proves our SQL transaction boundaries, checksum validation, and logical restore parity logic — it **does not** prove production Firebase SQL Connect backup export/import mechanics, which must be verified during an authorized pre-launch staging/production check.

---

## 1. Transaction Boundaries vs. Independent Backup Recovery

1. **In-Transaction Atomicity (`BEGIN ... COMMIT`):**
   - All pre-launch reset mutations (`world_state`, `contributions`, `dig_zero_receipts`, and `players`) execute inside a **single PostgreSQL transaction** under `ACCESS EXCLUSIVE` table locks (`LOCK TABLE ... IN ACCESS EXCLUSIVE MODE`).
   - If any statement raises an error before `COMMIT`, PostgreSQL rolls back the entire transaction atomically, leaving pre-reset depth, contributions, receipts, and players untouched.
   - **Proven locally:** `ops/launch/test-launch-tools.sh` Cases 18–19 inject a mid-transaction exception (`--inject-failure-for-test`) and confirm `total_depth_meters = 300` and `contributions = 4` remain completely intact.

2. **Why Transactions Alone Are Not Enough:**
   - Once `COMMIT` succeeds, a transaction cannot be undone without an **independent pre-reset backup**.
   - Backup must be captured **before** the reset transaction begins, stored **outside** the Git repository working tree (never committed), and protected by an explicit SHA-256 checksum and parity manifest (`manifest.json`).

---

## 2. Backup & Restore Verification Protocol

### Local Rehearsal Artifacts (`ops/launch/backup.sh` & `restore.sh`)
- `backup.sql`: Consistent plain-SQL logical dump (`pg_dump --format=plain --no-owner --no-privileges --encoding=UTF8`).
- `backup.sql.sha256`: SHA-256 digest verified before both reset execution (`rehearse-reset.sh --execute`) and restoration (`restore.sh`).
- `manifest.json`: Captures exact pre-reset metrics (`backup_bytes`, `sha256`, `world_depth_meters`, `players_count`, `players_total_meters_sum`, `contributions_count`, `contributions_delta_meters_sum`, `dig_zero_receipts_count`).

### Fail-Closed Recovery Checks (Verified Locally)
- Missing backup file (`MISSING_BACKUP`) -> **blocks reset and restore**.
- Empty/corrupt backup file (`CORRUPT_BACKUP`) -> **blocks reset and restore**.
- Checksum mismatch (`CHECKSUM_MISMATCH`) -> **blocks reset and restore before touching target DB**.
- Corrupt SQL payload with valid checksum (`RESTORE_SQL_FAILED`) -> **fails restore with non-zero exit code**.
- Exact parity validation after restore -> compares restored `world_state`, `players`, `contributions`, `dig_zero_receipts`, sums, and `verify_player_totals_integrity()` against `manifest.json`.

---

## 3. Production Recovery Considerations (Requires Future Live Verification)

1. **Starter Tier Backup Mechanism:** Verify supported logical dump (`pg_dump`) or Cloud SQL / Firebase SQL Connect snapshot mechanism available under Google Cloud Starter Tier (`enhanced-coil-54flp`, `asia-southeast1`) **before** scheduling the v1.0 cutover window.
2. **Point-of-No-Return Warning:**
   - Restoring the pre-reset backup is clean **only before** real public v1.0 players begin writing new contributions or before browsers observe a bumped `world_generation` and reset their local `deeper:save:v2`.
   - Never mix a post-reset database with an old application revision that lacks the `world_generation` contract (see `docs/launch/v1-launch-runbook.md` Section 3).
3. **Firebase Authentication Exclusion:** Database backup and restore never modify Firebase Authentication users.
