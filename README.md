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

## Phase 2C fair play

All manual inputs share a three-tap bucket refilling at six taps/second.
Holding repeats without catching up missed ticks. Drone ticks never spend taps.
This limits the normal client. Only PostgreSQL limits shared progress.

### Server allowance in raw power

One ore corresponds to one raw power. The first positive submission for a UID
with no contribution history has 4,096 manual credit and no passive credit.
This covers the 30-second first sync with rapid drill purchases (even reaching
level 25 costs 3,180 ore and takes about 35 seconds of ideal drill-only play).
Unused credit carries forward. A first sync after prolonged disconnected play
can exceed this cap. Existing contributors start with their accepted raw sum
(legacy crust meters count 1:1) and elapsed time since their last contribution,
with at least one five-minute window on migration for pending saves.

For each new request under the Earth row lock, let L be lifetime accepted
power, t nonnegative database seconds since the last positive settlement,
and w = min(t, 600). Estimate affordable levels independently using the inverse
of cumulative upgrade cost, capped at 100. The 200-power margin covers rounding
down 100 prices and up to 99 unspent geological power.

- level(b, x) = min(100, floor(log(1 + 0.15 × x / b) / log(1.15))).
- M(x) = 6 × (1 + level(15, x)), P(x) = level(50, x).
- Start x = L + 200 + 706 × w. Twice replace x with
  L + 200 + (M(x) + P(x)) × w. This tightens the maximum-rate estimate
  while allowing purchases during a window without trusting reported levels.
- Refill manual to min(600 × M, previous manual + w × M) and drone to
  min(43,200 × P, previous drone + min(t, 43,200) × P) at those final rates.
  Spend whole power from manual first, then drone, only for meters actually dug.
  At maximum levels the ceilings are 606/s and 100/s respectively.

Only excess above the whole available budget is permanently rejected. For
example, with 25 credit and a request for 40 in the mantle, 20 buys two
meters, 15 is rejected and five stays pending. A retry returns the original
amounts with current world/player totals. Zero-meter decisions have separate
idempotency receipts, never activity or contribution rows. Each distinct
zero-meter ID costs one small receipt. No per-input calls or budget timers.

Elapsed time is no proof of activity. The two rates are deliberately generous
upper bounds, and combined raw input cannot identify its source. Modified
clients can spend available credit or rotate anonymous identities. Long
disconnected manual sessions, clock discrepancies and saves without matching
server history can lose excess shared credit. Personal ore and upgrades remain.

### Rollout

Antigravity must apply the Phase 2C migration atomically before the matching
server and client, verify the backend role's RLS access to the receipt table
and EXECUTE on the recreated RPC, then refresh the PostgREST schema cache.
Keep direct client access revoked. Older clients cannot retire rejected excess
and should refresh. No production migration runs from the app.
