#!/usr/bin/env bash
# DEEPER — Read-Only Release Preflight Validation
# Never enables billing, APIs, or services and never prints secret values.
set -euo pipefail

EXPECTED_REPO="acetdecastro/deeper"
EXPECTED_PROJECT="enhanced-coil-54flp"
EXPECTED_SERVICE="deeper"
EXPECTED_REGION="asia-east1"
EXPECTED_COMMIT=""
REPO_DIR="."
SKIP_GCLOUD=0

usage() {
  cat <<'EOF'
Usage: ops/release/preflight.sh [options]

Options:
  --dir <path>              Repository directory to inspect (default: .)
  --expected-commit <sha>   Required HEAD commit SHA (prefix or full 40-char)
  --project <project-id>    Expected GCP project (default: enhanced-coil-54flp)
  --service <service-name>  Expected Cloud Run service (default: deeper)
  --region <region>         Expected Cloud Run region (default: asia-east1)
  --skip-gcloud             Skip live gcloud project/service checks (offline fixture mode)
  -h, --help                Show this help
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dir) REPO_DIR="$2"; shift 2 ;;
    --expected-commit) EXPECTED_COMMIT="$2"; shift 2 ;;
    --project) EXPECTED_PROJECT="$2"; shift 2 ;;
    --service) EXPECTED_SERVICE="$2"; shift 2 ;;
    --region) EXPECTED_REGION="$2"; shift 2 ;;
    --skip-gcloud) SKIP_GCLOUD=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "ERROR: Unknown argument: $1" >&2; usage >&2; exit 2 ;;
  esac
done

FAILURES=0
pass() { printf '[PASS] %s\n' "$1"; }
fail() { printf '[FAIL] %s\n' "$1" >&2; FAILURES=$((FAILURES + 1)); }
warn() { printf '[WARN] %s\n' "$1"; }

echo "=== DEEPER Release Preflight (read-only) ==="

# 1. Required CLI tools
for tool in git node npm curl jq tar; do
  if command -v "$tool" >/dev/null 2>&1; then
    pass "Tool available: $tool"
  else
    fail "Missing required tool: $tool"
  fi
done

if [[ "$SKIP_GCLOUD" -eq 0 ]]; then
  if command -v gcloud >/dev/null 2>&1; then
    pass "Tool available: gcloud"
  else
    fail "Missing required tool: gcloud"
  fi
fi

# 2. Git repository & clean working tree
if [[ ! -d "$REPO_DIR" ]] || ! git -C "$REPO_DIR" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  fail "Not a Git repository: $REPO_DIR"
else
  REMOTE_URL="$(git -C "$REPO_DIR" remote get-url origin 2>/dev/null || true)"
  if [[ "$REMOTE_URL" == *"$EXPECTED_REPO"* ]]; then
    pass "Git origin matches $EXPECTED_REPO"
  else
    fail "Git origin ($REMOTE_URL) does not match expected $EXPECTED_REPO"
  fi

  DIRTY="$(git -C "$REPO_DIR" status --porcelain)"
  if [[ -z "$DIRTY" ]]; then
    pass "Git working tree is clean"
  else
    fail "Git working tree has uncommitted changes"
  fi

  HEAD_SHA="$(git -C "$REPO_DIR" rev-parse HEAD)"
  if [[ -n "$EXPECTED_COMMIT" ]]; then
    if [[ "$HEAD_SHA" == "$EXPECTED_COMMIT"* ]]; then
      pass "HEAD matches expected commit ($HEAD_SHA)"
    else
      fail "HEAD ($HEAD_SHA) does not match expected commit ($EXPECTED_COMMIT)"
    fi
  else
    pass "HEAD commit: $HEAD_SHA"
  fi
fi

# 3. Check for accidental emulator or local DB flags in environment or .env.local
FORBIDDEN_VARS=(
  "VITE_USE_FIREBASE_EMULATOR"
  "FIREBASE_AUTH_EMULATOR_HOST"
  "USE_LOCAL_DATABASE"
  "POSTGREST_URL"
)
for var in "${FORBIDDEN_VARS[@]}"; do
  val="${!var:-}"
  if [[ -n "$val" ]]; then
    fail "Forbidden local/emulator environment variable is set: $var"
  fi
