#!/usr/bin/env bash
# Manage disposable, network-isolated local PostgreSQL fixtures for DEEPER
# Phase 6A.0 pre-launch reset rehearsal and backup/restore testing.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=ops/launch/lib.sh
. "${SCRIPT_DIR}/lib.sh"

usage() {
  cat <<'EOF'
Usage:
  fixture.sh create [--name <deeper-launch-fixture-...>] [--run-id <id>] [--print-id]
  fixture.sh seed --container <name>
  fixture.sh destroy --container <name> [--expected-id <container-id>] [--expected-run-id <run-id>]
EOF
}

[ "$#" -ge 1 ] || { usage >&2; exit 1; }
CMD="$1"
shift

CONTAINER_NAME=""
RUN_ID="${LAUNCH_RUN_ID:-}"
EXPECTED_ID=""
EXPECTED_RUN_ID=""
PRINT_ID=0
INJECT_INIT_FAILURE=0

while [ "$#" -gt 0 ]; do
  case "$1" in
    --name|--container)
      shift
      [ "$#" -gt 0 ] || launch_die "Missing value for container name."
      CONTAINER_NAME="$1"
      ;;
    --run-id)
      shift
      [ "$#" -gt 0 ] || launch_die "Missing value for --run-id."
      RUN_ID="$1"
      ;;
    --expected-id)
      shift
      [ "$#" -gt 0 ] || launch_die "Missing value for --expected-id."
      EXPECTED_ID="$1"
      ;;
    --expected-run-id)
      shift
      [ "$#" -gt 0 ] || launch_die "Missing value for --expected-run-id."
      EXPECTED_RUN_ID="$1"
      ;;
    --print-id)
      PRINT_ID=1
      ;;
    --inject-init-failure-for-test)
      INJECT_INIT_FAILURE=1
      ;;
    --help|-h)
      usage
      exit 0
      ;;
    *)
      launch_die "Unknown argument: $1"
      ;;
  esac
  shift
done

launch_assert_safe_environment
REPO_ROOT="$(launch_repo_root)"
MIGRATIONS_DIR="${REPO_ROOT}/sql/migrations"

case "$CMD" in
  create)
    if [ -z "$CONTAINER_NAME" ]; then
      CONTAINER_NAME="${LAUNCH_FIXTURE_PREFIX}$(date -u +%Y%m%d%H%M%S)-$$"
    fi
    if [ -z "$RUN_ID" ]; then
      RUN_ID="run-$(launch_generate_uuid)"
    fi
    launch_assert_fixture_name "$CONTAINER_NAME"

    # Reject collision with any pre-existing container of the same name without
    # modifying or deleting the pre-existing container.
    existing_cid="$(launch_docker inspect -f '{{.Id}}' "$CONTAINER_NAME" 2>/dev/null || true)"
    if [ -n "$existing_cid" ]; then
      launch_die "CONTAINER_NAME_COLLISION: container '${CONTAINER_NAME}' already exists; refusing to overwrite or delete it."
    fi

    FIXTURE_ID="$(launch_generate_uuid)"
    SCHEMA_FP="$(launch_schema_fingerprint)"
    CREATED_CID=""

    cleanup_partial_create() {
      local rc=$?
      if [ "$rc" -ne 0 ] && [ -n "$CREATED_CID" ]; then
        local cur_run
        cur_run="$(launch_docker inspect -f '{{index .Config.Labels "deeper.launch.run_id"}}' "$CREATED_CID" 2>/dev/null || true)"
        if [ "$cur_run" = "$RUN_ID" ]; then
          launch_docker rm -f "$CREATED_CID" >/dev/null 2>&1 || true
        fi
      fi
      exit "$rc"
    }
    trap cleanup_partial_create EXIT

    CREATED_CID="$(launch_docker run -d \
      --name "$CONTAINER_NAME" \
      --network none \
      --label "$LAUNCH_FIXTURE_LABEL" \
      --label "deeper.launch.fixture_id=${FIXTURE_ID}" \
      --label "deeper.launch.run_id=${RUN_ID}" \
      -e "POSTGRES_USER=${LAUNCH_PG_USER}" \
      -e "POSTGRES_PASSWORD=deeper-local-disposable-only" \
      -e "POSTGRES_DB=${LAUNCH_PG_DB}" \
      "$LAUNCH_PG_IMAGE")"

    if [ -z "$CREATED_CID" ]; then
      launch_die "FIXTURE_CREATE_FAILED: docker run did not return a container ID."
    fi

    # Wait for the official postgres entrypoint to finish its temporary initdb
    # server restart and accept real connections.
    ready=0
    i=0
    while [ "$i" -lt 80 ]; do
      if launch_docker logs "$CREATED_CID" 2>&1 | grep -q "PostgreSQL init process complete" \
        && launch_docker exec "$CREATED_CID" psql -U "$LAUNCH_PG_USER" -d "$LAUNCH_PG_DB" -t -A -c "SELECT 1;" >/dev/null 2>&1; then
        ready=1
        break
      fi
      sleep 0.25
      i=$((i + 1))
    done
    if [ "$ready" -ne 1 ]; then
      launch_die "FIXTURE_INIT_TIMEOUT: disposable PostgreSQL container '${CONTAINER_NAME}' did not become ready in time."
    fi

    if [ "$INJECT_INIT_FAILURE" -eq 1 ]; then
      launch_die "INJECTED_INIT_FAILURE: aborting fixture initialization partway to verify safe cleanup."
    fi

    # Apply repository SQL migrations in exact chronological order.
    while IFS= read -r mig; do
      [ -n "$mig" ] || continue
      launch_pg_exec_file "$CREATED_CID" "$mig"
    done <<EOF
