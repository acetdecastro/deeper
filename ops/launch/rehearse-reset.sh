#!/usr/bin/env bash
# Guarded pre-launch reset rehearsal script for DEEPER Phase 6A.0 / 6A.0.2.
# Dry-run by default. Mutates ONLY verified disposable local PostgreSQL fixtures
# when --execute and a provenance- + recoverability-verified --backup-dir are
# explicitly provided.
#
# Enforces BOTH an early pre-verification drift check AND a final canonical
# SHA-256 drift check INSIDE the same ACCESS EXCLUSIVE locked PostgreSQL reset
# transaction before any destructive statement executes.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=ops/launch/lib.sh
. "${SCRIPT_DIR}/lib.sh"

CONTAINER_NAME=""
POLICY="option-c"
EXECUTE=0
BACKUP_DIR=""
INJECT_FAILURE=0
INJECT_POST_VERIFY_WRITE=0

while [ "$#" -gt 0 ]; do
  case "$1" in
    --container)
      shift
      [ "$#" -gt 0 ] || launch_die "Missing value for --container"
      CONTAINER_NAME="$1"
      ;;
    --policy)
      shift
      [ "$#" -gt 0 ] || launch_die "Missing value for --policy"
      POLICY="$1"
      ;;
    --execute)
      EXECUTE=1
      ;;
    --backup-dir)
      shift
      [ "$#" -gt 0 ] || launch_die "Missing value for --backup-dir"
      BACKUP_DIR="$1"
      ;;
    --inject-failure-for-test)
      INJECT_FAILURE=1
      ;;
    --inject-post-verify-write-for-test)
      INJECT_POST_VERIFY_WRITE=1
      ;;
    --help|-h)
      cat <<'EOF'
Usage:
  rehearse-reset.sh --container <fixture> --policy <option-a|option-b|option-c>
                    [--execute --backup-dir <verified-backup-dir>]
EOF
      exit 0
      ;;
    *)
      launch_die "Unknown argument: $1"
      ;;
  esac
  shift
done

case "$POLICY" in
  option-a|option-b|option-c)
    ;;
  *)
    launch_die "INVALID_POLICY: expected option-a, option-b, or option-c (got '${POLICY}')."
    ;;
esac

launch_assert_disposable_fixture "$CONTAINER_NAME"

# Always run the read-only plan & schema/integrity checks first.
"${SCRIPT_DIR}/plan-reset.sh" --container "$CONTAINER_NAME" --policy "$POLICY"

if [ "$EXECUTE" -ne 1 ]; then
  launch_log "DRY-RUN COMPLETE: pass --execute and --backup-dir <dir> to run the local fixture reset rehearsal."
  exit 0
fi

[ -n "$BACKUP_DIR" ] || launch_die "MISSING_BACKUP_DIR: --execute requires --backup-dir with a verified backup."

CID="$(launch_get_container_id "$CONTAINER_NAME")"
launch_acquire_fixture_lock "$CID" "reset"

VERIFY_RUN_ID="verify-$(launch_generate_uuid)"
VERIFY_CONTAINER=""
VERIFY_CID=""

cleanup_reset() {
  local rc=$?
  if [ -n "$VERIFY_CONTAINER" ] && [ -n "$VERIFY_CID" ]; then
    "${SCRIPT_DIR}/fixture.sh" destroy \
      --container "$VERIFY_CONTAINER" \
      --expected-id "$VERIFY_CID" \
      --expected-run-id "$VERIFY_RUN_ID" >/dev/null 2>&1 || true
  fi
  launch_release_fixture_lock
  exit "$rc"
}
trap cleanup_reset EXIT

# Pin reader to a single immutable backup generation directory.
RESOLVED_BACKUP_DIR="$(launch_resolve_backup_dir "$BACKUP_DIR")"

# 1. Validate backup files, checksum, and strict JSON manifest v2.
BACKUP_FILE="${RESOLVED_BACKUP_DIR}/backup.sql"
CHECKSUM_FILE="${RESOLVED_BACKUP_DIR}/backup.sql.sha256"
MANIFEST_FILE="${RESOLVED_BACKUP_DIR}/manifest.json"

