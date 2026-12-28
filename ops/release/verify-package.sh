#!/usr/bin/env bash
# DEEPER — Read-Only Production Package Verification (macOS & Linux portable)
# Strictly validates the actual Cloud Run upload manifest, manifest path safety,
# required runtime files, every referenced JS/CSS/modulepreload entrypoint,
# rendering assets, dependencies, credential/forbidden artifacts, and sizes.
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

if ! command -v node >/dev/null 2>&1; then
  fail "Missing required tool: node"
  echo "PACKAGE VERIFICATION FAILED ($FAILURES issue(s))." >&2
  exit 1
fi

# 1. Obtain the actual upload manifest (fail closed in production mode)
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

# 3. Validate manifest paths and entry types before any file reads or packaging
# Reject absolute paths, parent-directory traversal, directory entries,
# symlinks to directories, dangling symlinks, and paths resolving outside PKG_DIR.
PATH_ERRORS="$(node -e '
  const fs = require("node:fs");
  const path = require("node:path");
  const root = fs.realpathSync(process.argv[1]);
  const lines = fs.readFileSync(process.argv[2], "utf8").split(/\r?\n/).filter(Boolean);
  const errors = [];
  for (const raw of lines) {
    if (raw.startsWith("/") || /^[A-Za-z]:[\\/]/.test(raw)) {
      errors.push("absolute path: " + raw);
      continue;
    }
    if (raw.includes("\\") || raw.includes("\0")) {
      errors.push("invalid path character: " + raw);
      continue;
    }
    const normalized = raw.replace(/\/+$/, "");
    const segments = normalized.split("/");
    if (segments.includes("..")) {
      errors.push("parent traversal: " + raw);
      continue;
    }
    const candidate = path.resolve(root, normalized);
    if (candidate !== root && !candidate.startsWith(root + path.sep)) {
      errors.push("escapes release root: " + raw);
      continue;
    }
    let lstat;
    try {
      lstat = fs.lstatSync(candidate);
    } catch {
      continue; // missing files are reported in missing-file check
    }
    if (lstat.isDirectory()) {
      errors.push("directory entry not permitted: " + raw);
      continue;
    }
    if (!lstat.isFile() && !lstat.isSymbolicLink()) {
      errors.push("unsupported non-file entry: " + raw);
      continue;
    }
    let real;
    try {
      real = fs.realpathSync(candidate);
    } catch {
      if (lstat.isSymbolicLink()) {
        errors.push("dangling symlink not permitted: " + raw);
      } else {
        errors.push("failed to resolve canonical path: " + raw);
      }
      continue;
    }
    if (real !== root && !real.startsWith(root + path.sep)) {
      if (lstat.isSymbolicLink()) {
        errors.push("symlink resolves outside release root: " + raw);
      } else {
        errors.push("resolves outside release root: " + raw);
      }
      continue;
    }
    if (lstat.isSymbolicLink()) {
      let targetStat;
      try {
        targetStat = fs.statSync(real);
      } catch {
        errors.push("failed to stat symlink target: " + raw);
        continue;
      }
      if (targetStat.isDirectory()) {
        errors.push("symlink to directory not permitted: " + raw);
        continue;
      }
      if (!targetStat.isFile()) {
        errors.push("symlink to unsupported non-file entry: " + raw);
        continue;
      }
    }
  }
  if (errors.length > 0) {
    process.stdout.write(errors.slice(0, 10).join("\n"));
  }
' "$PKG_DIR" "$TMP_LIST")"

if [[ -n "$PATH_ERRORS" ]]; then
  while IFS= read -r err; do
    fail "Unsafe manifest entry rejected ($err)"
  done <<< "$PATH_ERRORS"
  echo "PACKAGE VERIFICATION FAILED ($FAILURES issue(s))." >&2
  exit 1
else
  pass "All $MANIFEST_COUNT manifest entries are individual files/file-symlinks confined to release directory"
fi

in_manifest() {
  local target="$1"
  grep -Fxq "$target" "$TMP_LIST"
}

# 4. Verify required runtime files exist on disk AND are included in the upload manifest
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

# 5. Verify server entrypoint syntax
if [[ -f "$PKG_DIR/dist/server/index.js" ]]; then
  if node --check "$PKG_DIR/dist/server/index.js" 2>/dev/null; then
    pass "Server entrypoint syntax check passed (dist/server/index.js)"
  else
    fail "Server entrypoint failed node --check"
  fi
fi

