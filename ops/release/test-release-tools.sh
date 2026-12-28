#!/usr/bin/env bash
# DEEPER — Repeatable Fixture-Based Regression Suite for ops/release/
# Tests positive and negative validation scenarios using local temporary
# fixtures and a loopback HTTP mock server. Never touches production.
# Every negative test asserts both non-zero exit AND the expected diagnostic.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TMP_ROOT="$(mktemp -d "${TMPDIR:-/tmp}/deeper-rel-tests.XXXXXX")"
MOCK_PIDS=()

cleanup() {
  for pid in "${MOCK_PIDS[@]:-}"; do
    if [[ -n "$pid" ]]; then
      kill "$pid" 2>/dev/null || true
      wait "$pid" 2>/dev/null || true
    fi
  done
  rm -rf "$TMP_ROOT"
}
trap cleanup EXIT INT TERM

PASSED=0
FAILED=0

assert_pass() {
  local name="$1"; shift
  local out_file="$TMP_ROOT/last-out.txt"
  if "$@" >"$out_file" 2>&1; then
    printf '[PASS] %s\n' "$name"
    PASSED=$((PASSED + 1))
  else
    printf '[FAIL] Expected PASS: %s\n' "$name" >&2
    sed 's/^/  | /' "$out_file" >&2
    FAILED=$((FAILED + 1))
  fi
}

assert_fail_match() {
  local name="$1"
  local expected_re="$2"
  shift 2
  local out_file="$TMP_ROOT/last-out.txt"
  if "$@" >"$out_file" 2>&1; then
    printf '[FAIL] Expected FAIL but got PASS: %s\n' "$name" >&2
    FAILED=$((FAILED + 1))
  else
    if grep -qE "$expected_re" "$out_file"; then
      printf '[PASS] Correctly rejected: %s\n' "$name"
      PASSED=$((PASSED + 1))
    else
      printf '[FAIL] Failed for unexpected reason: %s (expected /%s/)\n' "$name" "$expected_re" >&2
      sed 's/^/  | /' "$out_file" >&2
      FAILED=$((FAILED + 1))
    fi
  fi
}

# Build a clean valid Git + single-entrypoint production-package fixture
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
  printf '<!doctype html><title>DEEPER</title><link rel="stylesheet" href="/assets/index-abc.css"><script type="module" src="/assets/index-abc.js"></script>\n' > "$dir/dist/client/index.html"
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

