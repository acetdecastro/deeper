# DEEPER — Pre-Launch Reset Rehearsal & Safety Tooling (`ops/launch/`)

Isolated, strictly local operational tooling for rehearsing DEEPER's pre-launch
v1.0 data reset, backup/restore verification, and safety failure handling.

> **Important:** These scripts are **local rehearsal tools only**. They never
> connect to Google Cloud, Firebase SQL Connect, Cloud Run, or Firebase Auth,
> and they fail closed if any production identifier, remote host, or cloud
> environment variable is present.

## Prerequisites

- Bash 3.2+ (macOS or Linux)
- Local Docker daemon with `postgres:16-alpine` available
- No cloud/production environment variables set (`GOOGLE_CLOUD_PROJECT`, `K_SERVICE`, etc.)

## Scripts

| Script | Mode | Purpose |
| --- | --- | --- |
| `lib.sh` | Library | Fail-closed safety guards, disposable fixture marker checks, portable locking and SHA-256 helpers. |
| `preflight.sh` | Read-only | Verifies local Docker, `postgres:16-alpine`, `sql/migrations/`, and clean local environment. |
| `fixture.sh` | Local Docker | Creates (`--network none`), seeds (via real `public.record_dig_raw`), and destroys disposable PostgreSQL fixtures. |
| `plan-reset.sh` | Read-only | Inspects schema, integrity (`verify_player_totals_integrity()`), and prints dry-run policy actions (`option-a`, `option-b`, `option-c`). |
| `backup.sh` | Read-only DB | Creates consistent `pg_dump` backup (`backup.sql`), `backup.sql.sha256`, and `manifest.json` outside the repo. |
| `restore.sh` | Local fixture | Verifies SHA-256 checksum, restores into a disposable fixture, and verifies exact parity against `manifest.json`. |
| `rehearse-reset.sh` | Dry-run default | Executes transactional reset rehearsal on a disposable fixture only with `--execute` + checksum-verified `--backup-dir`. |
| `test-launch-tools.sh` | Automated suite | Runs all 28 positive and negative safety regression cases end-to-end. |

## Quick Local Reproduction

```bash
# 1. Syntax check all scripts
bash -n ops/launch/*.sh

# 2. Run the full 28-case isolated regression suite
bash ops/launch/test-launch-tools.sh
```

## Manual Single-Fixture Rehearsal

```bash
TMP_BACKUP="$(mktemp -d "${TMPDIR:-/tmp}/deeper-backup.XXXXXX")"
FIXTURE="$(bash ops/launch/fixture.sh create)"
bash ops/launch/fixture.sh seed --container "$FIXTURE"
bash ops/launch/plan-reset.sh --container "$FIXTURE" --policy option-b
bash ops/launch/backup.sh --container "$FIXTURE" --out-dir "$TMP_BACKUP"
bash ops/launch/rehearse-reset.sh --container "$FIXTURE" --policy option-b --execute --backup-dir "$TMP_BACKUP"
bash ops/launch/restore.sh --container "$FIXTURE" --backup-dir "$TMP_BACKUP"
bash ops/launch/fixture.sh destroy --container "$FIXTURE"
rm -rf "$TMP_BACKUP"
```
