# 5B.1 • Verification record

Node 24.22.3, Linux, local Docker socket, PostgreSQL 16 Alpine and PostgREST 12.2.12. Synthetic data only. These measurements describe a shared development host. No production service or infrastructure measurements were made.

## Reproduce locally

Use a complete Git checkout containing commit f5fe4b0def127e9ed36edadc94dd9e51a9db6198 as a readable object. If missing, fetch refs/pull/22/head and verify the pinned SHA. No checkout or merge of the research branch is required. Install local prerequisites from the repository README plus Python 3.10+, OpenSSL, Docker with the two named images cached, pgbench (inside the PostgreSQL image), Node 24 and Chromium. Reserve the documented test ports including 18873. Run from the repository root, with development services stopped.

```bash
npm ci
npm test
npm run typecheck
node_modules/.bin/tsc --noEmit --target es2024 --module esnext --moduleResolution bundler --resolveJsonModule --strict --skipLibCheck tests/settlement/*.ts tests/expedition.test.ts tests/receiptIntegrity.test.ts tests/legacySettlement.test.ts
npm run build
node scripts/guards.mjs
python3 tests/settlement/check.py
bash tests/settlement/http.sh
npm run test:e2e
```

The Python harness creates and destroys its own networkless container, including disposable generation and failure fixtures. Never apply test SQL as a migration. The HTTP harness creates a temporary Docker network with only loopback PostgREST published. It launches a temporary demo Auth Emulator, uses real emulator sign-up and sign-in tokens and cleans up afterwards. Its synthetic transition only runs in that newly created database. No cloud credentials required.

For independent historical comparisons, extract just tools/economy-simulator/model-export from the pinned Git object to an isolated temporary tree with the same relative src, sql, package.json and installed dependencies. Run tsx sql-check.ts from the temporary repository root using the path to the script. From model-export run tsx verify-contract.ts and tsx --test checks.ts pacing-checks.ts launch-checks.ts final-checks.ts contract-checks.ts.

## 5B.1.1 receipt integrity review

Compared the same two new Vitest files against the unmodified server and examples from `903fa9d6b5f53f3a6a3d8cbe133460e9f5e4cd3d` and this revision. Copy only those two tests into a disposable archive of that commit with installed dependencies to reproduce. Use `node_modules/.bin/vitest run tests/receiptIntegrity.test.ts tests/legacySettlement.test.ts --reporter=verbose`. The real route receives controlled RPC replies in the v1 tests. Legacy tests stub the outbound database response below the SQL Connect adapter.

| Input or state | Reviewed implementation | Corrected |
|---|---|---|
| ID `another` for POST `example` | 200 | 503 reconcile |
| Receipt generation 3 for POST generation 2 | 200 | 503 reconcile |
| 13,000 requested and 8,904 deferred for a 12,000 offer | 200 | 503 reconcile |
| 4,096 applied and zero ticks | 200 | 503 reconcile |
| Generation 3 / `another` lookup returning generation 2 / `example` | 200 | 503 reconcile |
| Zero applied with ticks, an open current expedition with terminal surplus, or malformed history row | 200 | 503 reconcile |
| P0005 with `REFRESH_REQUIRED:23505` | 409 duplicate | 409 generation mismatch, currentWorldGeneration 23505 |
| XX000 mentioning 23505 or unrelated unique constraint | 409 duplicate | 503 reconcile |
| XX000 mentioning P0004, P0005 or P0006 | 429 or 409 | 503 reconcile |
| Legacy unrelated errors mentioning P0005 | 409 refresh | 502 upstream error |
| P0007 with `Paused` | 503 generic reconciliation | 503 admission paused |
| Owner receipt with 7,904 deferred | Claim ID only | ID plus ALLOWANCE_EXCEEDED and UNRESOLVED |
| No deferred power | Reason and status absent | Claim ID, reason and status explicitly null |

Here **503 reconcile** means `RECONCILE_BEFORE_RETRY`. The five independent failures, single-field lookup mismatches and impossible dispositions never become acknowledgements. The route first checks the receipt schema, then compares the validated request fields before the revision fence observes any snapshot. A malformed reply carrying a spurious generation 99 did not prevent reading generation 3 and reconciling the original generation 2 key. Account revision 91 and an absent current budget remained independent of receipt revision 1.

