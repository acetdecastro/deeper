# DEEPER — Production Deployment Runbook

This runbook documents the proven, Starter Tier–compatible production deployment procedure for DEEPER on Google Cloud Run.

## Production Targets
- **Repository**: `https://github.com/acetdecastro/deeper`
- **Google Cloud Project**: `enhanced-coil-54flp` (Starter Tier)
- **Cloud Run Service**: `deeper` (`asia-east1`)
- **Firebase SQL Connect**: `deeper` (`asia-southeast1`)
- **Production URLs**: `https://deeper.cloud.run` (primary custom domain) and `https://deeper-328927087244.asia-east1.run.app` (default Cloud Run URL)

---

## Step 1 — Select Reviewed Commit & Capture Pre-Deploy Baseline

1. Fetch `origin/main` and verify the exact reviewed 40-character commit SHA:
   ```bash
   git fetch origin main
   git log -n 5 --oneline FETCH_HEAD
   RELEASE_SHA="<EXACT_REVIEWED_40_CHAR_SHA>"
   ```
2. Record the currently serving Cloud Run revision, traffic allocation, and existing environment variable **names** (never print values):
   ```bash
   PREV_REV="$(gcloud run services describe deeper \
     --project="enhanced-coil-54flp" --billing-project="enhanced-coil-54flp" \
     --region="asia-east1" \
     --format="value(status.latestReadyRevisionName)" --quiet)"

   gcloud run services describe deeper \
     --project="enhanced-coil-54flp" --billing-project="enhanced-coil-54flp" \
     --region="asia-east1" \
     --format="json(status.latestReadyRevisionName,status.traffic)" --quiet

   gcloud run revisions describe "$PREV_REV" \
     --project="enhanced-coil-54flp" --billing-project="enhanced-coil-54flp" \
     --region="asia-east1" \
     --format="json(spec.containers[0].env[].name)" --quiet
   ```
3. Check for unapplied SQL migrations before deploying application code:
   ```bash
   gcloud alpha firebase sql services describe deeper \
     --project="enhanced-coil-54flp" --billing-project="enhanced-coil-54flp" \
     --location="asia-southeast1" \
     --format="json(migrations[].version,migrations[].name)" --quiet
   ```
   If new `sql/migrations/*.sql` files exist and are explicitly authorized for the release, apply them **before** deploying the application:
   ```bash
   gcloud alpha firebase sql services update deeper \
     --project="enhanced-coil-54flp" --billing-project="enhanced-coil-54flp" \
     --location="asia-southeast1" --sql-source-dir=sql/ --quiet
   ```

---

## Step 2 — Prepare a Unique Isolated Worktree

Use a uniquely generated temporary directory (never `rm -rf` a predictable path) so local branches and uncommitted work remain untouched:

```bash
WORKTREE="$(mktemp -d "${TMPDIR:-/tmp}/deeper-release.XXXXXX")"
git worktree add --detach "$WORKTREE" "$RELEASE_SHA"
```

Copy the gitignored production `.env.local` (containing only the 6 public `VITE_FIREBASE_*` keys for `enhanced-coil-54flp`) into `$WORKTREE/.env.local`.

---

## Step 3 — Preflight, Build & Test

1. Run read-only preflight validation against the isolated worktree:
   ```bash
   bash ops/release/preflight.sh \
     --dir "$WORKTREE" \
     --expected-commit "$RELEASE_SHA"
   ```
2. Install locked dependencies, run unit/integration tests, typecheck, and build:
   ```bash
   npm --prefix "$WORKTREE" ci --no-audit --no-fund
   npm --prefix "$WORKTREE" test
   npm --prefix "$WORKTREE" run typecheck
   npm --prefix "$WORKTREE" run build
   ```

---

## Step 4 — Prune & Verify Upload Manifest

1. Remove `.env.local` (Vite has already inlined `VITE_FIREBASE_*` into `dist/client/`) and prune development dependencies:
   ```bash
   rm -f "$WORKTREE/.env.local"
   npm --prefix "$WORKTREE" prune --omit=dev
   ```
2. Validate the exact `gcloud meta list-files-for-upload` manifest (runtime entrypoints, referenced JS/CSS bundles, required PNG assets, core runtime dependencies, absence of forbidden artifacts, and compressed/extracted size limits):
   ```bash
   bash ops/release/verify-package.sh --dir "$WORKTREE"
   ```
   Do **not** proceed if `verify-package.sh` fails.

---

## Step 5 — Deploy to Cloud Run (Preserving Existing Configuration)

> [!IMPORTANT]
> **Omit `--set-env-vars` during ordinary application-only deployments.**
> Cloud Run's `--set-env-vars` replaces the entire environment variable set and removes any existing key omitted from the flag. Omitting env var flags preserves all existing production environment variables on `deeper`.
>
> Only when an environment variable change is **explicitly authorized** should you pass `--update-env-vars="KEY=VALUE"` (which merges without deleting unrelated keys).

Verify the target directory (`cd "$WORKTREE" || exit 1`) and deploy using `--no-build --base-image=nodejs22 --run-upload --max=1 --no-cpu-boost`:

```bash
(
  cd "$WORKTREE" || exit 1
  pwd
  test -f dist/server/index.js && test -f dist/client/index.html || exit 1
  CLOUDSDK_CORE_INTERACTIVE_UX_STYLE=OFF gcloud alpha run deploy deeper \
    --project="enhanced-coil-54flp" \
    --billing-project="enhanced-coil-54flp" \
    --source . --no-build --base-image=nodejs22 --run-upload \
    --region=asia-east1 --allow-unauthenticated \
    --max=1 --no-cpu-boost \
    --labels=managed-by=antigravity --quiet
)
```

---

## Step 6 — Post-Deployment Verification & Safe Cleanup

1. Confirm the new revision is `Ready: True`, receives `100%` traffic, and preserved all existing environment variable names:
   ```bash
   NEW_REV="$(gcloud run services describe deeper \
     --project="enhanced-coil-54flp" --billing-project="enhanced-coil-54flp" \
     --region="asia-east1" \
     --format="value(status.latestReadyRevisionName)" --quiet)"

   gcloud run services describe deeper \
     --project="enhanced-coil-54flp" --billing-project="enhanced-coil-54flp" \
     --region="asia-east1" \
     --format="json(status.latestReadyRevisionName,status.traffic,status.conditions)" --quiet

   gcloud run revisions describe "$NEW_REV" \
     --project="enhanced-coil-54flp" --billing-project="enhanced-coil-54flp" \
     --region="asia-east1" \
     --format="json(spec.containers[0].env[].name)" --quiet
   ```
   Confirm the environment variable name list matches `$PREV_REV` (plus any explicitly authorized `--update-env-vars` additions).

2. Run the read-only production smoke test:
   ```bash
   bash ops/release/smoke-test.sh https://deeper.cloud.run
   ```

3. Check revision-scoped logs for startup health and any warnings or errors:
   ```bash
   gcloud logging read \
     "resource.type=\"cloud_run_revision\" AND resource.labels.service_name=\"deeper\" AND resource.labels.revision_name=\"${NEW_REV}\" AND severity>=WARNING" \
     --project="enhanced-coil-54flp" --billing-project="enhanced-coil-54flp" \
     --limit=20 --format="value(timestamp,severity,textPayload)" --quiet
   ```

4. Safely remove the temporary worktree:
   ```bash
   git worktree remove --force "$WORKTREE"
   rmdir "$WORKTREE" 2>/dev/null || true
   ```
