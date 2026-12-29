#!/usr/bin/env bash
# Checksum-verified restore and parity validation into a disposable local
# PostgreSQL fixture. Fails closed on missing, corrupt, or mismatched backups.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=ops/launch/lib.sh
. "${SCRIPT_DIR}/lib.sh"

CONTAINER_NAME=""
BACKUP_DIR=""

while [ "$#" -gt 0 ]; do
  case "$1" in
    --container)
      shift
      [ "$#" -gt 0 ] || launch_die "Missing value for --container"
      CONTAINER_NAME="$1"
      ;;
    --backup-dir)
      shift
      [ "$#" -gt 0 ] || launch_die "Missing value for --backup-dir"
      BACKUP_DIR="$1"
      ;;
    --help|-h)
      printf 'Usage: %s --container <fixture-name> --backup-dir <backup-dir>\n' "$0"
      exit 0
      ;;
    *)
      launch_die "Unknown argument: $1"
      ;;
  esac
  shift
done

[ -n "$BACKUP_DIR" ] || launch_die "Missing required --backup-dir argument."
launch_assert_disposable_fixture "$CONTAINER_NAME"

BACKUP_FILE="${BACKUP_DIR}/backup.sql"
CHECKSUM_FILE="${BACKUP_DIR}/backup.sql.sha256"
MANIFEST_FILE="${BACKUP_DIR}/manifest.json"

[ -f "$BACKUP_FILE" ] || launch_die "MISSING_BACKUP: ${BACKUP_FILE} does not exist."
[ -s "$BACKUP_FILE" ] || launch_die "CORRUPT_BACKUP: ${BACKUP_FILE} is empty."
[ -f "$CHECKSUM_FILE" ] || launch_die "MISSING_CHECKSUM: ${CHECKSUM_FILE} does not exist."
[ -f "$MANIFEST_FILE" ] || launch_die "MISSING_MANIFEST: ${MANIFEST_FILE} does not exist."

EXPECTED_SHA="$(awk '{print $1}' "$CHECKSUM_FILE" | head -n 1)"
ACTUAL_SHA="$(launch_sha256_file "$BACKUP_FILE")"

if [ -z "$EXPECTED_SHA" ] || [ "$EXPECTED_SHA" != "$ACTUAL_SHA" ]; then
  launch_die "CHECKSUM_MISMATCH: backup.sql sha256 does not match backup.sql.sha256."
fi

# Extract expected parity values from manifest.json without requiring jq.
manifest_int() {
  local key="$1"
  local val
  val="$(sed -n "s/.*\"${key}\":[[:space:]]*\([0-9][0-9]*\).*/\1/p" "$MANIFEST_FILE" | head -n 1)"
  [ -n "$val" ] || launch_die "INVALID_MANIFEST: missing integer field '${key}'."
  printf '%s' "$val"
}

EXP_DEPTH="$(manifest_int world_depth_meters)"
EXP_PLAYERS="$(manifest_int players_count)"
EXP_PLAYERS_SUM="$(manifest_int players_total_meters_sum)"
EXP_CONTRIB="$(manifest_int contributions_count)"
EXP_CONTRIB_SUM="$(manifest_int contributions_delta_meters_sum)"
EXP_ZERO="$(manifest_int dig_zero_receipts_count)"

# Clean public schema inside the disposable container and restore from backup.sql.
launch_pg_exec "$CONTAINER_NAME" "
  DROP SCHEMA public CASCADE;
  CREATE SCHEMA public;
"

if ! launch_pg_exec_file "$CONTAINER_NAME" "$BACKUP_FILE"; then
  launch_die "RESTORE_SQL_FAILED: psql returned a non-zero exit status while restoring backup.sql."
fi

# Confirm disposable marker survived restore (backup must come from a disposable fixture).
marker="$(launch_pg_query "$CONTAINER_NAME" \
  "SELECT marker FROM ${LAUNCH_FIXTURE_MARKER_TABLE} LIMIT 1;" 2>/dev/null || true)"
if [ "$marker" != "$LAUNCH_FIXTURE_MARKER_TOKEN" ]; then
  launch_die "RESTORE_MARKER_MISSING: restored database is missing the disposable fixture marker."
fi

# Validate exact parity against manifest.json.
ACT_DEPTH="$(launch_pg_query "$CONTAINER_NAME" "SELECT total_depth_meters FROM public.world_state WHERE id = 'earth';")"
ACT_PLAYERS="$(launch_pg_query "$CONTAINER_NAME" "SELECT COUNT(*) FROM public.players;")"
ACT_PLAYERS_SUM="$(launch_pg_query "$CONTAINER_NAME" "SELECT COALESCE(SUM(total_meters), 0) FROM public.players;")"
ACT_CONTRIB="$(launch_pg_query "$CONTAINER_NAME" "SELECT COUNT(*) FROM public.contributions;")"
ACT_CONTRIB_SUM="$(launch_pg_query "$CONTAINER_NAME" "SELECT COALESCE(SUM(delta_meters), 0) FROM public.contributions;")"
ACT_ZERO="$(launch_pg_query "$CONTAINER_NAME" "SELECT COUNT(*) FROM public.dig_zero_receipts;")"
MISMATCHES="$(launch_pg_query "$CONTAINER_NAME" \
  "SELECT CASE WHEN sum_contributions = sum_players THEN 0 ELSE 1 END FROM public.verify_player_totals_integrity();")"

if [ "$ACT_DEPTH" != "$EXP_DEPTH" ] \
  || [ "$ACT_PLAYERS" != "$EXP_PLAYERS" ] \
  || [ "$ACT_PLAYERS_SUM" != "$EXP_PLAYERS_SUM" ] \
  || [ "$ACT_CONTRIB" != "$EXP_CONTRIB" ] \
  || [ "$ACT_CONTRIB_SUM" != "$EXP_CONTRIB_SUM" ] \
  || [ "$ACT_ZERO" != "$EXP_ZERO" ] \
  || [ "$MISMATCHES" != "0" ]; then
  launch_die "RESTORE_PARITY_FAILED: restored state (depth=${ACT_DEPTH}, players=${ACT_PLAYERS}/${ACT_PLAYERS_SUM}, contrib=${ACT_CONTRIB}/${ACT_CONTRIB_SUM}, zero=${ACT_ZERO}, mismatches=${MISMATCHES}) does not match manifest."
fi

launch_log "RESTORE VERIFIED: '${CONTAINER_NAME}' matches backup manifest exactly (depth=${ACT_DEPTH}m, players=${ACT_PLAYERS}, contrib=${ACT_CONTRIB}, zero=${ACT_ZERO})."
