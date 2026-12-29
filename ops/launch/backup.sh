#!/usr/bin/env bash
# Truly atomic logical backup publication for a disposable local DEEPER
# PostgreSQL fixture.
#
# Layout under --out-dir:
#   snapshots/<generation-id>/{backup.sql, backup.sql.sha256, manifest.json}
#   current -> snapshots/<generation-id>  (atomically replaced via POSIX rename(2))
#
# All files are staged on the destination filesystem and validated before
# publication. Any interruption or failure preserves the previously published
# backup generation untouched and recoverable.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=ops/launch/lib.sh
. "${SCRIPT_DIR}/lib.sh"

CONTAINER_NAME=""
OUT_DIR=""
INJECT_FAIL=""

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
    --inject-failure-for-test|--inject-failure-stage)
      INJECT_FAIL="stage"
      ;;
    --inject-failure-before-snapshot-mv)
      INJECT_FAIL="before_snapshot_mv"
      ;;
    --inject-failure-before-publish)
      INJECT_FAIL="before_publish"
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

mkdir -p "${OUT_DIR}/snapshots"
GEN_ID="gen-$(date -u +%Y%m%dT%H%M%SZ)-$(launch_generate_uuid)"
STAGE_DIR="${OUT_DIR}/.staging.${GEN_ID}.$$"
SNAPSHOT_DIR="${OUT_DIR}/snapshots/${GEN_ID}"
NEXT_LINK="${OUT_DIR}/.current.next.$$"
PUBLISHED=0

cleanup() {
  local rc=$?
  rm -rf "$STAGE_DIR"
  rm -f "$NEXT_LINK"
  if [ "$PUBLISHED" -ne 1 ] && [ -d "$SNAPSHOT_DIR" ]; then
    rm -rf "$SNAPSHOT_DIR"
  fi
  launch_release_fixture_lock
  exit "$rc"
}
trap cleanup EXIT

mkdir -p "$STAGE_DIR"

FIXTURE_ID="$(launch_pg_query "$CID" "SELECT fixture_id FROM ${LAUNCH_FIXTURE_MARKER_TABLE} LIMIT 1;")"
SCHEMA_FP="$(launch_schema_fingerprint)"
DB_SCHEMA_FP="$(launch_pg_query "$CID" "SELECT schema_fingerprint FROM ${LAUNCH_FIXTURE_MARKER_TABLE} LIMIT 1;")"
if [ "$SCHEMA_FP" != "$DB_SCHEMA_FP" ]; then
  launch_die "SCHEMA_FINGERPRINT_MISMATCH: fixture schema fingerprint does not match repository sql/migrations."
fi

STAGE_BACKUP="${STAGE_DIR}/backup.sql"
STAGE_SHA="${STAGE_DIR}/backup.sql.sha256"
STAGE_MANIFEST="${STAGE_DIR}/manifest.json"

# Under the canonical exclusive per-fixture lock, capture pg_dump and a single
# repeatable-read snapshot of metrics + canonical PostgreSQL SHA-256 digest.
launch_docker exec "$CID" \
  pg_dump -U "$LAUNCH_PG_USER" -d "$LAUNCH_PG_DB" \
  --format=plain --no-owner --no-privileges --encoding=UTF8 > "$STAGE_BACKUP"

if [ ! -s "$STAGE_BACKUP" ]; then
  launch_die "BACKUP_EMPTY: pg_dump produced an empty backup file."
fi

if [ "$INJECT_FAIL" = "stage" ]; then
  launch_die "INJECTED_BACKUP_FAILURE: aborting during staging to verify previous backup preservation."
fi

DIGEST_EXPR="$(launch_canonical_digest_sql)"
SNAPSHOT_ROW="$(launch_pg_query "$CID" "
  BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
  SELECT
    (SELECT total_depth_meters FROM public.world_state WHERE id = 'earth')::text || '|' ||
    (SELECT COUNT(*) FROM public.players)::text || '|' ||
    (SELECT COALESCE(SUM(total_meters), 0) FROM public.players)::text || '|' ||
    (SELECT COUNT(*) FROM public.contributions)::text || '|' ||
    (SELECT COALESCE(SUM(delta_meters), 0) FROM public.contributions)::text || '|' ||
    (SELECT COUNT(*) FROM public.dig_zero_receipts)::text || '|' ||
    (${DIGEST_EXPR});
  COMMIT;
")"

IFS='|' read -r WORLD_DEPTH PLAYERS_COUNT PLAYERS_SUM CONTRIB_COUNT CONTRIB_SUM ZERO_COUNT DATA_DIGEST <<EOF
${SNAPSHOT_ROW}
EOF

SHA256="$(launch_sha256_file "$STAGE_BACKUP")"
BYTES="$(launch_file_bytes "$STAGE_BACKUP")"
TS_UTC="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

printf '%s  backup.sql\n' "$SHA256" > "$STAGE_SHA"

node -e "
  const fs = require('fs');
  const manifest = {
    manifest_version: 2,
    backup_generation: process.argv[16],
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
  "$CONTRIB_COUNT" "$CONTRIB_SUM" "$ZERO_COUNT" "$DATA_DIGEST" "$GEN_ID"

# Validate all staged files completely before promotion.
STAGED_SHA_CHECK="$(awk '{print $1}' "$STAGE_SHA" | head -n 1)"
if [ "$STAGED_SHA_CHECK" != "$SHA256" ] || [ ! -s "$STAGE_MANIFEST" ]; then
  launch_die "STAGING_VALIDATION_FAILED: staged backup files failed pre-publication integrity check."
fi
node -e "
  const fs = require('fs');
  const m = JSON.parse(fs.readFileSync(process.argv[1], 'utf8'));
  if (m.manifest_version !== 2 || m.backup_bytes !== Number(process.argv[2]) || m.sha256 !== process.argv[3]) {
    process.exit(1);
  }
" "$STAGE_MANIFEST" "$BYTES" "$SHA256" || launch_die "STAGING_VALIDATION_FAILED: staged manifest failed validation."

if [ "$INJECT_FAIL" = "before_snapshot_mv" ]; then
  launch_die "INJECTED_BACKUP_FAILURE: aborting before snapshot directory promotion."
fi

# 1. Promote complete validated staging directory to immutable snapshot path on same filesystem.
mv "$STAGE_DIR" "$SNAPSHOT_DIR"

# 2. Prepare new symlink on same filesystem pointing to the immutable snapshot.
ln -s "snapshots/${GEN_ID}" "$NEXT_LINK"

if [ "$INJECT_FAIL" = "before_publish" ]; then
  launch_die "INJECTED_BACKUP_FAILURE: aborting right before atomic current pointer publication."
fi

# 3. Single POSIX atomic rename(2) replacing OUT_DIR/current.
node -e "require('fs').renameSync(process.argv[1], process.argv[2])" "$NEXT_LINK" "${OUT_DIR}/current"
PUBLISHED=1

launch_log "BACKUP PUBLISHED: ${OUT_DIR}/current -> snapshots/${GEN_ID} (${BYTES} bytes, sha256=${SHA256}, digest=${DATA_DIGEST})."