write_valid_env_file() {
  local filepath="$1"
  local proj="${2:-enhanced-coil-54flp}"
  cat > "$filepath" <<EOF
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

# Start a configurable loopback HTTP mock server for smoke-test scenarios.
# Sets MOCK_PORT in the current shell so MOCK_PIDS is tracked for cleanup.
MOCK_PORT=""
start_mock_server() {
  local mode="$1"
  local port_file="$TMP_ROOT/mock-${mode}-port.txt"
  rm -f "$port_file"
  node -e '
    const http = require("node:http");
    const fs = require("node:fs");
    const mode = process.argv[1];
    const portFile = process.argv[2];

    const html = [
      "<!doctype html><title>DEEPER</title>",
      "<link rel=\"stylesheet\" href=\"/assets/index-abc.css\">",
      "<link rel=\"stylesheet\" href=\"/assets/theme-secondary.css\">",
      "<link rel=\"modulepreload\" href=\"/assets/preload-vendor.js\">",
      "<script type=\"module\" src=\"/assets/index-abc.js\"></script>",
      "<script type=\"module\" src=\"/assets/chunk-secondary.js\"></script>",
      "<script src=\"https://example.invalid/should-not-be-fetched.js\"></script>"
    ].join("");

    const server = http.createServer((req, res) => {
      if (req.url === "/") {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        return res.end(html);
      }
      if (req.url === "/assets/index-abc.js") {
        res.writeHead(200, { "Content-Type": "application/javascript" });
        return res.end("1");
      }
      if (req.url === "/assets/chunk-secondary.js") {
        if (mode === "secondary_js_html") {
          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
          return res.end("<!doctype html><html>SPA fallback</html>");
        }
        res.writeHead(200, { "Content-Type": "application/javascript" });
        return res.end("2");
      }
      if (req.url === "/assets/preload-vendor.js") {
        if (mode === "secondary_preload_404") {
          res.writeHead(404, { "Content-Type": "text/plain" });
          return res.end("not found");
        }
        res.writeHead(200, { "Content-Type": "application/javascript" });
        return res.end("3");
      }
      if (req.url === "/assets/index-abc.css") {
        res.writeHead(200, { "Content-Type": "text/css" });
        return res.end("body{}");
      }
      if (req.url === "/assets/theme-secondary.css") {
        if (mode === "secondary_css_bad_mime") {
          res.writeHead(200, { "Content-Type": "text/plain" });
          return res.end("body{}");
        }
        res.writeHead(200, { "Content-Type": "text/css" });
        return res.end("h1{}");
      }
      if (req.url === "/assets/deeper/environments/crust/excavation.png" ||
          req.url === "/assets/deeper/characters/pilot/deeper-pilot-idle.png") {
        res.writeHead(200, { "Content-Type": "image/png" });
        return res.end("PNG");
      }
      if (req.url === "/api/health") {
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ ok: true }));
      }
      if (req.url === "/api/world") {
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ id: "earth", total_depth_meters: 44009 }));
      }
      if (req.url === "/api/community") {
        res.writeHead(200, { "Content-Type": "application/json" });
        if (mode === "invalid_community_schema") {
          return res.end(JSON.stringify({ leaderboard: "not-an-array", totalUniqueDiggers: 1 }));
        }
        return res.end(JSON.stringify({
          leaderboard: [{ publicPlayerId: "p-1", displayName: "IronMole-01", totalMeters: 100 }],
          recentActivity: [{ eventId: "e-1", displayName: "IronMole-01", deltaMeters: 10 }],
          totalUniqueDiggers: 1
        }));
      }
      if (req.url === "/api/community?view=activity") {
        res.writeHead(200, { "Content-Type": "application/json" });
        if (mode === "private_uid_leak") {
          return res.end(JSON.stringify({
            recentActivity: [{ eventId: "e-1", player_uid: "synthetic-private-uid" }]
          }));
        }
        return res.end(JSON.stringify({
          recentActivity: [{ eventId: "e-1", displayName: "IronMole-01", deltaMeters: 10 }]
        }));
      }
      res.writeHead(404);
      res.end();
    });
    server.listen(0, "127.0.0.1", () => {
      fs.writeFileSync(portFile, String(server.address().port));
    });
  ' "$mode" "$port_file" </dev/null >/dev/null 2>&1 &
  MOCK_PIDS+=("$!")

  for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do
    [[ -s "$port_file" ]] && break
    sleep 0.1
  done
  MOCK_PORT="$(cat "$port_file")"
}

echo "=== Running ops/release/ Fixture Regression Suite ==="

# 1-2. Valid baseline preflight & single-entrypoint package
FIX_VALID="$TMP_ROOT/valid"
create_valid_fixture "$FIX_VALID"
write_valid_env_file "$FIX_VALID/.env.local"
VALID_SHA="$(git -C "$FIX_VALID" rev-parse HEAD)"
VALID_MANIFEST="$TMP_ROOT/valid-manifest.txt"
write_valid_manifest "$FIX_VALID" "$VALID_MANIFEST"

assert_pass "1. Valid preflight (offline fixture)" \
  bash "$SCRIPT_DIR/preflight.sh" --dir "$FIX_VALID" --expected-commit "$VALID_SHA" --skip-gcloud

assert_pass "2. Valid single-entrypoint production package (explicit manifest)" \
  bash "$SCRIPT_DIR/verify-package.sh" --dir "$FIX_VALID" --manifest "$VALID_MANIFEST"

# 3-10. Preflight negative cases (including conflicting production overrides)
FIX_NO_ENV="$TMP_ROOT/no-env"
create_valid_fixture "$FIX_NO_ENV"
assert_fail_match "3. Missing Firebase configuration (.env.local absent and env unset)" \
  "Missing required production Firebase build config key" \
  env -u VITE_FIREBASE_API_KEY -u VITE_FIREBASE_AUTH_DOMAIN -u VITE_FIREBASE_PROJECT_ID \
      -u VITE_FIREBASE_STORAGE_BUCKET -u VITE_FIREBASE_MESSAGING_SENDER_ID -u VITE_FIREBASE_APP_ID \
      bash "$SCRIPT_DIR/preflight.sh" --dir "$FIX_NO_ENV" --skip-gcloud

