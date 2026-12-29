#!/usr/bin/env bash
# Shared safety guards and portable helpers for DEEPER Phase 6A.0 local launch
# rehearsal tooling. Strictly local, disposable PostgreSQL fixtures only.
# Compatible with macOS Bash 3.2+ and Linux Bash.

set -euo pipefail

LAUNCH_DOCKER_BIN="${LAUNCH_DOCKER_BIN:-docker}"
LAUNCH_PG_IMAGE="${LAUNCH_PG_IMAGE:-postgres:16-alpine}"
LAUNCH_PG_USER="${LAUNCH_PG_USER:-postgres}"
LAUNCH_PG_DB="${LAUNCH_PG_DB:-deeper_launch_rehearsal}"
LAUNCH_FIXTURE_PREFIX="deeper-launch-fixture-"
LAUNCH_FIXTURE_LABEL="deeper.launch.disposable=true"
LAUNCH_FIXTURE_MARKER_TABLE="public._deeper_disposable_launch_fixture"
LAUNCH_FIXTURE_MARKER_TOKEN="DEEPER_DISPOSABLE_LAUNCH_FIXTURE_V1"
LAUNCH_CANONICAL_LOCK_ROOT="$(cd /tmp && pwd -P)/deeper-launch-canonical-locks"
LAUNCH_VERIFIED_DOCKER_HOST=""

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

launch_generate_uuid() {
  if command -v uuidgen >/dev/null 2>&1; then
    uuidgen | tr '[:upper:]' '[:lower:]'
  elif [ -r /proc/sys/kernel/random/uuid ]; then
    cat /proc/sys/kernel/random/uuid
  elif command -v node >/dev/null 2>&1; then
    node -e "console.log(require('crypto').randomUUID())"
  else
    printf 'run-%s-%s-%s\n' "$(date -u +%Y%m%d%H%M%S)" "$$" "${RANDOM:-0}"
  fi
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

launch_sha256_stdin() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 | awk '{print $1}'
  else
    launch_die "Neither sha256sum nor shasum is available."
  fi
}

launch_file_bytes() {
  local target="$1"
  wc -c < "$target" | tr -d '[:space:]'
}

# Compute deterministic SHA-256 fingerprint over all repository SQL migrations.
launch_schema_fingerprint() {
  local repo_root mig_dir
  repo_root="$(launch_repo_root)"
  mig_dir="${repo_root}/sql/migrations"
  [ -d "$mig_dir" ] || launch_die "Missing migrations directory: ${mig_dir}"
  {
    while IFS= read -r mig; do
      [ -n "$mig" ] || continue
      printf '%s %s\n' "$(basename "$mig")" "$(launch_sha256_file "$mig")"
    done <<EOF
$(find "$mig_dir" -maxdepth 1 -type f -name '*.sql' | sort)
EOF
  } | launch_sha256_stdin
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

# Validate a Docker endpoint string strictly as a local Unix-domain socket
# without contacting any daemon.
launch_validate_local_unix_endpoint() {
  local source_label="$1"
  local endpoint="$2"
  local sock_path

  if [ -z "$endpoint" ]; then
    launch_die "AMBIGUOUS_DOCKER_ENDPOINT: ${source_label} is empty."
  fi

  case "$endpoint" in
    ssh://*|SSH://*)
      launch_die "REMOTE_DOCKER_ENDPOINT: ${source_label} uses disallowed SSH transport."
      ;;
    tcp://*|TCP://*)
      launch_die "REMOTE_DOCKER_ENDPOINT: ${source_label} uses disallowed TCP transport."
      ;;
    http://*|HTTP://*|https://*|HTTPS://*)
      launch_die "REMOTE_DOCKER_ENDPOINT: ${source_label} uses disallowed HTTP/HTTPS transport."
      ;;
    unix:///*)
      sock_path="${endpoint#unix://}"
      ;;
    *)
      launch_die "REMOTE_DOCKER_ENDPOINT: ${source_label} must be a local unix:/// socket path."
      ;;
  esac

  case "$sock_path" in
    *..*|*" "*)
      launch_die "INVALID_DOCKER_ENDPOINT: ${source_label} contains unsafe socket path characters."
      ;;
  esac

  launch_reject_production_string "$source_label" "$sock_path"

  if [ ! -S "$sock_path" ]; then
    launch_die "MISSING_LOCAL_DOCKER_SOCKET: ${source_label} socket '${sock_path}' does not exist locally."
  fi

  LAUNCH_VERIFIED_DOCKER_HOST="unix://${sock_path}"
}

