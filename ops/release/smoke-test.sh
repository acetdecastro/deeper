#!/usr/bin/env bash
# DEEPER — Read-Only Production Smoke Test (macOS & Linux portable)
# Strictly GET/HEAD only. Never mutates state, follows arbitrary external
# asset URLs, or prints credentials/private payloads.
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

# 2. Validate EVERY same-origin JS, CSS, and modulepreload entrypoint referenced in GET / HTML
ENTRYPOINTS_FILE="$TMP_DIR/entrypoints.tsv"
if [[ -s "$SHELL_BODY" ]]; then
  node -e '
    const fs = require("node:fs");
    const html = fs.readFileSync(process.argv[1], "utf8");
    const seen = new Set();
    const out = [];

    function parseAttrs(tag) {
      const attrs = {};
      const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'\''([^'\'']*)'\''|([^\s"'\''=<>`]+))/g;
      let m;
      while ((m = re.exec(tag)) !== null) {
        attrs[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? "";
      }
      return attrs;
    }

    function addSameOrigin(kind, ref) {
      if (!ref) return;
      const trimmed = ref.trim();
      // Ignore arbitrary external URLs and non-HTTP schemes
      if (/^(https?:)?\/\//i.test(trimmed) || /^(data|blob|javascript):/i.test(trimmed)) return;
      const normalized = trimmed.startsWith("/") ? trimmed : "/" + trimmed.replace(/^\.\//, "");
      const key = kind + "\t" + normalized;
      if (!seen.has(key)) {
        seen.add(key);
        out.push(key);
      }
    }

    const scriptRe = /<script\b[^>]*>/gi;
    let m;
    while ((m = scriptRe.exec(html)) !== null) {
      const attrs = parseAttrs(m[0]);
      if (attrs.src) addSameOrigin("js", attrs.src);
    }

    const linkRe = /<link\b[^>]*>/gi;
    while ((m = linkRe.exec(html)) !== null) {
      const attrs = parseAttrs(m[0]);
      const rel = (attrs.rel || "").toLowerCase().split(/\s+/);
      if (attrs.href && rel.includes("stylesheet")) {
        addSameOrigin("css", attrs.href);
      } else if (attrs.href && rel.includes("modulepreload")) {
        addSameOrigin("modulepreload", attrs.href);
      }
    }

    if (out.length > 0) process.stdout.write(out.join("\n") + "\n");
  ' "$SHELL_BODY" > "$ENTRYPOINTS_FILE"
else
  : > "$ENTRYPOINTS_FILE"
fi

JS_COUNT=0
CSS_COUNT=0
ASSET_IDX=0
while IFS=$'\t' read -r kind asset_path; do
  [[ -z "$kind" ]] && continue
  ASSET_IDX=$((ASSET_IDX + 1))
  ASSET_HDR="$TMP_DIR/asset-${ASSET_IDX}.hdr"
  ASSET_CODE="$(curl -sS -I --connect-timeout "$CONNECT_TIMEOUT" --max-time "$MAX_TIME" \
    -D "$ASSET_HDR" -o /dev/null -w '%{http_code}' "${BASE_URL}${asset_path}" 2>/dev/null || echo "000")"

  case "$kind" in
    js|modulepreload)
      [[ "$kind" == "js" ]] && JS_COUNT=$((JS_COUNT + 1))
      if [[ "$ASSET_CODE" == "200" ]] && grep -qiE 'content-type:.*(javascript|ecmascript)' "$ASSET_HDR"; then
        pass "Static $kind asset $asset_path returned 200 with JavaScript MIME type"
      else
        fail "Static $kind asset $asset_path failed (HTTP $ASSET_CODE or invalid JavaScript MIME type)"
      fi
      ;;
    css)
      CSS_COUNT=$((CSS_COUNT + 1))
      if [[ "$ASSET_CODE" == "200" ]] && grep -qi 'content-type:.*text/css' "$ASSET_HDR"; then
        pass "Static CSS asset $asset_path returned 200 with text/css MIME type"
      else
        fail "Static CSS asset $asset_path failed (HTTP $ASSET_CODE or invalid CSS MIME type)"
      fi
      ;;
  esac
done < "$ENTRYPOINTS_FILE"

if [[ "$JS_COUNT" -eq 0 ]]; then
  fail "Could not locate any same-origin JS bundle reference in GET / HTML"
fi
if [[ "$CSS_COUNT" -eq 0 ]]; then
  fail "Could not locate any same-origin CSS bundle reference in GET / HTML"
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
    fail "Rendering asset $png failed (HTTP $PNG_CODE or invalid PNG MIME type)"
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