FIX_WRONG_PROJ="$TMP_ROOT/wrong-proj"
create_valid_fixture "$FIX_WRONG_PROJ"
write_valid_env_file "$FIX_WRONG_PROJ/.env.local" "other-project-123"
assert_fail_match "4. Wrong Firebase project ID in .env.local" \
  "VITE_FIREBASE_PROJECT_ID does not match expected project" \
  bash "$SCRIPT_DIR/preflight.sh" --dir "$FIX_WRONG_PROJ" --skip-gcloud

FIX_CONFLICT_PROD="$TMP_ROOT/conflict-prod-local"
create_valid_fixture "$FIX_CONFLICT_PROD"
write_valid_env_file "$FIX_CONFLICT_PROD/.env.local" "enhanced-coil-54flp"
write_valid_env_file "$FIX_CONFLICT_PROD/.env.production.local" "evil-override-proj"
assert_fail_match "5. Conflicting .env.production.local alongside valid .env.local" \
  "Unexpected dotenv override file present.*\.env\.production\.local" \
  bash "$SCRIPT_DIR/preflight.sh" --dir "$FIX_CONFLICT_PROD" --skip-gcloud

FIX_UNEXPECTED_ENV="$TMP_ROOT/unexpected-dotenv"
create_valid_fixture "$FIX_UNEXPECTED_ENV"
write_valid_env_file "$FIX_UNEXPECTED_ENV/.env.local" "enhanced-coil-54flp"
printf 'VITE_FIREBASE_PROJECT_ID=enhanced-coil-54flp\n' > "$FIX_UNEXPECTED_ENV/.env"
assert_fail_match "6. Unexpected .env file present in release directory" \
  "Unexpected dotenv override file present.*\.env" \
  bash "$SCRIPT_DIR/preflight.sh" --dir "$FIX_UNEXPECTED_ENV" --skip-gcloud

assert_fail_match "7. Conflicting shell env vs .env.local for VITE_FIREBASE_PROJECT_ID" \
  "Conflicting configuration for VITE_FIREBASE_PROJECT_ID" \
  env VITE_FIREBASE_PROJECT_ID=other-shell-project \
      bash "$SCRIPT_DIR/preflight.sh" --dir "$FIX_VALID" --skip-gcloud

FIX_WRONG_REPO="$TMP_ROOT/wrong-repo"
create_valid_fixture "$FIX_WRONG_REPO"
write_valid_env_file "$FIX_WRONG_REPO/.env.local"
git -C "$FIX_WRONG_REPO" remote set-url origin "https://github.com/otheruser/deeper-fork.git"
assert_fail_match "8. Wrong Git repository remote" \
  "Git origin does not match expected GitHub repository" \
  bash "$SCRIPT_DIR/preflight.sh" --dir "$FIX_WRONG_REPO" --skip-gcloud

assert_fail_match "9. Wrong expected commit SHA" \
  "does not match expected commit" \
  bash "$SCRIPT_DIR/preflight.sh" --dir "$FIX_VALID" --expected-commit "deadbeef" --skip-gcloud

assert_fail_match "10. Emulator env var set (VITE_USE_FIREBASE_EMULATOR=true)" \
  "Forbidden local/emulator environment variable is set" \
  env VITE_USE_FIREBASE_EMULATOR=true bash "$SCRIPT_DIR/preflight.sh" --dir "$FIX_VALID" --skip-gcloud

# 11-16. Manifest & primary entrypoint verification
FAKE_BIN="$TMP_ROOT/fake-bin"
mkdir -p "$FAKE_BIN"
printf '#!/usr/bin/env bash\nexit 1\n' > "$FAKE_BIN/gcloud"
chmod +x "$FAKE_BIN/gcloud"
assert_fail_match "11. Failed upload-list generation without --offline-fixture" \
  "gcloud meta list-files-for-upload failed; refusing to fall back" \
  env PATH="${FAKE_BIN}:${PATH}" bash "$SCRIPT_DIR/verify-package.sh" --dir "$FIX_VALID"

EMPTY_MANIFEST="$TMP_ROOT/empty-manifest.txt"
: > "$EMPTY_MANIFEST"
assert_fail_match "12. Empty upload manifest" \
  "Upload manifest is empty" \
  bash "$SCRIPT_DIR/verify-package.sh" --dir "$FIX_VALID" --manifest "$EMPTY_MANIFEST"