# Inspect active Docker CLI context metadata purely locally (no daemon contact)
# using Docker's local config/context files or `docker context inspect`.
launch_resolve_context_endpoint_local() {
  local ctx_name="$1"
  local docker_cfg_dir="${DOCKER_CONFIG:-${HOME}/.docker}"
  local endpoint=""

  if [ -z "$ctx_name" ] && [ -f "${docker_cfg_dir}/config.json" ] && command -v node >/dev/null 2>&1; then
    ctx_name="$(node -e "
      const fs = require('fs');
      try {
        const cfg = JSON.parse(fs.readFileSync(process.argv[1], 'utf8'));
        if (typeof cfg.currentContext === 'string') process.stdout.write(cfg.currentContext);
      } catch {}
    " "${docker_cfg_dir}/config.json" 2>/dev/null || true)"
  fi

  if [ -z "$ctx_name" ]; then
    ctx_name="default"
  fi

  # Check local context metadata directory first (zero CLI or daemon calls).
  if [ "$ctx_name" != "default" ] && [ -d "${docker_cfg_dir}/contexts/meta" ] && command -v node >/dev/null 2>&1; then
    endpoint="$(node -e "
      const fs = require('fs');
      const path = require('path');
      const metaRoot = process.argv[1];
      const target = process.argv[2];
      for (const entry of fs.readdirSync(metaRoot)) {
        const p = path.join(metaRoot, entry, 'meta.json');
        if (!fs.existsSync(p)) continue;
        try {
          const m = JSON.parse(fs.readFileSync(p, 'utf8'));
          if (m && m.Name === target) {
            const h = m.Endpoints && m.Endpoints.docker && m.Endpoints.docker.Host;
            if (typeof h === 'string') process.stdout.write(h);
            process.exit(0);
          }
        } catch {}
      }
    " "${docker_cfg_dir}/contexts/meta" "$ctx_name" 2>/dev/null || true)"
  fi

  # Fallback to `docker context inspect` (local metadata read) for non-default contexts
  # if not found in meta.json (e.g. mocked CLI or macOS desktop-linux context).
  if [ -z "$endpoint" ] && [ "$ctx_name" != "default" ]; then
    endpoint="$("$LAUNCH_DOCKER_BIN" context inspect --format '{{.Endpoints.docker.Host}}' "$ctx_name" 2>/dev/null || true)"
    if [ -z "$endpoint" ]; then
      launch_die "REMOTE_OR_UNKNOWN_DOCKER_CONTEXT: unable to verify local endpoint for Docker context '${ctx_name}'."
    fi
  fi

  if [ -n "$endpoint" ]; then
    launch_validate_local_unix_endpoint "DOCKER_CONTEXT(${ctx_name})" "$endpoint"
    return 0
  fi

  # Default context with no explicit host: probe known local Unix sockets only.
  local sock
  for sock in \
    /var/run/docker.sock \
    "${HOME}/.docker/run/docker.sock" \
    /run/docker.sock \
    "${HOME}/.colima/default/docker.sock"; do
    if [ -S "$sock" ]; then
      LAUNCH_VERIFIED_DOCKER_HOST="unix://${sock}"
      return 0
    fi
  done

  launch_die "MISSING_LOCAL_DOCKER_SOCKET: no verified local Unix-domain Docker socket found."
}

# Resolve and pin a verified local Unix-domain Docker socket before ANY Docker
# daemon operation. Rejects remote endpoints and ambiguous configurations.
launch_resolve_local_docker_host() {
  if [ -n "$LAUNCH_VERIFIED_DOCKER_HOST" ]; then
    return 0
  fi

  local has_launch_host=0 has_docker_host=0 has_context=0
  [ "${LAUNCH_DOCKER_HOST+x}" = "x" ] && [ -n "${LAUNCH_DOCKER_HOST}" ] && has_launch_host=1
  [ "${DOCKER_HOST+x}" = "x" ] && [ -n "${DOCKER_HOST}" ] && has_docker_host=1
  [ "${DOCKER_CONTEXT+x}" = "x" ] && [ -n "${DOCKER_CONTEXT}" ] && has_context=1

  # Reject conflicting/ambiguous endpoint configurations.
  if [ "$has_launch_host" -eq 1 ] && [ "$has_docker_host" -eq 1 ] && [ "$LAUNCH_DOCKER_HOST" != "$DOCKER_HOST" ]; then
    launch_die "AMBIGUOUS_DOCKER_ENDPOINT: LAUNCH_DOCKER_HOST and DOCKER_HOST are both set to different values."
  fi
  if [ "$has_context" -eq 1 ] && { [ "$has_launch_host" -eq 1 ] || [ "$has_docker_host" -eq 1 ]; }; then
    launch_die "AMBIGUOUS_DOCKER_ENDPOINT: DOCKER_CONTEXT cannot be combined with DOCKER_HOST or LAUNCH_DOCKER_HOST."
  fi

  if [ "$has_launch_host" -eq 1 ]; then
    launch_validate_local_unix_endpoint "LAUNCH_DOCKER_HOST" "$LAUNCH_DOCKER_HOST"
    return 0
  fi

  if [ "$has_docker_host" -eq 1 ]; then
    launch_validate_local_unix_endpoint "DOCKER_HOST" "$DOCKER_HOST"
    return 0
  fi

  launch_resolve_context_endpoint_local "${DOCKER_CONTEXT:-}"
}