[ -f "$BACKUP_FILE" ] || launch_die "MISSING_BACKUP: ${BACKUP_FILE} does not exist."
[ -s "$BACKUP_FILE" ] || launch_die "CORRUPT_BACKUP: ${BACKUP_FILE} is empty."
[ -f "$CHECKSUM_FILE" ] || launch_die "MISSING_CHECKSUM: ${CHECKSUM_FILE} does not exist."
[ -f "$MANIFEST_FILE" ] || launch_die "MISSING_MANIFEST: ${MANIFEST_FILE} does not exist."

ACTUAL_SHA="$(launch_sha256_file "$BACKUP_FILE")"
ACTUAL_BYTES="$(launch_file_bytes "$BACKUP_FILE")"
EXPECTED_SHA_FILE="$(awk '{print $1}' "$CHECKSUM_FILE" | head -n 1)"
if [ -z "$EXPECTED_SHA_FILE" ] || [ "$EXPECTED_SHA_FILE" != "$ACTUAL_SHA" ]; then
  launch_die "CHECKSUM_MISMATCH: refusing to execute reset because backup.sql.sha256 verification failed."
fi

SRC_FIXTURE_ID="$(launch_pg_query "$CID" "SELECT fixture_id FROM ${LAUNCH_FIXTURE_MARKER_TABLE} LIMIT 1;")"
SRC_SCHEMA_FP="$(launch_pg_query "$CID" "SELECT schema_fingerprint FROM ${LAUNCH_FIXTURE_MARKER_TABLE} LIMIT 1;")"
REPO_SCHEMA_FP="$(launch_schema_fingerprint)"

if [ "$SRC_SCHEMA_FP" != "$REPO_SCHEMA_FP" ]; then
  launch_die "SCHEMA_MISMATCH: source fixture schema fingerprint does not match repository sql/migrations."
fi

node -e "
  const fs = require('fs');
  let m;
  try {
    m = JSON.parse(fs.readFileSync(process.argv[1], 'utf8'));
  } catch {
    console.error('INVALID_MANIFEST: malformed JSON in manifest.json');
    process.exit(1);
  }
  if (!m || typeof m !== 'object' || Array.isArray(m)) {
    console.error('INVALID_MANIFEST: manifest.json must be a JSON object');
    process.exit(1);
  }
  const hex64 = /^[0-9a-f]{64}$/;
  const isNonNegInt = (v) => typeof v === 'number' && Number.isInteger(v) && v >= 0;
  if (m.manifest_version !== 2 || m.backup_file !== 'backup.sql') {
    console.error('INVALID_MANIFEST: unsupported manifest_version or backup_file');
    process.exit(1);
  }
  for (const k of ['backup_bytes','world_depth_meters','players_count','players_total_meters_sum','contributions_count','contributions_delta_meters_sum','dig_zero_receipts_count']) {
    if (!isNonNegInt(m[k])) {
      console.error('INVALID_MANIFEST: field ' + k + ' must be a non-negative integer');
      process.exit(1);
    }
  }
  if (!hex64.test(String(m.sha256)) || !hex64.test(String(m.schema_fingerprint)) || !hex64.test(String(m.data_digest))) {
    console.error('INVALID_MANIFEST: invalid digest field format');
    process.exit(1);
  }
  if (m.backup_bytes !== Number(process.argv[2])) {
    console.error('BACKUP_SIZE_MISMATCH: backup.sql byte size does not match manifest');
    process.exit(1);
  }
  if (m.sha256 !== process.argv[3]) {
    console.error('CHECKSUM_MISMATCH: backup.sql sha256 does not match manifest');
    process.exit(1);
  }
  if (m.fixture_id !== process.argv[4] || m.container_id !== process.argv[5]) {
    console.error('BACKUP_PROVENANCE_MISMATCH: backup does not originate from the target disposable source fixture');
    process.exit(1);
  }
  if (m.schema_fingerprint !== process.argv[6]) {
    console.error('SCHEMA_MISMATCH: backup schema_fingerprint does not match current repository migrations');
    process.exit(1);
  }
" "$MANIFEST_FILE" "$ACTUAL_BYTES" "$ACTUAL_SHA" "$SRC_FIXTURE_ID" "$CID" "$REPO_SCHEMA_FP" || exit 1

# 2. Reject duplicate execution on an already-clean fixture before drift/restore verification.
BEFORE_DEPTH="$(launch_pg_query "$CID" "SELECT total_depth_meters FROM public.world_state WHERE id = 'earth';")"
BEFORE_PLAYERS="$(launch_pg_query "$CID" "SELECT COUNT(*) FROM public.players;")"
BEFORE_CONTRIB="$(launch_pg_query "$CID" "SELECT COUNT(*) FROM public.contributions;")"
BEFORE_ZERO="$(launch_pg_query "$CID" "SELECT COUNT(*) FROM public.dig_zero_receipts;")"