ONLY_PKG_MANIFEST="$TMP_ROOT/only-pkg-manifest.txt"
printf 'package.json\n' > "$ONLY_PKG_MANIFEST"
assert_fail_match "13. Upload manifest containing only package.json" \
  "Required runtime file excluded from upload manifest: dist/server/index\.js" \
  bash "$SCRIPT_DIR/verify-package.sh" --dir "$FIX_VALID" --manifest "$ONLY_PKG_MANIFEST"

NO_ASSET_MANIFEST="$TMP_ROOT/no-asset-manifest.txt"
grep -v 'excavation\.png' "$VALID_MANIFEST" > "$NO_ASSET_MANIFEST"
assert_fail_match "14. Required rendering asset excluded from upload manifest" \
  "Required rendering asset missing or excluded.*excavation\.png" \
  bash "$SCRIPT_DIR/verify-package.sh" --dir "$FIX_VALID" --manifest "$NO_ASSET_MANIFEST"

NO_JS_MANIFEST="$TMP_ROOT/no-js-manifest.txt"
grep -v 'index-abc\.js' "$VALID_MANIFEST" > "$NO_JS_MANIFEST"
assert_fail_match "15. Missing primary referenced JS bundle in upload manifest" \
  "Referenced js entrypoint excluded from upload manifest.*index-abc\.js" \
  bash "$SCRIPT_DIR/verify-package.sh" --dir "$FIX_VALID" --manifest "$NO_JS_MANIFEST"

NO_CSS_MANIFEST="$TMP_ROOT/no-css-manifest.txt"
grep -v 'index-abc\.css' "$VALID_MANIFEST" > "$NO_CSS_MANIFEST"
assert_fail_match "16. Missing primary referenced CSS bundle in upload manifest" \
  "Referenced css entrypoint excluded from upload manifest.*index-abc\.css" \
  bash "$SCRIPT_DIR/verify-package.sh" --dir "$FIX_VALID" --manifest "$NO_CSS_MANIFEST"

# 17-20. Multi-entrypoint package verification (secondary JS, CSS, modulepreload)
FIX_MULTI="$TMP_ROOT/multi-entry"
create_valid_fixture "$FIX_MULTI"
cat > "$FIX_MULTI/dist/client/index.html" <<'EOF'
<!doctype html>
<title>DEEPER</title>
<link rel="stylesheet" href="/assets/index-abc.css">
<link rel="stylesheet" href="/assets/theme-secondary.css">
<link rel="modulepreload" href="/assets/preload-vendor.js">
<script type="module" src="/assets/index-abc.js"></script>
<script type="module" src="/assets/chunk-secondary.js"></script>
<script src="https://cdn.example.invalid/external.js"></script>
EOF
printf 'console.log("secondary");\n' > "$FIX_MULTI/dist/client/assets/chunk-secondary.js"
printf 'export const v = 1;\n' > "$FIX_MULTI/dist/client/assets/preload-vendor.js"
printf 'h1{}\n' > "$FIX_MULTI/dist/client/assets/theme-secondary.css"
MULTI_MANIFEST="$TMP_ROOT/multi-manifest.txt"
write_valid_manifest "$FIX_MULTI" "$MULTI_MANIFEST"

assert_pass "17. Valid multi-entrypoint production package (2 JS + 2 CSS + 1 modulepreload)" \
  bash "$SCRIPT_DIR/verify-package.sh" --dir "$FIX_MULTI" --manifest "$MULTI_MANIFEST"

NO_SEC_JS="$TMP_ROOT/no-sec-js.txt"
grep -v 'chunk-secondary\.js' "$MULTI_MANIFEST" > "$NO_SEC_JS"
assert_fail_match "18. Missing secondary JS bundle in upload manifest" \
  "Referenced js entrypoint excluded from upload manifest.*chunk-secondary\.js" \
  bash "$SCRIPT_DIR/verify-package.sh" --dir "$FIX_MULTI" --manifest "$NO_SEC_JS"

NO_SEC_CSS="$TMP_ROOT/no-sec-css.txt"
grep -v 'theme-secondary\.css' "$MULTI_MANIFEST" > "$NO_SEC_CSS"
assert_fail_match "19. Missing secondary CSS bundle in upload manifest" \
  "Referenced css entrypoint excluded from upload manifest.*theme-secondary\.css" \
  bash "$SCRIPT_DIR/verify-package.sh" --dir "$FIX_MULTI" --manifest "$NO_SEC_CSS"