$(find "$MIGRATIONS_DIR" -maxdepth 1 -type f -name '*.sql' | sort)
EOF

    # Install positive disposable fixture marker with immutable provenance.
    launch_pg_exec "$CREATED_CID" "
      CREATE TABLE ${LAUNCH_FIXTURE_MARKER_TABLE} (
        marker TEXT PRIMARY KEY,
        fixture_id TEXT NOT NULL,
        container_id TEXT NOT NULL,
        run_id TEXT NOT NULL,
        schema_fingerprint TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      INSERT INTO ${LAUNCH_FIXTURE_MARKER_TABLE}
        (marker, fixture_id, container_id, run_id, schema_fingerprint)
      VALUES
        ('${LAUNCH_FIXTURE_MARKER_TOKEN}', '${FIXTURE_ID}', '${CREATED_CID}', '${RUN_ID}', '${SCHEMA_FP}');
    "

    trap - EXIT
    if [ "$PRINT_ID" -eq 1 ]; then
      printf '%s %s\n' "$CONTAINER_NAME" "$CREATED_CID"
    else
      printf '%s\n' "$CONTAINER_NAME"
    fi
    ;;

  seed)
    launch_assert_disposable_fixture "$CONTAINER_NAME"
    CID="$(launch_get_container_id "$CONTAINER_NAME")"
    launch_acquire_fixture_lock "$CID" "seed"
    trap 'rc=$?; launch_release_fixture_lock; exit "$rc"' EXIT

    # Seed realistic synthetic pre-launch development data using the real
    # authoritative PostgreSQL RPCs so all constraints, budgets, receipts,
    # and player totals match production behavior.
    launch_pg_exec "$CID" "
      SELECT * FROM public.record_dig_raw('sub-seed-001', 'synthetic-dev-uid-001', 42, NULL);
      SELECT * FROM public.record_dig_raw('sub-seed-002', 'synthetic-dev-uid-001', 58, NULL);
      SELECT * FROM public.update_player_country('synthetic-dev-uid-001', 'PH');

      SELECT * FROM public.record_dig_raw('sub-seed-003', 'synthetic-dev-uid-002', 120, NULL);
      INSERT INTO public.dig_zero_receipts (submission_id, player_uid, requested_raw_power, rejected_raw_power)
      VALUES ('sub-seed-zero-001', 'synthetic-dev-uid-002', 5, 5);

      SELECT * FROM public.record_dig_raw('sub-seed-004', 'synthetic-dev-uid-003', 80, NULL);
      SELECT * FROM public.update_player_country('synthetic-dev-uid-003', 'US');

      DO \$\$
      DECLARE
        v_rec RECORD;
      BEGIN
        SELECT * INTO v_rec FROM public.verify_player_totals_integrity();
        IF v_rec.sum_contributions <> v_rec.sum_players OR v_rec.world_depth <> v_rec.sum_contributions THEN
          RAISE EXCEPTION 'Seed integrity check failed: world=%, contrib=%, players=%',
            v_rec.world_depth, v_rec.sum_contributions, v_rec.sum_players;
        END IF;
      END \$\$;
    "
    launch_log "SEEDED disposable fixture '${CONTAINER_NAME}' (3 synthetic players, 4 contributions, 1 zero-meter receipt, 300m depth)."
    ;;

  destroy)
    launch_assert_fixture_name "$CONTAINER_NAME"
    CID="$(launch_get_container_id "$CONTAINER_NAME")"
    [ -n "$CID" ] || launch_die "FIXTURE_NOT_FOUND: container '${CONTAINER_NAME}' does not exist."

    label_val="$(launch_docker inspect -f '{{index .Config.Labels "deeper.launch.disposable"}}' "$CID" 2>/dev/null || true)"
    if [ "$label_val" != "true" ]; then
      launch_die "REFUSED_DESTROY: container '${CONTAINER_NAME}' does not carry ${LAUNCH_FIXTURE_LABEL}."
    fi

    if [ -n "$EXPECTED_ID" ] && [ "$CID" != "$EXPECTED_ID" ]; then
      launch_die "OWNERSHIP_ID_MISMATCH: container '${CONTAINER_NAME}' ID '${CID}' does not match expected ID '${EXPECTED_ID}'."
    fi

    actual_run_id="$(launch_docker inspect -f '{{index .Config.Labels "deeper.launch.run_id"}}' "$CID" 2>/dev/null || true)"
    if [ -n "$EXPECTED_RUN_ID" ]; then
      if [ -z "$actual_run_id" ] || [ "$actual_run_id" != "$EXPECTED_RUN_ID" ]; then
        launch_die "OWNERSHIP_RUN_MISMATCH: container '${CONTAINER_NAME}' run_id '${actual_run_id}' does not match expected '${EXPECTED_RUN_ID}'."
      fi
    fi

    launch_acquire_fixture_lock "$CID" "destroy"
    trap 'rc=$?; launch_release_fixture_lock; exit "$rc"' EXIT

    launch_docker rm -f "$CID" >/dev/null
    launch_log "DESTROYED disposable fixture '${CONTAINER_NAME}' (${CID})."
    ;;

  *)
    usage >&2
    exit 1
    ;;
esac
