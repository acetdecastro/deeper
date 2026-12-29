# Phase 3D · One miner across devices

**START DIGGING** still comes first. A new visit checks storage, loads The First Descent and reads
public World Depth. It does not sign up a guest, take the game lock, write progress, create a player
or send a contribution. A valid local save still bypasses the descent. A persisted Google session
without active gameplay offers **Resume your Google miner** and **Sign out**. The five-second ledger
inspection deadline, recovery entry point, covered transition and direct reduced-motion path are
unchanged.

## What follows the miner

The existing Firebase project issues the same kind of ID token for either provider. Hono verifies
the token and uses its UID. The existing profile endpoint returns the public miner ID, callsign,
optional flag and confirmed meters. It does not create a row on read. Server-side lifetime power,
settlement history and restrictions stay keyed to that UID. The public APIs and rendering still use
only miner fields and the robot avatar. No backend, SQL, Firebase project or deployment changes are
required.

Ore, equipment, offline time, unsent power and outstanding receipts live in this browser profile.
Other devices start a separate economy even when the same Google miner signs in. Parked drones
accrue according to the existing offline limits. Synchronizing a contribution on one device does not
upload equipment or offline balances. Clearing site data can lose **all** local economies and an
unlinked guest. Anyone who controls the browser and its storage can inspect local data. The account
boundary protects normal application use. It cannot secure a compromised device.

## Sign-in and ownership

- The single modular Auth instance keeps the SDK's existing IndexedDB, local and session persistence
  preference. The browser popup resolver is supplied on demand. Only Firebase manages credentials.
  No additional Google scopes, access-token storage, Google name, photo or email display, or
  redirect fallback.
- The owner waits for settled Firebase auth. Only an active unbound guest can start anonymous
  authentication. Concurrent requests share one promise. Offline play can continue while signup is
  unavailable. Reconnect or use **Retry connection**. An unavailable token for a bound miner never
  triggers a new anonymous account. Token retrieval uses the SDK cache and existing forced-refresh
  path and checks the current user and save before and after waiting.
- The primary and secondary actions have separate handlers. An explicit Google click calls the SDK
  immediately. A non-queued identity Web Lock runs alongside the popup. Firebase's before-change
  hook rejects a losing or stale result before installing an identity. Two windows can display a
  provider chooser concurrently. Only one can install a new session. Closing, blocking or failing a
  popup leaves the launch usable. A fresh Google choice skips anonymous signup. The authenticated
  owner loads the profile during entry. A new miner has no callsign row until an existing server
  operation creates it.
- **World → Miner Profile** uses `linkWithPopup` on the current guest under the existing gameplay
  lock. Ordinary handoff waits for the popup. A legacy claim still suspends play. Linking checks the
  returned UID, updates the connected status from the refreshed User and keeps the same live game,
  submission, save writer and profile. The profile is not fetched twice. The separate Firebase
  observer handles subsequent token/session notifications. No action is inferred from a provider
  failure.
- A collision never consumes a credential from the error. A verified empty guest can choose
  **Sign in to existing miner** directly. A guest with ore, equipment, confirmed meters,
  a profile or pending work must also confirm **Discard guest progress and continue**.
  Cancel keeps the guest. Confirmation ends guest access before the player chooses Google
  again on the launch screen, even if they subsequently cancel the popup. The recovery
  checkpoint stays bound to the guest. No guest balance or submission transfers to Google,
  and confirmed contributions remain credited to the original miner.

## Local save format and recovery

No bulk conversion is needed. The active key is still `deeper:save:v2`. Existing V2 saves load
normally, V1 continues through the existing migration and its original bytes remain. The controller
checks the exact revision-gated save against settled auth _before_ hydration or offline accrual. It
also checks the UID on any pending submission. An unbound legacy guest may attach to a guest
session. It cannot be imported into a different Google account. A bound save with no matching
session stays frozen. After reload, a linked miner can authenticate with its original account. If an
anonymous session has been lost, its server identity cannot be reconstructed from the UID. Keep the
browser data and restore the original session if available. Never clear storage to fix a failed
write.

1. Sign-out requires confirmation. The owner suspends input, Hold-to-Dig and simulation. It uses the
   handoff grace period of five seconds. Aborting an external wait cannot undo an accepted
   contribution, so an unacknowledged request keeps the original ID and UID.
2. Under the same `deeper:game` lock the owner writes and publishes the latest V2, checks exact
   bytes and ownership, and stores the complete serialized checkpoint under `miner:<uid>` in the
   existing `deeper:commits` object store. This uses an independent key with transactional readback.
   The database version and `latest` record format stay unchanged.
3. Sign-out publishes an empty V2 with `signedOut: true` and `signOutPending: true`. After
   Firebase succeeds the owner retires its in-memory state, then publishes a **new revision**
   containing only the signed-out flag and empty progress. Both markers route to launch. No guest
   signup follows automatically. A final publication failure pauses the owner. Retry writes only
   the empty marker. Signing out from the launch recovery screen seals its vacant slot under the
   game lock before disconnecting the provider.
