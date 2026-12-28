#!/usr/bin/env bash
# DEEPER — Read-Only Production Package Verification
# Validates build outputs, runtime assets, absence of dev/emulator artifacts,
# and extracted + compressed upload sizes against Starter Tier 250 MiB limit.
set -euo pipefail

PKG_DIR="."
MAX_ARCHIVE_MB=240
MAX_EXTRACTED_MB=250

usage() {
  cat <<'EOF'
Usage: ops/release/verify-package.sh [options]

Options:
  --dir <path>              Prepared release directory to validate (default: .)
  --max-archive-mb <mb>     Max compressed upload archive size in MiB (default: 240; Starter Tier cap: 250)
  --max-extracted-mb <mb>   Max extracted runtime size warning/cap in MiB (default: 250)
  -h, --help                Show this help
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dir) PKG_DIR="$2"; shift 2 ;;
    --max-archive-mb) MAX_ARCHIVE_MB="$2"; shift 2 ;;
    --max-extracted-mb) MAX_EXTRACTED_MB="$2"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "ERROR: Unknown argument: $1" >&2; usage >&2; exit 2 ;;
  esac
done

FAILURES=0
pass() { printf '[PASS] %s\n' "$1"; }
fail() { printf '[FAIL] %s\n' "$1" >&2; FAILURES=$((FAILURES + 1)); }

echo "=== DEEPER Package Verification ($PKG_DIR) ==="

# 1. Required production build outputs & runtime files
REQUIRED_FILES=(
  "package.json"
  "dist/client/index.html"
  "dist/server/index.js"
)
for rel in "${REQUIRED_FILES[@]}"; do
  if [[ -f "$PKG_DIR/$rel" ]]; then
    pass "Required runtime file present: $rel"
  else
    fail "Missing required runtime file: $rel"
  fi
done

if [[ -d "$PKG_DIR/node_modules" ]] && [[ -n "$(ls -A "$PKG_DIR/node_modules" 2>/dev/null)" ]]; then
  pass "Runtime node_modules/ directory present and non-empty"
else
  fail "Missing or empty node_modules/ directory"
fi

# 2. Verify server JS syntax if node is available
if [[ -f "$PKG_DIR/dist/server/index.js" ]] && command -v node >/dev/null 2>&1; then
  if node --check "$PKG_DIR/dist/server/index.js" 2>/dev/null; then
    pass "Server entrypoint syntax check passed (dist/server/index.js)"
  else
    fail "Server entrypoint failed node --check"
  fi
fi

# 3. Verify built frontend assets & absence of emulator/local DB strings
if [[ -d "$PKG_DIR/dist/client/assets" ]]; then
  JS_COUNT="$(find "$PKG_DIR/dist/client/assets" -maxdepth 1 -name '*.js' | wc -l | tr -d ' ')"
  CSS_COUNT="$(find "$PKG_DIR/dist/client/assets" -maxdepth 1 -name '*.css' | wc -l | tr -d ' ')"
  PNG_COUNT="$(find "$PKG_DIR/dist/client" -name '*.png' | wc -l | tr -d ' ')"
  if [[ "$JS_COUNT" -ge 1 && "$CSS_COUNT" -ge 1 ]]; then
    pass "Built frontend bundles present (JS: $JS_COUNT, CSS: $CSS_COUNT, PNG assets: $PNG_COUNT)"
  else
    fail "Missing built JS/CSS bundles in dist/client/assets"
  fi

  if [[ "$PNG_COUNT" -ge 1 ]]; then
    pass "Production sprite/environment PNG assets bundled ($PNG_COUNT files)"
  else
    fail "No PNG rendering assets found in dist/client/"
  fi

  if grep -rnE 'demo-deeper|connectAuthEmulator|127\.0\.0\.1:9099|USE_LOCAL_DATABASE|POSTGREST_URL' "$PKG_DIR/dist/client" >/dev/null 2>&1; then
    fail "Frontend bundle contains forbidden emulator or local DB strings"
  else
    pass "Frontend bundle clean of emulator/local DB strings"
  fi
else
  fail "Missing dist/client/assets directory"
fi

