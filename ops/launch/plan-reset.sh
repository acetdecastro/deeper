#!/usr/bin/env bash
# Read-only pre-reset inventory and dry-run plan generator for DEEPER Phase 6A.0.
# Inspects a disposable local PostgreSQL fixture and prints exact before-state
# metrics and policy actions without mutating any data.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=ops/launch/lib.sh
. "${SCRIPT_DIR}/lib.sh"

CONTAINER_NAME=""
POLICY="option-b"

while [ "$#" -gt 0 ]; do
  case "$1" in
    --container)
      shift
      [ "$#" -gt 0 ] || launch_die "Missing value for --container"
      CONTAINER_NAME="$1"
      ;;
    --policy)
      shift
      [ "$#" -gt 0 ] || launch_die "Missing value for --policy"
      POLICY="$1"
      ;;
    --help|-h)
      printf 'Usage: %s --container <fixture-name> [--policy option-a|option-b|option-c]\n' "$0"
      exit 0
      ;;
    *)
      launch_die "Unknown argument: $1"
      ;;
  esac
  shift
done

case "$POLICY" in
  option-a|option-b|option-c)
    ;;
  *)
    launch_die "INVALID_POLICY: expected option-a, option-b, or option-c (got '${POLICY}')."
    ;;
esac

launch_assert_disposable_fixture "$CONTAINER_NAME"

# Validate expected core schema tables exist before reading counts.
for tbl in world_state players contributions dig_zero_receipts; do
  exists="$(launch_pg_query "$CONTAINER_NAME" \
    "SELECT CASE WHEN to_regclass('public.${tbl}') IS NOT NULL THEN 'yes' ELSE 'no' END;")"
  if [ "$exists" != "yes" ]; then
    launch_die "UNEXPECTED_SCHEMA: required table public.${tbl} is missing."
  fi
done

WORLD_DEPTH="$(launch_pg_query "$CONTAINER_NAME" "SELECT total_depth_meters FROM public.world_state WHERE id = 'earth';")"
[ -n "$WORLD_DEPTH" ] || launch_die "UNEXPECTED_SCHEMA: world_state row id='earth' is missing."

PLAYERS_COUNT="$(launch_pg_query "$CONTAINER_NAME" "SELECT COUNT(*) FROM public.players;")"
CONTRIB_COUNT="$(launch_pg_query "$CONTAINER_NAME" "SELECT COUNT(*) FROM public.contributions;")"
ZERO_COUNT="$(launch_pg_query "$CONTAINER_NAME" "SELECT COUNT(*) FROM public.dig_zero_receipts;")"
CONTRIB_SUM="$(launch_pg_query "$CONTAINER_NAME" "SELECT COALESCE(SUM(delta_meters), 0) FROM public.contributions;")"
PLAYERS_SUM="$(launch_pg_query "$CONTAINER_NAME" "SELECT COALESCE(SUM(total_meters), 0) FROM public.players;")"
MISMATCH_COUNT="$(launch_pg_query "$CONTAINER_NAME" \
  "SELECT CASE WHEN sum_contributions = sum_players THEN 0 ELSE 1 END FROM public.verify_player_totals_integrity();")"
ORPHAN_CONTRIB="$(launch_pg_query "$CONTAINER_NAME" \
  "SELECT COUNT(*) FROM public.contributions c LEFT JOIN public.players p ON p.player_uid = c.player_uid WHERE p.player_uid IS NULL;")"

cat <<EOF
=== DEEPER Pre-Launch Reset Plan (DRY-RUN / READ-ONLY) ===
Target fixture        : ${CONTAINER_NAME}
Selected policy       : ${POLICY}
World depth (m)       : ${WORLD_DEPTH}
Players rows          : ${PLAYERS_COUNT} (sum total_meters: ${PLAYERS_SUM})
Contributions rows    : ${CONTRIB_COUNT} (sum delta_meters: ${CONTRIB_SUM})
Zero-meter receipts   : ${ZERO_COUNT}
Totals parity flag    : ${MISMATCH_COUNT} (0 = ok)
Orphan contributions  : ${ORPHAN_CONTRIB}
EOF

if [ "$MISMATCH_COUNT" != "0" ]; then
  launch_die "INTEGRITY_MISMATCH: verify_player_totals_integrity() reported sum_contributions (${CONTRIB_SUM}) <> sum_players (${PLAYERS_SUM})."
fi

if [ "$ORPHAN_CONTRIB" != "0" ]; then
  launch_die "BROKEN_RELATIONSHIP: ${ORPHAN_CONTRIB} contribution row(s) have no matching public.players record."
fi

case "$POLICY" in
  option-a)
    cat <<'EOF'
Planned actions (Option A — World & Statistics Reset):
  - TRUNCATE public.contributions, public.dig_zero_receipts
  - Reset public.players.total_meters, lifetime_raw_power, manual_credit, drone_credit, credit_at
  - Preserve public.players identities (player_uid, public_player_id, display_name, country_code)
  - Reset public.world_state.total_depth_meters = 0 WHERE id = 'earth'
  - WARNING: Option A alone does not clear retained browser-local equipment/ore.
EOF
    ;;
  option-b)
    cat <<'EOF'
Planned actions (Option B — Fresh Public Expedition with Retained Identities):
  - TRUNCATE public.contributions, public.dig_zero_receipts
  - Reset public.players.total_meters, lifetime_raw_power, manual_credit, drone_credit, credit_at
  - Preserve public.players identities (player_uid, public_player_id, display_name, country_code)
  - Reset public.world_state.total_depth_meters = 0 WHERE id = 'earth'
  - NOTE: Production Option B also requires a server-authoritative world_generation bump
    (see docs/launch/world-generation-proposal.md) so stale browsers reset local economy.
EOF
    ;;
  option-c)
    cat <<'EOF'
Planned actions (Option C — Full Development-Data Reset, Excluding Firebase Auth):
  - TRUNCATE public.contributions, public.dig_zero_receipts, public.players
  - Reset public.world_state.total_depth_meters = 0 WHERE id = 'earth'
  - Preserve Firebase Authentication accounts (never touched by DB tooling)
  - NOTE: Production Option C also requires a server-authoritative world_generation bump
    to prevent stale browsers from replaying pre-launch economies or unresolved submissions.
EOF
    ;;
esac

launch_log "PLAN READY (read-only; zero database rows modified)."
