#!/usr/bin/env bash
# Shared safety guards and portable helpers for DEEPER Phase 6A.0 local launch
# rehearsal tooling. Strictly local, disposable PostgreSQL fixtures only.
# Compatible with macOS Bash 3.2+ and Linux Bash.

set -euo pipefail

LAUNCH_PG_IMAGE="${LAUNCH_PG_IMAGE:-postgres:16-alpine}"
LAUNCH_PG_USER="${LAUNCH_PG_USER:-postgres}"
LAUNCH_PG_DB="${LAUNCH_PG_DB:-deeper_launch_rehearsal}"
LAUNCH_FIXTURE_PREFIX="deeper-launch-fixture-"
LAUNCH_FIXTURE_LABEL="deeper.launch.disposable=true"
LAUNCH_FIXTURE_MARKER_TABLE="public._deeper_disposable_launch_fixture"
LAUNCH_FIXTURE_MARKER_TOKEN="DEEPER_DISPOSABLE_LAUNCH_FIXTURE_V1"

launch_log() {
  printf '[launch] %s\n' "$*"
}

launch_err() {
  printf '[launch][ERROR] %s\n' "$*" >&2
}

launch_die() {
  launch_err "$*"
  exit 1
}

launch_repo_root() {
  local script_dir
  script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
  (cd "$script_dir/../.." && pwd)
}

launch_make_temp_dir() {
  local prefix="${1:-deeper-launch}"
  mktemp -d "${TMPDIR:-/tmp}/${prefix}.XXXXXX"
}

launch_sha256_file() {
  local target="$1"
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$target" | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$target" | awk '{print $1}'
  else
    launch_die "Neither sha256sum nor shasum is available."
  fi
}

launch_file_bytes() {
  local target="$1"
  wc -c < "$target" | tr -d '[:space:]'
}

launch_docker() {
  if [ -n "${LAUNCH_DOCKER_HOST:-}" ]; then
    docker --host="$LAUNCH_DOCKER_HOST" "$@"
    return $?
  fi
  if [ -n "${DOCKER_HOST:-}" ]; then
    docker "$@"
    return $?
  fi
  if docker info >/dev/null 2>&1; then
    docker "$@"
    return $?
  fi
  if [ -S /var/run/docker.sock ] && docker --host=unix:///var/run/docker.sock info >/dev/null 2>&1; then
    LAUNCH_DOCKER_HOST="unix:///var/run/docker.sock"
    export LAUNCH_DOCKER_HOST
    docker --host="$LAUNCH_DOCKER_HOST" "$@"
    return $?
  fi
  launch_die "Docker daemon is not reachable."
}

# Reject any string referencing known production identifiers or remote endpoints.
launch_reject_production_string() {
  local label="$1"
  local value="$2"
  case "$value" in
    *enhanced-coil-54flp*|*deeper.cloud.run*|*googleapis.com*|*sqlconnect*|*asia-east1*|*asia-southeast1*|*firebaseio.com*|*run.app*|*prod*|*production*)
      launch_die "FORBIDDEN_PRODUCTION_TARGET: ${label} contains a disallowed production or remote identifier."
      ;;
  esac
}

# Reject any environment variable that could point tooling at production or a
# remote PostgreSQL instance. Never print variable values.
launch_assert_safe_environment() {
  local var_name val
  for var_name in \
    GOOGLE_CLOUD_PROJECT \
    GCLOUD_PROJECT \
    K_SERVICE \
    K_REVISION \
    SQL_CONNECT_SERVICE_ID \
    SQL_CONNECT_URL \
    FIREBASE_PROJECT_ID \
    VITE_FIREBASE_PROJECT_ID; do
    eval "val=\"\${${var_name}:-}\""
    if [ -n "$val" ]; then
      launch_die "FORBIDDEN_CLOUD_ENV: environment variable ${var_name} must be unset when running local launch rehearsal tools."
    fi
  done

  for var_name in DATABASE_URL PGHOST PGHOSTADDR; do
    eval "val=\"\${${var_name}:-}\""
    if [ -n "$val" ]; then
      launch_reject_production_string "$var_name" "$val"
      case "$val" in
        localhost|127.0.0.1|::1)
          ;;
        *)
          launch_die "FORBIDDEN_REMOTE_DB_ENV: ${var_name} points to a non-local host."
          ;;
      esac
    fi
  done
}

