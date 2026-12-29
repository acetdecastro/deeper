#!/usr/bin/env bash
# Truly atomic, MVCC-snapshot-consistent logical backup publication for a
# disposable local DEEPER PostgreSQL fixture.
#
# Layout under --out-dir:
#   snapshots/<generation-id>/{backup.sql, backup.sql.sha256, manifest.json}
#   current -> snapshots/<generation-id>  (atomically replaced via POSIX rename(2))
#
# Guarantees:
# - Uses PostgreSQL pg_export_snapshot() + pg_dump --snapshot so logical dump,
#   inventory metrics, and canonical SHA-256 data_digest all read the exact same
#   committed MVCC snapshot even if an independent SQL writer commits mid-backup.
# - Stages and validates all files on the destination filesystem before promotion.
# - Completed immutable snapshots under snapshots/ are never deleted by EXIT
#   cleanup; cleanup removes only unpublished staging dirs and temporary pointers.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=ops/launch/lib.sh
. "${SCRIPT_DIR}/lib.sh"

CONTAINER_NAME=""
OUT_DIR=""
INJECT_FAIL=""
INJECT_CONCURRENT_WRITER=0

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
    --inject-failure-after-publish)
      INJECT_FAIL="after_publish"
      ;;
    --inject-snapshot-failure-for-test)
      INJECT_FAIL="snapshot_coord"
      ;;
    --inject-concurrent-writer-for-test)
      INJECT_CONCURRENT_WRITER=1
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

STAGE_DIR=""
NEXT_LINK=""

# Cleanup removes ONLY unpublished temporary artifacts (staging directory and
# temporary symlink) and releases ONLY the fixture lock owned by this process.
# Completed immutable directories under snapshots/ are never deleted by cleanup.
cleanup() {
  local rc=$?
  [ -n "$STAGE_DIR" ] && rm -rf "$STAGE_DIR"
  [ -n "$NEXT_LINK" ] && rm -f "$NEXT_LINK"
  launch_release_fixture_lock
  exit "$rc"
}

CID="$(launch_get_container_id "$CONTAINER_NAME")"
launch_acquire_fixture_lock "$CID" "backup"
trap cleanup EXIT

mkdir -p "${OUT_DIR}/snapshots"
GEN_ID="gen-$(date -u +%Y%m%dT%H%M%SZ)-$(launch_generate_uuid)"
STAGE_DIR="${OUT_DIR}/.staging.${GEN_ID}.$$"
SNAPSHOT_DIR="${OUT_DIR}/snapshots/${GEN_ID}"
NEXT_LINK="${OUT_DIR}/.current.next.$$"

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
DIGEST_EXPR="$(launch_canonical_digest_sql)"

