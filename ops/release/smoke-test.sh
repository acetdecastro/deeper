#!/usr/bin/env bash
# DEEPER — Read-Only Production Smoke Test
# Strictly GET/HEAD only. Never mutates state or prints credentials.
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

echo "=== DEEPER Read-Only Smoke Test ($BASE_URL) ==="

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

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

# 3. Health endpoint (GET /api/health)
HEALTH_BODY="$TMP_DIR/health.json"
HEALTH_CODE="$(curl -sS --connect-timeout "$CONNECT_TIMEOUT" --max-time "$MAX_TIME" \
  -o "$HEALTH_BODY" -w '%{http_code}' "$BASE_URL/api/health" 2>/dev/null || echo "000")"
if [[ "$HEALTH_CODE" == "200" ]] && jq -e '.ok == true' "$HEALTH_BODY" >/dev/null 2>&1; then
  pass "GET /api/health returned 200 {ok: true}"
else
  fail "GET /api/health failed (HTTP $HEALTH_CODE)"
fi

# 4. World endpoint (GET /api/world)
WORLD_BODY="$TMP_DIR/world.json"
WORLD_CODE="$(curl -sS --connect-timeout "$CONNECT_TIMEOUT" --max-time "$MAX_TIME" \
  -o "$WORLD_BODY" -w '%{http_code}' "$BASE_URL/api/world" 2>/dev/null || echo "000")"
if [[ "$WORLD_CODE" == "200" ]] && jq -e '.id == "earth" and (.total_depth_meters | type == "number") and .total_depth_meters >= 0' "$WORLD_BODY" >/dev/null 2>&1; then
  DEPTH="$(jq -r '.total_depth_meters' "$WORLD_BODY")"
  pass "GET /api/world returned 200 (id=earth, total_depth_meters=$DEPTH)"
else
  fail "GET /api/world failed or invalid JSON schema (HTTP $WORLD_CODE)"
fi

# 5. Community endpoint (GET /api/community) + privacy check
COMM_BODY="$TMP_DIR/community.json"
COMM_CODE="$(curl -sS --connect-timeout "$CONNECT_TIMEOUT" --max-time "$MAX_TIME" \
  -o "$COMM_BODY" -w '%{http_code}' "$BASE_URL/api/community" 2>/dev/null || echo "000")"
if [[ "$COMM_CODE" == "200" ]] && jq -e '(.leaderboard | type == "array") and (.recentActivity | type == "array") and (.totalUniqueDiggers | type == "number")' "$COMM_BODY" >/dev/null 2>&1; then
  if grep -qE 'player_uid|submissionId' "$COMM_BODY"; then
    fail "GET /api/community leaked private identifier fields"
  else
    DIGGERS="$(jq -r '.totalUniqueDiggers' "$COMM_BODY")"
    pass "GET /api/community returned 200 (totalUniqueDiggers=$DIGGERS, privacy clean)"
  fi
else
  fail "GET /api/community failed or invalid JSON schema (HTTP $COMM_CODE)"
fi

# 6. Lightweight activity endpoint (GET /api/community?view=activity)
ACT_BODY="$TMP_DIR/activity.json"
ACT_CODE="$(curl -sS --connect-timeout "$CONNECT_TIMEOUT" --max-time "$MAX_TIME" \
  -o "$ACT_BODY" -w '%{http_code}' "$BASE_URL/api/community?view=activity" 2>/dev/null || echo "000")"
if [[ "$ACT_CODE" == "200" ]] && jq -e '(.recentActivity | type == "array") and (has("leaderboard") | not)' "$ACT_BODY" >/dev/null 2>&1; then
  pass "GET /api/community?view=activity returned 200 lightweight payload"
else
  fail "GET /api/community?view=activity failed (HTTP $ACT_CODE)"
fi

if [[ "$FAILURES" -gt 0 ]]; then
  echo "SMOKE TEST FAILED ($FAILURES issue(s))." >&2
  exit 1
fi

echo "SMOKE TEST PASSED."
exit 0
