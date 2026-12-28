#!/usr/bin/env bash
# DEEPER — Repeatable Fixture-Based Regression Suite for ops/release/
# Tests all positive and negative validation scenarios using local temporary
# fixtures and a loopback HTTP mock server. Never touches production.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TMP_ROOT="$(mktemp -d "${TMPDIR:-/tmp}/deeper-rel-tests.XXXXXX")"
MOCK_PID=""

cleanup() {
  if [[ -n "$MOCK_PID" ]]; then
    kill "$MOCK_PID" 2>/dev/null || true
    wait "$MOCK_PID" 2>/dev/null || true
  fi
  rm -rf "$TMP_ROOT"
}
trap cleanup EXIT INT TERM

PASSED=0
FAILED=0

assert_pass() {
  local name="$1"; shift
  if "$@" >/dev/null 2>&1; then
    printf '[PASS] %s\n' "$name"
    PASSED=$((PASSED + 1))
  else
    printf '[FAIL] Expected PASS: %s\n' "$name" >&2
    FAILED=$((FAILED + 1))
  fi
}

assert_fail() {
  local name="$1"; shift
  if "$@" >/dev/null 2>&1; then
    printf '[FAIL] Expected FAIL but got PASS: %s\n' "$name" >&2
    FAILED=$((FAILED + 1))
  else
    printf '[PASS] Correctly rejected: %s\n' "$name"
    PASSED=$((PASSED + 1))
  fi
}

# Build a clean valid Git + production-package fixture
create_valid_fixture() {
  local dir="$1"
  mkdir -p \
    "$dir/dist/client/assets/deeper/environments/crust" \
    "$dir/dist/client/assets/deeper/characters/pilot" \
    "$dir/dist/server" \
    "$dir/node_modules/hono" \
    "$dir/node_modules/@hono/node-server" \
    "$dir/node_modules/firebase-admin" \
    "$dir/node_modules/google-auth-library" \
    "$dir/node_modules/zod"

  printf '{"name":"deeper","version":"0.0.1"}\n' > "$dir/package.json"
  printf '{"lockfileVersion":3}\n' > "$dir/package-lock.json"
  printf '.git/\n.env*\n' > "$dir/.gcloudignore"
  printf 'dist/\nnode_modules/\n.env*\n' > "$dir/.gitignore"
  printf '<!doctype html><title>DEEPER</title><link rel="stylesheet" href="/assets/index-abc.css"><script src="/assets/index-abc.js"></script>\n' > "$dir/dist/client/index.html"
  printf 'console.log("ok");\n' > "$dir/dist/client/assets/index-abc.js"
  printf 'body{}\n' > "$dir/dist/client/assets/index-abc.css"
  printf 'PNGDATA' > "$dir/dist/client/assets/deeper/environments/crust/excavation.png"
  printf 'PNGDATA' > "$dir/dist/client/assets/deeper/characters/pilot/deeper-pilot-idle.png"
  printf 'console.log("server");\n' > "$dir/dist/server/index.js"

  for dep in hono @hono/node-server firebase-admin google-auth-library zod; do
    printf '{"name":"%s"}\n' "$dep" > "$dir/node_modules/$dep/package.json"
  done

  git -C "$dir" init -q
  git -C "$dir" config user.email "test@example.com"
  git -C "$dir" config user.name "Test"
  git -C "$dir" remote add origin "https://github.com/acetdecastro/deeper.git"
  git -C "$dir" add package.json package-lock.json .gcloudignore .gitignore
  git -C "$dir" commit -q -m "fixture"
}

write_valid_env_local() {
  local dir="$1"
  local proj="${2:-enhanced-coil-54flp}"
  cat > "$dir/.env.local" <<EOF
VITE_FIREBASE_API_KEY=test-public-web-key
VITE_FIREBASE_AUTH_DOMAIN=${proj}.firebaseapp.com
VITE_FIREBASE_PROJECT_ID=${proj}
VITE_FIREBASE_STORAGE_BUCKET=${proj}.firebasestorage.app
VITE_FIREBASE_MESSAGING_SENDER_ID=328927087244
VITE_FIREBASE_APP_ID=1:328927087244:web:fixture
EOF
}

write_valid_manifest() {
  local dir="$1"
  local out="$2"
  (cd "$dir" && find dist node_modules package.json -type f | sort) > "$out"
}

echo "=== Running ops/release/ Fixture Regression Suite ==="

# 1. Valid production package & preflight
FIX_VALID="$TMP_ROOT/valid"
create_valid_fixture "$FIX_VALID"
write_valid_env_local "$FIX_VALID"
VALID_SHA="$(git -C "$FIX_VALID" rev-parse HEAD)"
VALID_MANIFEST="$TMP_ROOT/valid-manifest.txt"
write_valid_manifest "$FIX_VALID" "$VALID_MANIFEST"