NO_PRELOAD="$TMP_ROOT/no-preload.txt"
grep -v 'preload-vendor\.js' "$MULTI_MANIFEST" > "$NO_PRELOAD"
assert_fail_match "20. Missing secondary modulepreload in upload manifest" \
  "Referenced modulepreload entrypoint excluded from upload manifest.*preload-vendor\.js" \
  bash "$SCRIPT_DIR/verify-package.sh" --dir "$FIX_MULTI" --manifest "$NO_PRELOAD"

# 21-22. Dependencies & forbidden dev artifacts
NO_DEPS_MANIFEST="$TMP_ROOT/no-deps-manifest.txt"
grep -v '^node_modules/hono/' "$VALID_MANIFEST" > "$NO_DEPS_MANIFEST"
assert_fail_match "21. Missing runtime dependency (hono) in upload manifest" \
  "Required runtime dependency missing or excluded.*hono" \
  bash "$SCRIPT_DIR/verify-package.sh" --dir "$FIX_VALID" --manifest "$NO_DEPS_MANIFEST"

mkdir -p "$FIX_VALID/playwright-report"
printf 'report' > "$FIX_VALID/playwright-report/index.html"
FORBIDDEN_MANIFEST="$TMP_ROOT/forbidden-manifest.txt"
cp "$VALID_MANIFEST" "$FORBIDDEN_MANIFEST"
printf 'playwright-report/index.html\n' >> "$FORBIDDEN_MANIFEST"
assert_fail_match "22. Forbidden artifact (playwright-report/) in upload manifest" \
  "forbidden/credential artifact matching: \^playwright-report/" \
  bash "$SCRIPT_DIR/verify-package.sh" --dir "$FIX_VALID" --manifest "$FORBIDDEN_MANIFEST"
rm -rf "$FIX_VALID/playwright-report"

# 23-28. Synthetic credential artifact protection
printf '{"synthetic":true}\n' > "$FIX_VALID/service-account.json"
SA_MANIFEST="$TMP_ROOT/sa-manifest.txt"
cp "$VALID_MANIFEST" "$SA_MANIFEST"
printf 'service-account.json\n' >> "$SA_MANIFEST"
assert_fail_match "23. Synthetic service-account.json in upload manifest" \
  "service-account" \
  bash "$SCRIPT_DIR/verify-package.sh" --dir "$FIX_VALID" --manifest "$SA_MANIFEST"
rm -f "$FIX_VALID/service-account.json"

printf '{"synthetic":true}\n' > "$FIX_VALID/deeper-firebase-adminsdk-synth.json"
ADMINSDK_MANIFEST="$TMP_ROOT/adminsdk-manifest.txt"
cp "$VALID_MANIFEST" "$ADMINSDK_MANIFEST"
printf 'deeper-firebase-adminsdk-synth.json\n' >> "$ADMINSDK_MANIFEST"
assert_fail_match "24. Synthetic firebase-adminsdk JSON in upload manifest" \
  "firebase-adminsdk" \
  bash "$SCRIPT_DIR/verify-package.sh" --dir "$FIX_VALID" --manifest "$ADMINSDK_MANIFEST"
rm -f "$FIX_VALID/deeper-firebase-adminsdk-synth.json"

printf '{"synthetic":true}\n' > "$FIX_VALID/application_default_credentials.json"
ADC_MANIFEST="$TMP_ROOT/adc-manifest.txt"
cp "$VALID_MANIFEST" "$ADC_MANIFEST"
printf 'application_default_credentials.json\n' >> "$ADC_MANIFEST"
assert_fail_match "25. Synthetic application_default_credentials.json in upload manifest" \
  "application_default_credentials" \
  bash "$SCRIPT_DIR/verify-package.sh" --dir "$FIX_VALID" --manifest "$ADC_MANIFEST"
rm -f "$FIX_VALID/application_default_credentials.json"

printf -- '-----BEGIN PRIVATE KEY-----\nSYNTHETIC_NONFUNCTIONAL_FIXTURE\n-----END PRIVATE KEY-----\n' > "$FIX_VALID/dist/server/leaked-secret.txt"
PKEY_MANIFEST="$TMP_ROOT/pkey-manifest.txt"
cp "$VALID_MANIFEST" "$PKEY_MANIFEST"
printf 'dist/server/leaked-secret.txt\n' >> "$PKEY_MANIFEST"
assert_fail_match "26. Synthetic private key material inside non-standard file" \
  "private key material" \
  bash "$SCRIPT_DIR/verify-package.sh" --dir "$FIX_VALID" --manifest "$PKEY_MANIFEST"
