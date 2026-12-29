#!/usr/bin/env bash
# Read-only preflight validation for DEEPER Phase 6A.0 local launch rehearsal.
# Verifies local Docker/PostgreSQL availability, SQL migration set, and strict
# isolation from production environments. Makes zero mutations.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=ops/launch/lib.sh
. "${SCRIPT_DIR}/lib.sh"

TARGET_ARG=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --target)
      shift
      [ "$#" -gt 0 ] || launch_die "Missing value for --target"
      TARGET_ARG="$1"
      ;;
    --help|-h)
      printf 'Usage: %s [--target <fixture-container-name>]\n' "$0"
      exit 0
      ;;
    *)
      launch_die "Unknown argument: $1"
      ;;
  esac
  shift
done

launch_assert_safe_environment

if [ -n "$TARGET_ARG" ]; then
  launch_assert_fixture_name "$TARGET_ARG"
fi

REPO_ROOT="$(launch_repo_root)"
MIGRATIONS_DIR="${REPO_ROOT}/sql/migrations"

if [ ! -d "$MIGRATIONS_DIR" ]; then
  launch_die "Missing migrations directory: ${MIGRATIONS_DIR}"
fi

MIGRATION_COUNT="$(find "$MIGRATIONS_DIR" -maxdepth 1 -type f -name '*.sql' | wc -l | tr -d '[:space:]')"
if [ "$MIGRATION_COUNT" -lt 7 ]; then
  launch_die "Expected at least 7 SQL migrations in ${MIGRATIONS_DIR}, found ${MIGRATION_COUNT}."
fi

# Verify Docker is reachable and the pinned PostgreSQL image is available locally.
launch_docker info >/dev/null 2>&1 || launch_die "Docker daemon is unavailable."

if ! launch_docker image inspect "$LAUNCH_PG_IMAGE" >/dev/null 2>&1; then
  launch_die "Required local PostgreSQL image '${LAUNCH_PG_IMAGE}' is not present locally."
fi

if [ -n "$TARGET_ARG" ]; then
  launch_assert_disposable_fixture "$TARGET_ARG"
fi

launch_log "PREFLIGHT PASSED: local isolated environment verified (${MIGRATION_COUNT} migrations, image ${LAUNCH_PG_IMAGE})."
