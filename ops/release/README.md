# DEEPER Release Validation Scripts

Lightweight, macOS/Linux-portable, read-only shell scripts for validating DEEPER production releases on Google Cloud Starter Tier without adding npm dependencies or triggering automatic deployments.

## Prerequisites
- `bash` (4.4+), `git`, `node`, `npm`, `curl`, `jq`, `tar`, `awk`
- `gcloud` CLI authenticated to `enhanced-coil-54flp` for production `preflight.sh` and `verify-package.sh` runs

## Available Commands

### 1. `ops/release/preflight.sh`
Validates exact GitHub repository identity (`acetdecastro/deeper`, normalized across HTTPS/SSH without echoing credentials), clean working tree, expected release commit, required tools, presence and non-emptiness of all 6 `VITE_FIREBASE_*` keys (from `.env.local` or build env), exact project ID match (`enhanced-coil-54flp`), absence of demo/emulator/local DB flags, and live `gcloud` Starter Tier + Cloud Run status.

```bash
bash ops/release/preflight.sh \
  --dir "$WORKTREE" \
  --expected-commit 595601c86f45c89704af75817267e162484075ff
```

Offline fixture mode:
```bash
bash ops/release/preflight.sh --dir /tmp/fixture --skip-gcloud
```

### 2. `ops/release/verify-package.sh`
Validates a built and pruned (`npm prune --omit=dev`) release directory against the **actual** Cloud Run upload manifest (`gcloud meta list-files-for-upload`). Fails closed if `gcloud` cannot generate the manifest in production mode (no silent manual fallback). Verifies manifest membership of `package.json`, `dist/client/index.html`, `dist/server/index.js`, referenced JS/CSS entrypoints, required rendering PNG assets, core runtime dependencies, absence of dev/emulator/forbidden artifacts, and both extracted and compressed `.tar.gz` sizes.

```bash
bash ops/release/verify-package.sh --dir "$WORKTREE"
```

### 3. `ops/release/smoke-test.sh`
Runs read-only `GET`/`HEAD` checks against an explicit base URL: HTML shell, referenced JS/CSS assets + MIME types, required rendering PNG assets (`image/png`), `/api/health`, `/api/world` (including observed geological layer), `/api/community`, and `/api/community?view=activity`, with recursive `jq` key-level privacy checks on both community endpoints.

```bash
bash ops/release/smoke-test.sh https://deeper.cloud.run
```

### 4. `ops/release/test-release-tools.sh`
Runs the 18-case isolated fixture regression suite covering valid packages, missing/wrong Firebase config, wrong repo/commit, emulator flags, failed upload-list generation, empty/incomplete manifests, missing assets/JS/CSS/deps, forbidden artifacts, oversized archives, unreachable targets, and invalid/leaking community responses.

```bash
bash ops/release/test-release-tools.sh
```

## Exit Codes
- `0`: All checks passed.
- `1`: One or more validation checks failed (`[FAIL]`).
- `2`: Invalid CLI arguments.