assert_pass "1. Valid preflight (offline fixture)" \
  bash "$SCRIPT_DIR/preflight.sh" --dir "$FIX_VALID" --expected-commit "$VALID_SHA" --skip-gcloud

assert_pass "2. Valid production package (explicit manifest)" \
  bash "$SCRIPT_DIR/verify-package.sh" --dir "$FIX_VALID" --manifest "$VALID_MANIFEST"

# 3. Missing Firebase configuration
FIX_NO_ENV="$TMP_ROOT/no-env"
create_valid_fixture "$FIX_NO_ENV"
assert_fail "3. Missing Firebase configuration (.env.local absent and env unset)" \
  env -u VITE_FIREBASE_API_KEY -u VITE_FIREBASE_AUTH_DOMAIN -u VITE_FIREBASE_PROJECT_ID \
      -u VITE_FIREBASE_STORAGE_BUCKET -u VITE_FIREBASE_MESSAGING_SENDER_ID -u VITE_FIREBASE_APP_ID \
      bash "$SCRIPT_DIR/preflight.sh" --dir "$FIX_NO_ENV" --skip-gcloud

# 4. Wrong Firebase project
FIX_WRONG_PROJ="$TMP_ROOT/wrong-proj"
create_valid_fixture "$FIX_WRONG_PROJ"
write_valid_env_local "$FIX_WRONG_PROJ" "other-project-123"
assert_fail "4. Wrong Firebase project ID in .env.local" \
  bash "$SCRIPT_DIR/preflight.sh" --dir "$FIX_WRONG_PROJ" --skip-gcloud

# 5. Wrong Git repository
FIX_WRONG_REPO="$TMP_ROOT/wrong-repo"
create_valid_fixture "$FIX_WRONG_REPO"
write_valid_env_local "$FIX_WRONG_REPO"
git -C "$FIX_WRONG_REPO" remote set-url origin "https://github.com/otheruser/deeper-fork.git"
assert_fail "5. Wrong Git repository remote" \
  bash "$SCRIPT_DIR/preflight.sh" --dir "$FIX_WRONG_REPO" --skip-gcloud

# 6. Wrong expected commit
assert_fail "6. Wrong expected commit SHA" \
  bash "$SCRIPT_DIR/preflight.sh" --dir "$FIX_VALID" --expected-commit "deadbeef" --skip-gcloud

# 7. Emulator environment variables
assert_fail "7. Emulator env var set (VITE_USE_FIREBASE_EMULATOR=true)" \
  env VITE_USE_FIREBASE_EMULATOR=true bash "$SCRIPT_DIR/preflight.sh" --dir "$FIX_VALID" --skip-gcloud

# 8. Failed upload-list generation (gcloud missing on PATH in production mode)
assert_fail "8. Failed upload-list generation without --offline-fixture" \
  env PATH="/usr/bin:/bin" bash "$SCRIPT_DIR/verify-package.sh" --dir "$FIX_VALID"

# 9. Empty upload manifest
EMPTY_MANIFEST="$TMP_ROOT/empty-manifest.txt"
: > "$EMPTY_MANIFEST"
assert_fail "9. Empty upload manifest" \
  bash "$SCRIPT_DIR/verify-package.sh" --dir "$FIX_VALID" --manifest "$EMPTY_MANIFEST"

# 10. Upload manifest containing only package.json
ONLY_PKG_MANIFEST="$TMP_ROOT/only-pkg-manifest.txt"
printf 'package.json\n' > "$ONLY_PKG_MANIFEST"
assert_fail "10. Upload manifest containing only package.json" \
  bash "$SCRIPT_DIR/verify-package.sh" --dir "$FIX_VALID" --manifest "$ONLY_PKG_MANIFEST"

# 11. Required asset excluded by upload rules
NO_ASSET_MANIFEST="$TMP_ROOT/no-asset-manifest.txt"
grep -v 'excavation\.png' "$VALID_MANIFEST" > "$NO_ASSET_MANIFEST"
assert_fail "11. Required rendering asset excluded from upload manifest" \
  bash "$SCRIPT_DIR/verify-package.sh" --dir "$FIX_VALID" --manifest "$NO_ASSET_MANIFEST"

# 12. Missing referenced JS bundle
NO_JS_MANIFEST="$TMP_ROOT/no-js-manifest.txt"
grep -v 'index-abc\.js' "$VALID_MANIFEST" > "$NO_JS_MANIFEST"
assert_fail "12. Missing referenced JS bundle in upload manifest" \
  bash "$SCRIPT_DIR/verify-package.sh" --dir "$FIX_VALID" --manifest "$NO_JS_MANIFEST"