# Coordinate a single PostgreSQL MVCC snapshot across inventory metrics,
# canonical SHA-256 data_digest, and pg_dump --snapshot using pg_export_snapshot().
# Keeps the exporting REPEATABLE READ READ ONLY transaction alive until pg_dump
# completes, then releases the session cleanly in all success/failure paths.
SNAPSHOT_ROW="$(
  env -u DOCKER_CONTEXT DOCKER_HOST="$LAUNCH_VERIFIED_DOCKER_HOST" \
  node -e "
    const { spawn, spawnSync } = require('child_process');
    const fs = require('fs');

    const dockerBin = process.argv[1];
    const dockerHost = process.argv[2];
    const cid = process.argv[3];
    const pgUser = process.argv[4];
    const pgDb = process.argv[5];
    const outBackup = process.argv[6];
    const digestExpr = process.argv[7];
    const injectWriter = process.argv[8] === '1';
    const injectSnapFail = process.argv[9] === 'snapshot_coord';

    const dockerBase = ['--host=' + dockerHost];
    const psql = spawn(
      dockerBin,
      [...dockerBase, 'exec', '-i', cid, 'psql', '-U', pgUser, '-d', pgDb, '-v', 'ON_ERROR_STOP=1', '-X', '-q', '-t', '-A'],
      { stdio: ['pipe', 'pipe', 'pipe'] },
    );

    let stderrBuf = '';
    psql.stderr.on('data', (chunk) => { stderrBuf += chunk.toString(); });

    const closePsql = () => new Promise((resolve) => {
      if (psql.exitCode !== null || psql.killed) return resolve();
      const timer = setTimeout(() => {
        try { psql.kill('SIGKILL'); } catch {}
        resolve();
      }, 3000);
      psql.once('close', () => { clearTimeout(timer); resolve(); });
      try {
        psql.stdin.write('ROLLBACK;\n\\\\q\n');
        psql.stdin.end();
      } catch {
        try { psql.kill('SIGKILL'); } catch {}
      }
    });

    const sql = [
      'BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;',
      \"SELECT 'SNAP_ID=' || pg_export_snapshot();\",
      \"SELECT 'METRICS=' ||\" +
        \" (SELECT total_depth_meters FROM public.world_state WHERE id = 'earth')::text || '|' ||\" +
        \" (SELECT COUNT(*) FROM public.players)::text || '|' ||\" +
        \" (SELECT COALESCE(SUM(total_meters), 0) FROM public.players)::text || '|' ||\" +
        \" (SELECT COUNT(*) FROM public.contributions)::text || '|' ||\" +
        \" (SELECT COALESCE(SUM(delta_meters), 0) FROM public.contributions)::text || '|' ||\" +
        \" (SELECT COUNT(*) FROM public.dig_zero_receipts)::text || '|' ||\" +
        ' (' + digestExpr + ');',
      '',
    ].join('\n');

    let snapId = null;
    let metrics = null;
    let lineBuf = '';
    let handled = false;

    const failAndExit = async (msg) => {
      await closePsql();
      console.error(msg);
      process.exit(1);
    };

    const runDump = async () => {
      if (handled) return;
      handled = true;

      if (injectSnapFail) {
        await failAndExit('SNAPSHOT_COORDINATION_FAILED: injected snapshot coordination failure.');
        return;
      }

      // Optional test hook: simulate an independent PostgreSQL writer committing
      // AFTER snapshot export + metrics and BEFORE pg_dump --snapshot executes.
      if (injectWriter) {
        const w = spawnSync(
          dockerBin,
          [
            ...dockerBase, 'exec', '-i', cid, 'psql', '-U', pgUser, '-d', pgDb,
            '-v', 'ON_ERROR_STOP=1', '-X', '-q', '-c',
            \"SELECT * FROM public.record_dig_raw('sub-during-backup-writer', 'synthetic-dev-uid-001', 25, NULL);\",
          ],
          { encoding: 'utf8' },
        );
        if (w.status !== 0) {
          await failAndExit('INJECTED_WRITER_FAILED: ' + (w.stderr || w.stdout));
          return;
        }
      }

      const fd = fs.openSync(outBackup, 'w');
      const dump = spawnSync(
        dockerBin,
        [
          ...dockerBase, 'exec', cid, 'pg_dump',
          '-U', pgUser, '-d', pgDb,
          '--snapshot=' + snapId,
          '--format=plain', '--no-owner', '--no-privileges', '--encoding=UTF8',
        ],
        { stdio: ['ignore', fd, 'pipe'], encoding: 'utf8' },
      );
      fs.closeSync(fd);

      if (dump.status !== 0) {
        await failAndExit('PG_DUMP_SNAPSHOT_FAILED: ' + (dump.stderr || 'non-zero exit'));
        return;
      }

      await closePsql();
      process.stdout.write(metrics + '\n');
      process.exit(0);
    };

    psql.stdout.on('data', (chunk) => {
      lineBuf += chunk.toString();
      const lines = lineBuf.split('\n');
      lineBuf = lines.pop() || '';
      for (const line of lines) {
        if (line.startsWith('SNAP_ID=')) snapId = line.slice('SNAP_ID='.length).trim();
        if (line.startsWith('METRICS=')) metrics = line.slice('METRICS='.length).trim();
      }
      if (snapId && metrics) {
        runDump().catch((e) => failAndExit('SNAPSHOT_COORDINATOR_ERROR: ' + e.message));
      }
    });

    psql.on('close', (code) => {
      if (!handled) {
        console.error('SNAPSHOT_SESSION_CLOSED_EARLY (rc=' + code + '): ' + stderrBuf);
        process.exit(1);
      }
    });

    psql.stdin.write(sql);
  " \
    "$LAUNCH_DOCKER_BIN" \
    "$LAUNCH_VERIFIED_DOCKER_HOST" \
    "$CID" \
    "$LAUNCH_PG_USER" \
    "$LAUNCH_PG_DB" \
    "$STAGE_BACKUP" \
    "$DIGEST_EXPR" \
    "$INJECT_CONCURRENT_WRITER" \
    "$INJECT_FAIL"
)"

if [ ! -s "$STAGE_BACKUP" ]; then
  launch_die "BACKUP_EMPTY: pg_dump produced an empty backup file."
fi

if [ "$INJECT_FAIL" = "stage" ]; then
  launch_die "INJECTED_BACKUP_FAILURE: aborting during staging to verify previous backup preservation."
fi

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

if [ "$INJECT_FAIL" = "after_publish" ]; then
  launch_die "INJECTED_POST_PUBLISH_INTERRUPTION: simulating interruption immediately after atomic current swap."
fi

launch_log "BACKUP PUBLISHED: ${OUT_DIR}/current -> snapshots/${GEN_ID} (${BYTES} bytes, sha256=${SHA256}, digest=${DATA_DIGEST})."
