#!/usr/bin/env bash
# Comprehensive automated regression suite for DEEPER Phase 6A.0 local launch
# rehearsal and safety tooling.
# Runs strictly against isolated, disposable local PostgreSQL containers
# (--network none). Zero production access or remote calls.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=ops/launch/lib.sh
. "${SCRIPT_DIR}/lib.sh"

PASS_COUNT=0
FAIL_COUNT=0
TMP_ROOT="$(launch_make_temp_dir deeper-launch-test)"
TRACKED_FILE="${TMP_ROOT}/containers.list"
: > "$TRACKED_FILE"

cleanup() {
  local rc=$?
  if [ -f "$TRACKED_FILE" ]; then
    while IFS= read -r c; do
      [ -n "$c" ] || continue
      launch_docker rm -f "$c" >/dev/null 2>&1 || true
    done < "$TRACKED_FILE"
  fi
  rm -rf "$TMP_ROOT"
  exit "$rc"
}
trap cleanup EXIT

pass() {
  PASS_COUNT=$((PASS_COUNT + 1))
  printf '[PASS] %s\n' "$1"
}

fail() {
  FAIL_COUNT=$((FAIL_COUNT + 1))
  printf '[FAIL] %s\n' "$1" >&2
}

expect_success() {
  local name="$1"
  shift
  local out
  if out="$("$@" 2>&1)"; then
    pass "$name"
  else
    fail "$name (unexpected failure: $out)"
  fi
}

expect_failure_with() {
  local name="$1"
  local expected_pattern="$2"
  shift 2
  local out rc=0
  out="$("$@" 2>&1)" || rc=$?
  if [ "$rc" -eq 0 ]; then
    fail "$name (expected non-zero exit, got 0)"
    return
  fi
  if printf '%s' "$out" | grep -q "$expected_pattern"; then
    pass "$name"
  else
    fail "$name (failed with rc=${rc}, missing expected diagnostic '${expected_pattern}'; output: ${out})"
  fi
}

create_tracked_fixture() {
  local suffix="$1"
  local name="${LAUNCH_FIXTURE_PREFIX}test-${suffix}-$$"
  printf '%s\n' "$name" >> "$TRACKED_FILE"
  "${SCRIPT_DIR}/fixture.sh" create --name "$name" >/dev/null
  printf '%s' "$name"
}

printf '=== DEEPER Phase 6A.0 Launch Tooling Regression Suite ===\n'

# 1. Read-only preflight
expect_success "01. Preflight passes on clean local environment" \
  "${SCRIPT_DIR}/preflight.sh"

# 2. Disallowed production targets and cloud env vars rejected
expect_failure_with "02. Rejects production project ID target" \
  "FORBIDDEN_PRODUCTION_TARGET" \
  "${SCRIPT_DIR}/preflight.sh" --target "enhanced-coil-54flp"

expect_failure_with "03. Rejects production domain target" \
  "FORBIDDEN_PRODUCTION_TARGET" \
  "${SCRIPT_DIR}/preflight.sh" --target "deeper.cloud.run"

expect_failure_with "04. Rejects non-disposable container prefix" \
  "DISALLOWED_TARGET" \
  "${SCRIPT_DIR}/preflight.sh" --target "my-local-db"

expect_failure_with "05. Rejects GOOGLE_CLOUD_PROJECT environment variable" \
  "FORBIDDEN_CLOUD_ENV" \
  env GOOGLE_CLOUD_PROJECT="enhanced-coil-54flp" "${SCRIPT_DIR}/preflight.sh"

expect_failure_with "06. Rejects K_SERVICE Cloud Run environment variable" \
  "FORBIDDEN_CLOUD_ENV" \
  env K_SERVICE="deeper" "${SCRIPT_DIR}/preflight.sh"

expect_failure_with "07. Rejects non-local PGHOST environment variable" \
  "FORBIDDEN_REMOTE_DB_ENV" \
  env PGHOST="10.20.30.40" "${SCRIPT_DIR}/preflight.sh"

# 3. Create & seed primary disposable fixture
FIX_A="$(create_tracked_fixture "primary")"
expect_success "08. Seed disposable fixture via real record_dig_raw RPC" \
  "${SCRIPT_DIR}/fixture.sh" seed --container "$FIX_A"

# 4. Dry-run plan and dry-run rehearsal make zero mutations
expect_success "09. Read-only plan-reset succeeds on seeded fixture" \
  "${SCRIPT_DIR}/plan-reset.sh" --container "$FIX_A" --policy option-b

expect_success "10. Default rehearse-reset is dry-run and preserves depth" \
  "${SCRIPT_DIR}/rehearse-reset.sh" --container "$FIX_A" --policy option-b

