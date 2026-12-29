#!/usr/bin/env bash
# Checksum- and provenance-verified restore with row-level data parity validation
# into a disposable local PostgreSQL fixture. Fails closed on missing, corrupt,
# incomplete, or mismatched backups.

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

CID="$(launch_get_container_id "$CONTAINER_NAME")"
launch_acquire_fixture_lock "$CID" "restore"
trap 'rc=$?; launch_release_fixture_lock; exit "$rc"' EXIT

BACKUP_DIR="$(launch_resolve_backup_dir "$BACKUP_DIR")"
BACKUP_FILE="${BACKUP_DIR}/backup.sql"
CHECKSUM_FILE="${BACKUP_DIR}/backup.sql.sha256"
MANIFEST_FILE="${BACKUP_DIR}/manifest.json"

[ -f "$BACKUP_FILE" ] || launch_die "MISSING_BACKUP: ${BACKUP_FILE} does not exist."
[ -s "$BACKUP_FILE" ] || launch_die "CORRUPT_BACKUP: ${BACKUP_FILE} is empty."
[ -f "$CHECKSUM_FILE" ] || launch_die "MISSING_CHECKSUM: ${CHECKSUM_FILE} does not exist."
[ -f "$MANIFEST_FILE" ] || launch_die "MISSING_MANIFEST: ${MANIFEST_FILE} does not exist."

ACTUAL_SHA="$(launch_sha256_file "$BACKUP_FILE")"
ACTUAL_BYTES="$(launch_file_bytes "$BACKUP_FILE")"
EXPECTED_SHA_FILE="$(awk '{print $1}' "$CHECKSUM_FILE" | head -n 1)"
REPO_SCHEMA_FP="$(launch_schema_fingerprint)"

if [ -z "$EXPECTED_SHA_FILE" ] || [ "$EXPECTED_SHA_FILE" != "$ACTUAL_SHA" ]; then
  launch_die "CHECKSUM_MISMATCH: backup.sql sha256 does not match backup.sql.sha256."
fi

# Strictly parse and validate manifest.json with Node's JSON parser.
PARSED_MANIFEST="$(node -e "
  const fs = require('fs');
  let m;
  try {
    m = JSON.parse(fs.readFileSync(process.argv[1], 'utf8'));
  } catch (err) {
    console.error('INVALID_MANIFEST: malformed JSON in manifest.json');
    process.exit(1);
  }
  if (!m || typeof m !== 'object' || Array.isArray(m)) {
    console.error('INVALID_MANIFEST: manifest.json must be a JSON object');
    process.exit(1);
  }
  const hex64 = /^[0-9a-f]{64}$/;
  const isNonNegInt = (v) => typeof v === 'number' && Number.isInteger(v) && v >= 0;
  const isNonEmptyStr = (v) => typeof v === 'string' && v.trim().length > 0;

  if (m.manifest_version !== 2) {
    console.error('INVALID_MANIFEST: manifest_version must be 2');
    process.exit(1);
  }
  if (m.backup_file !== 'backup.sql') {
    console.error('INVALID_MANIFEST: backup_file must be backup.sql');
    process.exit(1);
  }
  if (!isNonEmptyStr(m.fixture_container_name) || !isNonEmptyStr(m.fixture_id) || !isNonEmptyStr(m.container_id) || !isNonEmptyStr(m.created_at_utc)) {
    console.error('INVALID_MANIFEST: missing required provenance fields');
    process.exit(1);
  }
  if (!hex64.test(String(m.schema_fingerprint)) || !hex64.test(String(m.sha256)) || !hex64.test(String(m.data_digest))) {
    console.error('INVALID_MANIFEST: invalid hex digest fields in manifest.json');
    process.exit(1);
  }
  for (const k of ['backup_bytes','world_depth_meters','players_count','players_total_meters_sum','contributions_count','contributions_delta_meters_sum','dig_zero_receipts_count']) {
    if (!isNonNegInt(m[k])) {
      console.error('INVALID_MANIFEST: field ' + k + ' must be a non-negative integer');
      process.exit(1);
    }
  }
  if (m.backup_bytes !== Number(process.argv[2])) {
    console.error('BACKUP_SIZE_MISMATCH: backup.sql bytes (' + process.argv[2] + ') != manifest backup_bytes (' + m.backup_bytes + ')');
    process.exit(1);
  }
  if (m.sha256 !== process.argv[3]) {
    console.error('CHECKSUM_MISMATCH: backup.sql sha256 does not match manifest.json sha256');
    process.exit(1);
  }
  if (m.schema_fingerprint !== process.argv[4]) {
    console.error('SCHEMA_MISMATCH: manifest schema_fingerprint does not match current repository sql/migrations');
    process.exit(1);
  }
  console.log([
    m.world_depth_meters,
    m.players_count,
    m.players_total_meters_sum,
    m.contributions_count,
    m.contributions_delta_meters_sum,
    m.dig_zero_receipts_count,
    m.data_digest,
    m.fixture_id,
  ].join('|'));
