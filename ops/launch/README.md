# DEEPER — Pre-Launch Reset Rehearsal & Safety Tooling (`ops/launch/`)

Isolated, strictly local operational tooling for rehearsing DEEPER's pre-launch
v1.0 data reset, backup/restore verification, and safety failure handling.

> **Important:** These scripts are **local rehearsal tools only**. They never
> connect to Google Cloud, Firebase SQL Connect, Cloud Run, Firebase Auth, or
> remote Docker daemons, and they fail closed if any production identifier,
> remote host, remote Docker endpoint/context, or cloud environment variable is
> present.

## Prerequisites

- Bash 3.2+ (macOS or Linux)
- Node.js (for strict JSON manifest serialization/validation)
- Local Unix-domain Docker socket with `postgres:16-alpine` available
- No cloud/production environment variables set (`GOOGLE_CLOUD_PROJECT`, `K_SERVICE`, etc.)

## Safety Guarantees

1. **Genuinely Local Docker Execution:** Resolves and pins a verified local `unix:///` Docker socket before any daemon operation. Rejects `ssh://`, `tcp://`, `http://`, `https://`, remote Docker contexts, and ambiguous endpoint combinations without contacting any unverified daemon.
2. **Immutable Fixture Identity & Ownership:** Every fixture receives a unique `fixture_id`, per-run `run_id`, immutable container ID, and `schema_fingerprint` stored in both Docker labels and `public._deeper_disposable_launch_fixture`. Cleanup verifies both container ID and `run_id` before removing any container.
3. **Shared Canonical Per-Fixture Locking:** `seed`, `backup`, `restore`, `rehearse-reset --execute`, and `destroy` all acquire the same canonical lock keyed by immutable container ID, preventing lock bypass, nested deadlocks, and foreign-lock deletion.
4. **Backup Provenance & Recoverability Gate:** `backup.sh` stages atomically so failed attempts never overwrite existing valid backups and records a repeatable-read row-level `data_digest` in `manifest.json` (v2). `rehearse-reset.sh --execute` validates provenance, rejects post-backup drift, and proves recoverability by restoring the backup into a **distinct** disposable verification fixture before mutating the source fixture.

## Quick Local Reproduction

```bash
# 1. Syntax check all scripts
bash -n ops/launch/*.sh

# 2. Run the full 57-case isolated regression suite
bash ops/launch/test-launch-tools.sh
```