# 6. Verify EVERY local JS, CSS, and modulepreload entrypoint referenced in dist/client/index.html
if [[ -f "$PKG_DIR/dist/client/index.html" ]]; then
  ENTRYPOINTS_FILE="$TMP_DIR/entrypoints.tsv"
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

    function addLocal(kind, ref) {
      if (!ref) return;
      const trimmed = ref.trim();
      if (/^(https?:)?\/\//i.test(trimmed) || /^(data|blob|javascript):/i.test(trimmed)) return;
      const clean = trimmed.split(/[?#]/)[0].replace(/^\/+/, "").replace(/^\.\//, "");
      if (!clean) return;
      const key = kind + "\t" + clean;
      if (!seen.has(key)) {
        seen.add(key);
        out.push(key);
      }
    }

    const scriptRe = /<script\b[^>]*>/gi;
    let m;
    while ((m = scriptRe.exec(html)) !== null) {
      const attrs = parseAttrs(m[0]);
      if (attrs.src) addLocal("js", attrs.src);
    }

    const linkRe = /<link\b[^>]*>/gi;
    while ((m = linkRe.exec(html)) !== null) {
      const attrs = parseAttrs(m[0]);
      const rel = (attrs.rel || "").toLowerCase().split(/\s+/);
      if (attrs.href && rel.includes("stylesheet")) {
        addLocal("css", attrs.href);
      } else if (attrs.href && rel.includes("modulepreload")) {
        addLocal("modulepreload", attrs.href);
      }
    }

    if (out.length > 0) process.stdout.write(out.join("\n") + "\n");
  ' "$PKG_DIR/dist/client/index.html" > "$ENTRYPOINTS_FILE"

  JS_COUNT=0
  CSS_COUNT=0
  PRELOAD_COUNT=0
  while IFS=$'\t' read -r kind relpath; do
    [[ -z "$kind" ]] && continue
    case "$kind" in
      js) JS_COUNT=$((JS_COUNT + 1)) ;;
      css) CSS_COUNT=$((CSS_COUNT + 1)) ;;
      modulepreload) PRELOAD_COUNT=$((PRELOAD_COUNT + 1)) ;;
    esac

    if [[ "$relpath" == *".."* ]]; then
      fail "Unsafe frontend $kind reference in index.html: $relpath"
      continue
    fi

    FULL_REL="dist/client/${relpath}"
    if [[ -f "$PKG_DIR/$FULL_REL" ]] && in_manifest "$FULL_REL"; then
      pass "Referenced $kind entrypoint exists and is in upload manifest: $FULL_REL"
    elif [[ ! -f "$PKG_DIR/$FULL_REL" ]]; then
      fail "Referenced $kind entrypoint missing on disk: $FULL_REL"
    else
      fail "Referenced $kind entrypoint excluded from upload manifest: $FULL_REL"
    fi
  done < "$ENTRYPOINTS_FILE"

  if [[ "$JS_COUNT" -eq 0 ]]; then
    fail "No local JS entrypoint reference found in dist/client/index.html"
  fi
  if [[ "$CSS_COUNT" -eq 0 ]]; then
    fail "No local CSS entrypoint reference found in dist/client/index.html"
  fi
fi

# 7. Verify required game rendering assets are included in the upload manifest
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

# 8. Verify frontend bundle is clean of emulator/local DB strings
if [[ -d "$PKG_DIR/dist/client" ]]; then
  if grep -rnE 'demo-deeper|connectAuthEmulator|127\.0\.0\.1:9099|USE_LOCAL_DATABASE|POSTGREST_URL' "$PKG_DIR/dist/client" >/dev/null 2>&1; then
    fail "Frontend bundle contains forbidden emulator or local DB strings"
  else
    pass "Frontend bundle clean of emulator/local DB strings"
  fi
fi

# 9. Verify core runtime dependencies are included in the upload manifest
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

# 10. Verify dev-only packages are NOT included in the upload manifest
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