rm -f "$FIX_VALID/dist/server/leaked-secret.txt"

mkdir -p "$FIX_VALID/config"
printf 'SYNTHETIC=1\n' > "$FIX_VALID/config/.env"
NESTED_ENV_MANIFEST="$TMP_ROOT/nested-env-manifest.txt"
cp "$VALID_MANIFEST" "$NESTED_ENV_MANIFEST"
printf 'config/.env\n' >> "$NESTED_ENV_MANIFEST"
assert_fail_match "27. Nested dotenv file (config/.env) in upload manifest" \
  "forbidden/credential artifact matching:.*\\\.env" \
  bash "$SCRIPT_DIR/verify-package.sh" --dir "$FIX_VALID" --manifest "$NESTED_ENV_MANIFEST"
rm -rf "$FIX_VALID/config"

mkdir -p "$FIX_VALID/.config/gcloud"
printf 'synthetic' > "$FIX_VALID/.config/gcloud/credentials.db"
GCLOUD_DIR_MANIFEST="$TMP_ROOT/gcloud-dir-manifest.txt"
cp "$VALID_MANIFEST" "$GCLOUD_DIR_MANIFEST"
printf '.config/gcloud/credentials.db\n' >> "$GCLOUD_DIR_MANIFEST"
assert_fail_match "28. Local cloud credential directory (.config/gcloud/) in upload manifest" \
  "\.config/gcloud/" \
  bash "$SCRIPT_DIR/verify-package.sh" --dir "$FIX_VALID" --manifest "$GCLOUD_DIR_MANIFEST"
rm -rf "$FIX_VALID/.config"

# 29-30. Manifest path safety (traversal and absolute paths)
TRAVERSAL_MANIFEST="$TMP_ROOT/traversal-manifest.txt"
cp "$VALID_MANIFEST" "$TRAVERSAL_MANIFEST"
printf '../outside.txt\n' >> "$TRAVERSAL_MANIFEST"
assert_fail_match "29. Parent-directory traversal in upload manifest" \
  "parent traversal" \
  bash "$SCRIPT_DIR/verify-package.sh" --dir "$FIX_VALID" --manifest "$TRAVERSAL_MANIFEST"

ABS_MANIFEST="$TMP_ROOT/abs-manifest.txt"
cp "$VALID_MANIFEST" "$ABS_MANIFEST"
printf '/etc/hosts\n' >> "$ABS_MANIFEST"
assert_fail_match "30. Absolute path in upload manifest" \
  "absolute path" \
  bash "$SCRIPT_DIR/verify-package.sh" --dir "$FIX_VALID" --manifest "$ABS_MANIFEST"

# 31. Oversized package
dd if=/dev/urandom of="$FIX_VALID/dist/client/assets/big.bin" bs=1048576 count=2 2>/dev/null
BIG_MANIFEST="$TMP_ROOT/big-manifest.txt"
write_valid_manifest "$FIX_VALID" "$BIG_MANIFEST"
assert_fail_match "31. Oversized compressed upload archive (--max-archive-mb 1)" \
  "Compressed upload size.*exceeds threshold" \
  bash "$SCRIPT_DIR/verify-package.sh" --dir "$FIX_VALID" --manifest "$BIG_MANIFEST" --max-archive-mb 1
rm -f "$FIX_VALID/dist/client/assets/big.bin"

# 32-38. Smoke-test positive and isolated negative fixtures
assert_fail_match "32. Unreachable smoke-test target" \
  "GET / failed" \
  bash "$SCRIPT_DIR/smoke-test.sh" "http://127.0.0.1:1"

start_mock_server "ok"
assert_pass "33. Positive local smoke-test fixture (multi-entrypoint + valid JSON)" \
  bash "$SCRIPT_DIR/smoke-test.sh" "http://127.0.0.1:${MOCK_PORT}"

start_mock_server "secondary_js_html"
assert_fail_match "34. Secondary JS returning HTML instead of JavaScript" \
  "Static js asset /assets/chunk-secondary\.js failed" \
  bash "$SCRIPT_DIR/smoke-test.sh" "http://127.0.0.1:${MOCK_PORT}"

