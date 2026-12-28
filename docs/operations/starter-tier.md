# DEEPER — Google Cloud Starter Tier Operations & Capacity Reference

Reference documentation for DEEPER's production environment operating strictly within **Google Cloud Starter Tier** (`https://docs.cloud.google.com/docs/starter-tier`).

This document explicitly separates **official documented Starter Tier limitations**, **observed project-specific organization policies**, **conservative internal release thresholds**, **measured production usage**, and **theoretical capacity estimates**.

---

## 1. Official Documented Starter Tier Limitations

Per Google Cloud Starter Tier documentation (`https://docs.cloud.google.com/docs/starter-tier`):

- **No-cost sandbox without Cloud Billing**: Projects run without a user Cloud Billing account attached; paid services, GPU workloads, and upgrades require linking a billing account.
- **Cloud Run**:
  - Maximum **10** Cloud Run services per Starter Tier project.
  - `--no-build` source upload deployments (`--run-upload`) with a **250 MiB** source upload cap per deployment.
  - Scales to zero when idle (`min-instances=0`); default CPU/memory allocation.
  - Free `<subdomain>.cloud.run` domain mapping supported; third-party custom domains require upgrading.
  - No Cloud Build, Secret Manager, VPC connectors, Cloud Run Jobs, or GPUs.
- **Firebase SQL Connect / Cloud SQL**:
  - Maximum **2** Cloud SQL AI Developer Edition instances per project.
  - Scales to zero when idle; cold resume adds latency on the first query after idle periods.
- **APIs & IAM**:
  - Pre-enabled service bundle only (`gcloud services enable`, custom service accounts, service account keys, and project IAM mutations are restricted).

---

## 2. Observed Project-Specific Organization Policies & Configuration

Directly observed on project `enhanced-coil-54flp` via read-only `gcloud` inspection:

- **Project ID**: `enhanced-coil-54flp`
- **Effective Tier Tag**: `google/system:managedBy/GCP-SaaS` (Starter Tier active; no user Cloud Billing account linked)
- **Observed Cloud Run Org Policy Constraints**:
  - `customConstraints/custom.enforceCloudRunServiceMaxScaleOne` → requires `--max=1` (single active container instance).
  - `customConstraints/custom.disallowCloudRunStartupCpuBoost` → requires `--no-cpu-boost`.
  - `customConstraints/custom.disallowCloudRunTrafficSplitting` → disallows partial traffic splits, revision tags, and `--no-traffic`.
- **Canonical Cloud Run Region**: `asia-east1` (service `deeper`, custom domain `deeper.cloud.run`, default URL `https://deeper-328927087244.asia-east1.run.app`, runtime base image `nodejs22`).
- **Database Region**: `asia-southeast1` (Firebase SQL Connect service `deeper`, PostgreSQL Developer Edition; `asia-east1` is not supported for Cloud SQL AI Developer Edition).
- **Preserved Production Environment Variable Names** (verified identical between `deeper-00007-626` and `deeper-00008-6j8`):
  `FIREBASE_PROJECT_ID`, `SQL_CONNECT_LOCATION`, `SQL_CONNECT_SERVICE_ID`, `MAX_DIG_RAW_POWER`, `MAX_DIG_BATCH_METERS`.

---

## 3. Conservative Internal Release Thresholds

Internal safety margins enforced by `ops/release/verify-package.sh` (tighter than the official 250 MiB cap to leave headroom for packaging overhead):

- **Compressed upload archive cap (`MAX_ARCHIVE_MB`)**: **`240 MiB`** (10 MiB safety buffer below the official 250 MiB upload limit).
- **Extracted upload file set cap (`MAX_EXTRACTED_MB`)**: **`250 MiB`** (guards against bloated `node_modules` or unpruned dev dependencies entering the container).

---

## 4. Measured Resource Consumption (Observed on `deeper-00008-6j8` / `595601c`)

*Directly measured from the deployed Phase 3B.3.1 release (not theoretical estimates):*

- **Deployment package** (4,298 files from `gcloud meta list-files-for-upload`):
  - Extracted upload file set size: **`83.4 MiB`** (`node_modules`: `80 MiB`, `dist`: `3.4 MiB`, `package.json`: `4 KiB`)
  - Compressed upload archive (`.tar.gz`): **`12 MiB`** (~4.8% of the 250 MiB Starter Tier limit)
  - Client JS bundle: `/assets/index-BQIk97Ud.js` (`499.10 kB`, `136.66 kB` gzip)
  - Client CSS bundle: `/assets/index-C7O1UXp7.css` (`28.58 kB`, `7.42 kB` gzip)
- **Live database state** (read-only observation at `2026-12-28T21:49Z`):
  - `world_state`: 1 row (`id = 'earth'`, `total_depth_meters = 44,009 m`, layer **`Mantle (10×)`**; Mantle begins at `35,000 m`)
  - `players`: `7` unique diggers with positive confirmed contributions
  - Zero background DB refresh timers; all server caches are lazy and request-driven:
    - `/api/world`: 60s TTL + concurrent promise deduplication
    - `/api/community` leaderboard: 15m TTL + concurrent promise deduplication
    - `/api/community?view=activity`: 60s TTL + bounded 10-event in-memory prepend

---

## 5. Available Monitoring Capabilities (No-Cost)

- **Cloud Logging**: `gcloud logging read 'resource.type="cloud_run_revision" AND resource.labels.service_name="deeper"'` for startup health, HTTP errors, and sanitized upstream SQL Connect error logs.
- **Cloud Run Service & Revision Status**: `gcloud run services describe deeper` and `gcloud run revisions list --service=deeper`.
- **SQL Connect Diagnostics**: `gcloud alpha firebase sql services describe deeper --format="json(lints,migrations)"` and read-only `rpc/verify_player_totals_integrity`.

---

## 6. Theoretical Capacity Estimates & Upgrade Triggers

*Architectural estimates only — not load-tested or guaranteed capacity:*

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