DEPTH_AFTER_DRY="$(launch_pg_query "$FIX_A" "SELECT total_depth_meters FROM public.world_state WHERE id = 'earth';")"
if [ "$DEPTH_AFTER_DRY" = "300" ]; then
  pass "11. Dry-run confirmed zero mutations (depth remained 300m)"
else
  fail "11. Dry-run mutated depth (expected 300, got '${DEPTH_AFTER_DRY}')"
fi

# 5. Backup rejects path inside repository working tree
REPO_ROOT="$(launch_repo_root)"
expect_failure_with "12. Backup rejects output directory inside repository" \
  "UNSAFE_OUTPUT_PATH" \
  "${SCRIPT_DIR}/backup.sh" --container "$FIX_A" --out-dir "${REPO_ROOT}/tmp-should-fail"

# 6. Consistent backup + SHA-256 + manifest
BACKUP_GOOD="${TMP_ROOT}/backup-good"
expect_success "13. Backup succeeds with SHA-256 and manifest outside repo" \
  "${SCRIPT_DIR}/backup.sh" --container "$FIX_A" --out-dir "$BACKUP_GOOD"

# 7. Negative backup/checksum/restore safety tests
BACKUP_MISSING="${TMP_ROOT}/backup-missing"
mkdir -p "$BACKUP_MISSING"
expect_failure_with "14. Reset rejects missing backup file" \
  "MISSING_BACKUP" \
  "${SCRIPT_DIR}/rehearse-reset.sh" --container "$FIX_A" --policy option-b --execute --backup-dir "$BACKUP_MISSING"

BACKUP_EMPTY="${TMP_ROOT}/backup-empty"
mkdir -p "$BACKUP_EMPTY"
: > "${BACKUP_EMPTY}/backup.sql"
printf 'deadbeef  backup.sql\n' > "${BACKUP_EMPTY}/backup.sql.sha256"
cp "${BACKUP_GOOD}/manifest.json" "${BACKUP_EMPTY}/manifest.json"
expect_failure_with "15. Reset rejects empty/corrupt backup file" \
  "CORRUPT_BACKUP" \
  "${SCRIPT_DIR}/rehearse-reset.sh" --container "$FIX_A" --policy option-b --execute --backup-dir "$BACKUP_EMPTY"

BACKUP_BAD_SHA="${TMP_ROOT}/backup-bad-sha"
cp -R "$BACKUP_GOOD" "$BACKUP_BAD_SHA"
printf '0000000000000000000000000000000000000000000000000000000000000000  backup.sql\n' > "${BACKUP_BAD_SHA}/backup.sql.sha256"
expect_failure_with "16. Reset rejects mismatched backup checksum" \
  "CHECKSUM_MISMATCH" \
  "${SCRIPT_DIR}/rehearse-reset.sh" --container "$FIX_A" --policy option-b --execute --backup-dir "$BACKUP_BAD_SHA"

# 8. Concurrent lock contention rejection
HELD_LOCK="${TMP_ROOT}/held-lock"
mkdir -p "$HELD_LOCK"
printf '99999\n' > "${HELD_LOCK}/pid"
expect_failure_with "17. Reset rejects concurrent execution when lock is held" \
  "CONCURRENT_EXECUTION_BLOCKED" \
  "${SCRIPT_DIR}/rehearse-reset.sh" --container "$FIX_A" --policy option-b --execute --backup-dir "$BACKUP_GOOD" --lock-dir "$HELD_LOCK"
rm -rf "$HELD_LOCK"

# 9. Partial/failed reset rolls back atomically
expect_failure_with "18. Injected mid-transaction failure aborts reset" \
  "RESET_TRANSACTION_ABORTED" \
  "${SCRIPT_DIR}/rehearse-reset.sh" --container "$FIX_A" --policy option-b --execute --backup-dir "$BACKUP_GOOD" --inject-failure-for-test

DEPTH_AFTER_ABORT="$(launch_pg_query "$FIX_A" "SELECT total_depth_meters FROM public.world_state WHERE id = 'earth';")"
CONTRIB_AFTER_ABORT="$(launch_pg_query "$FIX_A" "SELECT COUNT(*) FROM public.contributions;")"
if [ "$DEPTH_AFTER_ABORT" = "300" ] && [ "$CONTRIB_AFTER_ABORT" = "4" ]; then
  pass "19. Failed reset rolled back atomically (depth=300m, contributions=4 preserved)"
else
  fail "19. Failed reset left partial state (depth=${DEPTH_AFTER_ABORT}, contrib=${CONTRIB_AFTER_ABORT})"
fi

