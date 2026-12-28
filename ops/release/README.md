# DEEPER Release Validation Scripts

Lightweight, read-only shell scripts for validating DEEPER production releases on Google Cloud Starter Tier without adding npm dependencies or triggering automatic deployments.

## Prerequisites
- `bash` (4.4+), `git`, `node`, `npm`, `curl`, `jq`, `tar`
- `gcloud` CLI authenticated to the Starter Tier project (`enhanced-coil-54flp`) for live project/service checks in `preflight.sh`

## Available Commands

### 1. `ops/release/preflight.sh`
Validates Git repository, clean working tree, expected release commit, required tools, presence of production `VITE_FIREBASE_*` keys (without printing values), absence of emulator/local DB flags, active `gcloud` project, Starter Tier tag, and Cloud Run service reachability.

```bash
bash ops/release/preflight.sh \
  --dir /tmp/deeper-release \
  --expected-commit 595601c86f45c89704af75817267e162484075ff
```

Offline fixture mode (skips `gcloud` calls):
```bash
bash ops/release/preflight.sh --dir /tmp/fixture --skip-gcloud
```

### 2. `ops/release/verify-package.sh`
Validates a built and pruned (`npm prune --omit=dev`) release directory before Cloud Run upload: verifies `dist/client/`, `dist/server/index.js`, bundled PNG assets, absence of emulator strings and dev/test artifacts, and checks both extracted size and compressed `.tar.gz` upload size against Starter Tier's 250 MiB limit.

```bash
bash ops/release/verify-package.sh --dir /tmp/deeper-release
```

### 3. `ops/release/smoke-test.sh`
Runs read-only `GET`/`HEAD` checks against a deployed URL: HTML shell, JS/CSS static asset availability and MIME types, `/api/health`, `/api/world`, `/api/community`, and `/api/community?view=activity`, plus private-field leakage assertions.

```bash
bash ops/release/smoke-test.sh https://deeper.cloud.run
```

## Expected Results & Exit Codes
- `0`: All checks passed.
- `1`: One or more validation checks failed (details printed with `[FAIL]`).
- `2`: Invalid CLI arguments.

## Troubleshooting
- **Dev dependencies found in `node_modules/`**: Run `npm prune --omit=dev` in the release worktree before running `verify-package.sh`.
- **`.env.local` missing**: Provide the public `VITE_FIREBASE_*` build variables in `.env.local` inside the isolated release worktree before running `npm run build`, then remove `.env.local` (or rely on `.gcloudignore`) prior to deployment.
- **Starter Tier tag check fails**: Verify `gcloud config get project` is `enhanced-coil-54flp` and credentials are active.

## Known Limitations
- These scripts are strictly read-only and never deploy, migrate databases, or mutate production data.
- `smoke-test.sh` does not execute browser Canvas rendering or authenticated `POST /api/dig` writes (use manual/browser verification for visual Canvas checks).