# 13. Missing referenced CSS bundle
NO_CSS_MANIFEST="$TMP_ROOT/no-css-manifest.txt"
grep -v 'index-abc\.css' "$VALID_MANIFEST" > "$NO_CSS_MANIFEST"
assert_fail "13. Missing referenced CSS bundle in upload manifest" \
  bash "$SCRIPT_DIR/verify-package.sh" --dir "$FIX_VALID" --manifest "$NO_CSS_MANIFEST"

# 14. Missing runtime dependencies
NO_DEPS_MANIFEST="$TMP_ROOT/no-deps-manifest.txt"
grep -v '^node_modules/hono/' "$VALID_MANIFEST" > "$NO_DEPS_MANIFEST"
assert_fail "14. Missing runtime dependency (hono) in upload manifest" \
  bash "$SCRIPT_DIR/verify-package.sh" --dir "$FIX_VALID" --manifest "$NO_DEPS_MANIFEST"

# 15. Forbidden artifacts in upload manifest
mkdir -p "$FIX_VALID/playwright-report"
printf 'report' > "$FIX_VALID/playwright-report/index.html"
FORBIDDEN_MANIFEST="$TMP_ROOT/forbidden-manifest.txt"
cp "$VALID_MANIFEST" "$FORBIDDEN_MANIFEST"
printf 'playwright-report/index.html\n' >> "$FORBIDDEN_MANIFEST"
assert_fail "15. Forbidden artifact (playwright-report/) in upload manifest" \
  bash "$SCRIPT_DIR/verify-package.sh" --dir "$FIX_VALID" --manifest "$FORBIDDEN_MANIFEST"
rm -rf "$FIX_VALID/playwright-report"

# 16. Oversized package
dd if=/dev/urandom of="$FIX_VALID/dist/client/assets/big.bin" bs=1048576 count=2 2>/dev/null
BIG_MANIFEST="$TMP_ROOT/big-manifest.txt"
write_valid_manifest "$FIX_VALID" "$BIG_MANIFEST"
assert_fail "16. Oversized compressed upload archive (--max-archive-mb 1)" \
  bash "$SCRIPT_DIR/verify-package.sh" --dir "$FIX_VALID" --manifest "$BIG_MANIFEST" --max-archive-mb 1
rm -f "$FIX_VALID/dist/client/assets/big.bin"

# 17. Unreachable smoke-test target
assert_fail "17. Unreachable smoke-test target" \
  bash "$SCRIPT_DIR/smoke-test.sh" "http://127.0.0.1:1"

# 18. Invalid community response schema & privacy leak via local loopback mock
MOCK_PORT_FILE="$TMP_ROOT/mock-port.txt"
node -e '
  const http = require("node:http");
  const fs = require("node:fs");
  const server = http.createServer((req, res) => {
    if (req.url === "/") {
      res.writeHead(200, { "Content-Type": "text/html" });
      return res.end("<title>DEEPER</title><link href=\"/assets/a.css\"><script src=\"/assets/a.js\"></script>");
    }
    if (req.url === "/assets/a.js") {
      res.writeHead(200, { "Content-Type": "application/javascript" });
      return res.end("1");
    }
    if (req.url === "/assets/a.css") {
      res.writeHead(200, { "Content-Type": "text/css" });
      return res.end("body{}");
    }
    if (req.url.endsWith(".png")) {
      res.writeHead(200, { "Content-Type": "image/png" });
      return res.end("PNG");
    }
    if (req.url === "/api/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ ok: true }));
    }
    if (req.url === "/api/world") {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ id: "earth", total_depth_meters: 100 }));
    }
    if (req.url === "/api/community") {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ leaderboard: "not-an-array", totalUniqueDiggers: 1 }));
    }
    if (req.url === "/api/community?view=activity") {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ recentActivity: [{ eventId: "1", player_uid: "secret-uid" }] }));
    }
    res.writeHead(404);
    res.end();
  });
  server.listen(0, "127.0.0.1", () => {
    fs.writeFileSync(process.argv[1], String(server.address().port));
  });
' "$MOCK_PORT_FILE" &
MOCK_PID=$!

for _ in 1 2 3 4 5 6 7 8 9 10; do
  [[ -s "$MOCK_PORT_FILE" ]] && break
  sleep 0.1
done
MOCK_PORT="$(cat "$MOCK_PORT_FILE")"

assert_fail "18. Invalid community schema & private player_uid key leak" \
  bash "$SCRIPT_DIR/smoke-test.sh" "http://127.0.0.1:${MOCK_PORT}"

echo "=== Summary: $PASSED passed, $FAILED failed ==="
if [[ "$FAILED" -gt 0 ]]; then
  exit 1
fi
exit 0
