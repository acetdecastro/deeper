# DEEPER — Google Cloud Starter Tier Operations & Capacity Reference

Reference documentation for DEEPER's production environment operating strictly within **Google Cloud Starter Tier** (`https://docs.cloud.google.com/docs/starter-tier`).

---

## 1. Current Project Configuration (Observed)
- **Project ID**: `enhanced-coil-54flp`
- **Effective Tier Tag**: `google/system:managedBy/GCP-SaaS` (Starter Tier active; no user Cloud Billing account linked)
- **Canonical Region**: `asia-east1` (Cloud Run service `deeper`, custom domain `deeper.cloud.run`)
- **Database Region**: `asia-southeast1` (Firebase SQL Connect service `deeper`, PostgreSQL Developer Edition — `asia-east1` is unsupported for Cloud SQL AI Developer Edition)
- **Pre-Enabled Bundle Used**: Cloud Run (`--no-build`), Firebase Auth (Anonymous + Google), Firebase SQL Connect (PostgreSQL Developer Edition), Cloud Logging.

---

## 2. Applicable Starter Tier Restrictions
- **Cloud Run**:
  - `--max=1` (`custom.enforceCloudRunServiceMaxScaleOne`): single active container instance maximum; scales to zero when idle (`min-instances=0`).
  - `--no-cpu-boost` (`custom.disallowCloudRunStartupCpuBoost`): startup CPU boost disabled.
  - No traffic splitting, revision tags, or `--no-traffic` (`custom.disallowCloudRunTrafficSplitting`).
  - No Cloud Build / server-side `Dockerfile` builds (`--no-build --base-image=nodejs22 --run-upload` required).
  - Source upload archive cap: **250 MiB** per `--run-upload` deployment.
  - Maximum **10** Cloud Run services per project; default CPU/RAM limits (no custom `--cpu`/`--memory` increases).
  - Free `<subdomain>.cloud.run` domains supported; third-party custom domains require upgrading.
  - No Secret Manager (`--set-secrets`), VPC connectors, Cloud Run Jobs, or GPUs.
- **Firebase SQL Connect / Cloud SQL**:
  - Maximum **2** Cloud SQL AI Developer Edition instances per project.
  - Scales to zero when idle; cold resume adds brief latency on the first DB query after idle periods.
- **APIs & IAM**:
  - Cannot run `gcloud services enable`, create custom service accounts, create service account keys, or mutate project-level IAM policies.

---

## 3. Measured Resource Consumption (Observed on `595601c`)
*The following figures are directly measured from the deployed Phase 3B.3.1 release (not theoretical estimates):*

- **Deployment package**:
  - Extracted runtime size: **`83.4 MB`** (`node_modules`: `80 MB`, `dist`: `3.4 MB`, `package.json`: `4 KB`)
  - Compressed upload archive (`.tar.gz`, 4,298 files via `gcloud meta list-files-for-upload`): **`12 MB`** (~4.8% of the 250 MiB limit)
  - Client JS bundle: `499.10 kB` (`136.66 kB` gzip); CSS: `28.58 kB` (`7.42 kB` gzip)
- **Database footprint** (pre-PR #6 deploy):
  - `world_state`: 1 row (`35,964 m`)
  - `players`: 7 rows
  - Zero background DB refresh timers; all caches are strictly lazy and request-driven:
    - `/api/world`: 60s TTL + concurrent promise deduplication
    - `/api/community` leaderboard: 15m TTL + concurrent promise deduplication
    - `/api/community?view=activity`: 60s TTL + bounded 10-event in-memory prepend

---

## 4. Available Monitoring Capabilities (No-Cost)
- **Cloud Logging**: `gcloud logging read 'resource.type="cloud_run_revision" AND resource.labels.service_name="deeper"'` for startup, HTTP errors, and sanitized upstream SQL Connect error logs.
- **Cloud Run Service & Revision Status**: `gcloud run services describe deeper` and `gcloud run revisions list`.
- **SQL Connect Diagnostics**: `gcloud alpha firebase sql services describe deeper --format="json(lints,migrations)"` and read-only `rpc/verify_player_totals_integrity`.

---

## 5. Potential Capacity Bottlenecks & Upgrade Triggers (Theoretical Estimates)
*These are architectural estimates, not load-tested guarantees:*

1. **Single Cloud Run Instance (`--max=1`)**:
   - Because `GET /api/world`, `GET /api/community`, and static assets are served from memory/disk with lazy caching, a single Node.js 22 instance can comfortably serve modest concurrent polling traffic.
   - **Bottleneck**: High concurrent `POST /api/dig` bursts or sustained heavy static asset egress could saturate single-instance CPU/concurrency or trigger request queueing.
2. **Global `world_state` Row Lock (`SELECT ... FOR UPDATE`)**:
   - Every accepted `POST /api/dig` serializes briefly on the single `'earth'` row in PostgreSQL. Automated 5-minute batching keeps write QPS low; sustained high write QPS would eventually increase lock wait times.
3. **Cold Start & SQL Resume Latency**:
   - With `min-instances=0` and Cloud SQL Developer Edition scale-to-zero, the first request after an idle period experiences cold-start + DB wake latency.
4. **Conditions Requiring a Standard Billed GCP Upgrade**:
   - Need for `max-instances > 1`, `min-instances >= 1` (eliminating cold starts), or increased CPU/RAM.
   - Need for a third-party custom domain (e.g., `deepergame.com`) instead of `deeper.cloud.run`.
   - Need for Secret Manager, Cloud Build, Cloud Armor/WAF, or dedicated paid monitoring/alerting.
   - Exceeding Starter Tier Cloud SQL Developer Edition or Cloud Run free quotas.
