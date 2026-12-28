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

1. Fetch `origin/main` and confirm the exact reviewed 40-character commit SHA:
   ```bash
   git fetch origin main
   git log -n 5 --oneline FETCH_HEAD
   ```
2. Record the currently serving Cloud Run revision, traffic allocation, and existing environment variable **names** (never print secret values):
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

---

## Step 2 — Fail-Fast Isolated Build, Validation, Migration Gate & Deploy

> [!IMPORTANT]
> - **Fail-fast execution**: The release sequence below runs inside a strict `set -euo pipefail` subshell. Any failure in worktree creation, `.env.local` copy, `preflight.sh`, `npm ci`, `npm test`, `npm run typecheck`, `npm run build`, `npm prune`, `verify-package.sh`, or directory verification aborts immediately before `gcloud alpha run deploy` is reached.
> - **Exit-code–preserving cleanup**: The `EXIT` trap removes `$WORKTREE` while preserving the original non-zero exit code (`rc=$?; ...; exit "$rc"`), so cleanup never conceals a failed step.
> - **Environment-variable preservation**: **Omit `--set-env-vars`** during ordinary application-only deployments. Cloud Run's `--set-env-vars` replaces the entire environment variable set and deletes any omitted keys. Only pass `--update-env-vars="KEY=VALUE"` when an explicit configuration change is authorized.
> - **Migration provenance**: Never inspect or apply SQL migrations from an unrelated active checkout. Always compare and (if explicitly authorized) apply migrations from **`"$WORKTREE/sql"`** after the exact reviewed `$RELEASE_SHA` worktree has been created and validated by `preflight.sh`.

### Optional: Explicitly Authorized SQL Connect Migrations (From Verified `$WORKTREE/sql` Only)

Before deploying an application release that depends on new schema/RPC migrations:
1. Create and preflight-validate `$WORKTREE` pinned to `$RELEASE_SHA` first (see the fail-fast block below).
2. Compare applied production migrations against `"$WORKTREE/sql/migrations/"`:
   ```bash
   gcloud alpha firebase sql services describe deeper \
     --project="enhanced-coil-54flp" --billing-project="enhanced-coil-54flp" \
     --location="asia-southeast1" \
     --format="json(migrations[].version,migrations[].name)" --quiet
   ls -1 "$WORKTREE/sql/migrations"
   ```
3. Only if new migrations exist in `"$WORKTREE/sql/migrations"` **and** are explicitly authorized for this release, apply them from `"$WORKTREE/sql"` before deploying the application:
   ```bash
   gcloud alpha firebase sql services update deeper \
     --project="enhanced-coil-54flp" --billing-project="enhanced-coil-54flp" \
     --location="asia-southeast1" \
     --sql-source-dir="$WORKTREE/sql" --quiet
   ```
4. **Database compatibility & rollback limitations**:
   - Firebase SQL Connect migrations are **forward-only and immutable**. Never edit, delete, or destructively revert applied migrations.
   - Author migrations to be additive and backwards-compatible (for example, default parameters on updated PostgreSQL RPCs) so the currently serving revision stays healthy during rollout and remains safe as an application rollback target.

### Complete Fail-Fast Release Block

Set `RELEASE_SHA` and `PROD_ENV_LOCAL` (path to the gitignored production `.env.local` containing only the 6 public `VITE_FIREBASE_*` keys for `enhanced-coil-54flp`) and execute:

```bash
RELEASE_SHA="<EXACT_REVIEWED_40_CHAR_SHA>"
PROD_ENV_LOCAL="/path/to/production/.env.local"
OPS_DIR="$(pwd)/ops/release"

(
  set -euo pipefail

  WORKTREE="$(mktemp -d "${TMPDIR:-/tmp}/deeper-release.XXXXXX")"
  cleanup() {
    local rc=$?
    if [[ -n "${WORKTREE:-}" && -d "$WORKTREE" ]]; then
      git worktree remove --force "$WORKTREE" >/dev/null 2>&1 || true
      rm -rf "$WORKTREE" >/dev/null 2>&1 || true
    fi
    exit "$rc"
  }
  trap cleanup EXIT INT TERM

  # 1. Isolated checkout pinned to exact reviewed SHA
  git worktree add --detach "$WORKTREE" "$RELEASE_SHA"

  # 2. Stage production Vite config (rejects unexpected .env* overrides in preflight)
  test -f "$PROD_ENV_LOCAL"
  cp "$PROD_ENV_LOCAL" "$WORKTREE/.env.local"

  # 3. Read-only preflight on exact release worktree
  bash "$OPS_DIR/preflight.sh" \
    --dir "$WORKTREE" \
    --expected-commit "$RELEASE_SHA"

  # 4. Migration provenance gate: verify no unauthorized unapplied migrations exist in $WORKTREE/sql
  #    (If a migration IS authorized, apply with --sql-source-dir="$WORKTREE/sql" here before step 5.)

  # 5. Clean install, tests, typecheck, and production build
  npm --prefix "$WORKTREE" ci --no-audit --no-fund
  npm --prefix "$WORKTREE" test
  npm --prefix "$WORKTREE" run typecheck
  npm --prefix "$WORKTREE" run build

  # 6. Remove staged .env.local (inlined by Vite) and prune dev dependencies
  rm -f "$WORKTREE/.env.local"
  npm --prefix "$WORKTREE" prune --omit=dev

  # 7. Verify exact gcloud upload manifest, entrypoints, assets, credentials, and sizes
  bash "$OPS_DIR/verify-package.sh" --dir "$WORKTREE"

  # 8. Enter verified release directory and confirm runtime entrypoints before deploy
  cd "$WORKTREE"
  test "$(pwd -P)" = "$(cd "$WORKTREE" && pwd -P)"
  test -f dist/server/index.js
  test -f dist/client/index.html

  # 9. Deploy to Cloud Run (omit --set-env-vars to preserve existing production env vars)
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

## Step 3 — Post-Deployment Verification

Run only after the fail-fast release block above exits `0`:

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
