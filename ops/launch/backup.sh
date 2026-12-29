#!/usr/bin/env bash
# Consistent logical backup with SHA-256 checksum and parity manifest for a
# disposable local DEEPER PostgreSQL fixture.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=ops/launch/lib.sh
. "${SCRIPT_DIR}/lib.sh"

CONTAINER_NAME=""
OUT_DIR=""

while [ "$#" -gt 0 ]; do
  case "$1" in
    --container)
      shift
      [ "$#" -gt 0 ] || launch_die "Missing value for --container"
      CONTAINER_NAME="$1"
      ;;
    --out-dir)
      shift
      [ "$#" -gt 0 ] || launch_die "Missing value for --out-dir"
      OUT_DIR="$1"
      ;;
    --help|-h)
      printf 'Usage: %s --container <fixture-name> --out-dir <external-temp-dir>\n' "$0"
      exit 0
      ;;
    *)
      launch_die "Unknown argument: $1"
      ;;
  esac
  shift
done

[ -n "$OUT_DIR" ] || launch_die "Missing required --out-dir argument."
launch_assert_disposable_fixture "$CONTAINER_NAME"
launch_assert_outside_repo "$OUT_DIR"

mkdir -p "$OUT_DIR"

BACKUP_FILE="${OUT_DIR}/backup.sql"
CHECKSUM_FILE="${OUT_DIR}/backup.sql.sha256"
MANIFEST_FILE="${OUT_DIR}/manifest.json"

# Capture consistent logical snapshot using PostgreSQL's repeatable-read pg_dump.
launch_docker exec "$CONTAINER_NAME" \
  pg_dump -U "$LAUNCH_PG_USER" -d "$LAUNCH_PG_DB" \
  --format=plain --no-owner --no-privileges --encoding=UTF8 > "$BACKUP_FILE"

if [ ! -s "$BACKUP_FILE" ]; then
  rm -f "$BACKUP_FILE"
  launch_die "BACKUP_EMPTY: pg_dump produced an empty backup file."
fi

SHA256="$(launch_sha256_file "$BACKUP_FILE")"
BYTES="$(launch_file_bytes "$BACKUP_FILE")"
printf '%s  backup.sql\n' "$SHA256" > "$CHECKSUM_FILE"

WORLD_DEPTH="$(launch_pg_query "$CONTAINER_NAME" "SELECT total_depth_meters FROM public.world_state WHERE id = 'earth';")"
PLAYERS_COUNT="$(launch_pg_query "$CONTAINER_NAME" "SELECT COUNT(*) FROM public.players;")"
CONTRIB_COUNT="$(launch_pg_query "$CONTAINER_NAME" "SELECT COUNT(*) FROM public.contributions;")"
ZERO_COUNT="$(launch_pg_query "$CONTAINER_NAME" "SELECT COUNT(*) FROM public.dig_zero_receipts;")"
CONTRIB_SUM="$(launch_pg_query "$CONTAINER_NAME" "SELECT COALESCE(SUM(delta_meters), 0) FROM public.contributions;")"
PLAYERS_SUM="$(launch_pg_query "$CONTAINER_NAME" "SELECT COALESCE(SUM(total_meters), 0) FROM public.players;")"
TS_UTC="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

cat > "$MANIFEST_FILE" <<EOF
{
  "fixture_container": "${CONTAINER_NAME}",
  "created_at_utc": "${TS_UTC}",
  "backup_file": "backup.sql",
  "backup_bytes": ${BYTES},
  "sha256": "${SHA256}",
  "world_depth_meters": ${WORLD_DEPTH},
  "players_count": ${PLAYERS_COUNT},
  "players_total_meters_sum": ${PLAYERS_SUM},
  "contributions_count": ${CONTRIB_COUNT},
  "contributions_delta_meters_sum": ${CONTRIB_SUM},
  "dig_zero_receipts_count": ${ZERO_COUNT}
}
EOF

launch_log "BACKUP COMPLETE: ${BACKUP_FILE} (${BYTES} bytes, sha256=${SHA256})."