if [ "$BEFORE_DEPTH" = "0" ] && [ "$BEFORE_CONTRIB" = "0" ] && [ "$BEFORE_ZERO" = "0" ]; then
  if [ "$POLICY" != "option-c" ] || [ "$BEFORE_PLAYERS" = "0" ]; then
    launch_die "ALREADY_RESET: fixture '${CONTAINER_NAME}' is already in a clean reset state (depth=0, contributions=0, receipts=0); refusing duplicate execution."
  fi
fi

# 2b. Early drift check (fast-fail before spawning verification fixture).
LIVE_DIGEST="$(launch_compute_data_digest "$CID")"
MANIFEST_DIGEST="$(node -e "console.log(JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).data_digest)" "$MANIFEST_FILE")"
if [ "$LIVE_DIGEST" != "$MANIFEST_DIGEST" ]; then
  launch_die "BACKUP_STALE_DRIFT: source fixture data changed after backup was captured."
fi

# 3. Prove backup recoverability through an isolated restore rehearsal on a
#    DISTINCT disposable verification fixture before mutating the source fixture.
VERIFY_NAME="${LAUNCH_FIXTURE_PREFIX}verify-$$-$(date -u +%H%M%S)"
VERIFY_OUT="$("${SCRIPT_DIR}/fixture.sh" create --name "$VERIFY_NAME" --run-id "$VERIFY_RUN_ID" --print-id)"
VERIFY_CONTAINER="${VERIFY_OUT%% *}"
VERIFY_CID="${VERIFY_OUT#* }"

if [ -z "$VERIFY_CID" ] || [ "$VERIFY_CID" = "$CID" ]; then
  launch_die "RECOVERABILITY_ERROR: verification fixture must be distinct from the source fixture."
fi

"${SCRIPT_DIR}/restore.sh" --container "$VERIFY_CONTAINER" --backup-dir "$RESOLVED_BACKUP_DIR"

"${SCRIPT_DIR}/fixture.sh" destroy \
  --container "$VERIFY_CONTAINER" \
  --expected-id "$VERIFY_CID" \
  --expected-run-id "$VERIFY_RUN_ID" >/dev/null
VERIFY_CONTAINER=""
VERIFY_CID=""

# Test-only hook: simulate an independent PostgreSQL writer committing to the
# source fixture AFTER recoverability verification and BEFORE reset table locks.
if [ "$INJECT_POST_VERIFY_WRITE" -eq 1 ]; then
  launch_pg_exec "$CID" "
    SELECT * FROM public.record_dig_raw('sub-intervening-writer', 'synthetic-dev-uid-001', 15, NULL);
  "
fi

# 4. Execute atomic reset transaction on a SINGLE psql connection with FINAL
#    canonical digest verification INSIDE the ACCESS EXCLUSIVE locked transaction
#    before any destructive statement runs.
DIGEST_EXPR="$(launch_canonical_digest_sql)"

LOCKED_DRIFT_GUARD="
  DO \$\$
  DECLARE
    v_locked_digest TEXT;
  BEGIN
    SELECT ${DIGEST_EXPR} INTO v_locked_digest;
    IF v_locked_digest <> '${MANIFEST_DIGEST}' THEN
      RAISE EXCEPTION 'TRANSACTIONAL_DRIFT_DETECTED: source fixture changed before locked reset transaction (expected %, got %)',
        '${MANIFEST_DIGEST}', v_locked_digest;
    END IF;
  END \$\$;
"

FAILURE_SQL=""
if [ "$INJECT_FAILURE" -eq 1 ]; then
  FAILURE_SQL="DO \$\$ BEGIN RAISE EXCEPTION 'INJECTED_RESET_FAILURE_FOR_TEST'; END \$\$;"
fi