4. A deliberate entry records the marker's writer and sequence at the click. **START DIGGING**
   on either launch screen captures any visible UID for a pending switch. If Firebase is still
   restoring the session, the controller binds the identity once after authentication settles,
   before it queues for ownership. The game owner checks the exact revision, UID and account
   type at acquisition, under a non-queued identity lock and after reading the archive. Stale
   requests stop before hydration, offline earnings or sync. Use **Reload** to check the session.
   After completed sign-out, guest entry requires an empty session. Restoring a Google miner
   requires a fresh popup result.
5. A crash before the pending marker leaves the active V2 authoritative. If the owner closes
   during sign-out and Firebase retains the session, **START DIGGING** can resume that anonymous
   guest and **Resume your Google miner** can resume that Google account. The archived V2 and
   any pending receipt must belong to the same UID. The archive must immediately precede the
   marker under the same writer. The ledger must confirm the marker or its predecessor if
   interrupted during publication. A missing or unreadable archive pauses recovery. Keep the
   original browser data, enable site storage and retry. Offline earnings use the saved cursor.
   With no remaining session, deliberate guest entry starts fresh without reading any archive.
   A fresh Google popup restores only the selected UID's archive if present.
6. Firebase propagation cannot confer a Web Lock. A changed UID freezes the current tab and retires
   the old session after safe handoff. Private callbacks check owner and session generation. A late
   token, stale profile update or old response cannot credit a replacement miner. A link does not
   change this generation.

The two browser storage APIs and Firebase do not share one atomic transaction. This ordering
protects ordinary interruption and enforces the existing revision minimum. Storage eviction, browser
crashes before a durable commit, uncooperative old clients and explicit destructive changes to site
data remain risks. There is one retained snapshot per switched UID with no automatic pruning.

A previous anonymous Firebase session can also outlive a manually cleared game save. When a
deliberate sign-in would displace that UID, the before-change guard checks for a remaining server
profile. If one exists or the check fails, resume as the guest and use the in-game linking path. A
stale tab with a mismatched bound save offers a restricted recovery prompt. Only the original UID
can resume that save.

Launch and the empty-guest shortcut both require a verified absent profile. Only HTTP 200
with exactly `{"exists":false,"profile":null}` confirms absence. A positive response must contain
the complete miner profile. Read errors, invalid fields, contradictory data or a 10-second request
timeout keep the guest in place. Retry Google sign-in after the connection recovers. The empty-guest
shortcut rechecks the profile and local progress under the identity lock. Explicit discard
is bound to the original anonymous user and uninterrupted game ownership grant.
A rejected Web Lock API call during popup creation can retry once. A competing lock never retries.

## Validation boundary

Use the README's isolated toolchain and `npm run test:e2e`. The local Vite proxy routes only the
extra Auth Emulator handler/iframe prefix to loopback. In the browser test a same-origin relay
substitutes for the remote GAPI iframe transport and blocks widget CDN resources. Firebase's real
popup operations, emulator accounts, linking, tokens, Admin verification, Hono and disposable
PostgreSQL still run. No real Google consent, cookies or live domain were tested. Browser faults
simulate blocked windows, network loss, storage denial, delayed replies, a legacy writer and
interruption before SDK sign-out. Unit tests separately inject Firebase error codes, delayed session
changes and ledger failures. The branded control uses a local unmodified G and a scoped Roboto
Medium subset. Sources and license are in `public/assets/google/LICENSE.txt`.

The Phase 3D.1 regressions use Node 24 Web Locks with simulated ledger commits and a real browser
queue with delayed Firebase notifications. Three launch tabs, including a failed module download,
wait through sign-out. The checks cover zero gameplay activation and network submissions, reload,
interrupted sign-out, explicit restoration, invalid profile responses and successful retry.

## Original Phase 3D measurements and performance follow-up

The approved baseline was `d2fa196`. Node 24.22.3 clean installs, typechecks, builds and isolated
E2E passed on the baseline and candidate. The test count rose from 161 to 206. The original
reduced-motion canvas equality check failed on one run and passed unchanged on rerun. It has also
failed intermittently in earlier phases. Keep it open for investigation. The new browser checks
exercise 60 viewport and safe-area combinations in each of launch, guest and linked states. A
separate browser check on the compiled demo build blocked the Google button font and then all WOFF2
requests. Ten sizes per run passed layout checks for launch and a synthetic 108-character callsign
in the profile.

A separate read of the disposable database compared a guest before and after linking. The UID,
public ID, callsign, PH flag, 720 confirmed meters and 720 lifetime raw power matched, with seven
player rows throughout. On recovery the same miner reached 747 lifetime raw power from four accepted
submissions that totaled 747. Browser assertions checked equipment, pending power, offline accrual,
original-ID reconciliation and isolation from another miner. A new browser recovered the public
profile with a fresh economy. The guest and linked screenshots use a separate 5 m fixture.

