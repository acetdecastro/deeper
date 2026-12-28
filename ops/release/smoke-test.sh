#!/usr/bin/env bash
# DEEPER — Read-Only Production Smoke Test (macOS & Linux portable)
# Strictly GET/HEAD only. Never mutates state or prints credentials/private payloads.
set -euo pipefail

if [[ $# -lt 1 ]]; then
  echo "Usage: ops/release/smoke-test.sh <base-url>" >&2
  echo "Example: ops/release/smoke-test.sh https://deeper.cloud.run" >&2
  exit 2
fi

BASE_URL="${1%/}"
CONNECT_TIMEOUT=10
MAX_TIME=20
FAILURES=0

pass() { printf '[PASS] %s\n' "$1"; }
fail() { printf '[FAIL] %s\n' "$1" >&2; FAILURES=$((FAILURES + 1)); }

TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/deeper-smoke.XXXXXX")"
trap 'rm -rf "$TMP_DIR"' EXIT INT TERM

# Recursive JSON key privacy check (inspects object keys only, avoiding string-value false positives)
check_json_privacy() {
  local json_file="$1"
  local label="$2"
  local leaked_keys
  leaked_keys="$(jq -r '
    [.. | objects | keys_unsorted[]]
    | unique
    | map(select(test("^(player_uid|playerUid|firebase_uid|firebaseUid|uid|submission_id|submissionId|idToken|id_token|accessToken|access_token|refreshToken|refresh_token|password|secret)$"; "i")))
    | join(",")
  ' "$json_file" 2>/dev/null || echo "PARSE_ERROR")"

  if [[ "$leaked_keys" == "PARSE_ERROR" ]]; then
    fail "$label privacy check failed (invalid JSON)"
  elif [[ -n "$leaked_keys" ]]; then
    fail "$label leaked private JSON key(s): $leaked_keys"
  else
    pass "$label recursive JSON key privacy check passed"
  fi
}

layer_for_depth() {
  local depth="$1"
  if [[ "$depth" -lt 35000 ]]; then
    printf 'Crust (1x)'
  elif [[ "$depth" -lt 2900000 ]]; then
    printf 'Mantle (10x)'
  else
    printf 'Core (100x)'
  fi
}

echo "=== DEEPER Read-Only Smoke Test ($BASE_URL) ==="

# 1. Application shell (GET /)
SHELL_HDR="$TMP_DIR/shell.hdr"
SHELL_BODY="$TMP_DIR/shell.html"
SHELL_CODE="$(curl -sS --connect-timeout "$CONNECT_TIMEOUT" --max-time "$MAX_TIME" \
  -D "$SHELL_HDR" -o "$SHELL_BODY" -w '%{http_code}' "$BASE_URL/" 2>/dev/null || echo "000")"
if [[ "$SHELL_CODE" == "200" ]] && grep -qi 'content-type:.*text/html' "$SHELL_HDR" && grep -qi 'DEEPER' "$SHELL_BODY"; then
  pass "GET / returned 200 text/html with DEEPER shell"
else
  fail "GET / failed (HTTP $SHELL_CODE or unexpected content)"
fi

# 2. Static JS & CSS assets referenced in index.html
JS_ASSET="$(grep -oE '/assets/[^"]+\.js' "$SHELL_BODY" | head -n 1 || true)"
CSS_ASSET="$(grep -oE '/assets/[^"]+\.css' "$SHELL_BODY" | head -n 1 || true)"

if [[ -n "$JS_ASSET" ]]; then
  JS_HDR="$TMP_DIR/js.hdr"
  JS_CODE="$(curl -sS -I --connect-timeout "$CONNECT_TIMEOUT" --max-time "$MAX_TIME" \
    -D "$JS_HDR" -o /dev/null -w '%{http_code}' "$BASE_URL$JS_ASSET" 2>/dev/null || echo "000")"
  if [[ "$JS_CODE" == "200" ]] && grep -qiE 'content-type:.*(javascript|ecmascript)' "$JS_HDR"; then
    pass "Static JS asset $JS_ASSET returned 200 with JavaScript MIME type"
  else
    fail "Static JS asset $JS_ASSET failed (HTTP $JS_CODE)"
  fi
else
  fail "Could not locate JS bundle reference in GET / HTML"
fi

if [[ -n "$CSS_ASSET" ]]; then
  CSS_HDR="$TMP_DIR/css.hdr"
  CSS_CODE="$(curl -sS -I --connect-timeout "$CONNECT_TIMEOUT" --max-time "$MAX_TIME" \
    -D "$CSS_HDR" -o /dev/null -w '%{http_code}' "$BASE_URL$CSS_ASSET" 2>/dev/null || echo "000")"
  if [[ "$CSS_CODE" == "200" ]] && grep -qi 'content-type:.*text/css' "$CSS_HDR"; then
    pass "Static CSS asset $CSS_ASSET returned 200 with text/css MIME type"
  else
    fail "Static CSS asset $CSS_ASSET failed (HTTP $CSS_CODE)"
  fi