# 4. Build upload file list using gcloud meta list-files-for-upload (or fallback)
TMP_LIST="$(mktemp)"
TMP_TAR="$(mktemp --suffix=.tar.gz)"
trap 'rm -f "$TMP_LIST" "$TMP_TAR"' EXIT

if command -v gcloud >/dev/null 2>&1 && [[ -f "$PKG_DIR/.gcloudignore" ]]; then
  gcloud meta list-files-for-upload "$PKG_DIR" > "$TMP_LIST" 2>/dev/null || true
fi

if [[ ! -s "$TMP_LIST" ]]; then
  (cd "$PKG_DIR" && find dist node_modules package.json -type f 2>/dev/null) > "$TMP_LIST" || true
fi

# 5. Check upload file list for forbidden dev/test/secret artifacts
FORBIDDEN_PATTERNS=(
  '^\.env'
  '^\.local/'
  '^\.firebase/'
  '^playwright-report/'
  '^test-results/'
  '^scripts/'
  '^tests/'
  '^sql/'
  '\.log(\.|$)'
  '\.(psd|ase|aseprite|xcf|zip|tar|gz)$'
  'firebase\.json$'
)
FORBIDDEN_FOUND=0
for pat in "${FORBIDDEN_PATTERNS[@]}"; do
  if grep -E "$pat" "$TMP_LIST" >/dev/null 2>&1; then
    fail "Upload archive includes forbidden artifact matching: $pat"
    FORBIDDEN_FOUND=1
  fi
done
if [[ "$FORBIDDEN_FOUND" -eq 0 ]]; then
  pass "No forbidden dev/test/emulator/secret artifacts in upload file list"
fi

# Check that heavy dev-only packages were pruned from node_modules
for devpkg in playwright vitest vite firebase-tools typescript; do
  if [[ -d "$PKG_DIR/node_modules/$devpkg" ]]; then
    fail "Dev-only dependency still present in node_modules/: $devpkg (run npm prune --omit=dev)"
  fi
done
pass "Dev-only dependencies pruned from node_modules/"

# 6. Measure extracted and compressed sizes
if [[ -s "$TMP_LIST" ]]; then
  FILE_COUNT="$(wc -l < "$TMP_LIST" | tr -d ' ')"
  EXTRACTED_KB="$(du -sk "$PKG_DIR/node_modules" "$PKG_DIR/dist" "$PKG_DIR/package.json" 2>/dev/null | awk '{sum+=$1} END {print sum+0}')"
  EXTRACTED_MB="$(( (EXTRACTED_KB + 1023) / 1024 ))"

  tar -czf "$TMP_TAR" -C "$PKG_DIR" -T "$TMP_LIST" 2>/dev/null
  ARCHIVE_BYTES="$(wc -c < "$TMP_TAR" | tr -d ' ')"
  ARCHIVE_MB="$(( (ARCHIVE_BYTES + 1048575) / 1048576 ))"

  echo "Package metrics: files=$FILE_COUNT, extracted=${EXTRACTED_MB} MiB, compressed_upload=${ARCHIVE_MB} MiB (cap: ${MAX_ARCHIVE_MB} MiB)"

  if [[ "$ARCHIVE_MB" -le "$MAX_ARCHIVE_MB" ]]; then
    pass "Compressed upload size (${ARCHIVE_MB} MiB) within limit (${MAX_ARCHIVE_MB} MiB)"
  else
    fail "Compressed upload size (${ARCHIVE_MB} MiB) exceeds limit (${MAX_ARCHIVE_MB} MiB)"
  fi

  if [[ "$EXTRACTED_MB" -le "$MAX_EXTRACTED_MB" ]]; then
    pass "Extracted runtime size (${EXTRACTED_MB} MiB) within limit (${MAX_EXTRACTED_MB} MiB)"
  else
    fail "Extracted runtime size (${EXTRACTED_MB} MiB) exceeds limit (${MAX_EXTRACTED_MB} MiB)"
  fi
else
  fail "Unable to compute upload file list"
fi

if [[ "$FAILURES" -gt 0 ]]; then
  echo "PACKAGE VERIFICATION FAILED ($FAILURES issue(s))." >&2
  exit 1
fi

echo "PACKAGE VERIFICATION PASSED."
exit 0
