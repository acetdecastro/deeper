#!/usr/bin/env bash
# DEEPER — Read-Only Production Package Verification (macOS & Linux portable)
# Strictly validates the actual Cloud Run upload manifest, required runtime files,
# referenced JS/CSS entrypoints, rendering assets, dependencies, forbidden files,
# and both extracted & compressed upload sizes.
set -euo pipefail

PKG_DIR="."
MAX_ARCHIVE_MB=240
MAX_EXTRACTED_MB=250
MANIFEST_FILE=""
OFFLINE_FIXTURE=0

usage() {
  cat <<'EOF'
Usage: ops/release/verify-package.sh [options]

Options:
  --dir <path>              Prepared release directory to validate (default: .)
  --manifest <file>         Explicit upload manifest file (newline-delimited relative paths)
  --offline-fixture         Explicit offline fixture mode (allows local manifest scan when gcloud is unavailable)
  --max-archive-mb <mb>     Conservative compressed upload cap in MiB (default: 240; official Starter Tier cap: 250)
  --max-extracted-mb <mb>   Extracted upload set cap in MiB (default: 250)
  -h, --help                Show this help
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dir) PKG_DIR="$2"; shift 2 ;;
    --manifest) MANIFEST_FILE="$2"; shift 2 ;;
    --offline-fixture) OFFLINE_FIXTURE=1; shift ;;
    --max-archive-mb) MAX_ARCHIVE_MB="$2"; shift 2 ;;
    --max-extracted-mb) MAX_EXTRACTED_MB="$2"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "ERROR: Unknown argument: $1" >&2; usage >&2; exit 2 ;;
  esac
done

FAILURES=0
pass() { printf '[PASS] %s\n' "$1"; }
fail() { printf '[FAIL] %s\n' "$1" >&2; FAILURES=$((FAILURES + 1)); }

TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/deeper-verify.XXXXXX")"
trap 'rm -rf "$TMP_DIR"' EXIT INT TERM

TMP_LIST="$TMP_DIR/upload-manifest.txt"
TMP_TAR="$TMP_DIR/upload.tar.gz"

echo "=== DEEPER Package Verification ($PKG_DIR) ==="

if [[ ! -d "$PKG_DIR" ]]; then
  fail "Release directory does not exist: $PKG_DIR"
  echo "PACKAGE VERIFICATION FAILED ($FAILURES issue(s))." >&2
  exit 1
fi

# 1. Obtain the actual upload manifest (fail closed in production mode!)
if [[ -n "$MANIFEST_FILE" ]]; then
  if [[ ! -f "$MANIFEST_FILE" ]]; then
    fail "Explicit manifest file not found: $MANIFEST_FILE"
  else
    sed 's#^\./##' "$MANIFEST_FILE" | awk 'NF > 0' > "$TMP_LIST"
    pass "Loaded explicit upload manifest ($MANIFEST_FILE)"
  fi
elif [[ "$OFFLINE_FIXTURE" -eq 1 ]]; then
  (cd "$PKG_DIR" && find . -type f ! -path './.git/*' | sed 's#^\./##') | sort > "$TMP_LIST"
  pass "Generated local offline fixture manifest (--offline-fixture)"
else
  if ! command -v gcloud >/dev/null 2>&1; then
    fail "gcloud CLI is required to generate the production upload manifest (use --offline-fixture for local tests)"
  elif [[ ! -f "$PKG_DIR/.gcloudignore" ]]; then
    fail "Missing .gcloudignore in $PKG_DIR; refusing to guess upload manifest"
  else
    if gcloud meta list-files-for-upload "$PKG_DIR" 2>/dev/null | sed 's#^\./##' | awk 'NF > 0' > "$TMP_LIST"; then
      pass "Generated production upload manifest via gcloud meta list-files-for-upload"
    else
      fail "gcloud meta list-files-for-upload failed; refusing to fall back to manual file list"
    fi
  fi
fi

# 2. Reject empty upload manifests immediately
MANIFEST_COUNT=0
if [[ -f "$TMP_LIST" ]]; then
  MANIFEST_COUNT="$(wc -l < "$TMP_LIST" | tr -d ' ')"
fi

if [[ "$MANIFEST_COUNT" -eq 0 ]]; then
  fail "Upload manifest is empty (0 files)"
  echo "PACKAGE VERIFICATION FAILED ($FAILURES issue(s))." >&2
  exit 1