# Validate a container name before any Docker command touches it.
launch_assert_fixture_name() {
  local name="$1"
  if [ -z "$name" ]; then
    launch_die "INVALID_FIXTURE_NAME: container name is required."
  fi
  launch_reject_production_string "container" "$name"
  case "$name" in
    "${LAUNCH_FIXTURE_PREFIX}"*)
      ;;
    *)
      launch_die "DISALLOWED_TARGET: container name must start with '${LAUNCH_FIXTURE_PREFIX}'."
      ;;
  esac
  # Only allow safe container name characters.
  if printf '%s' "$name" | grep -q '[^a-zA-Z0-9_.-]'; then
    launch_die "INVALID_FIXTURE_NAME: container name contains invalid characters."
  fi
}

launch_pg_query() {
  local container="$1"
  local sql="$2"
  launch_docker exec -i "$container" \
    psql -U "$LAUNCH_PG_USER" -d "$LAUNCH_PG_DB" -v ON_ERROR_STOP=1 -X -t -A -c "$sql"
}

launch_pg_exec() {
  local container="$1"
  local sql="$2"
  launch_docker exec -i "$container" \
    psql -U "$LAUNCH_PG_USER" -d "$LAUNCH_PG_DB" -v ON_ERROR_STOP=1 -X -q -c "$sql"
}

launch_pg_exec_file() {
  local container="$1"
  local sql_file="$2"
  launch_docker exec -i "$container" \
    psql -U "$LAUNCH_PG_USER" -d "$LAUNCH_PG_DB" -v ON_ERROR_STOP=1 -X -q < "$sql_file"
}

# Strict positive proof that the target container is a local, network-isolated,
# disposable launch rehearsal fixture. Fails closed on any ambiguity.
launch_assert_disposable_fixture() {
  local container="$1"
  launch_assert_safe_environment
  launch_assert_fixture_name "$container"

  local running label_val net_mode marker
  running="$(launch_docker inspect -f '{{.State.Running}}' "$container" 2>/dev/null || true)"
  if [ "$running" != "true" ]; then
    launch_die "FIXTURE_NOT_RUNNING: disposable fixture container '${container}' is not running."
  fi

  label_val="$(launch_docker inspect -f '{{index .Config.Labels "deeper.launch.disposable"}}' "$container" 2>/dev/null || true)"
  if [ "$label_val" != "true" ]; then
    launch_die "MISSING_DISPOSABLE_LABEL: container '${container}' is not labeled ${LAUNCH_FIXTURE_LABEL}."
  fi

  net_mode="$(launch_docker inspect -f '{{.HostConfig.NetworkMode}}' "$container" 2>/dev/null || true)"
  if [ "$net_mode" != "none" ]; then
    launch_die "UNSAFE_NETWORK_MODE: container '${container}' must run with --network none (found '${net_mode}')."
  fi

  marker="$(launch_pg_query "$container" \
    "SELECT marker FROM ${LAUNCH_FIXTURE_MARKER_TABLE} LIMIT 1;" 2>/dev/null || true)"
  if [ "$marker" != "$LAUNCH_FIXTURE_MARKER_TOKEN" ]; then
    launch_die "MISSING_DISPOSABLE_MARKER: database inside '${container}' does not contain the required disposable fixture marker."
  fi
}

# Portable atomic lock directory (works on macOS Bash 3.2 and Linux without flock).
launch_acquire_lock() {
  local lock_dir="$1"
  if mkdir "$lock_dir" 2>/dev/null; then
    printf '%s\n' "$$" > "${lock_dir}/pid"
    return 0
  fi
  local holder="unknown"
  if [ -f "${lock_dir}/pid" ]; then
    holder="$(cat "${lock_dir}/pid" 2>/dev/null || printf 'unknown')"
  fi
  launch_die "CONCURRENT_EXECUTION_BLOCKED: lock '${lock_dir}' is already held by pid ${holder}."
}

launch_release_lock() {
  local lock_dir="$1"
  if [ -n "$lock_dir" ] && [ -d "$lock_dir" ]; then
    rm -rf "$lock_dir"
  fi
}

# Verify that a path is outside the git repository working tree so temporary
# backups and rehearsal outputs can never accidentally be committed.
launch_assert_outside_repo() {
  local target_dir="$1"
  local repo_root abs_target
  repo_root="$(cd "$(launch_repo_root)" && pwd -P)"
  if [ -d "$target_dir" ]; then
    abs_target="$(cd "$target_dir" && pwd -P)"
  else
    local parent
    parent="$(dirname "$target_dir")"
    mkdir -p "$parent"
    abs_target="$(cd "$parent" && pwd -P)/$(basename "$target_dir")"
  fi
  case "$abs_target" in
    "$repo_root"|"$repo_root"/*)
      launch_die "UNSAFE_OUTPUT_PATH: backup/output directory must be outside the repository working tree."
      ;;
  esac
}
