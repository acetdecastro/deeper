# DEEPER local development

Use Linux with Bash 4.4+ (tested on 5.2), `flock` from util-linux, Node 24,
npm, OpenSSL and curl 7.71+. Stock macOS Bash 3.2 is unsupported.
Docker must be running with access to `/var/run/docker.sock` and the
Compose v2 plugin with `up --wait` (tested on 2.40.3). Browser tests need
Chromium. Codex Cloud includes these tools. For a new task run

```sh
set -eu
cd /workspace/deeper
npm ci --no-audit --no-fund --cache /workspace/.npm
```

Run **one command at a time** from the repository root.

* `npm run dev:local` starts the complete stack. Wait for “DEEPER ready”
  and open http://localhost:5173. Use a second browser profile or private
  window for another miner. Ctrl+C stops services and retains the database.
* `npm run test:e2e` starts a separate disposable Compose project, tests
  Chromium against real services, stops PostgREST to test failure, then
  cleans up. Screenshots go to `test-results/`. Set `CHROMIUM_PATH` if
  Chromium is outside /usr/bin/chromium. Browser clocks advance for sync
  and offline tests.
* `npm run db:reset:local` discards only the deeper-local database volume
  and reapplies the migrations. Clear browser site data for a fresh miner
  and save. The Auth Emulator is ephemeral.
* Run `npm test`, `npm run typecheck` and `npm run build` separately.
  Keep the production build and start commands outside the local launcher.

## Cloud preview and isolation

By default Vite listens on 127.0.0.1. Forward only port 5173 over Cloud SSH.
For an authenticated Cloud HTTP preview that requires all interfaces, use
`DEEPER_CLOUD_PREVIEW=true npm run dev:local` to bind Vite to 0.0.0.0.
This exposes 5173 on every network interface. E2E always uses loopback.
For a hosted Vite hostname set `__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS`
to that exact hostname. Never publish this development server publicly.
Vite proxies /api to loopback Hono on 8787 (Cloud reserves 8080) and the
Firebase SDK sign-in and refresh paths to loopback Auth on 9099.
PostgreSQL 5432 and PostgREST 3001 bind only to loopback. PostgREST uses
a privileged local service role. Never forward these private ports.

The launcher sets the demo-deeper variables in scripts/local.sh, isolates
the Firebase CLI home and generates disposable passwords under ignored .local/.
No cloud login is needed. If startup stalls, check Docker, port conflicts
and .local/firebase-debug.log. The CLI can warn about unavailable remote
config while offline. A fresh npm install may compile re2. If either password
is lost, use the local reset command. After an interrupted run, stop any
leftover launcher before restarting.

Production startup reads `FIREBASE_PROJECT_ID` first. If it is absent,
the root `firebase-applet-config.json` must supply `projectId`. This file
is eligible for packaging. Only public Firebase web configuration belongs
there. Keep private credentials and emulator settings out of it.

New migrations use UTC YYYYMMDDHHMMSS_description.sql in sql/migrations/
after 20261228123500. Never edit applied files. Local roles and grants
belong in scripts/local-db/. Antigravity handles production migrations
and deployment.
