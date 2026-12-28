# DEEPER — Production Rollback Runbook

This runbook explains how to safely restore a previous healthy DEEPER release on **Google Cloud Starter Tier** without assuming unsupported Cloud Run features, overwriting existing environment variables, masking failed preparation steps, or performing destructive database actions.

---

## 1. Identify the Previous Healthy Revision, Traffic Allocation & Env Baseline

Inspect the active service traffic, list recent Cloud Run revisions, and record existing environment variable **names** (never print values):

```bash
CURRENT_REV="$(gcloud run services describe deeper \
  --project="enhanced-coil-54flp" --billing-project="enhanced-coil-54flp" \
  --region="asia-east1" \
  --format="value(status.latestReadyRevisionName)" --quiet)"

gcloud run services describe deeper \
  --project="enhanced-coil-54flp" --billing-project="enhanced-coil-54flp" \
  --region="asia-east1" \
  --format="json(status.latestReadyRevisionName,status.traffic)" --quiet

gcloud run revisions list \
  --service=deeper \
  --project="enhanced-coil-54flp" --billing-project="enhanced-coil-54flp" \
  --region="asia-east1" --limit=10 \
  --format="table(metadata.name,status.conditions[0].status,metadata.creationTimestamp)" --quiet

gcloud run revisions describe "$CURRENT_REV" \
  --project="enhanced-coil-54flp" --billing-project="enhanced-coil-54flp" \
  --region="asia-east1" \
  --format="json(spec.containers[0].env[].name)" --quiet
```

---

## 2. Starter Tier Constraint on Cloud Run Traffic Splitting

> [!IMPORTANT]
> The project enforces `customConstraints/custom.disallowCloudRunTrafficSplitting`.
> - Partial traffic splits (e.g., 90/10 canary rollouts), revision tags, and `--no-traffic` deployments are **not supported**.
> - Do not attempt multi-revision percentage splits.

---

## 3. Supported Rollback Procedures

### Option A — Fail-Fast Redeploy of the Previous Known-Good Git Commit (Recommended, Always Supported)

Because Starter Tier enforces single-revision 100% traffic and `--no-build --run-upload` deploys complete in ~30 seconds, redeploying the previous verified Git commit SHA from a unique detached worktree is the most reliable rollback path.

> [!IMPORTANT]
> - **Fail-fast execution**: The block below uses `set -euo pipefail` and an exit-code–preserving `EXIT` trap so any failure in worktree creation, `.env.local` staging, `preflight.sh`, `npm ci`, `npm test`, `npm run typecheck`, `npm run build`, `npm prune`, `verify-package.sh`, or directory verification stops immediately before `gcloud alpha run deploy` and never returns a misleading `0` exit code.
> - **Environment-variable preservation**: **Omit `--set-env-vars`** during application rollbacks so Cloud Run preserves all existing production environment variables. Only use `--update-env-vars="KEY=VALUE"` if an explicit configuration change is also authorized.

