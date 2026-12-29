#!/usr/bin/env bash
# Comprehensive automated regression suite for DEEPER Phase 6A.0 / 6A.0.1 local
# launch rehearsal and safety tooling.
# Runs strictly against isolated, disposable local PostgreSQL containers
# (--network none) and local mocks. Zero production access or remote calls.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=ops/launch/lib.sh
. "${SCRIPT_DIR}/lib.sh"

PASS_COUNT=0
FAIL_COUNT=0
RUN_ID="test-run-$(launch_generate_uuid)"
TMP_ROOT="$(launch_make_temp_dir deeper-launch-test)"
LOCK_ROOT="${TMP_ROOT}/locks"
export LAUNCH_LOCK_ROOT="$LOCK_ROOT"
mkdir -p "$LOCK_ROOT"

# Track ONLY successfully created containers as "<name> <immutable_container_id>"
TRACKED_FILE="${TMP_ROOT}/owned-containers.list"
: > "$TRACKED_FILE"

cleanup() {
  local rc=$?
  if [ -f "$TRACKED_FILE" ]; then
    while IFS=' ' read -r cname cid; do
      [ -n "$cname" ] && [ -n "$cid" ] || continue
      "${SCRIPT_DIR}/fixture.sh" destroy \
        --container "$cname" \
        --expected-id "$cid" \
        --expected-run-id "$RUN_ID" >/dev/null 2>&1 || true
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

# Register container ownership ONLY after fixture.sh create succeeds and returns
# an immutable container ID.
create_owned_fixture() {
  local suffix="$1"
  local name="${LAUNCH_FIXTURE_PREFIX}test-${suffix}-$$"
  local out cname cid
  out="$("${SCRIPT_DIR}/fixture.sh" create --name "$name" --run-id "$RUN_ID" --print-id)"
  cname="${out%% *}"
  cid="${out#* }"
  [ -n "$cname" ] && [ -n "$cid" ] || launch_die "Failed to capture immutable container ID for ${name}"
  printf '%s %s\n' "$cname" "$cid" >> "$TRACKED_FILE"
  printf '%s' "$cname"
}

printf '=== DEEPER Phase 6A.0.1 Launch Tooling Regression Suite ===\n'

# --- Part A: Preflight & Production/Cloud Environment Rejection ---
expect_success "01. Preflight passes on clean local environment" \
  "${SCRIPT_DIR}/preflight.sh"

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

# --- Part B: Local-Only Docker Endpoint Enforcement (Mocked, Zero Remote Contact) ---
MOCK_DOCKER_LOG="${TMP_ROOT}/mock-docker.log"
MOCK_DOCKER="${TMP_ROOT}/mock-docker"
cat > "$MOCK_DOCKER" <<EOF
#!/usr/bin/env bash
printf '%s\n' "\$*" >> "${MOCK_DOCKER_LOG}"
exit 99
EOF
chmod +x "$MOCK_DOCKER"
: > "$MOCK_DOCKER_LOG"

expect_failure_with "08. Rejects remote SSH Docker endpoint before calling docker" \
  "REMOTE_DOCKER_ENDPOINT" \
  env LAUNCH_DOCKER_BIN="$MOCK_DOCKER" DOCKER_HOST="ssh://user@remote.example" "${SCRIPT_DIR}/preflight.sh"

expect_failure_with "09. Rejects remote TCP Docker endpoint before calling docker" \
  "REMOTE_DOCKER_ENDPOINT" \
  env LAUNCH_DOCKER_BIN="$MOCK_DOCKER" LAUNCH_DOCKER_HOST="tcp://10.0.0.5:2375" "${SCRIPT_DIR}/preflight.sh"

expect_failure_with "10. Rejects remote HTTP Docker endpoint before calling docker" \
  "REMOTE_DOCKER_ENDPOINT" \
  env LAUNCH_DOCKER_BIN="$MOCK_DOCKER" DOCKER_HOST="http://remote.example:2375" "${SCRIPT_DIR}/preflight.sh"

expect_failure_with "11. Rejects remote HTTPS Docker endpoint before calling docker" \
  "REMOTE_DOCKER_ENDPOINT" \
  env LAUNCH_DOCKER_BIN="$MOCK_DOCKER" DOCKER_HOST="https://remote.example:2376" "${SCRIPT_DIR}/preflight.sh"

# Remote Docker context via local DOCKER_CONFIG metadata (zero daemon contact)
MOCK_DOCKER_CFG="${TMP_ROOT}/docker-cfg-remote"
mkdir -p "${MOCK_DOCKER_CFG}/contexts/meta/deadbeef"
cat > "${MOCK_DOCKER_CFG}/config.json" <<'EOF'
{"currentContext": "remote-prod"}
EOF
cat > "${MOCK_DOCKER_CFG}/contexts/meta/deadbeef/meta.json" <<'EOF'
{"Name": "remote-prod", "Endpoints": {"docker": {"Host": "ssh://ops@remote-host"}}}
EOF

expect_failure_with "12. Rejects remote Docker context from local config before calling docker" \
  "REMOTE_DOCKER_ENDPOINT" \
  env -u DOCKER_HOST -u LAUNCH_DOCKER_HOST LAUNCH_DOCKER_BIN="$MOCK_DOCKER" DOCKER_CONFIG="$MOCK_DOCKER_CFG" "${SCRIPT_DIR}/preflight.sh"

expect_failure_with "13. Rejects ambiguous conflicting LAUNCH_DOCKER_HOST and DOCKER_HOST" \
  "AMBIGUOUS_DOCKER_ENDPOINT" \
  env LAUNCH_DOCKER_BIN="$MOCK_DOCKER" LAUNCH_DOCKER_HOST="unix:///var/run/docker.sock" DOCKER_HOST="unix:///tmp/other.sock" "${SCRIPT_DIR}/preflight.sh"

expect_failure_with "14. Rejects ambiguous DOCKER_CONTEXT combined with DOCKER_HOST" \
  "AMBIGUOUS_DOCKER_ENDPOINT" \
  env LAUNCH_DOCKER_BIN="$MOCK_DOCKER" DOCKER_CONTEXT="default" DOCKER_HOST="unix:///var/run/docker.sock" "${SCRIPT_DIR}/preflight.sh"

if [ ! -s "$MOCK_DOCKER_LOG" ]; then
  pass "15. Confirmed zero remote/unverified Docker CLI invocations occurred"
else
  fail "15. Mock docker was invoked unexpectedly: $(cat "$MOCK_DOCKER_LOG")"
fi

# --- Part C: Disposable Fixture Lifecycle, Ownership & Collision Safety ---
FIX_A="$(create_owned_fixture "primary")"
FIX_A_CID="$(launch_get_container_id "$FIX_A")"

expect_failure_with "16. Pre-existing container name collision is rejected without deleting existing fixture" \
  "CONTAINER_NAME_COLLISION" \
  "${SCRIPT_DIR}/fixture.sh" create --name "$FIX_A" --run-id "$RUN_ID"

if [ "$(launch_docker inspect -f '{{.State.Running}}' "$FIX_A_CID" 2>/dev/null || true)" = "true" ]; then
  pass "17. Pre-existing fixture remained running and untouched after collision"
else
  fail "17. Pre-existing fixture was disrupted by collision"
fi

expect_failure_with "18. Interrupted fixture initialization fails cleanly and cleans up partial container" \
  "INJECTED_INIT_FAILURE" \
  "${SCRIPT_DIR}/fixture.sh" create --name "${LAUNCH_FIXTURE_PREFIX}partial-$$" --run-id "$RUN_ID" --inject-init-failure-for-test

if [ -z "$(launch_get_container_id "${LAUNCH_FIXTURE_PREFIX}partial-$$")" ]; then
  pass "19. Partial initialization container was automatically cleaned up"
else
  fail "19. Partial initialization container leaked"
fi

expect_failure_with "20. Destroy rejects mismatched ownership run_id" \
  "OWNERSHIP_RUN_MISMATCH" \
  "${SCRIPT_DIR}/fixture.sh" destroy --container "$FIX_A" --expected-id "$FIX_A_CID" --expected-run-id "wrong-run-id"

expect_failure_with "21. Destroy rejects container replacement / mismatched immutable container ID" \
  "OWNERSHIP_ID_MISMATCH" \
  "${SCRIPT_DIR}/fixture.sh" destroy --container "$FIX_A" --expected-id "0000000000000000000000000000000000000000000000000000000000000000" --expected-run-id "$RUN_ID"

# --- Part D: Seeding, Dry-Run, Backup, Atomic Staging & Provenance ---
expect_success "22. Seed disposable fixture via real record_dig_raw RPC" \
  "${SCRIPT_DIR}/fixture.sh" seed --container "$FIX_A"

expect_success "23. Read-only plan-reset succeeds on seeded fixture" \
  "${SCRIPT_DIR}/plan-reset.sh" --container "$FIX_A" --policy option-b

expect_success "24. Default rehearse-reset is dry-run and preserves depth" \
  "${SCRIPT_DIR}/rehearse-reset.sh" --container "$FIX_A" --policy option-b

DEPTH_AFTER_DRY="$(launch_pg_query "$FIX_A" "SELECT total_depth_meters FROM public.world_state WHERE id = 'earth';")"
if [ "$DEPTH_AFTER_DRY" = "300" ]; then
  pass "25. Dry-run confirmed zero mutations (depth remained 300m)"
else
  fail "25. Dry-run mutated depth (expected 300, got '${DEPTH_AFTER_DRY}')"
fi

REPO_ROOT="$(launch_repo_root)"
expect_failure_with "26. Backup rejects output directory inside repository" \
  "UNSAFE_OUTPUT_PATH" \
  "${SCRIPT_DIR}/backup.sh" --container "$FIX_A" --out-dir "${REPO_ROOT}/tmp-should-fail"

BACKUP_GOOD="${TMP_ROOT}/backup-good"
expect_success "27. Backup succeeds with manifest v2, provenance, SHA-256, and row-level digest" \
  "${SCRIPT_DIR}/backup.sh" --container "$FIX_A" --out-dir "$BACKUP_GOOD"

ORIG_BACKUP_SHA="$(launch_sha256_file "${BACKUP_GOOD}/backup.sql")"
expect_failure_with "28. Failed backup attempt aborts cleanly without overwriting existing valid backup" \
  "INJECTED_BACKUP_FAILURE" \
  "${SCRIPT_DIR}/backup.sh" --container "$FIX_A" --out-dir "$BACKUP_GOOD" --inject-failure-for-test

if [ "$(launch_sha256_file "${BACKUP_GOOD}/backup.sql")" = "$ORIG_BACKUP_SHA" ]; then
  pass "29. Existing valid backup remained intact after failed backup attempt"
else
  fail "29. Existing valid backup was modified by failed backup attempt"
fi

# --- Part E: Backup Provenance & Recoverability Rejection Tests ---
BACKUP_MISSING="${TMP_ROOT}/backup-missing"
mkdir -p "$BACKUP_MISSING"
expect_failure_with "30. Reset rejects missing backup file" \
  "MISSING_BACKUP" \
  "${SCRIPT_DIR}/rehearse-reset.sh" --container "$FIX_A" --policy option-b --execute --backup-dir "$BACKUP_MISSING"

# Exact reproduction of P1 defect: synthetic SELECT 1; + matching checksum, no manifest.json
BACKUP_SELECT1="${TMP_ROOT}/backup-select1"
mkdir -p "$BACKUP_SELECT1"
printf 'SELECT 1;\n' > "${BACKUP_SELECT1}/backup.sql"
printf '%s  backup.sql\n' "$(launch_sha256_file "${BACKUP_SELECT1}/backup.sql")" > "${BACKUP_SELECT1}/backup.sql.sha256"
expect_failure_with "31. Reset rejects synthetic SELECT 1; + matching sha256 without manifest.json" \
  "MISSING_MANIFEST" \
  "${SCRIPT_DIR}/rehearse-reset.sh" --container "$FIX_A" --policy option-b --execute --backup-dir "$BACKUP_SELECT1"

BACKUP_EMPTY="${TMP_ROOT}/backup-empty"
mkdir -p "$BACKUP_EMPTY"
: > "${BACKUP_EMPTY}/backup.sql"
printf 'deadbeef  backup.sql\n' > "${BACKUP_EMPTY}/backup.sql.sha256"
cp "${BACKUP_GOOD}/manifest.json" "${BACKUP_EMPTY}/manifest.json"
expect_failure_with "32. Reset rejects empty/corrupt backup file" \
  "CORRUPT_BACKUP" \
  "${SCRIPT_DIR}/rehearse-reset.sh" --container "$FIX_A" --policy option-b --execute --backup-dir "$BACKUP_EMPTY"

BACKUP_BAD_SHA="${TMP_ROOT}/backup-bad-sha"
cp -R "$BACKUP_GOOD" "$BACKUP_BAD_SHA"
printf '0000000000000000000000000000000000000000000000000000000000000000  backup.sql\n' > "${BACKUP_BAD_SHA}/backup.sql.sha256"
expect_failure_with "33. Reset rejects mismatched backup checksum" \
  "CHECKSUM_MISMATCH" \
  "${SCRIPT_DIR}/rehearse-reset.sh" --container "$FIX_A" --policy option-b --execute --backup-dir "$BACKUP_BAD_SHA"

BACKUP_BAD_JSON="${TMP_ROOT}/backup-bad-json"
cp -R "$BACKUP_GOOD" "$BACKUP_BAD_JSON"
printf '{broken json\n' > "${BACKUP_BAD_JSON}/manifest.json"
expect_failure_with "34. Reset rejects malformed JSON manifest" \
  "INVALID_MANIFEST" \
  "${SCRIPT_DIR}/rehearse-reset.sh" --container "$FIX_A" --policy option-b --execute --backup-dir "$BACKUP_BAD_JSON"

BACKUP_BAD_SIZE="${TMP_ROOT}/backup-bad-size"
cp -R "$BACKUP_GOOD" "$BACKUP_BAD_SIZE"
node -e "
  const fs = require('fs');
  const m = JSON.parse(fs.readFileSync(process.argv[1], 'utf8'));
  m.backup_bytes = m.backup_bytes + 1;
  fs.writeFileSync(process.argv[1], JSON.stringify(m, null, 2) + '\n');
" "${BACKUP_BAD_SIZE}/manifest.json"
expect_failure_with "35. Reset rejects manifest byte-size mismatch" \
  "BACKUP_SIZE_MISMATCH" \
  "${SCRIPT_DIR}/rehearse-reset.sh" --container "$FIX_A" --policy option-b --execute --backup-dir "$BACKUP_BAD_SIZE"

BACKUP_BAD_SCHEMA="${TMP_ROOT}/backup-bad-schema"
cp -R "$BACKUP_GOOD" "$BACKUP_BAD_SCHEMA"
node -e "
  const fs = require('fs');
  const m = JSON.parse(fs.readFileSync(process.argv[1], 'utf8'));
  m.schema_fingerprint = 'a'.repeat(64);
  fs.writeFileSync(process.argv[1], JSON.stringify(m, null, 2) + '\n');
" "${BACKUP_BAD_SCHEMA}/manifest.json"
expect_failure_with "36. Reset rejects incompatible schema fingerprint in manifest" \
  "SCHEMA_MISMATCH" \
  "${SCRIPT_DIR}/rehearse-reset.sh" --container "$FIX_A" --policy option-b --execute --backup-dir "$BACKUP_BAD_SCHEMA"

# --- Part F: Shared Per-Fixture Concurrency Locking ---
HELD_LOCK_DIR="$(launch_fixture_lock_dir "$FIX_A_CID")"
mkdir -p "$HELD_LOCK_DIR"
printf 'foreign-owner-token\n' > "${HELD_LOCK_DIR}/owner_token"
printf '99999\n' > "${HELD_LOCK_DIR}/pid"
printf 'active-rehearsal\n' > "${HELD_LOCK_DIR}/op"

expect_failure_with "37. Concurrent reset blocked by canonical per-fixture lock" \
  "CONCURRENT_EXECUTION_BLOCKED" \
  "${SCRIPT_DIR}/rehearse-reset.sh" --container "$FIX_A" --policy option-b --execute --backup-dir "$BACKUP_GOOD"

expect_failure_with "38. Concurrent backup blocked while fixture lock is held" \
  "CONCURRENT_EXECUTION_BLOCKED" \
  "${SCRIPT_DIR}/backup.sh" --container "$FIX_A" --out-dir "${TMP_ROOT}/backup-blocked"

expect_failure_with "39. Concurrent seed blocked while fixture lock is held" \
  "CONCURRENT_EXECUTION_BLOCKED" \
  "${SCRIPT_DIR}/fixture.sh" seed --container "$FIX_A"

expect_failure_with "40. Concurrent restore blocked while fixture lock is held" \
  "CONCURRENT_EXECUTION_BLOCKED" \
  "${SCRIPT_DIR}/restore.sh" --container "$FIX_A" --backup-dir "$BACKUP_GOOD"

expect_failure_with "41. Concurrent destroy blocked while active rehearsal lock is held" \
  "CONCURRENT_EXECUTION_BLOCKED" \
  "${SCRIPT_DIR}/fixture.sh" destroy --container "$FIX_A" --expected-id "$FIX_A_CID" --expected-run-id "$RUN_ID"

if [ -f "${HELD_LOCK_DIR}/owner_token" ] && [ "$(cat "${HELD_LOCK_DIR}/owner_token")" = "foreign-owner-token" ]; then
  pass "42. Failed concurrent operations preserved the foreign lock owner untouched"
else
  fail "42. Failed concurrent operation tampered with foreign lock"
fi
rm -rf "$HELD_LOCK_DIR"

# --- Part G: Post-Backup Drift Detection & Atomic Rollback ---
launch_pg_exec "$FIX_A" "SELECT * FROM public.record_dig_raw('sub-post-backup-drift', 'synthetic-dev-uid-001', 10, NULL);"
expect_failure_with "43. Reset rejects stale backup after source fixture mutated post-backup" \
  "BACKUP_STALE_DRIFT" \
  "${SCRIPT_DIR}/rehearse-reset.sh" --container "$FIX_A" --policy option-b --execute --backup-dir "$BACKUP_GOOD"

# Capture fresh backup matching the mutated source (310m) before continuing
BACKUP_FRESH="${TMP_ROOT}/backup-fresh"
expect_success "44. Fresh backup succeeds after source fixture update (310m)" \
  "${SCRIPT_DIR}/backup.sh" --container "$FIX_A" --out-dir "$BACKUP_FRESH"

expect_failure_with "45. Injected mid-transaction failure aborts reset" \
  "RESET_TRANSACTION_ABORTED" \
  "${SCRIPT_DIR}/rehearse-reset.sh" --container "$FIX_A" --policy option-b --execute --backup-dir "$BACKUP_FRESH" --inject-failure-for-test

DEPTH_AFTER_ABORT="$(launch_pg_query "$FIX_A" "SELECT total_depth_meters FROM public.world_state WHERE id = 'earth';")"
CONTRIB_AFTER_ABORT="$(launch_pg_query "$FIX_A" "SELECT COUNT(*) FROM public.contributions;")"
if [ "$DEPTH_AFTER_ABORT" = "310" ] && [ "$CONTRIB_AFTER_ABORT" = "5" ]; then
  pass "46. Failed reset rolled back atomically (depth=310m, contributions=5 preserved)"
else
  fail "46. Failed reset left partial state (depth=${DEPTH_AFTER_ABORT}, contrib=${CONTRIB_AFTER_ABORT})"
fi

# --- Part H: Full Provenance + Isolated Restore Verification + Option B Reset ---
expect_success "47. Option B reset rehearsal succeeds (including distinct-fixture restore verification)" \
  "${SCRIPT_DIR}/rehearse-reset.sh" --container "$FIX_A" --policy option-b --execute --backup-dir "$BACKUP_FRESH"

expect_failure_with "48. Duplicate execution on already-reset fixture is rejected" \
  "ALREADY_RESET" \
  "${SCRIPT_DIR}/rehearse-reset.sh" --container "$FIX_A" --policy option-b --execute --backup-dir "$BACKUP_FRESH"

REPLAY_RESULT="$(launch_pg_query "$FIX_A" \
  "SELECT already_applied::text || '|' || accepted_delta_meters::text || '|' || total_depth_meters::text
   FROM public.record_dig_raw('sub-seed-001', 'synthetic-dev-uid-001', 42, NULL);")"
if [ "$REPLAY_RESULT" = "false|42|42" ]; then
  pass "49. Stale-client replay proof confirmed: pre-reset submissionId re-accepted after DB-only reset"
else
  fail "49. Unexpected stale-client replay result: '${REPLAY_RESULT}'"
fi

# --- Part I: Restore Verification, Cross-Fixture Provenance Rejection & Option C ---
FIX_RESTORE="$(create_owned_fixture "restore")"
expect_failure_with "50. Restore rejects mismatched checksum before mutating target" \
  "CHECKSUM_MISMATCH" \
  "${SCRIPT_DIR}/restore.sh" --container "$FIX_RESTORE" --backup-dir "$BACKUP_BAD_SHA"

BACKUP_CORRUPT_SQL="${TMP_ROOT}/backup-corrupt-sql"
cp -R "$BACKUP_GOOD" "$BACKUP_CORRUPT_SQL"
printf 'THIS IS NOT VALID SQL;\n' > "${BACKUP_CORRUPT_SQL}/backup.sql"
CORRUPT_SHA="$(launch_sha256_file "${BACKUP_CORRUPT_SQL}/backup.sql")"
CORRUPT_BYTES="$(launch_file_bytes "${BACKUP_CORRUPT_SQL}/backup.sql")"
printf '%s  backup.sql\n' "$CORRUPT_SHA" > "${BACKUP_CORRUPT_SQL}/backup.sql.sha256"
node -e "
  const fs = require('fs');
  const m = JSON.parse(fs.readFileSync(process.argv[1], 'utf8'));
  m.sha256 = process.argv[2];
  m.backup_bytes = Number(process.argv[3]);
  fs.writeFileSync(process.argv[1], JSON.stringify(m, null, 2) + '\n');
" "${BACKUP_CORRUPT_SQL}/manifest.json" "$CORRUPT_SHA" "$CORRUPT_BYTES"

expect_failure_with "51. Restore fails cleanly on corrupt SQL payload" \
  "RESTORE_SQL_FAILED" \
  "${SCRIPT_DIR}/restore.sh" --container "$FIX_RESTORE" --backup-dir "$BACKUP_CORRUPT_SQL"

FIX_RESTORE_CLEAN="$(create_owned_fixture "restore-clean")"
expect_success "52. Restore succeeds with exact row-level data digest parity against pre-reset manifest" \
  "${SCRIPT_DIR}/restore.sh" --container "$FIX_RESTORE_CLEAN" --backup-dir "$BACKUP_GOOD"

# Cross-fixture provenance test: BACKUP_GOOD originated from FIX_A, not FIX_RESTORE_CLEAN
expect_failure_with "53. Reset rejects backup originating from a different fixture container" \
  "BACKUP_PROVENANCE_MISMATCH" \
  "${SCRIPT_DIR}/rehearse-reset.sh" --container "$FIX_RESTORE_CLEAN" --policy option-c --execute --backup-dir "$BACKUP_GOOD"

# Take a valid provenance-matched backup of FIX_RESTORE_CLEAN, then run Option C reset
BACKUP_OPT_C="${TMP_ROOT}/backup-opt-c"
expect_success "54. Provenance-matched backup succeeds on restored fixture" \
  "${SCRIPT_DIR}/backup.sh" --container "$FIX_RESTORE_CLEAN" --out-dir "$BACKUP_OPT_C"

expect_success "55. Option C reset rehearsal succeeds and clears players, contributions, receipts, depth" \
  "${SCRIPT_DIR}/rehearse-reset.sh" --container "$FIX_RESTORE_CLEAN" --policy option-c --execute --backup-dir "$BACKUP_OPT_C"

# --- Part J: Broken Relationships & Unexpected Schema ---
FIX_BROKEN="$(create_owned_fixture "broken")"
"${SCRIPT_DIR}/fixture.sh" seed --container "$FIX_BROKEN" >/dev/null
launch_pg_exec "$FIX_BROKEN" "
  INSERT INTO public.contributions (submission_id, player_uid, delta_meters, requested_raw_power, accepted_raw_power)
  VALUES ('sub-orphan-001', 'orphan-uid-without-player', 5, 5, 5);
"
expect_failure_with "56. Rejects broken contributions -> players relationship" \
  "INTEGRITY_MISMATCH\|BROKEN_RELATIONSHIP" \
  "${SCRIPT_DIR}/plan-reset.sh" --container "$FIX_BROKEN" --policy option-b

launch_pg_exec "$FIX_BROKEN" "DROP TABLE public.dig_zero_receipts;"
expect_failure_with "57. Rejects unexpected schema with missing required table" \
  "UNEXPECTED_SCHEMA" \
  "${SCRIPT_DIR}/plan-reset.sh" --container "$FIX_BROKEN" --policy option-b

printf '\n=== Summary: %d passed, %d failed ===\n' "$PASS_COUNT" "$FAIL_COUNT"
[ "$FAIL_COUNT" -eq 0 ]