| Local build measure            |   Baseline |   Phase 3D |
| ------------------------------ | ---------: | ---------: |
| Client JavaScript, bytes       |    564,374 |    573,012 |
| Sum of gzipped JS files, bytes |    159,457 |    161,536 |
| Pruned upload fixture, bytes   | 19,115,736 | 19,132,929 |
| Pruned files extracted, bytes  | 69,765,379 | 69,794,799 |

Node 22.18.0 served the pruned build locally. The manifest included all three Google resources and
excluded development dependencies, emulator settings and private files. The existing Vite warning
for the entry chunk above 500 kB remains.

The table compares 15 alternating cold visits per build and size on headless Chromium 156, device
scale 1. Local production-mode Vite builds used demo settings with static 98 m world data, a clean
context and intercepted networking. Returning time covers reload to enabled DIG with the local save.
The separate emulator suite covers real local authentication. The FPS values are median browser
animation-frame rates. The p95 interval pools frames across the 15 descents.

| Viewport   | Launch ready, ms | Guest click to DIG, ms | Returning, ms | Descent FPS | Descent p95, ms | Idle gameplay FPS |
| ---------- | ---------------: | ---------------------: | ------------: | ----------: | --------------: | ----------------: |
| 390 × 844  |    514.3 → 484.6 |          651.7 → 648.4 | 227.7 → 276.2 |   55.5 → 54 |     16.8 → 33.4 |         55.1 → 60 |
| 1440 × 900 |    515.4 → 490.4 |          669.2 → 661.7 | 364.1 → 375.4 | 42.4 → 40.5 |     66.7 → 66.7 |           60 → 60 |

The Google button was ready alongside the guest button. In a separate five-visit probe per viewport,
the SDK requested its loader a median 1.7 ms after clicking Google on mobile and 1.5 ms on desktop.
The request was blocked locally. This excludes transfer, provider UI and real OAuth latency. Fresh
launch adds two local resources, the G and scoped font (7,160 bytes combined). Entering gameplay
adds the approved avatar on desktop. Returning mobile play loads none of these, while desktop loads
all three because World is visible. Existing public API polling rates are unchanged.

Median guest click times were close to the baseline. Mobile reload took longer in 13 of 15 pairs.
Preserve the settled-auth check before save hydration and investigate its cost on real devices.
Mobile descent p95 increased by a frame. Desktop median descent FPS fell by 1.9, with unchanged p95
and the same count of intervals above 50 ms (27). Desktop mean descent FPS was 41.0 → 41.5. These
mixed results warrant profiling before release.

Host contention and browser scheduling affect these short runs. An earlier pass before the final
guard for guests with a server profile and no local save recorded a 400 ms mobile descent frame
versus 100 ms on the baseline. The mobile p95 was unchanged on that pass. Across the expanded set of
15 visits per build and size, the worst descent frames were 116.7 → 166.7 ms on mobile and 333.4 →
166.7 ms on desktop. Sub-50 FPS desktop descent, long frames and cold starts remain physical-device
QA items. Do not treat these samples as a guarantee on hardware.

## Gemini Antigravity handoff

- Before release, verify the OAuth consent screen name, support details, audience, publishing status
  and test-user restrictions. Recheck the existing Google and anonymous providers, authorized
  production hostname, Firebase web settings, handler domain, HTTPS and popup/opener policies. The
  repository readiness note is historical.
- On a controlled release, smoke-test real Google sign-in and cancellation, a returning profile on a
  clean device, linking an existing anonymous miner without changing UID, collisions, sign-out and
  recovery on the original device. Verify one public entry and a lost-reply retry against the
  original receipt. Avoid logging account data.
- Check physical iPhone Safari, Android Chrome and X's embedded browser. Test cold popup activation,
  blocked popups, storage partitioning, tab suspension, orientation, dynamic toolbars, safe areas,
  reduced motion, assistive technology and low memory. If the embedded browser blocks sign-in, use a
  full browser. A redirect implementation would need separate validation of same-origin Firebase
  auth helpers such as a reverse proxy for `/__/auth/`, callback URLs and cross-origin storage. No
  redirect is enabled.
- Follow the existing ownership rollout checklist. Drain older tabs and resolve pending save
  warnings. Stage gradually and monitor save failures, UID mismatches and duplicates. Roll back only
  with sessions drained and site data preserved. An old build ignores parked keys and treats the
  signed-out placeholder as empty progress. It can strip the marker, rebind a mismatched save and
  cannot recover parked miners. Do not switch identities on a rollback build. Prefer a forward fix
  with account-aware recovery. Rolling back JavaScript does not undo a Firebase link.