fi

in_manifest() {
  local target="$1"
  grep -Fxq "$target" "$TMP_LIST"
}

# 3. Verify required runtime files exist on disk AND are included in the upload manifest
REQUIRED_FILES=(
  "package.json"
  "dist/client/index.html"
  "dist/server/index.js"
)
for rel in "${REQUIRED_FILES[@]}"; do
  if [[ -f "$PKG_DIR/$rel" ]] && in_manifest "$rel"; then
    pass "Required runtime file present and included in upload manifest: $rel"
  elif [[ ! -f "$PKG_DIR/$rel" ]]; then
    fail "Missing required runtime file on disk: $rel"
  else
    fail "Required runtime file excluded from upload manifest: $rel"
  fi
done

# 4. Verify server entrypoint syntax
if [[ -f "$PKG_DIR/dist/server/index.js" ]] && command -v node >/dev/null 2>&1; then
  if node --check "$PKG_DIR/dist/server/index.js" 2>/dev/null; then
    pass "Server entrypoint syntax check passed (dist/server/index.js)"
  else
    fail "Server entrypoint failed node --check"
  fi
fi

# 5. Verify JS & CSS entrypoints referenced by dist/client/index.html exist AND are in the upload manifest
if [[ -f "$PKG_DIR/dist/client/index.html" ]]; then
  JS_REF="$(grep -oE '/assets/[^"]+\.js' "$PKG_DIR/dist/client/index.html" | head -n 1 || true)"
  CSS_REF="$(grep -oE '/assets/[^"]+\.css' "$PKG_DIR/dist/client/index.html" | head -n 1 || true)"

  if [[ -z "$JS_REF" ]]; then
    fail "No JS bundle reference found in dist/client/index.html"
  else
    JS_REL="dist/client${JS_REF}"
    if [[ -f "$PKG_DIR/$JS_REL" ]] && in_manifest "$JS_REL"; then
      pass "Referenced JS bundle exists and is in upload manifest: $JS_REL"
    else
      fail "Referenced JS bundle missing or excluded from upload manifest: $JS_REL"
    fi
  fi

  if [[ -z "$CSS_REF" ]]; then
    fail "No CSS bundle reference found in dist/client/index.html"
  else
    CSS_REL="dist/client${CSS_REF}"
    if [[ -f "$PKG_DIR/$CSS_REL" ]] && in_manifest "$CSS_REL"; then
      pass "Referenced CSS bundle exists and is in upload manifest: $CSS_REL"
    else
      fail "Referenced CSS bundle missing or excluded from upload manifest: $CSS_REL"
    fi
  fi
fi

# 6. Verify required game rendering assets are included in the upload manifest
REQUIRED_ASSETS=(
  "dist/client/assets/deeper/environments/crust/excavation.png"
  "dist/client/assets/deeper/characters/pilot/deeper-pilot-idle.png"
)
for asset in "${REQUIRED_ASSETS[@]}"; do
  if [[ -f "$PKG_DIR/$asset" ]] && in_manifest "$asset"; then
    pass "Required rendering asset present and included in upload manifest: $asset"
  else
    fail "Required rendering asset missing or excluded from upload manifest: $asset"
  fi
done

# 7. Verify frontend bundle is clean of emulator/local DB strings
if [[ -d "$PKG_DIR/dist/client" ]]; then
  if grep -rnE 'demo-deeper|connectAuthEmulator|127\.0\.0\.1:9099|USE_LOCAL_DATABASE|POSTGREST_URL' "$PKG_DIR/dist/client" >/dev/null 2>&1; then
    fail "Frontend bundle contains forbidden emulator or local DB strings"
  else
    pass "Frontend bundle clean of emulator/local DB strings"
  fi
fi

# 8. Verify core runtime dependencies are included in the upload manifest
REQUIRED_DEPS=(
  "node_modules/hono/package.json"
  "node_modules/@hono/node-server/package.json"
  "node_modules/firebase-admin/package.json"
  "node_modules/google-auth-library/package.json"
  "node_modules/zod/package.json"
)
DEPS_MISSING=0
for dep in "${REQUIRED_DEPS[@]}"; do
  if [[ ! -f "$PKG_DIR/$dep" ]] || ! in_manifest "$dep"; then
    fail "Required runtime dependency missing or excluded from upload manifest: $dep"
    DEPS_MISSING=1
  fi
