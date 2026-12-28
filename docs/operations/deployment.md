# DEEPER — Production Deployment Runbook

This runbook documents the proven, Starter Tier–compatible production deployment procedure for DEEPER on Google Cloud Run.

## Production Targets
- **Repository**: `https://github.com/acetdecastro/deeper`
- **Google Cloud Project**: `enhanced-coil-54flp` (Starter Tier)
- **Cloud Run Service**: `deeper` (`asia-east1`)
- **Firebase SQL Connect**: `deeper` (`asia-southeast1`)
- **Production URLs**: `https://deeper.cloud.run` (primary custom domain) and `https://deeper-328927087244.asia-east1.run.app` (default Cloud Run URL)

---

## Step 1 — Select & Verify the Approved Commit
1. Fetch the latest `origin/main` and confirm the reviewed PR merge commit SHA:
   ```bash
   git fetch origin main
   git log -n 5 --oneline FETCH_HEAD
   ```
2. Record the currently serving Cloud Run revision for rollback:
   ```bash
   gcloud run services describe deeper \
     --project="enhanced-coil-54flp" --billing-project="enhanced-coil-54flp" \
     --region="asia-east1" \
     --format="value(status.latestReadyRevisionName)" --quiet
   ```
3. Check for unapplied SQL migrations before deploying application code:
   ```bash
   gcloud alpha firebase sql services describe deeper \
     --project="enhanced-coil-54flp" --billing-project="enhanced-coil-54flp" \
     --location="asia-southeast1" \
     --format="json(migrations[].version,migrations[].name)" --quiet
   ```
   If new `sql/migrations/*.sql` files exist and are authorized for the release, apply them **before** deploying the application:
   ```bash
   gcloud alpha firebase sql services update deeper \
     --project="enhanced-coil-54flp" --billing-project="enhanced-coil-54flp" \
     --location="asia-southeast1" --sql-source-dir=sql/ --quiet
   ```

---

## Step 2 — Prepare an Isolated Clean Checkout
Use a detached `git worktree` pinned to the exact approved SHA so local development branches and uncommitted work are untouched:

```bash
RELEASE_SHA="<APPROVED_COMMIT_SHA>"
WORKTREE="/tmp/deeper-release-${RELEASE_SHA:0:7}"
rm -rf "$WORKTREE"
git worktree add --detach "$WORKTREE" "$RELEASE_SHA"
```

Copy the gitignored production `.env.local` (containing only the 6 public `VITE_FIREBASE_*` keys) into `$WORKTREE/.env.local`.

---

## Step 3 — Preflight, Build & Test
1. Run read-only preflight validation:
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

## Step 4 — Prune & Verify Production Package
1. Remove `.env.local` (Vite has already inlined `VITE_FIREBASE_*` into `dist/client/`) and prune dev dependencies:
   ```bash
   rm -f "$WORKTREE/.env.local"
   npm --prefix "$WORKTREE" prune --omit=dev
   ```
2. Validate runtime files, assets, absence of dev/emulator artifacts, and package size (< 250 MiB Starter Tier limit):
   ```bash
   bash ops/release/verify-package.sh --dir "$WORKTREE"
   ```

---

## Step 5 — Deploy to Cloud Run (Starter Tier)
Deploy from `$WORKTREE` using `--no-build --base-image=nodejs22 --run-upload --max=1 --no-cpu-boost`:

```bash
(
  cd "$WORKTREE"
  CLOUDSDK_CORE_INTERACTIVE_UX_STYLE=OFF gcloud alpha run deploy deeper \
    --project="enhanced-coil-54flp" \
    --billing-project="enhanced-coil-54flp" \
    --source . --no-build --base-image=nodejs22 --run-upload \
    --region=asia-east1 --allow-unauthenticated \
    --max=1 --no-cpu-boost \
    --set-env-vars="FIREBASE_PROJECT_ID=enhanced-coil-54flp,SQL_CONNECT_LOCATION=asia-southeast1,SQL_CONNECT_SERVICE_ID=deeper,MAX_DIG_RAW_POWER=1000000,MAX_DIG_BATCH_METERS=10000" \
    --labels=managed-by=antigravity --quiet
)
```

---

## Step 6 — Post-Deploy Verification & Cleanup
1. Confirm the new revision is `Ready: True`:
   ```bash
   gcloud run services describe deeper \
     --project="enhanced-coil-54flp" --billing-project="enhanced-coil-54flp" \
     --region="asia-east1" --format="yaml(status.latestReadyRevisionName,status.conditions)" --quiet
   ```
2. Run the read-only production smoke test:
   ```bash
   bash ops/release/smoke-test.sh https://deeper.cloud.run
   ```
3. Check revision logs for warnings or errors:
   ```bash
   gcloud logging read \
     'resource.type="cloud_run_revision" AND resource.labels.service_name="deeper" AND severity>=WARNING' \
     --project="enhanced-coil-54flp" --billing-project="enhanced-coil-54flp" \
     --limit=20 --format="value(timestamp,severity,textPayload)" --quiet
   ```
4. Remove the temporary worktree:
   ```bash
   git worktree remove --force "$WORKTREE"
   ```