else
  fail "Could not locate CSS bundle reference in GET / HTML"
fi

# 3. Required game rendering PNG assets (HEAD)
REQUIRED_PNGS=(
  "/assets/deeper/environments/crust/excavation.png"
  "/assets/deeper/characters/pilot/deeper-pilot-idle.png"
)
for png in "${REQUIRED_PNGS[@]}"; do
  PNG_HDR="$TMP_DIR/png.hdr"
  PNG_CODE="$(curl -sS -I --connect-timeout "$CONNECT_TIMEOUT" --max-time "$MAX_TIME" \
    -D "$PNG_HDR" -o /dev/null -w '%{http_code}' "$BASE_URL$png" 2>/dev/null || echo "000")"
  if [[ "$PNG_CODE" == "200" ]] && grep -qi 'content-type:.*image/png' "$PNG_HDR"; then
    pass "Rendering asset $png returned 200 image/png"
  else
    fail "Rendering asset $png failed (HTTP $PNG_CODE)"
  fi
done

# 4. Health endpoint (GET /api/health)
HEALTH_BODY="$TMP_DIR/health.json"
HEALTH_CODE="$(curl -sS --connect-timeout "$CONNECT_TIMEOUT" --max-time "$MAX_TIME" \
  -o "$HEALTH_BODY" -w '%{http_code}' "$BASE_URL/api/health" 2>/dev/null || echo "000")"
if [[ "$HEALTH_CODE" == "200" ]] && jq -e '.ok == true' "$HEALTH_BODY" >/dev/null 2>&1; then
  pass "GET /api/health returned 200 {ok: true}"
else
  fail "GET /api/health failed (HTTP $HEALTH_CODE)"
fi

# 5. World endpoint (GET /api/world) + geological layer reporting
WORLD_BODY="$TMP_DIR/world.json"
WORLD_CODE="$(curl -sS --connect-timeout "$CONNECT_TIMEOUT" --max-time "$MAX_TIME" \
  -o "$WORLD_BODY" -w '%{http_code}' "$BASE_URL/api/world" 2>/dev/null || echo "000")"
if [[ "$WORLD_CODE" == "200" ]] && jq -e '.id == "earth" and (.total_depth_meters | type == "number") and .total_depth_meters >= 0' "$WORLD_BODY" >/dev/null 2>&1; then
  DEPTH="$(jq -r '.total_depth_meters | floor' "$WORLD_BODY")"
  LAYER="$(layer_for_depth "$DEPTH")"
  pass "GET /api/world returned 200 (id=earth, total_depth_meters=$DEPTH, layer=$LAYER)"
else
  fail "GET /api/world failed or invalid JSON schema (HTTP $WORLD_CODE)"
fi

# 6. Community endpoint (GET /api/community) + recursive privacy check
COMM_BODY="$TMP_DIR/community.json"
COMM_CODE="$(curl -sS --connect-timeout "$CONNECT_TIMEOUT" --max-time "$MAX_TIME" \
  -o "$COMM_BODY" -w '%{http_code}' "$BASE_URL/api/community" 2>/dev/null || echo "000")"
if [[ "$COMM_CODE" == "200" ]] && jq -e '(.leaderboard | type == "array") and (.recentActivity | type == "array") and (.totalUniqueDiggers | type == "number")' "$COMM_BODY" >/dev/null 2>&1; then
  DIGGERS="$(jq -r '.totalUniqueDiggers' "$COMM_BODY")"
  pass "GET /api/community returned 200 (totalUniqueDiggers=$DIGGERS)"
  check_json_privacy "$COMM_BODY" "GET /api/community"
else
  fail "GET /api/community failed or invalid JSON schema (HTTP $COMM_CODE)"
fi

# 7. Lightweight activity endpoint (GET /api/community?view=activity) + recursive privacy check
ACT_BODY="$TMP_DIR/activity.json"
ACT_CODE="$(curl -sS --connect-timeout "$CONNECT_TIMEOUT" --max-time "$MAX_TIME" \
  -o "$ACT_BODY" -w '%{http_code}' "$BASE_URL/api/community?view=activity" 2>/dev/null || echo "000")"
if [[ "$ACT_CODE" == "200" ]] && jq -e '(.recentActivity | type == "array") and (has("leaderboard") | not)' "$ACT_BODY" >/dev/null 2>&1; then
  pass "GET /api/community?view=activity returned 200 lightweight payload"
  check_json_privacy "$ACT_BODY" "GET /api/community?view=activity"
else
  fail "GET /api/community?view=activity failed or invalid JSON schema (HTTP $ACT_CODE)"
fi

if [[ "$FAILURES" -gt 0 ]]; then
  echo "SMOKE TEST FAILED ($FAILURES issue(s))." >&2
  exit 1
fi

echo "SMOKE TEST PASSED."
exit 0