# 11. Reject forbidden dev/test/emulator/credential/archive artifacts in upload manifest
FORBIDDEN_PATTERNS=(
  '(^|/)\.env($|\.)'
  '^\.local/'
  '(^|/)\.firebase/'
  '(^|/)\.gcloud/'
  '(^|/)\.config/gcloud/'
  '(^|/)\.aws/'
  '(^|/)\.ssh/'
  '^playwright-report/'
  '^test-results/'
  '^scripts/'
  '^tests/'
  '^sql/'
  '\.log(\.|$)'
  '\.(psd|ase|aseprite|xcf|zip|tar|gz|webm|mp4)$'
  '(^|/)firebase\.json$'
  '(^|/)service-account\.json$'
  '(^|/)service-account-[^/]+\.json$'
  '(^|/)[^/]*firebase-adminsdk[^/]*\.json$'
  '(^|/)application_default_credentials\.json$'
  '(^|/)credentials\.json$'
  '(^|/)id_(rsa|dsa|ecdsa|ed25519)(\.|$)'
  '\.(key|p12|pfx|jks|keystore)$'
  '(^|/)[^/]*private[^/]*\.(pem|key|json)$'
)
FORBIDDEN_FOUND=0
for pat in "${FORBIDDEN_PATTERNS[@]}"; do
  if grep -iE "$pat" "$TMP_LIST" >/dev/null 2>&1; then
    fail "Upload manifest includes forbidden/credential artifact matching: $pat"
    FORBIDDEN_FOUND=1
  fi
done

# Content-based private key & service-account material check on non-node_modules files
# (Avoids blanket rejection of legitimate runtime JSON or public certs in node_modules; never prints contents.)
SECRET_CONTENT_HITS="$(node -e '
  const fs = require("node:fs");
  const path = require("node:path");
  const root = process.argv[1];
  const lines = fs.readFileSync(process.argv[2], "utf8").split(/\r?\n/).filter(Boolean);
  const keyRe = /-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED )?PRIVATE KEY-----/;
  const saRe = /"type"\s*:\s*"service_account"/;
  const hits = [];
  for (const rel of lines) {
    if (rel.startsWith("node_modules/")) continue;
    const full = path.join(root, rel);
    let stat;
    try { stat = fs.lstatSync(full); } catch { continue; }
    if (!stat.isFile() || stat.size === 0 || stat.size > 2 * 1024 * 1024) continue;
    let buf;
    try { buf = fs.readFileSync(full); } catch { continue; }
    if (buf.includes(0)) continue; // skip binary files
    const text = buf.toString("utf8");
    if (keyRe.test(text)) {
      hits.push("private key material in " + rel);
    } else if (rel.toLowerCase().endsWith(".json") && saRe.test(text)) {
      hits.push("service account credential JSON in " + rel);
    }
  }
  if (hits.length > 0) process.stdout.write(hits.slice(0, 10).join("\n"));
' "$PKG_DIR" "$TMP_LIST")"

if [[ -n "$SECRET_CONTENT_HITS" ]]; then
  while IFS= read -r hit; do
    fail "Upload manifest contains sensitive credential material ($hit)"
  done <<< "$SECRET_CONTENT_HITS"
  FORBIDDEN_FOUND=1
fi

if [[ "$FORBIDDEN_FOUND" -eq 0 ]]; then
  pass "No forbidden dev/test/emulator/credential/archive artifacts in upload manifest"
fi

# 12. Measure BOTH extracted size of the exact upload manifest and compressed .tar.gz size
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

  COPYFILE_DISABLE=1 tar -czf "$TMP_TAR" -C "$PKG_DIR" -T "$TMP_LIST"

  # Verify final archive inventory matches the validated manifest bidirectionally
  TMP_ARCHIVE_LIST="$TMP_DIR/archive-inventory.txt"
  tar -tzf "$TMP_TAR" | sed 's#^\./##' | awk 'NF > 0' > "$TMP_ARCHIVE_LIST"
  ARCHIVE_DIFF="$(node -e '
    const fs = require("node:fs");
    const manifestList = fs.readFileSync(process.argv[1], "utf8").split(/\r?\n/).filter(Boolean);
    const archivedList = fs.readFileSync(process.argv[2], "utf8").split(/\r?\n/).filter(Boolean);
    const manifestSet = new Set(manifestList);
    const archivedSet = new Set(archivedList);
    const issues = [];
    for (const entry of archivedList) {
      if (!manifestSet.has(entry)) issues.push("unexpected\t" + entry);
    }
    for (const entry of manifestList) {
      if (!archivedSet.has(entry)) issues.push("missing\t" + entry);
    }
    if (issues.length > 0) {
      process.stdout.write(issues.slice(0, 20).join("\n"));
    }
  ' "$TMP_LIST" "$TMP_ARCHIVE_LIST")"
  if [[ -n "$ARCHIVE_DIFF" ]]; then
    while IFS=$'\t' read -r kind entry; do
      if [[ "$kind" == "unexpected" ]]; then
        fail "Archive contains unlisted entry not in validated manifest: $entry"
      else
        fail "Archive missing validated manifest entry: $entry"
      fi
    done <<< "$ARCHIVE_DIFF"
  else
    pass "Final archive inventory matches validated manifest ($MANIFEST_COUNT entries)"
  fi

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