done
pass "No forbidden emulator/local DB flags in active shell environment"

ENV_FILE="$REPO_DIR/.env.local"
if [[ -f "$ENV_FILE" ]]; then
  REQUIRED_VITE_KEYS=(
    "VITE_FIREBASE_API_KEY"
    "VITE_FIREBASE_AUTH_DOMAIN"
    "VITE_FIREBASE_PROJECT_ID"
    "VITE_FIREBASE_STORAGE_BUCKET"
    "VITE_FIREBASE_MESSAGING_SENDER_ID"
    "VITE_FIREBASE_APP_ID"
  )
  for key in "${REQUIRED_VITE_KEYS[@]}"; do
    if grep -qE "^${key}=.+" "$ENV_FILE"; then
      pass "Production web config key present in .env.local: $key"
    else
      fail "Missing or empty key in .env.local: $key"
    fi
  done

  if grep -qE '^(VITE_USE_FIREBASE_EMULATOR|FIREBASE_AUTH_EMULATOR_HOST|USE_LOCAL_DATABASE|POSTGREST_URL)=' "$ENV_FILE"; then
    fail ".env.local contains forbidden emulator/local DB keys"
  fi
  if grep -qE 'demo-deeper|127\.0\.0\.1:9099|localhost:9099' "$ENV_FILE"; then
    fail ".env.local contains demo/emulator values"
  fi
else
  warn ".env.local not present in $REPO_DIR (ensure VITE_FIREBASE_* are provided at Vite build time)"
fi

# 4. Required workspace config files
for req in package.json package-lock.json .gcloudignore; do
  if [[ -f "$REPO_DIR/$req" ]]; then
    pass "Required file present: $req"
  else
    fail "Missing required file: $req"
  fi
done

# 5. Live gcloud Starter Tier, project, and Cloud Run service checks (read-only)
if [[ "$SKIP_GCLOUD" -eq 0 ]] && command -v gcloud >/dev/null 2>&1; then
  ACTIVE_PROJECT="$(gcloud config get project --quiet 2>/dev/null || true)"
  if [[ "$ACTIVE_PROJECT" == "$EXPECTED_PROJECT" ]]; then
    pass "Active gcloud project matches $EXPECTED_PROJECT"
  else
    fail "Active gcloud project ($ACTIVE_PROJECT) does not match expected $EXPECTED_PROJECT"
  fi

  ST_TAG="$(gcloud resource-manager tags bindings list \
    --parent="//cloudresourcemanager.googleapis.com/projects/${EXPECTED_PROJECT}" \
    --effective \
    --filter="namespacedTagValue=google/system:managedBy/GCP-SaaS" \
    --format="value(namespacedTagValue)" --quiet 2>/dev/null || true)"
  if [[ "$ST_TAG" == "google/system:managedBy/GCP-SaaS" ]]; then
    pass "Project $EXPECTED_PROJECT confirmed on Google Cloud Starter Tier"
  else
    fail "Starter Tier tag not confirmed on project $EXPECTED_PROJECT"
  fi

  CURRENT_REV="$(gcloud run services describe "$EXPECTED_SERVICE" \
    --project="$EXPECTED_PROJECT" --billing-project="$EXPECTED_PROJECT" \
    --region="$EXPECTED_REGION" \
    --format="value(status.latestReadyRevisionName)" --quiet 2>/dev/null || true)"
  if [[ -n "$CURRENT_REV" ]]; then
    pass "Cloud Run service $EXPECTED_SERVICE ($EXPECTED_REGION) reachable; current revision: $CURRENT_REV"
  else
    fail "Could not inspect Cloud Run service $EXPECTED_SERVICE in $EXPECTED_REGION"
  fi
fi

if [[ "$FAILURES" -gt 0 ]]; then
  echo "PREFLIGHT FAILED ($FAILURES issue(s))." >&2
  exit 1
fi

echo "PREFLIGHT PASSED."
exit 0