start_mock_server "secondary_css_bad_mime"
assert_fail_match "35. Secondary CSS returning incorrect MIME type" \
  "Static CSS asset /assets/theme-secondary\.css failed" \
  bash "$SCRIPT_DIR/smoke-test.sh" "http://127.0.0.1:${MOCK_PORT}"

start_mock_server "secondary_preload_404"
assert_fail_match "36. Secondary modulepreload returning 404" \
  "Static modulepreload asset /assets/preload-vendor\.js failed" \
  bash "$SCRIPT_DIR/smoke-test.sh" "http://127.0.0.1:${MOCK_PORT}"

start_mock_server "invalid_community_schema"
assert_fail_match "37. Invalid community response schema (isolated)" \
  "GET /api/community failed or invalid JSON schema" \
  bash "$SCRIPT_DIR/smoke-test.sh" "http://127.0.0.1:${MOCK_PORT}"

start_mock_server "private_uid_leak"
assert_fail_match "38. Private player_uid key leak in /api/community?view=activity (isolated)" \
  "leaked private JSON key\(s\): player_uid" \
  bash "$SCRIPT_DIR/smoke-test.sh" "http://127.0.0.1:${MOCK_PORT}"

# 39-46. Unset fallback vs explicitly empty or whitespace-only VITE_FIREBASE_* shell variables
assert_pass "39. Valid unset-variable fallback to .env.local for all 6 VITE_FIREBASE_* keys" \
  env -u VITE_FIREBASE_API_KEY -u VITE_FIREBASE_AUTH_DOMAIN -u VITE_FIREBASE_PROJECT_ID \
      -u VITE_FIREBASE_STORAGE_BUCKET -u VITE_FIREBASE_MESSAGING_SENDER_ID -u VITE_FIREBASE_APP_ID \
      bash "$SCRIPT_DIR/preflight.sh" --dir "$FIX_VALID" --expected-commit "$VALID_SHA" --skip-gcloud

EMPTY_KEY_IDX=40
for empty_key in \
  VITE_FIREBASE_API_KEY \
  VITE_FIREBASE_AUTH_DOMAIN \
  VITE_FIREBASE_PROJECT_ID \
  VITE_FIREBASE_STORAGE_BUCKET \
  VITE_FIREBASE_MESSAGING_SENDER_ID \
  VITE_FIREBASE_APP_ID; do
  assert_fail_match "${EMPTY_KEY_IDX}. Explicitly empty shell variable (${empty_key}='') alongside valid .env.local" \
    "Required production Firebase environment variable ${empty_key} is explicitly set to an empty value" \
    env "${empty_key}=" bash "$SCRIPT_DIR/preflight.sh" --dir "$FIX_VALID" --skip-gcloud
  EMPTY_KEY_IDX=$((EMPTY_KEY_IDX + 1))
done

assert_fail_match "46. Whitespace-only shell variable (VITE_FIREBASE_PROJECT_ID='   ') alongside valid .env.local" \
  "Required production Firebase environment variable VITE_FIREBASE_PROJECT_ID is set to a whitespace-only value" \
  env VITE_FIREBASE_PROJECT_ID="   " bash "$SCRIPT_DIR/preflight.sh" --dir "$FIX_VALID" --skip-gcloud

# 47-50. Directory entries in upload manifest and symlink containment/handling
mkdir -p "$FIX_VALID/extras"
printf '{"synthetic":true}\n' > "$FIX_VALID/extras/service-account.json"
DIR_CRED_MANIFEST="$TMP_ROOT/dir-cred-manifest.txt"
cp "$VALID_MANIFEST" "$DIR_CRED_MANIFEST"
printf 'extras\n' >> "$DIR_CRED_MANIFEST"
assert_fail_match "47. Directory entry (extras) hiding unlisted service-account.json" \
  "directory entry not permitted: extras" \
  bash "$SCRIPT_DIR/verify-package.sh" --dir "$FIX_VALID" --manifest "$DIR_CRED_MANIFEST"
rm -rf "$FIX_VALID/extras"

