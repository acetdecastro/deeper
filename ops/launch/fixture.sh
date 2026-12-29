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
  fixture.sh create [--name <deeper-launch-fixture-...>]
  fixture.sh seed --container <name>
  fixture.sh destroy --container <name>
EOF
}

[ "$#" -ge 1 ] || { usage >&2; exit 1; }
CMD="$1"
shift

CONTAINER_NAME=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --name|--container)
      shift
      [ "$#" -gt 0 ] || launch_die "Missing value for container name."
      CONTAINER_NAME="$1"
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
    launch_assert_fixture_name "$CONTAINER_NAME"

    launch_docker run -d \
      --name "$CONTAINER_NAME" \
      --network none \
      --label "$LAUNCH_FIXTURE_LABEL" \
      -e "POSTGRES_USER=${LAUNCH_PG_USER}" \
      -e "POSTGRES_PASSWORD=deeper-local-disposable-only" \
      -e "POSTGRES_DB=${LAUNCH_PG_DB}" \
      "$LAUNCH_PG_IMAGE" >/dev/null

    # Wait for the official postgres entrypoint to finish its temporary initdb
    # server restart and accept real connections.
    ready=0
    i=0
    while [ "$i" -lt 80 ]; do
      if launch_docker logs "$CONTAINER_NAME" 2>&1 | grep -q "PostgreSQL init process complete" \
        && launch_docker exec "$CONTAINER_NAME" psql -U "$LAUNCH_PG_USER" -d "$LAUNCH_PG_DB" -t -A -c "SELECT 1;" >/dev/null 2>&1; then
        ready=1
        break
      fi
      sleep 0.25
      i=$((i + 1))
    done
    if [ "$ready" -ne 1 ]; then
      launch_docker rm -f "$CONTAINER_NAME" >/dev/null 2>&1 || true
      launch_die "Disposable PostgreSQL container '${CONTAINER_NAME}' did not become ready in time."
    fi

    # Apply repository SQL migrations in exact chronological order.
    while IFS= read -r mig; do
      [ -n "$mig" ] || continue
      launch_pg_exec_file "$CONTAINER_NAME" "$mig"
    done <<EOF
$(find "$MIGRATIONS_DIR" -maxdepth 1 -type f -name '*.sql' | sort)
EOF

    # Install positive disposable fixture marker.
    launch_pg_exec "$CONTAINER_NAME" "
      CREATE TABLE ${LAUNCH_FIXTURE_MARKER_TABLE} (
        marker TEXT PRIMARY KEY,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      INSERT INTO ${LAUNCH_FIXTURE_MARKER_TABLE} (marker)
      VALUES ('${LAUNCH_FIXTURE_MARKER_TOKEN}');
    "

    printf '%s\n' "$CONTAINER_NAME"
    ;;

  seed)
    launch_assert_disposable_fixture "$CONTAINER_NAME"

    # Seed realistic synthetic pre-launch development data using the real
    # authoritative PostgreSQL RPCs so all constraints, triggers, budgets,
    # receipts, and player totals match production behavior.
    launch_pg_exec "$CONTAINER_NAME" "
      -- Synthetic dev miner 1: early Crust contributions + country
      SELECT * FROM public.record_dig_raw('sub-seed-001', 'synthetic-dev-uid-001', 42, NULL);
      SELECT * FROM public.record_dig_raw('sub-seed-002', 'synthetic-dev-uid-001', 58, NULL);
      SELECT * FROM public.update_player_country('synthetic-dev-uid-001', 'PH');

      -- Synthetic dev miner 2: Crust contributions + zero-meter receipt
      SELECT * FROM public.record_dig_raw('sub-seed-003', 'synthetic-dev-uid-002', 120, NULL);
      INSERT INTO public.dig_zero_receipts (submission_id, player_uid, requested_raw_power, rejected_raw_power)
      VALUES ('sub-seed-zero-001', 'synthetic-dev-uid-002', 5, 5);

      -- Synthetic dev miner 3: higher depth contribution
      SELECT * FROM public.record_dig_raw('sub-seed-004', 'synthetic-dev-uid-003', 80, NULL);
      SELECT * FROM public.update_player_country('synthetic-dev-uid-003', 'US');

      -- Verify aggregate integrity immediately after seeding.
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
    label_val="$(launch_docker inspect -f '{{index .Config.Labels "deeper.launch.disposable"}}' "$CONTAINER_NAME" 2>/dev/null || true)"
    if [ "$label_val" != "true" ]; then
      launch_die "REFUSED_DESTROY: container '${CONTAINER_NAME}' does not carry ${LAUNCH_FIXTURE_LABEL}."
    fi
    launch_docker rm -f "$CONTAINER_NAME" >/dev/null
    launch_log "DESTROYED disposable fixture '${CONTAINER_NAME}'."
    ;;

  *)
    usage >&2
    exit 1
    ;;
esac