launch_docker() {
  launch_resolve_local_docker_host
  env -u DOCKER_CONTEXT DOCKER_HOST="$LAUNCH_VERIFIED_DOCKER_HOST" \
    "$LAUNCH_DOCKER_BIN" --host="$LAUNCH_VERIFIED_DOCKER_HOST" "$@"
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

  # Validate local Docker endpoint early before any Docker or DB call.
  launch_resolve_local_docker_host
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
  if printf '%s' "$name" | grep -q '[^a-zA-Z0-9_.-]'; then
    launch_die "INVALID_FIXTURE_NAME: container name contains invalid characters."
  fi
}

launch_pg_query() {
  local container="$1"
  local sql="$2"
  launch_docker exec -i "$container" \
    psql -U "$LAUNCH_PG_USER" -d "$LAUNCH_PG_DB" -v ON_ERROR_STOP=1 -X -q -t -A -c "$sql"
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

# Return immutable Docker container ID for a validated fixture name.
launch_get_container_id() {
  local container="$1"
  launch_docker inspect -f '{{.Id}}' "$container" 2>/dev/null || true
}

# Strict positive proof that the target container is a local, network-isolated,
# disposable launch rehearsal fixture. Fails closed on any ambiguity.
launch_assert_disposable_fixture() {
  local container="$1"
  launch_assert_safe_environment
  launch_assert_fixture_name "$container"

  local running label_val net_mode marker cid label_fid db_fid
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

  cid="$(launch_get_container_id "$container")"
  label_fid="$(launch_docker inspect -f '{{index .Config.Labels "deeper.launch.fixture_id"}}' "$container" 2>/dev/null || true)"
  if [ -z "$cid" ] || [ -z "$label_fid" ]; then
    launch_die "MISSING_FIXTURE_IDENTITY: container '${container}' lacks immutable fixture_id label."
  fi

  marker="$(launch_pg_query "$container" \
    "SELECT marker || '|' || fixture_id FROM ${LAUNCH_FIXTURE_MARKER_TABLE} LIMIT 1;" 2>/dev/null || true)"
  db_fid="${marker#*|}"
  marker="${marker%%|*}"
  if [ "$marker" != "$LAUNCH_FIXTURE_MARKER_TOKEN" ] || [ -z "$db_fid" ]; then
    launch_die "MISSING_DISPOSABLE_MARKER: database inside '${container}' does not contain the required disposable fixture marker."
  fi
}

# Canonical PostgreSQL SQL expression computing a deterministic SHA-256 hex
# digest over all DEEPER tables (world_state, players, contributions,
# dig_zero_receipts). Built-in core sha256(bytea) requires no extensions and
# produces the exact same digest in backup, restore, early drift check, and
# inside the final ACCESS EXCLUSIVE locked reset transaction.
launch_canonical_digest_sql() {
  cat <<'EOF'
encode(
  sha256(
    convert_to(
      COALESCE(
        (SELECT string_agg(
           'W|' || id || '|' || total_depth_meters::text,
           E'\n' ORDER BY id
         ) FROM public.world_state),
        ''
      ) || E'\n--P--\n' ||
      COALESCE(
        (SELECT string_agg(
           'P|' || player_uid || '|' || public_player_id::text || '|' || display_name || '|' ||
           COALESCE(country_code, '') || '|' || total_meters::text || '|' ||
           lifetime_raw_power::text || '|' || round(manual_credit::numeric, 6)::text || '|' ||
           round(drone_credit::numeric, 6)::text || '|' || COALESCE(credit_at::text, ''),
           E'\n' ORDER BY player_uid
         ) FROM public.players),
        ''
      ) || E'\n--C--\n' ||
      COALESCE(
        (SELECT string_agg(
           'C|' || submission_id || '|' || player_uid || '|' || delta_meters::text || '|' ||
           COALESCE(requested_delta_meters::text, '') || '|' ||
           COALESCE(requested_raw_power::text, '') || '|' ||
           COALESCE(accepted_raw_power::text, '') || '|' ||
           rejected_raw_power::text || '|' || event_id::text,
           E'\n' ORDER BY submission_id
         ) FROM public.contributions),
        ''
      ) || E'\n--Z--\n' ||
      COALESCE(
        (SELECT string_agg(
           'Z|' || submission_id || '|' || player_uid || '|' ||
           requested_raw_power::text || '|' || rejected_raw_power::text,
           E'\n' ORDER BY submission_id
         ) FROM public.dig_zero_receipts),
        ''
      ),
      'UTF8'
    )
  ),
  'hex'
)
EOF
}

# Compute deterministic row-level SHA-256 digest over all DEEPER tables inside
# a single repeatable-read read-only transaction.
launch_compute_data_digest() {
  local container="$1"
  local expr
  expr="$(launch_canonical_digest_sql)"
  launch_pg_query "$container" "
    BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
    SELECT ${expr};
    COMMIT;
  "
}

# Resolve a backup directory to a single immutable backup generation directory.
# If <dir>/current exists (published atomically by backup.sh), resolve it to its
# physical immutable snapshot directory so readers never observe mixed generations.
launch_resolve_backup_dir() {
  local raw_dir="$1"
  if [ -L "${raw_dir}/current" ] || [ -d "${raw_dir}/current" ]; then
    (cd -P "${raw_dir}/current" 2>/dev/null && pwd -P) || launch_die "CORRUPT_BACKUP_POINTER: unable to resolve '${raw_dir}/current'."
    return 0
  fi
  printf '%s' "$raw_dir"
}

# Shared canonical per-fixture lock keyed strictly by immutable container ID
# under a fixed system-wide canonical root. Ignores LAUNCH_LOCK_ROOT and TMPDIR
# so independent processes always contend on the exact same lock.
LAUNCH_OWNED_LOCK_DIR=""
LAUNCH_OWNED_LOCK_TOKEN=""

launch_fixture_lock_dir() {
  local cid="$1"
  mkdir -p "$LAUNCH_CANONICAL_LOCK_ROOT"
  printf '%s/%s.lock' "$LAUNCH_CANONICAL_LOCK_ROOT" "$cid"
}

launch_acquire_fixture_lock() {
  local cid="$1"
  local op_name="$2"
  local lock_dir token existing_token holder_pid holder_op

  [ -n "$cid" ] || launch_die "LOCK_ERROR: immutable container ID required for fixture lock."
  lock_dir="$(launch_fixture_lock_dir "$cid")"

  # Allow safe re-entrant nested calls within the same owning operation.
  if [ -n "${LAUNCH_HELD_LOCK_CONTAINER_ID:-}" ] \
    && [ "$LAUNCH_HELD_LOCK_CONTAINER_ID" = "$cid" ] \
    && [ -n "${LAUNCH_HELD_LOCK_TOKEN:-}" ] \
    && [ -f "${lock_dir}/owner_token" ]; then
    existing_token="$(cat "${lock_dir}/owner_token" 2>/dev/null || true)"
    if [ "$existing_token" = "$LAUNCH_HELD_LOCK_TOKEN" ]; then
      return 0
    fi
  fi

  if mkdir "$lock_dir" 2>/dev/null; then
    token="$$-$(launch_generate_uuid)"
    printf '%s\n' "$token" > "${lock_dir}/owner_token"
    printf '%s\n' "$$" > "${lock_dir}/pid"
    printf '%s\n' "$op_name" > "${lock_dir}/op"
    LAUNCH_OWNED_LOCK_DIR="$lock_dir"
    LAUNCH_OWNED_LOCK_TOKEN="$token"
    export LAUNCH_HELD_LOCK_CONTAINER_ID="$cid"
    export LAUNCH_HELD_LOCK_TOKEN="$token"
    return 0
  fi

  holder_pid="$(cat "${lock_dir}/pid" 2>/dev/null || printf 'unknown')"
  holder_op="$(cat "${lock_dir}/op" 2>/dev/null || printf 'unknown')"
  launch_die "CONCURRENT_EXECUTION_BLOCKED: fixture '${cid}' is already locked by operation '${holder_op}' (pid ${holder_pid})."
}

launch_release_fixture_lock() {
  if [ -z "$LAUNCH_OWNED_LOCK_DIR" ] || [ -z "$LAUNCH_OWNED_LOCK_TOKEN" ]; then
    return 0
  fi
  if [ -d "$LAUNCH_OWNED_LOCK_DIR" ] && [ -f "${LAUNCH_OWNED_LOCK_DIR}/owner_token" ]; then
    local current_token
    current_token="$(cat "${LAUNCH_OWNED_LOCK_DIR}/owner_token" 2>/dev/null || true)"
    if [ "$current_token" = "$LAUNCH_OWNED_LOCK_TOKEN" ]; then
      rm -rf "$LAUNCH_OWNED_LOCK_DIR"
    fi
  fi
  LAUNCH_OWNED_LOCK_DIR=""
  LAUNCH_OWNED_LOCK_TOKEN=""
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