case "$POLICY" in
  option-a|option-b)
    RESET_SQL="
      BEGIN;
      LOCK TABLE public.world_state, public.players, public.contributions, public.dig_zero_receipts IN ACCESS EXCLUSIVE MODE;
      ${LOCKED_DRIFT_GUARD}
      TRUNCATE TABLE public.contributions, public.dig_zero_receipts;
      UPDATE public.players
      SET
        total_meters = 0,
        lifetime_raw_power = 0,
        manual_credit = 0,
        drone_credit = 0,
        credit_at = NULL,
        updated_at = now();
      UPDATE public.world_state
      SET
        total_depth_meters = 0,
        updated_at = now()
      WHERE id = 'earth';
      ${FAILURE_SQL}
      COMMIT;
    "
    ;;
  option-c)
    RESET_SQL="
      BEGIN;
      LOCK TABLE public.world_state, public.players, public.contributions, public.dig_zero_receipts IN ACCESS EXCLUSIVE MODE;
      ${LOCKED_DRIFT_GUARD}
      TRUNCATE TABLE public.contributions, public.dig_zero_receipts, public.players;
      UPDATE public.world_state
      SET
        total_depth_meters = 0,
        updated_at = now()
      WHERE id = 'earth';
      ${FAILURE_SQL}
      COMMIT;
    "
    ;;
esac

if ! launch_pg_exec "$CID" "$RESET_SQL"; then
  launch_die "RESET_TRANSACTION_ABORTED: transaction failed and was rolled back atomically."
fi

# 5. Post-reset validation
AFTER_DEPTH="$(launch_pg_query "$CID" "SELECT total_depth_meters FROM public.world_state WHERE id = 'earth';")"
AFTER_PLAYERS="$(launch_pg_query "$CID" "SELECT COUNT(*) FROM public.players;")"
AFTER_CONTRIB="$(launch_pg_query "$CID" "SELECT COUNT(*) FROM public.contributions;")"
AFTER_ZERO="$(launch_pg_query "$CID" "SELECT COUNT(*) FROM public.dig_zero_receipts;")"
AFTER_NONZERO_PLAYERS="$(launch_pg_query "$CID" \
  "SELECT COUNT(*) FROM public.players WHERE total_meters <> 0 OR lifetime_raw_power <> 0 OR manual_credit <> 0 OR drone_credit <> 0 OR credit_at IS NOT NULL;")"
AFTER_MISMATCHES="$(launch_pg_query "$CID" \
  "SELECT CASE WHEN world_depth = 0 AND sum_contributions = 0 AND sum_players = 0 AND total_players = 0 THEN 0 ELSE 1 END FROM public.verify_player_totals_integrity();")"
AFTER_LB="$(launch_pg_query "$CID" "SELECT COUNT(*) FROM public.get_community_leaderboard();")"
AFTER_ACT="$(launch_pg_query "$CID" "SELECT COUNT(*) FROM public.get_recent_activity();")"

if [ "$AFTER_DEPTH" != "0" ] \
  || [ "$AFTER_CONTRIB" != "0" ] \
  || [ "$AFTER_ZERO" != "0" ] \
  || [ "$AFTER_NONZERO_PLAYERS" != "0" ] \
  || [ "$AFTER_MISMATCHES" != "0" ] \
  || [ "$AFTER_LB" != "0" ] \
  || [ "$AFTER_ACT" != "0" ]; then
  launch_die "POST_RESET_VALIDATION_FAILED: unexpected post-reset state detected."
fi

if [ "$POLICY" = "option-c" ] && [ "$AFTER_PLAYERS" != "0" ]; then
  launch_die "POST_RESET_VALIDATION_FAILED: expected 0 players after option-c reset, found ${AFTER_PLAYERS}."
fi

if [ "$POLICY" != "option-c" ] && [ "$AFTER_PLAYERS" != "$BEFORE_PLAYERS" ]; then
  launch_die "POST_RESET_VALIDATION_FAILED: expected ${BEFORE_PLAYERS} preserved players after ${POLICY}, found ${AFTER_PLAYERS}."
fi

cat <<EOF
=== DEEPER Local Reset Rehearsal Summary ===
Fixture       : ${CONTAINER_NAME}
Policy        : ${POLICY}
Depth (m)     : ${BEFORE_DEPTH} -> ${AFTER_DEPTH}
Players       : ${BEFORE_PLAYERS} -> ${AFTER_PLAYERS}
Contributions : ${BEFORE_CONTRIB} -> ${AFTER_CONTRIB}
Zero receipts : ${BEFORE_ZERO} -> ${AFTER_ZERO}
Leaderboard   : ${AFTER_LB} rows
Activity feed : ${AFTER_ACT} rows
Integrity     : ${AFTER_MISMATCHES} mismatches
EOF

launch_log "RESET REHEARSAL PASSED (${POLICY})."
