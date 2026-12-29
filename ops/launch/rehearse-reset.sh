#!/usr/bin/env bash
# Guarded pre-launch reset rehearsal script for DEEPER Phase 6A.0.
# Dry-run by default. Mutates ONLY verified disposable local PostgreSQL fixtures
# when --execute and a checksum-verified --backup-dir are explicitly provided.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=ops/launch/lib.sh
. "${SCRIPT_DIR}/lib.sh"

CONTAINER_NAME=""
POLICY="option-b"
EXECUTE=0
BACKUP_DIR=""
LOCK_DIR=""
INJECT_FAILURE=0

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
    --lock-dir)
      shift
      [ "$#" -gt 0 ] || launch_die "Missing value for --lock-dir"
      LOCK_DIR="$1"
      ;;
    --inject-failure-for-test)
      INJECT_FAILURE=1
      ;;
    --help|-h)
      cat <<'EOF'
Usage:
  rehearse-reset.sh --container <fixture> --policy <option-a|option-b|option-c>
                    [--execute --backup-dir <verified-backup-dir>]
                    [--lock-dir <lock-dir>]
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

# Require a verified backup before any mutation.
[ -n "$BACKUP_DIR" ] || launch_die "MISSING_BACKUP_DIR: --execute requires --backup-dir with a verified backup."
BACKUP_FILE="${BACKUP_DIR}/backup.sql"
CHECKSUM_FILE="${BACKUP_DIR}/backup.sql.sha256"
[ -f "$BACKUP_FILE" ] || launch_die "MISSING_BACKUP: ${BACKUP_FILE} does not exist."
[ -s "$BACKUP_FILE" ] || launch_die "CORRUPT_BACKUP: ${BACKUP_FILE} is empty."
[ -f "$CHECKSUM_FILE" ] || launch_die "MISSING_CHECKSUM: ${CHECKSUM_FILE} does not exist."

EXPECTED_SHA="$(awk '{print $1}' "$CHECKSUM_FILE" | head -n 1)"
ACTUAL_SHA="$(launch_sha256_file "$BACKUP_FILE")"
if [ -z "$EXPECTED_SHA" ] || [ "$EXPECTED_SHA" != "$ACTUAL_SHA" ]; then
  launch_die "CHECKSUM_MISMATCH: refusing to execute reset because backup checksum verification failed."
fi

# Acquire per-container concurrency lock so duplicate/concurrent executions fail cleanly.
if [ -z "$LOCK_DIR" ]; then
  LOCK_DIR="${TMPDIR:-/tmp}/deeper-launch-lock-${CONTAINER_NAME}"
fi
launch_acquire_lock "$LOCK_DIR"
cleanup_lock() {
  local rc=$?
  launch_release_lock "$LOCK_DIR"
  exit "$rc"
}
trap cleanup_lock EXIT

# Capture before metrics and reject duplicate execution on an already-clean fixture.
BEFORE_DEPTH="$(launch_pg_query "$CONTAINER_NAME" "SELECT total_depth_meters FROM public.world_state WHERE id = 'earth';")"
BEFORE_PLAYERS="$(launch_pg_query "$CONTAINER_NAME" "SELECT COUNT(*) FROM public.players;")"
BEFORE_CONTRIB="$(launch_pg_query "$CONTAINER_NAME" "SELECT COUNT(*) FROM public.contributions;")"
BEFORE_ZERO="$(launch_pg_query "$CONTAINER_NAME" "SELECT COUNT(*) FROM public.dig_zero_receipts;")"

if [ "$BEFORE_DEPTH" = "0" ] && [ "$BEFORE_CONTRIB" = "0" ] && [ "$BEFORE_ZERO" = "0" ]; then
  if [ "$POLICY" != "option-c" ] || [ "$BEFORE_PLAYERS" = "0" ]; then
    launch_die "ALREADY_RESET: fixture '${CONTAINER_NAME}' is already in a clean reset state (depth=0, contributions=0, receipts=0); refusing duplicate execution."
  fi
fi

FAILURE_SQL=""
if [ "$INJECT_FAILURE" -eq 1 ]; then
  FAILURE_SQL="DO \$\$ BEGIN RAISE EXCEPTION 'INJECTED_RESET_FAILURE_FOR_TEST'; END \$\$;"
fi

case "$POLICY" in
  option-a|option-b)
    RESET_SQL="
      BEGIN;
      LOCK TABLE public.world_state, public.players, public.contributions, public.dig_zero_receipts IN ACCESS EXCLUSIVE MODE;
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

if ! launch_pg_exec "$CONTAINER_NAME" "$RESET_SQL"; then
  launch_die "RESET_TRANSACTION_ABORTED: transaction failed and was rolled back atomically."
fi

# Post-reset verification
AFTER_DEPTH="$(launch_pg_query "$CONTAINER_NAME" "SELECT total_depth_meters FROM public.world_state WHERE id = 'earth';")"
AFTER_PLAYERS="$(launch_pg_query "$CONTAINER_NAME" "SELECT COUNT(*) FROM public.players;")"
AFTER_CONTRIB="$(launch_pg_query "$CONTAINER_NAME" "SELECT COUNT(*) FROM public.contributions;")"
AFTER_ZERO="$(launch_pg_query "$CONTAINER_NAME" "SELECT COUNT(*) FROM public.dig_zero_receipts;")"
AFTER_NONZERO_PLAYERS="$(launch_pg_query "$CONTAINER_NAME" \
  "SELECT COUNT(*) FROM public.players WHERE total_meters <> 0 OR lifetime_raw_power <> 0 OR manual_credit <> 0 OR drone_credit <> 0 OR credit_at IS NOT NULL;")"
AFTER_MISMATCHES="$(launch_pg_query "$CONTAINER_NAME" \
  "SELECT CASE WHEN world_depth = 0 AND sum_contributions = 0 AND sum_players = 0 AND total_players = 0 THEN 0 ELSE 1 END FROM public.verify_player_totals_integrity();")"
AFTER_LB="$(launch_pg_query "$CONTAINER_NAME" "SELECT COUNT(*) FROM public.get_community_leaderboard();")"
AFTER_ACT="$(launch_pg_query "$CONTAINER_NAME" "SELECT COUNT(*) FROM public.get_recent_activity();")"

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