* The comparison produced 47 expected failures and 41 passing controls on the reviewed revision. All 88 passed after correction (77 v1 and 11 legacy), alongside the original six HTTP projection tests. Full repository run passed 520 tests across 25 files. No existing assertion was removed.
* An early legacy test captured a mock call after Vitest had cleared it. The final harness captures the handler directly. The initial v1 comparison could leave queued replies after an intentional failure. The final comparison resets the mock before every case. An intermediate strict typecheck caught loss of the typed receipt on a union of views. Parsing the applicable response schema restored type narrowing. A separate disposable PostgreSQL test confirmed a 61-second cooldown with a competing timestamp 100 ms later than transaction start.
* The emulator test on the reviewed version reached the correct 4,096 applied and 7,904 deferred, then failed on absent claim reason. The corrected run passed authenticated lookup and exact replay during pause, after closure and after a synthetic rollover to 23,505. Each phase checked two owner history pages (50 zero receipts, then the original partial). The new expedition score was zero and lifetime stayed 4,096. Foreign and absent keys were indistinguishable. Neither public projection contained private recovery fields. The eight-user exercise completed 120 HTTP commits with 1,200 units applied.
* PostgREST 12.2.12 returned HTTP 409 for the controlled 23505 conflict and HTTP 500 for P0004–P0007 with null details and hint. Tests capture the structured envelopes from real local RPCs. The [error table](api.md#recovery-at-the-sql-boundary) documents browser-facing outcomes. No generic HTTP 409 or message fragment can establish a submission conflict.
* The 52 simulator tests and 894 paired TypeScript and reference PostgreSQL fixtures passed at the pinned research revision. The separate migration driver checked 894 BigInt results, of which 275 also ran against migrated server SQL. Its remaining 619 are client-side formulas. All 670 migrated allowance comparisons, seven fault injections and existing races passed. The duplicate workload produced 1 commit and 239 replays. Only one of 24 terminal contenders settled. The separate 12,000-unit terminal fixture credited 1 applied and 4,095 surplus with 7,904 deferred. No change to the three migrations, generation policy or Earth lock.
* Node 24.22.3 passed repository typechecking, the extra strict settlement-test typecheck, the production build and all 11 startup guards. The existing Vite chunk-size advisory remains. The separately staged runtime-only manifest passed release verification (4,378 files) after pruning development dependencies. Local Node 22.18.0 returned healthy and the default-off v1 endpoint returned 404. This check covers the runtime-only directory. The earlier repository-wide synthetic marker concern below remains outside this correction.
* Complete isolated E2E passed with the flag off. It covered the original client protocol, zero replay, delayed profile reconciliation (720 → 781), account switching and ownership, 392 tutorial layouts and the intentional PostgREST outage (HTTP 500). The separate authenticated HTTP exercise used the v1 flag only on the isolated demo stack.

## Original 5B.1 correctness record

* 432 tests in 23 files including six new HTTP projection tests. 11 production startup rejection cases. The original 52 simulator tests, 894 reference comparisons and 670 historical credit comparisons passed separately.
* The reviewed BigInt arithmetic and the new parity driver check all 894 pinned rows. The migrated PostgreSQL functions directly exercise 275 of them (208 geology, 35 decay, 16 expiry, 9 first allowance, 6 replay and 1 burst). The 615 prices and four personal production rows are client compatibility fixtures only. The new SQL allowance function also matches the historical SQL on all 670 exact manual/rig pairs. Tests include 5,000 serial quotes and an actual membership observation of 50,002 capped at 50,000 for pricing.
* A legacy fixture retained 4,096 meters, one positive, one zero, one player and zero new verified Dig Power. Owner total corruption, world mismatch and cross-table ID collision all aborted migration. Old explicit execution grant retained. Unprivileged role denied both RPC and table reads. File-stream load and atomic migration rehearsal passed.
* Seven after-write failures (budget creation, membership, budget debit, player creation, recognition, Earth, receipt) left unchanged relational state. Retry settled once. Independent sessions exercised eight equal retries, owner and amount conflicts, one shared 100-unit balance, simultaneous metadata edit, crossing, six final-tick contenders and historical lookup after transition. A held MVCC read transaction across a separate writer produced three older projections distinguishable by revision. Late HTTP response tests separately exercise application handling.
* The local HTTP test covers default exclusion, identity, expired and missing tokens, malformed and unsupported input, old and new generations, legacy replay, a held claim, private lookup versus foreign or missing IDs, metadata cooldown, community privacy and a shared legacy/v1 throttle. Eight authenticated identities × 15 sequential sends each produced **120 commits, 1,200 applied, no errors**, 59.41 requests/s and p50/p95/p99 of 91.84/348.57/458.55 ms. Includes loopback Hono, Firebase Admin emulator verification, PostgREST and database time. No inference about production OAuth or Cloud Run.
* During development the original guard rejected legacy cursor changes in 12 budget cases. Restricting the same-generation tick regression check to v1 preserved legacy behavior. No original assertions changed. The first HTTP driver sent a GET body and then attempted unsigned tokens without emulator users. The corrected driver omits GET bodies and uses the real local emulator.

## Local contention

Each row is a separate pgbench run with persistent connections. One client for sequential, eight otherwise. 240 transactions per row except 24 terminal attempts. Excludes connection setup. Each request offers ten units. Percentiles use nearest rank. The test wrapper measures elapsed time acquiring the same row lock as settlement, including query overhead, then calls the real RPC while holding it. Body excludes final commit. Total transaction latency includes instrumentation and commit. These percentiles need not add up.

| Run | TPS | Transaction ms p50 / p95 / p99 | Lock acquisition ms p50 / p95 / p99 | Locked body p95 ms | New / replay / closed |
|---|---:|---|---|---:|---|
| Sequential | 110.24 | 6.11 / 20.25 / 38.11 | 0.08 / 0.59 / 1.16 | 12.10 | 240 / 0 / 0 |
| Distinct | 116.08 | 30.87 / 222.54 / 697.15 | 23.65 / 205.80 / 636.61 | 13.30 | 240 / 0 / 0 |
| Duplicate | 245.59 | 29.55 / 51.03 / 95.59 | 25.19 / 42.95 / 79.05 | 6.26 | 1 / 239 / 0 |
| Shared UID | 127.39 | 37.96 / 177.27 / 268.99 | 30.40 / 169.75 / 224.59 | 13.95 | 240 / 0 / 0 |
| Expiry | 109.65 | 34.12 / 224.96 / 615.43 | 26.59 / 210.18 / 599.41 | 18.94 | 240 / 0 / 0 |
| Near boundary | 177.20 | 28.86 / 129.67 / 166.47 | 23.62 / 114.45 / 159.12 | 5.91 | 240 / 0 / 0 |
| Final tick | 202.05 | 32.44 / 81.86 / 93.39 | 28.77 / 64.60 / 78.08 | 10.27 | 1 / 0 / 23 |

No unexpected database errors or automatic transport retries. Each nonterminal unique workload conserved 2,400/2,400. The duplicate burst credited ten exactly once. Only one terminal attempt settled (one applied, nine surplus). The other 23 expected refusals remain the callers' responsibility. The separate 12,000 terminal race verified one applied, 4,095 surplus and 7,904 deferred.

The expiry run starts with 50,001 members including 1,000 expired and ends at 49,241. EXPLAIN ANALYZE with buffers used the expiry bitmap index for the 1,000-row range (0.235 ms), receipt primary key for lookup (0.129 ms), and ranking index for the top-20 score key scan (0.908 ms). These are component probes, excluding deletion, public joins and final tie sorting. Exact plans and timing series summaries accompany the review.

**Bottleneck.** Eight writers wait on Earth. During one competing browser run expiry p99 reached 2.42 s. Cold starts, retries and large idle expiry batches could be worse. Do not extrapolate to 5,000 users. First measure real queue age, lock hold and authentication under approved load. Review an indexed same-ID read fast path with fallback to the locked check on a miss, plus bounded admission with Retry-After before the database if needed. Keep one ordered writer until separately reviewed. No queue service or background worker here.

## Release checks and limits

The pruned Node 22.18.0 server passed local health and disabled-route checks. The unchanged release verifier accepted the **runtime-only** local manifest (4,377 entries, 39 MiB extracted, 16 MiB compressed) with the build, dependency manifests and pruned runtime dependencies. A separate repository-wide inventory using Git exclusion rules detected the existing synthetic key marker at ops/release/test-release-tools.sh line 418 and failed. Preserve the scanner. Antigravity should validate the exact prepared staging directory and actual upload manifest separately before any release. No live gcloud check was attempted.

The #16 legacy digest and reset tooling cannot validate all v1 invariants. Its dump omits privileges. Never expose a restored database before restoring restricted function ACLs, checking private schema isolation and reconciling generation, partitions, score totals, memberships, anchors and terminal receipt. Require separate owner review of backup/restore and transition tooling before activation.

Final isolated E2E passed on the reviewed implementation with the default-off routes. This included legacy settlement, profile freshness, guest linking, ownership, recovery, 392 tutorial layout cases and the intentional PostgREST outage (HTTP 500). The initial browser run also passed. The final run included the completed legacy wrapper and migration guard. The runtime directory was prepared separately using the compiled dist tree, package.json, package-lock.json, .gcloudignore and dependencies after npm prune --omit=dev. The repository-wide inventory was a local staging experiment. Neither inventory was uploaded.

## Original 5B.1 changed-file inventory

* docs/settlement/ — README.md, api.md, examples.json, verification.md
* server/ — expedition.ts, index.ts, sqlConnect.ts
* sql/migrations/ — 20261230100000_expedition.sql, 20261230101000_pricing.sql, 20261230102000_settlement.sql
* tests/ — expedition.test.ts
* tests/settlement/ — bench.sql, check.py, http.mjs, http.sh, parity.sql, parity.ts, reference.ts

## 5B.1.1 changes relative to 903fa9d

* docs/settlement/ — README.md, api.md, examples.json, verification.md
* server/ — expedition.ts, index.ts, settlementError.ts, sqlConnect.ts
* tests/ — legacySettlement.test.ts, receiptIntegrity.test.ts
* tests/settlement/ — check.py, http.mjs, http.sh