done
if [[ "$DEPS_MISSING" -eq 0 ]]; then
  pass "All core runtime dependencies present and included in upload manifest"
fi

# 9. Verify dev-only packages are NOT included in the upload manifest
DEV_PKG_FOUND=0
for devpkg in playwright vitest vite firebase-tools typescript; do
  if grep -qE "^node_modules/${devpkg}/" "$TMP_LIST"; then
    fail "Dev-only dependency included in upload manifest: node_modules/$devpkg/ (run npm prune --omit=dev)"
    DEV_PKG_FOUND=1
  fi
done
if [[ "$DEV_PKG_FOUND" -eq 0 ]]; then
  pass "No dev-only dependencies included in upload manifest"
fi

# 10. Reject forbidden dev/test/emulator/secret/artwork-archive artifacts in upload manifest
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
  '\.(psd|ase|aseprite|xcf|zip|tar|gz|webm|mp4)$'
  '(^|/)firebase\.json$'
)
FORBIDDEN_FOUND=0
for pat in "${FORBIDDEN_PATTERNS[@]}"; do
  if grep -E "$pat" "$TMP_LIST" >/dev/null 2>&1; then
    fail "Upload manifest includes forbidden artifact matching: $pat"
    FORBIDDEN_FOUND=1
  fi
done
if [[ "$FORBIDDEN_FOUND" -eq 0 ]]; then
  pass "No forbidden dev/test/emulator/secret/archive artifacts in upload manifest"
fi

# 11. Measure BOTH extracted size of the exact upload manifest and compressed .tar.gz size
MISSING_MANIFEST_FILES=0
while IFS= read -r relpath; do
  if [[ ! -e "$PKG_DIR/$relpath" ]]; then
    MISSING_MANIFEST_FILES=$((MISSING_MANIFEST_FILES + 1))
  fi
done < "$TMP_LIST"

if [[ "$MISSING_MANIFEST_FILES" -gt 0 ]]; then
  fail "Upload manifest references $MISSING_MANIFEST_FILES non-existent file(s)"
else
  EXTRACTED_BYTES="$(
    cd "$PKG_DIR"
    # Portable byte sum across the exact upload manifest files (macOS & Linux)
    node -e '
      const fs = require("node:fs");
      const list = fs.readFileSync(process.argv[1], "utf8").split(/\r?\n/).filter(Boolean);
      let total = 0;
      for (const f of list) {
        try { total += fs.lstatSync(f).size; } catch {}
      }
      process.stdout.write(String(total));
    ' "$TMP_LIST"
  )"
  EXTRACTED_MB="$(( (EXTRACTED_BYTES + 1048575) / 1048576 ))"

  tar -czf "$TMP_TAR" -C "$PKG_DIR" -T "$TMP_LIST"
  ARCHIVE_BYTES="$(wc -c < "$TMP_TAR" | tr -d ' ')"
  ARCHIVE_MB="$(( (ARCHIVE_BYTES + 1048575) / 1048576 ))"

  echo "Package metrics: manifest_files=$MANIFEST_COUNT, extracted=${EXTRACTED_MB} MiB (${EXTRACTED_BYTES} B), compressed_upload=${ARCHIVE_MB} MiB (${ARCHIVE_BYTES} B)"

  if [[ "$ARCHIVE_MB" -le "$MAX_ARCHIVE_MB" ]]; then
    pass "Compressed upload size (${ARCHIVE_MB} MiB) within threshold (${MAX_ARCHIVE_MB} MiB)"
  else
    fail "Compressed upload size (${ARCHIVE_MB} MiB) exceeds threshold (${MAX_ARCHIVE_MB} MiB)"
  fi

  if [[ "$EXTRACTED_MB" -le "$MAX_EXTRACTED_MB" ]]; then
    pass "Extracted manifest size (${EXTRACTED_MB} MiB) within threshold (${MAX_EXTRACTED_MB} MiB)"
  else
    fail "Extracted manifest size (${EXTRACTED_MB} MiB) exceeds threshold (${MAX_EXTRACTED_MB} MiB)"
  fi
fi

if [[ "$FAILURES" -gt 0 ]]; then
  echo "PACKAGE VERIFICATION FAILED ($FAILURES issue(s))." >&2
  exit 1
fi

echo "PACKAGE VERIFICATION PASSED."
exit 0
