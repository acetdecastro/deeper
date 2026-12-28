# DEEPER — Production Rollback Runbook

This runbook explains how to safely restore a previous healthy DEEPER release on **Google Cloud Starter Tier** without assuming unsupported Cloud Run features or performing destructive database actions.

---

## 1. Identify the Previous Healthy Revision & Traffic Allocation

Inspect the active service traffic and list recent Cloud Run revisions:

```bash
gcloud run services describe deeper \
  --project="enhanced-coil-54flp" --billing-project="enhanced-coil-54flp" \
  --region="asia-east1" \
  --format="json(status.latestReadyRevisionName,status.traffic)" --quiet

gcloud run revisions list \
  --service=deeper \
  --project="enhanced-coil-54flp" --billing-project="enhanced-coil-54flp" \
  --region="asia-east1" --limit=10 \
  --format="table(metadata.name,status.conditions[0].status,metadata.creationTimestamp)" --quiet
```

---

## 2. Starter Tier Constraint on Cloud Run Traffic Splitting

> [!IMPORTANT]
> Google Cloud Starter Tier enforces `customConstraints/custom.disallowCloudRunTrafficSplitting`.
> - Partial traffic splits (e.g., 90/10 canary rollouts), revision tags, and `--no-traffic` deployments are **not supported** on Starter Tier.
> - Do not attempt multi-revision percentage splits.

---

## 3. Supported Rollback Procedures

### Option A — Redeploy the Previous Known-Good Git Commit (Recommended, Always Supported)
Because Starter Tier enforces single-revision 100% traffic and `--no-build --run-upload` deploys complete in ~30 seconds, redeploying the previous verified Git commit SHA from a clean detached worktree is the most reliable Starter Tier rollback path:

```bash
PREVIOUS_SHA="<PREVIOUS_GOOD_COMMIT_SHA>"
WORKTREE="/tmp/deeper-rollback-${PREVIOUS_SHA:0:7}"
git worktree add --detach "$WORKTREE" "$PREVIOUS_SHA"
cp .env.local "$WORKTREE/.env.local"
npm --prefix "$WORKTREE" ci --no-audit --no-fund
npm --prefix "$WORKTREE" run build
rm -f "$WORKTREE/.env.local"
npm --prefix "$WORKTREE" prune --omit=dev
bash ops/release/verify-package.sh --dir "$WORKTREE"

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

git worktree remove --force "$WORKTREE"
```

### Option B — 100% Traffic Shift to Previous Healthy Revision (If Permitted)
If you need to test routing 100% traffic directly back to a previously deployed revision `<PREV_REV>` (note: if Starter Tier's org policy rejects `update-traffic`, immediately fall back to Option A):

```bash
gcloud run services update-traffic deeper \
  --to-revisions="<PREV_REV>=100" \
  --project="enhanced-coil-54flp" --billing-project="enhanced-coil-54flp" \
  --region="asia-east1" --quiet
```

---

## 4. Validate Recovery
1. Run the read-only smoke test:
   ```bash
   bash ops/release/smoke-test.sh https://deeper.cloud.run
   ```
2. Verify `deeper.cloud.run` loads cleanly in a browser and check Cloud Run logs for `severity>=WARNING`.

---

## 5. Application Rollback vs. Database Rollback
- **Application code (Cloud Run)** is stateless and safely reversible via Option A or Option B.
- **PostgreSQL migrations (`sql/migrations/`)** in Firebase SQL Connect are **immutable and forward-only**:
  - Never edit, rename, or delete applied migration files.
  - Never run destructive `DROP TABLE` / `DROP COLUMN` rollbacks against production data.
  - Design schema/RPC changes to be backwards-compatible (e.g., default arguments on `record_dig_raw(TEXT, TEXT, INTEGER, BIGINT DEFAULT NULL)`) so an older application revision remains compatible with the newer database schema.
  - If a database defect is discovered, author and apply a new forward corrective migration (`sql/migrations/<YYYYMMDDHHMMSS>_fix_*.sql`).
