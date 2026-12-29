# Grok Build cloud development environment

This document describes the isolated Grok Build environment for DEEPER. It reuses the existing local development stack. It does not change production Cloud Run, Firebase, SQL Connect, or Google Cloud.

Production remains managed exclusively by Gemini Antigravity. Do not access `https://deeper.cloud.run`, production credentials, Google Cloud, or Google Drive from this environment.

## Configuration

Grok Build reads [`.cursor/environment.json`](../../.cursor/environment.json).

| Field | Role |
| --- | --- |
| `baseInstall` | Installs Docker Engine, Compose v2, ACL tools, native build tools, Node.js 24.21.0 or newer in the 24.x line, and validates the Chromium executable used by the existing E2E launcher. |
| `install` | Confirms the Node.js 24.21.0+ requirement, then runs `npm ci --no-audit --no-fund` from `package-lock.json`. |
| `start` | Reuses or starts Docker, restricts the Docker socket, validates Compose v2, Node.js, and the browser, then exits. It does not launch the application. A required-infrastructure failure returns a nonzero status. |
| `ports` | Exposes only Vite on 5173 for an authorized private preview. |
| `chromeExecutablePath` | Points browser tooling at `/usr/bin/chromium`. |

The production container image continues to use Node.js 22. Node.js 24 is for cloud development and testing only.

## Node.js toolchain

The project requires Node.js 24.21.0 or newer within Node 24.x. The environment rejects Node 22.x, Node 24 versions below 24.21.0, and every other major version.

`baseInstall` prefers nvm when it is present: `nvm install 24` and `nvm alias default 24`. If nvm is absent, it downloads the official Node.js 24.24.0 binary for the detected architecture (`linux-x64` or `linux-arm64`), verifies the tarball against the published `SHASUMS256.txt`, and extracts it to `$HOME/.local/deeper-node`.

The selected Node 24 `bin` directory is recorded in `$HOME/.local/deeper/node-env.sh`. That file is sourced from `~/.bashrc`, `~/.profile`, and `/etc/profile.d/deeper-node24.sh`. User-owned `node`, `npm`, and `npx` links are also placed in `$HOME/.local/bin`. `baseInstall`, `install`, and `start` source the Node 24 environment file before they run.

The previous Node.js 24 links in `/usr/local/cargo/bin` are removed. Unrelated files in that directory are left unchanged.

A clean login or interactive shell that reads the profile files resolves Node 24. A non-login, non-interactive shell that does not source those files may still see another Node on `PATH`. Lifecycle scripts do not rely on that inherited `PATH`.

## Docker access

The local stack talks to the Unix socket at `/var/run/docker.sock`. The environment does not open an unauthenticated Docker TCP endpoint.

`start` keeps the socket owned by `root:docker` with mode `660`. The agent user is added to the `docker` group. If the current session does not yet include that group, `start` grants that user a socket ACL with `setfacl`. The socket is never made world-writable.

If a healthy daemon already answers, `start` reuses it. Otherwise it starts the existing service or a single `dockerd` on the Unix socket and waits at most 30 seconds. It then requires `docker info` and Docker Compose v2 to succeed as the unprivileged agent user.

## Startup failure handling

`start` uses fail-fast shell behavior. Expected initialization failures are reported with an actionable message and a nonzero exit status. The environment is not treated as ready when Node.js, Docker, Compose, or the browser is unavailable.

`start` does not run `npm run dev:local` or `npm run test:e2e`.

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

`npm run test:e2e` starts a separate isolated Compose project, runs the browser suite, and then tears that stack down.

Park or close any desktop preview of `http://127.0.0.1:5173` before `npm run test:e2e`. A wide preview window can open the World panel, request `GET /api/community`, and hydrate the 15-minute leaderboard cache before the suite creates its test players.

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

`baseInstall` and `start` require that executable to exist, start headless, and have its native libraries. After dependencies are installed, `start` also requires Playwright to create and close a browser context with that same executable. A configured path alone is not treated as browser readiness.

If Chrome or Chromium is missing, setup fails with an instruction to install `google-chrome-stable` or `chromium`.

## Fresh environment versus an already-booted VM

A future Grok Build environment that reads this file from the default branch will:

1. Boot the default Ubuntu image.
2. Run `baseInstall`, then `install`, during the environment Build.
3. Run `start` when an agent starts.

Until that file is on the default branch, Builds fail with `environment_json_not_found` and agents boot the default image without this setup. Commands run by hand on a feature-branch agent can apply the same setup, but they do not replace a successful default-branch Build.

This setup does not start `npm run dev:local` automatically. Start the local stack only when a task needs it.

## Out of scope

This environment configuration does not deploy, migrate production data, or modify application source, existing scripts, tests, package manifests, or operational release tooling.