```bash
PREVIOUS_SHA="<EXACT_PREVIOUS_GOOD_40_CHAR_SHA>"
PROD_ENV_LOCAL="/path/to/production/.env.local"
OPS_DIR="$(pwd)/ops/release"

(
  set -euo pipefail

  WORKTREE="$(mktemp -d "${TMPDIR:-/tmp}/deeper-rollback.XXXXXX")"
  cleanup() {
    local rc=$?
    if [[ -n "${WORKTREE:-}" && -d "$WORKTREE" ]]; then
      git worktree remove --force "$WORKTREE" >/dev/null 2>&1 || true
      rm -rf "$WORKTREE" >/dev/null 2>&1 || true
    fi
    exit "$rc"
  }
  trap cleanup EXIT INT TERM

  # 1. Isolated checkout pinned to exact previous good SHA
  git worktree add --detach "$WORKTREE" "$PREVIOUS_SHA"

  # 2. Stage production Vite config
  test -f "$PROD_ENV_LOCAL"
  cp "$PROD_ENV_LOCAL" "$WORKTREE/.env.local"

  # 3. Read-only preflight on exact rollback worktree
  bash "$OPS_DIR/preflight.sh" \
    --dir "$WORKTREE" \
    --expected-commit "$PREVIOUS_SHA"

  # 4. Clean install, tests, typecheck, and production build
  npm --prefix "$WORKTREE" ci --no-audit --no-fund
  npm --prefix "$WORKTREE" test
  npm --prefix "$WORKTREE" run typecheck
  npm --prefix "$WORKTREE" run build

  # 5. Remove staged .env.local and prune dev dependencies
  rm -f "$WORKTREE/.env.local"
  npm --prefix "$WORKTREE" prune --omit=dev

  # 6. Verify exact gcloud upload manifest before deploy
  bash "$OPS_DIR/verify-package.sh" --dir "$WORKTREE"

  # 7. Enter verified rollback directory and confirm entrypoints
  cd "$WORKTREE"
  test "$(pwd -P)" = "$(cd "$WORKTREE" && pwd -P)"
  test -f dist/server/index.js
  test -f dist/client/index.html

  # 8. Redeploy previous good commit (omit --set-env-vars to preserve existing env vars)
  CLOUDSDK_CORE_INTERACTIVE_UX_STYLE=OFF gcloud alpha run deploy deeper \
    --project="enhanced-coil-54flp" \
    --billing-project="enhanced-coil-54flp" \
    --source . --no-build --base-image=nodejs22 --run-upload \
    --region=asia-east1 --allow-unauthenticated \
    --max=1 --no-cpu-boost \
    --labels=managed-by=antigravity --quiet
)
```

### Option B — 100% Traffic Shift to Previous Healthy Revision (If Permitted)

If you need to route `100%` traffic directly back to a previously deployed healthy revision `<PREV_REV>` without re-uploading (if the project's org policy rejects `update-traffic`, immediately fall back to Option A):

```bash
gcloud run services update-traffic deeper \
  --to-revisions="<PREV_REV>=100" \
  --project="enhanced-coil-54flp" --billing-project="enhanced-coil-54flp" \
  --region="asia-east1" --quiet
```

---

## 4. Validate Recovery

Run only after Option A or Option B succeeds:

1. Verify active revision, `100%` traffic allocation, and preserved environment variable names:
   ```bash
   ACTIVE_REV="$(gcloud run services describe deeper \
     --project="enhanced-coil-54flp" --billing-project="enhanced-coil-54flp" \
     --region="asia-east1" \
     --format="value(status.latestReadyRevisionName)" --quiet)"

   gcloud run services describe deeper \
     --project="enhanced-coil-54flp" --billing-project="enhanced-coil-54flp" \
     --region="asia-east1" \
     --format="json(status.latestReadyRevisionName,status.traffic,status.conditions)" --quiet

   gcloud run revisions describe "$ACTIVE_REV" \
     --project="enhanced-coil-54flp" --billing-project="enhanced-coil-54flp" \
     --region="asia-east1" \
     --format="json(spec.containers[0].env[].name)" --quiet
   ```
2. Run the read-only production smoke test:
   ```bash
   bash ops/release/smoke-test.sh https://deeper.cloud.run
   ```
3. Inspect revision-scoped logs for errors or warnings:
   ```bash
   gcloud logging read \
     "resource.type=\"cloud_run_revision\" AND resource.labels.service_name=\"deeper\" AND resource.labels.revision_name=\"${ACTIVE_REV}\" AND severity>=WARNING" \
     --project="enhanced-coil-54flp" --billing-project="enhanced-coil-54flp" \
     --limit=20 --format="value(timestamp,severity,textPayload)" --quiet
   ```

---

## 5. Application Rollback vs. Database Rollback

- **Application code (Cloud Run)** is stateless and safely reversible via Option A or Option B.
- **PostgreSQL migrations (`sql/migrations/`)** in Firebase SQL Connect are **immutable and forward-only**:
  - Never edit, rename, or delete applied migration files.
  - Never run destructive `DROP TABLE` / `DROP COLUMN` rollbacks against production data.
  - Design schema/RPC changes to be backwards-compatible (e.g., default arguments on `record_dig_raw(TEXT, TEXT, INTEGER, BIGINT DEFAULT NULL)`) so an older application revision remains compatible with the newer database schema.
  - If a database defect is discovered, author and apply a new forward corrective migration (`sql/migrations/<YYYYMMDDHHMMSS>_fix_*.sql`) from a reviewed release worktree.