" "$MANIFEST_FILE" "$ACTUAL_BYTES" "$ACTUAL_SHA" "$REPO_SCHEMA_FP")" || exit 1

IFS='|' read -r EXP_DEPTH EXP_PLAYERS EXP_PLAYERS_SUM EXP_CONTRIB EXP_CONTRIB_SUM EXP_ZERO EXP_DIGEST EXP_FIXTURE_ID <<EOF
${PARSED_MANIFEST}
EOF

# Clean public schema inside the disposable container and restore from backup.sql.
launch_pg_exec "$CID" "
  DROP SCHEMA public CASCADE;
  CREATE SCHEMA public;
"

if ! launch_pg_exec_file "$CID" "$BACKUP_FILE"; then
  launch_die "RESTORE_SQL_FAILED: psql returned a non-zero exit status while restoring backup.sql."
fi

# Confirm disposable marker and provenance fixture_id survived restore.
restored_marker="$(launch_pg_query "$CID" \
  "SELECT marker || '|' || fixture_id FROM ${LAUNCH_FIXTURE_MARKER_TABLE} LIMIT 1;" 2>/dev/null || true)"
if [ "$restored_marker" != "${LAUNCH_FIXTURE_MARKER_TOKEN}|${EXP_FIXTURE_ID}" ]; then
  launch_die "RESTORE_PROVENANCE_MISMATCH: restored database marker/fixture_id does not match manifest."
fi

# Validate exact aggregate, relationship, and row-level data digest parity.
ACT_DEPTH="$(launch_pg_query "$CID" "SELECT total_depth_meters FROM public.world_state WHERE id = 'earth';")"
ACT_PLAYERS="$(launch_pg_query "$CID" "SELECT COUNT(*) FROM public.players;")"
ACT_PLAYERS_SUM="$(launch_pg_query "$CID" "SELECT COALESCE(SUM(total_meters), 0) FROM public.players;")"
ACT_CONTRIB="$(launch_pg_query "$CID" "SELECT COUNT(*) FROM public.contributions;")"
ACT_CONTRIB_SUM="$(launch_pg_query "$CID" "SELECT COALESCE(SUM(delta_meters), 0) FROM public.contributions;")"
ACT_ZERO="$(launch_pg_query "$CID" "SELECT COUNT(*) FROM public.dig_zero_receipts;")"
MISMATCHES="$(launch_pg_query "$CID" \
  "SELECT CASE WHEN sum_contributions = sum_players THEN 0 ELSE 1 END FROM public.verify_player_totals_integrity();")"
ORPHANS="$(launch_pg_query "$CID" \
  "SELECT COUNT(*) FROM public.contributions c LEFT JOIN public.players p ON p.player_uid = c.player_uid WHERE p.player_uid IS NULL;")"
ACT_DIGEST="$(launch_compute_data_digest "$CID")"

if [ "$ACT_DEPTH" != "$EXP_DEPTH" ] \
  || [ "$ACT_PLAYERS" != "$EXP_PLAYERS" ] \
  || [ "$ACT_PLAYERS_SUM" != "$EXP_PLAYERS_SUM" ] \
  || [ "$ACT_CONTRIB" != "$EXP_CONTRIB" ] \
  || [ "$ACT_CONTRIB_SUM" != "$EXP_CONTRIB_SUM" ] \
  || [ "$ACT_ZERO" != "$EXP_ZERO" ] \
  || [ "$MISMATCHES" != "0" ] \
  || [ "$ORPHANS" != "0" ] \
  || [ "$ACT_DIGEST" != "$EXP_DIGEST" ]; then
  launch_die "RESTORE_PARITY_FAILED: restored state or row-level data digest does not match manifest."
fi

launch_log "RESTORE VERIFIED: '${CONTAINER_NAME}' matches backup manifest and row-level digest (${ACT_DIGEST})."
