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
3. **Canonical Cross-Process Per-Fixture Locking:** `seed`, `backup`, `restore`, `rehearse-reset --execute`, and `destroy` all acquire the same fixed system-wide canonical lock keyed strictly by immutable container ID (ignoring `LAUNCH_LOCK_ROOT`, `TMPDIR`, `cwd`, and `--out-dir`), preventing lock bypass, nested deadlocks, and foreign-lock deletion.
4. **MVCC-Consistent Atomic Backup Publication & Locked Transactional Drift Guard:** `backup.sh` exports a shared PostgreSQL MVCC snapshot via `pg_export_snapshot()` so `pg_dump --snapshot`, inventory metrics, and canonical PostgreSQL SHA-256 `data_digest` all describe the exact same committed state even if an independent SQL writer commits mid-backup. Completed immutable directories under `snapshots/` are never deleted by EXIT cleanup (eliminating post-publication cleanup races), and `current` is replaced via a single POSIX `rename(2)`. `rehearse-reset.sh --execute` proves recoverability on a **distinct** disposable verification fixture and re-verifies the canonical PostgreSQL SHA-256 `data_digest` **inside the `ACCESS EXCLUSIVE` locked reset transaction** before any destructive statement executes.

## Quick Local Reproduction

```bash
# 1. Syntax check all scripts
bash -n ops/launch/*.sh

# 2. Run the full 69-case isolated regression suite
bash ops/launch/test-launch-tools.sh
```
