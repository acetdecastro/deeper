# Early Access Playtest 01

## Operator handoff for Gemini Antigravity

Rollout requires separate authorization. Keep traffic closed until the backup, reset, permissions and release checks pass.

1. Close admission and public writes. Preserve the existing Firebase project, authorized origin and SQL Connect target. Verify a recoverable backup and the seven legacy migrations through `20261228140306_offline_allowance.sql`. Drain all writers, including old revisions and direct API paths.
2. Apply only [001_admission.sql](../../sql/playtest/001_admission.sql) once in a transaction with a trusted migration owner. Startup runs no SQL migrations. Do not apply the repository-wide migration directory or activate Phase 5B.1. Keep the private `playtest` schema unexposed. Verify EXECUTE for the trusted Hono principal alone on these public RPCs and refresh schema discovery.

```text
playtest_generation()
playtest_lease(text,text,uuid,uuid,integer,integer)
playtest_record_dig_raw(text,text,integer,bigint,uuid,integer)
playtest_record_dig(text,text,integer,uuid,integer)
playtest_update_player_country(text,text,uuid,integer)
playtest_reroll_player_callsign(text,uuid,integer)
```

3. With traffic still closed, Gemini deletes all 13 pre-playtest Firebase Authentication records and confirms deletion completed.
4. **After deletion**, record a trusted UTC Unix timestamp in whole seconds. Set server-only `DEEPER_PLAYTEST_MIN_AUTH_TIME` to that positive decimal value on every instance. Keep this exact value across restarts, redeployments and rollbacks for this round. Never compute it on startup. Wait until the cutoff second has passed.
5. Archive previous gameplay data. Atomically advance the existing Earth row's `legacy_round` from 1 to 2 with zero depth, a fresh update timestamp, cleared leases and clean gameplay tables (players including balances and budgets, contributions and dig_zero_receipts). Never delete the Earth row, change settlement `world_generation` or reset depth alone. If already at 2, verify the prior operation instead of repeating it.
6. Use the reviewed build across all instances. Set `DEEPER_PLAYTEST_ENABLED=true`, `DEEPER_PLAYTEST_MAX_PLAYERS=100` and leave `DEEPER_ECONOMY_V1` unset or false. Preserve existing Firebase and SQL settings. Restart services to retire caches. Serve HTML through Hono without cached or static alternatives. Block unguarded writers and older revisions.
7. Verify marked HTML, uncached `/api/playtest` reporting round 2, Earth at 0 m in Crust, guest and Google entry, stale-client denial, write permissions and the [feedback destination](https://forms.gle/1fZ1DK71aHZmdud2A) before reopening admission and public writes. Monitor admission failures and lease count. For rollback close traffic, drain writers and restore a guarded build for the same round. Keep receipts and saves. Never downgrade storage or reopen with admission disabled.

## Runtime behavior

Round 2 requires the cutoff. Firebase Admin verifies tokens with revocation lookup disabled. Only verified `auth_time` strictly after the cutoff qualifies, even on refreshed tokens. No privileged user lookup is required. The cutoff excludes old sessions and does not detect later account deletions or revocations.

A verified UID and session own one of 100 database slots. Acquisitions serialize on the lease table. Refresh replaces only the matching prior session. Visible clients renew every 30 seconds (about 3.33 requests/s at capacity), exit releases best effort and abandoned slots expire after 90 seconds. Full admission returns 429 with manual retry. A marked page reads the round from SQL before opening saves. Failed verification blocks entry. Writes check session, UID and round in the same transaction. Legacy clients cannot insert old work after cutover.

The browser retains the original save, pending work, account archives and IndexedDB revision ledger under their old keys. Round 2 uses a separate namespace and tutorial history. IndexedDB records the highest observed round before localStorage, so an interrupted handoff can resume. Never clear site data as a recovery step.

The last Mantle batch can spend only 10 raw power per remaining meter. SQL preserves the original submission amount for replay. Late IDs receive durable zero receipts. Surplus remains pending locally. At 2,900,000 m the client stops gameplay and scheduling, permits outstanding receipt reconciliation and displays feedback. There is no automatic next expedition.

## Focused local checks

Use disposable local Docker containers, demo Auth and Chromium. No production credentials.

```sh
npm run typecheck
npm run build
npm test -- tests/admission.test.ts
bash tests/playtest/verify.sh boundary
bash tests/playtest/verify.sh stack bash tests/playtest/browser.sh smoke
```