# 10. Execute Option B reset rehearsal
expect_success "20. Option B reset rehearsal succeeds and passes post-reset validation" \
  "${SCRIPT_DIR}/rehearse-reset.sh" --container "$FIX_A" --policy option-b --execute --backup-dir "$BACKUP_GOOD"

# 11. Duplicate execution rejection
expect_failure_with "21. Duplicate execution on already-reset fixture is rejected" \
  "ALREADY_RESET" \
  "${SCRIPT_DIR}/rehearse-reset.sh" --container "$FIX_A" --policy option-b --execute --backup-dir "$BACKUP_GOOD"

# 12. Stale-client replay proof on reset fixture (demonstrates why DB-only reset is insufficient)
REPLAY_RESULT="$(launch_pg_query "$FIX_A" \
  "SELECT already_applied::text || '|' || accepted_delta_meters::text || '|' || total_depth_meters::text
   FROM public.record_dig_raw('sub-seed-001', 'synthetic-dev-uid-001', 42, NULL);")"
if [ "$REPLAY_RESULT" = "false|42|42" ]; then
  pass "22. Stale-client replay proof confirmed: pre-reset submissionId was re-accepted as new after DB-only reset"
else
  fail "22. Unexpected stale-client replay result: '${REPLAY_RESULT}'"
fi

# 13. Restore verified backup into a fresh disposable fixture
FIX_RESTORE="$(create_tracked_fixture "restore")"
expect_failure_with "23. Restore rejects mismatched checksum before mutating target" \
  "CHECKSUM_MISMATCH" \
  "${SCRIPT_DIR}/restore.sh" --container "$FIX_RESTORE" --backup-dir "$BACKUP_BAD_SHA"

BACKUP_CORRUPT_SQL="${TMP_ROOT}/backup-corrupt-sql"
mkdir -p "$BACKUP_CORRUPT_SQL"
printf 'THIS IS NOT VALID SQL;\n' > "${BACKUP_CORRUPT_SQL}/backup.sql"
printf '%s  backup.sql\n' "$(launch_sha256_file "${BACKUP_CORRUPT_SQL}/backup.sql")" > "${BACKUP_CORRUPT_SQL}/backup.sql.sha256"
cp "${BACKUP_GOOD}/manifest.json" "${BACKUP_CORRUPT_SQL}/manifest.json"
expect_failure_with "24. Restore fails cleanly on corrupt SQL payload" \
  "RESTORE_SQL_FAILED" \
  "${SCRIPT_DIR}/restore.sh" --container "$FIX_RESTORE" --backup-dir "$BACKUP_CORRUPT_SQL"

FIX_RESTORE_CLEAN="$(create_tracked_fixture "restore-clean")"
expect_success "25. Restore succeeds with exact parity against pre-reset manifest" \
  "${SCRIPT_DIR}/restore.sh" --container "$FIX_RESTORE_CLEAN" --backup-dir "$BACKUP_GOOD"

# 14. Option C reset rehearsal on restored fixture (truncates players too)
expect_success "26. Option C reset rehearsal succeeds and clears players, contributions, receipts, depth" \
  "${SCRIPT_DIR}/rehearse-reset.sh" --container "$FIX_RESTORE_CLEAN" --policy option-c --execute --backup-dir "$BACKUP_GOOD"

# 15. Broken contributions -> players relationship rejected before mutation
FIX_BROKEN="$(create_tracked_fixture "broken")"
"${SCRIPT_DIR}/fixture.sh" seed --container "$FIX_BROKEN" >/dev/null
launch_pg_exec "$FIX_BROKEN" "
  INSERT INTO public.contributions (submission_id, player_uid, delta_meters, requested_raw_power, accepted_raw_power)
  VALUES ('sub-orphan-001', 'orphan-uid-without-player', 5, 5, 5);
"
expect_failure_with "27. Rejects broken contributions -> players relationship" \
  "INTEGRITY_MISMATCH\|BROKEN_RELATIONSHIP" \
  "${SCRIPT_DIR}/plan-reset.sh" --container "$FIX_BROKEN" --policy option-b

# 16. Unexpected schema (missing required table) rejected before mutation
launch_pg_exec "$FIX_BROKEN" "DROP TABLE public.dig_zero_receipts;"
expect_failure_with "28. Rejects unexpected schema with missing required table" \
  "UNEXPECTED_SCHEMA" \
  "${SCRIPT_DIR}/plan-reset.sh" --container "$FIX_BROKEN" --policy option-b

printf '\n=== Summary: %d passed, %d failed ===\n' "$PASS_COUNT" "$FAIL_COUNT"
[ "$FAIL_COUNT" -eq 0 ]
