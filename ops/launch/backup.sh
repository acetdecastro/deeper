#!/usr/bin/env bash
# Consistent logical backup with SHA-256 checksum, provenance, and row-level
# data digest for a disposable local DEEPER PostgreSQL fixture.
# Acquires the shared per-fixture lock and stages output atomically so a failed
# backup attempt never overwrites an existing valid backup.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=ops/launch/lib.sh
. "${SCRIPT_DIR}/lib.sh"

CONTAINER_NAME=""
OUT_DIR=""
INJECT_FAIL=0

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
    --inject-failure-for-test)
      INJECT_FAIL=1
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

CID="$(launch_get_container_id "$CONTAINER_NAME")"
launch_acquire_fixture_lock "$CID" "backup"

STAGE_DIR="$(launch_make_temp_dir deeper-backup-stage)"
cleanup() {
  local rc=$?
  rm -rf "$STAGE_DIR"
  launch_release_fixture_lock
  exit "$rc"
}
trap cleanup EXIT

FIXTURE_ID="$(launch_pg_query "$CID" "SELECT fixture_id FROM ${LAUNCH_FIXTURE_MARKER_TABLE} LIMIT 1;")"
SCHEMA_FP="$(launch_schema_fingerprint)"
DB_SCHEMA_FP="$(launch_pg_query "$CID" "SELECT schema_fingerprint FROM ${LAUNCH_FIXTURE_MARKER_TABLE} LIMIT 1;")"
if [ "$SCHEMA_FP" != "$DB_SCHEMA_FP" ]; then
  launch_die "SCHEMA_FINGERPRINT_MISMATCH: fixture schema fingerprint does not match repository sql/migrations."
fi

STAGE_BACKUP="${STAGE_DIR}/backup.sql"
STAGE_SHA="${STAGE_DIR}/backup.sql.sha256"
STAGE_MANIFEST="${STAGE_DIR}/manifest.json"

# Under the exclusive per-fixture lock, no concurrent seed/reset/restore/destroy
# can mutate the fixture, so pg_dump and the repeatable-read metadata snapshot
# observe the exact same logical database state.
launch_docker exec "$CID" \
  pg_dump -U "$LAUNCH_PG_USER" -d "$LAUNCH_PG_DB" \
  --format=plain --no-owner --no-privileges --encoding=UTF8 > "$STAGE_BACKUP"

if [ ! -s "$STAGE_BACKUP" ]; then
  launch_die "BACKUP_EMPTY: pg_dump produced an empty backup file."
fi

if [ "$INJECT_FAIL" -eq 1 ]; then
  launch_die "INJECTED_BACKUP_FAILURE: aborting backup before promotion to verify existing backup preservation."
fi

# Capture all numeric inventory metrics in a single repeatable-read transaction.
METRICS_ROW="$(launch_pg_query "$CID" "
  BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
  SELECT
    (SELECT total_depth_meters FROM public.world_state WHERE id = 'earth')::text || '|' ||
    (SELECT COUNT(*) FROM public.players)::text || '|' ||
    (SELECT COALESCE(SUM(total_meters), 0) FROM public.players)::text || '|' ||
    (SELECT COUNT(*) FROM public.contributions)::text || '|' ||
    (SELECT COALESCE(SUM(delta_meters), 0) FROM public.contributions)::text || '|' ||
    (SELECT COUNT(*) FROM public.dig_zero_receipts)::text;
  COMMIT;
")"

IFS='|' read -r WORLD_DEPTH PLAYERS_COUNT PLAYERS_SUM CONTRIB_COUNT CONTRIB_SUM ZERO_COUNT <<EOF
${METRICS_ROW}
EOF

DATA_DIGEST="$(launch_compute_data_digest "$CID")"
SHA256="$(launch_sha256_file "$STAGE_BACKUP")"
BYTES="$(launch_file_bytes "$STAGE_BACKUP")"
TS_UTC="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

printf '%s  backup.sql\n' "$SHA256" > "$STAGE_SHA"

node -e "
  const fs = require('fs');
  const manifest = {
    manifest_version: 2,
    fixture_container_name: process.argv[2],
    fixture_id: process.argv[3],
    container_id: process.argv[4],
    schema_fingerprint: process.argv[5],
    created_at_utc: process.argv[6],
    backup_file: 'backup.sql',
    backup_bytes: Number(process.argv[7]),
    sha256: process.argv[8],
    world_depth_meters: Number(process.argv[9]),
    players_count: Number(process.argv[10]),
    players_total_meters_sum: Number(process.argv[11]),
    contributions_count: Number(process.argv[12]),
    contributions_delta_meters_sum: Number(process.argv[13]),
    dig_zero_receipts_count: Number(process.argv[14]),
    data_digest: process.argv[15],
  };
  fs.writeFileSync(process.argv[1], JSON.stringify(manifest, null, 2) + '\n', 'utf8');
" "$STAGE_MANIFEST" \
  "$CONTAINER_NAME" "$FIXTURE_ID" "$CID" "$SCHEMA_FP" "$TS_UTC" \
  "$BYTES" "$SHA256" "$WORLD_DEPTH" "$PLAYERS_COUNT" "$PLAYERS_SUM" \
  "$CONTRIB_COUNT" "$CONTRIB_SUM" "$ZERO_COUNT" "$DATA_DIGEST"

# Promote staged files into OUT_DIR only after all checks succeed.
mkdir -p "$OUT_DIR"
mv "$STAGE_BACKUP" "${OUT_DIR}/backup.sql"
mv "$STAGE_SHA" "${OUT_DIR}/backup.sql.sha256"
mv "$STAGE_MANIFEST" "${OUT_DIR}/manifest.json"

launch_log "BACKUP COMPLETE: ${OUT_DIR}/backup.sql (${BYTES} bytes, sha256=${SHA256}, digest=${DATA_DIGEST})."
