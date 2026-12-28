# DEEPER local development

Use Node 24, npm, Bash, Docker Compose v2 on the local Unix socket, curl,
OpenSSL, flock and Chromium. Codex Cloud includes these tools. For a new
task with these changes in the checkout, use this setup command.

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

Use `npm run dev:local` as the foreground startup command. Configure only
5173 as an authenticated HTTP preview, or forward 5173 over Cloud SSH.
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

New migrations use UTC YYYYMMDDHHMMSS_description.sql in sql/migrations/
after 20261228123500. Never edit applied files. Local roles and grants
belong in scripts/local-db/. Antigravity handles production migrations
and deployment.