mkdir -p "$FIX_VALID/ordinary_dir"
printf 'hello\n' > "$FIX_VALID/ordinary_dir/hello.txt"
DIR_ORD_MANIFEST="$TMP_ROOT/dir-ord-manifest.txt"
cp "$VALID_MANIFEST" "$DIR_ORD_MANIFEST"
printf 'ordinary_dir\n' >> "$DIR_ORD_MANIFEST"
assert_fail_match "48. Directory entry (ordinary_dir) containing ordinary unlisted files" \
  "directory entry not permitted: ordinary_dir" \
  bash "$SCRIPT_DIR/verify-package.sh" --dir "$FIX_VALID" --manifest "$DIR_ORD_MANIFEST"
rm -rf "$FIX_VALID/ordinary_dir"

OUTSIDE_TARGET="$TMP_ROOT/outside-secret.txt"
printf 'outside\n' > "$OUTSIDE_TARGET"
ln -s "$OUTSIDE_TARGET" "$FIX_VALID/escape-link.txt"
ESCAPE_SYM_MANIFEST="$TMP_ROOT/escape-sym-manifest.txt"
cp "$VALID_MANIFEST" "$ESCAPE_SYM_MANIFEST"
printf 'escape-link.txt\n' >> "$ESCAPE_SYM_MANIFEST"
assert_fail_match "49. Symlink resolving outside release root" \
  "symlink resolves outside release root: escape-link\.txt" \
  bash "$SCRIPT_DIR/verify-package.sh" --dir "$FIX_VALID" --manifest "$ESCAPE_SYM_MANIFEST"
rm -f "$FIX_VALID/escape-link.txt"

mkdir -p "$FIX_VALID/node_modules/.bin"
ln -s "../hono/package.json" "$FIX_VALID/node_modules/.bin/hono-cli"
SYM_VALID_MANIFEST="$TMP_ROOT/sym-valid-manifest.txt"
cp "$VALID_MANIFEST" "$SYM_VALID_MANIFEST"
printf 'node_modules/.bin/hono-cli\n' >> "$SYM_VALID_MANIFEST"
assert_pass "50. Valid internal runtime file symlink (node_modules/.bin/hono-cli) in upload manifest" \
  bash "$SCRIPT_DIR/verify-package.sh" --dir "$FIX_VALID" --manifest "$SYM_VALID_MANIFEST"
rm -rf "$FIX_VALID/node_modules/.bin"

# 51. Regular file reached through an external parent directory symlink
OUTSIDE_DIR="$TMP_ROOT/outside-parent-dir"
mkdir -p "$OUTSIDE_DIR"
printf 'synthetic-outside-file\n' > "$OUTSIDE_DIR/secret.txt"
ln -s "$OUTSIDE_DIR" "$FIX_VALID/linked-parent"
PARENT_SYM_MANIFEST="$TMP_ROOT/parent-sym-manifest.txt"
cp "$VALID_MANIFEST" "$PARENT_SYM_MANIFEST"
printf 'linked-parent/secret.txt\n' >> "$PARENT_SYM_MANIFEST"
assert_fail_match "51. Regular file reached through external parent directory symlink" \
  "resolves outside release root: linked-parent/secret\.txt" \
  bash "$SCRIPT_DIR/verify-package.sh" --dir "$FIX_VALID" --manifest "$PARENT_SYM_MANIFEST"
rm -f "$FIX_VALID/linked-parent"

# 52. Bidirectional archive inventory check detects missing validated manifest entry
REAL_TAR="$(command -v tar)"
FAKE_TAR_BIN="$TMP_ROOT/fake-tar-bin"
mkdir -p "$FAKE_TAR_BIN"
cat > "$FAKE_TAR_BIN/tar" <<EOF
#!/usr/bin/env bash
if [[ "\${1:-}" == "-tzf" ]]; then
  "$REAL_TAR" "\$@" | grep -v '^package\.json\$'
else
  exec "$REAL_TAR" "\$@"
fi
EOF
chmod +x "$FAKE_TAR_BIN/tar"
assert_fail_match "52. Bidirectional archive inventory rejects missing validated manifest entry" \
  "Archive missing validated manifest entry: package\.json" \
  env PATH="${FAKE_TAR_BIN}:${PATH}" bash "$SCRIPT_DIR/verify-package.sh" --dir "$FIX_VALID" --manifest "$VALID_MANIFEST"

echo "=== Summary: $PASSED passed, $FAILED failed ==="
if [[ "$FAILED" -gt 0 ]]; then
  exit 1
fi
exit 0
