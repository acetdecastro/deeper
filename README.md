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

One ore corresponds to one raw power. All times below are measured by
PostgreSQL under the Earth lock. The public request accepts no clock or gear.

**First positive settlement.** Start with 4,096 manual power for the first
30 seconds. Add one starter drone for `clamp(age - 30, 0, 7200)` seconds.
Age uses the earliest available player creation time or Firebase Admin
verified sign-in time (`auth_time`, in seconds). Reading a missing profile
does not create a row. With neither timestamp the bonus is zero. A two-hour
history allows 11,266 power, covering 65 earned before a failed sync plus
7,200 offline, including when the original 65 retries separately. Aged
identities stop at 11,296. This grant never repeats after settlement.

**Later settlements.** Let L be lifetime accepted raw power and t the
nonnegative seconds since the last positive settlement. Existing contributors
start with historical accepted power (legacy crust meters count 1:1) and at
least five minutes of elapsed time on migration. Use the inverse cumulative
upgrade price `level(b,x) = min(100, floor(log(1 + 0.15x/b) / log(1.15)))`.
Using base price minus one allows for rounding each purchase down.

- **Passive.** Try the six capacitor totals 0, 250, 537, 867, 1,247 and
  1,684 for 2, 4, 6, 8, 10 and 12 hours respectively. For each affordable
  cost C, use D = level(49, L - C) drones and retention R in seconds.
  Take the largest `min(R × D, previous drone credit + t × D)`. This
  estimates the best affordable combination without spending the same
  power twice on drones and retention. No projected upgrades enter this pool.
- **Manual.** Base rate B = 6 × (1 + level(14, L)). Only the first
  w = min(t, 300) seconds get upgrade headroom. Start x = L + 200 + 706w
  and twice replace x with L + 200 + 6 × (1 + level(15, x)) × w.
  The 200 margin covers price rounding and geological change. Take
  M = max(B, 6 × (1 + level(15, x))). Refill to the smaller of
  `300 × (M + B)` and `previous manual credit + w × M + min(t - w, 300) × B`.
  Both sources share one settlement, so this headroom also covers typical
  new drones during active play. Spend manual credit first.

With empty balances after 24 hours, the following are **manual / passive**
power ceilings. These are limits, not awards.

| Lifetime power | Original Phase 2C | Revised |
| ---: | ---: | ---: |
| 65 | 201,600 / 1,987,200 | 95,400 / 7,200 |
| 1,000 | 201,600 / 1,987,200 | 120,600 / 129,600 |
| 100,000 | 212,400 / 2,116,800 | 189,000 / 1,728,000 |
| 500,000,000 | 363,600 / 4,320,000 | 363,600 / 4,320,000 |

Only excess above the whole available budget is permanently rejected. For
example, with 25 credit and a request for 40 in the mantle, 20 buys two
meters, 15 is rejected and five stays pending. A retry returns the original
amounts with current world/player totals. Zero-meter decisions have separate
idempotency receipts, never activity or contribution rows. Each distinct
zero-meter ID costs one small receipt. No per-input calls or budget timers.

Elapsed time is no proof of activity. The two rates are deliberately generous
upper bounds, and combined raw input cannot identify its source. Modified
clients can spend available credit or rotate anonymous identities. Never-connected
play before sign-in has no verifiable age. Long disconnected manual sessions,
multiple unconfirmed upgrades or a recent reauthentication without a player
row can exceed the allowance and lose shared credit. Personal ore and upgrades remain.

### Rollout

Antigravity must apply both Phase 2C migrations in order before the matching
server and client. Apply the RPC replacement atomically, verify backend RLS
access to the receipt table and EXECUTE on `record_dig_raw(text,text,integer,bigint)`,
then refresh the PostgREST schema cache. The last argument defaults to NULL
for older callers. Local startup applies the follow-up on existing volumes.
Keep direct client access revoked. Older clients cannot retire rejected excess
and should refresh. No production migration runs from the app.

## Phase 3A rendering

See [the rendering guide](docs/phase-3a-rendering.md) for responsive layouts,
Space and pointer controls, the local sprite registry and studio handoff.
