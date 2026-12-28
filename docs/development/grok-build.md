# Grok Build cloud development environment

This document describes the isolated Grok Build environment for DEEPER. It reuses the existing local development stack. It does not change production Cloud Run, Firebase, SQL Connect, or Google Cloud.

Production remains managed exclusively by Gemini Antigravity. Do not access `https://deeper.cloud.run`, production credentials, Google Cloud, or Google Drive from this environment.

## Configuration

Grok Build reads [`.cursor/environment.json`](../../.cursor/environment.json).

| Field | Role |
| --- | --- |
| `baseInstall` | Installs Docker Engine, Compose v2, native build tools, Node.js 24, and a `/usr/bin/chromium` path for the existing E2E launcher. |
| `install` | Confirms Node.js 24, then runs `npm ci --no-audit --no-fund` from `package-lock.json`. |
| `start` | Starts the Docker daemon if it is not already running. It does not launch the application. |
| `ports` | Exposes only Vite on 5173 for an authorized private preview. |
| `chromeExecutablePath` | Points browser tooling at `/usr/bin/chromium`. |

The production container image continues to use Node.js 22. Node.js 24 is for cloud development and testing only.

The default Grok Build Ubuntu image currently places Node.js 22 on `PATH` ahead of nvm. `baseInstall` therefore also links the Node.js 24 `node`, `npm`, and `npx` binaries into `/usr/local/cargo/bin`, which is earlier on that `PATH`.

## Local commands

Run these from the repository root, one at a time:

```sh
npm ci --no-audit --no-fund
npm test
npm run typecheck
npm run build
npm run dev:local
npm run test:e2e
```

`npm run dev:local` starts PostgreSQL, PostgREST, the Firebase Auth Emulator, Hono, and Vite. Wait for `DEEPER ready` and open `http://localhost:5173`.

For an authenticated private cloud preview that must bind all interfaces:

```sh
DEEPER_CLOUD_PREVIEW=true npm run dev:local
```

If the hosted preview hostname is not already allowed by Vite, set `__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS` to that exact hostname. Never publish the development server publicly.

## Isolation

Expected local ports:

| Service | Port | Exposure |
| --- | --- | --- |
| Vite | 5173 | Loopback by default. The only port that may be used for an authorized private preview. |
| Hono | 8787 | Private. Vite proxies `/api` to loopback. |
| PostgreSQL | 5432 | Loopback only. |
| PostgREST | 3001 | Loopback only. |
| Firebase Auth Emulator | 9099 | Loopback only. Vite proxies emulator Auth paths. |

The local launcher sets development-only dummy Firebase values for project `demo-deeper`. It unsets Google Cloud credentials. Do not substitute production Firebase, SQL Connect, or database settings. If a local service fails, stop and repair the local stack. Do not fall back to production APIs.

Existing production isolation guards in `scripts/local.sh`, `scripts/guards.mjs`, and `server/auth.ts` stay unchanged.

Keep backend, database, and emulator ports private. Forward only 5173 when a preview is required.

## Browser tests

`npm run test:e2e` launches Chromium from `CHROMIUM_PATH`, or from `/usr/bin/chromium` when that variable is unset. On the default Grok Build image, `/usr/bin/chromium` is a link to the installed Google Chrome binary.

## Fresh environment versus an already-booted VM

A future Grok Build environment that reads this file from the default branch will:

1. Boot the default Ubuntu image.
2. Run `baseInstall`, then `install`, during the environment Build.
3. Run `start` when an agent starts.

Until that file is on the default branch, Builds fail with `environment_json_not_found` and agents boot the default image without this setup. An agent started on this feature branch can rerun the install commands, but it does not replace a successful default-branch Build.

This setup does not start `npm run dev:local` automatically. Start the local stack only when a task needs it.

## Out of scope

This environment configuration does not deploy, migrate production data, or modify application source, existing scripts, tests, package manifests, or operational release tooling.
