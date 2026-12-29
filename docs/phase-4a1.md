# DEEPER · Phase 4A.1 audio engineering review

**Scope.** The game remains silent. This branch adds the Industrial Pixel SFX engine, 30 runtime files and an independent listening lab. Only the lab and verification scripts use the engine. No gameplay, identity, networking, tutorial, geological audio or music integration is included. The review WAVs are new simulated performances captured from this engine. Keep them outside Git.

## Listen locally

Use Linux and Node 24.21+ on the 24.x line. From the worktree root, run the following commands. Skip the install if the project dependencies are already installed.

```sh
npm ci --no-audit --no-fund
npx vite --host 127.0.0.1 --port 5274 --strictPort
```

Open [the lab](http://127.0.0.1:5274/tools/audio-lab/) in a fresh browser profile. The URL includes the trailing slash. Select **Unlock audio**, start at low listening volume and check that the cache reads 30 / 30. The page uses local browser preferences. It has no backend, account or emulator dependency. Do not expose the development server publicly.

1. Try a single dig, repeated taps, then hold the drill button with a pointer, Space or Enter. Release or move focus away. Toggle Auto-Rig and compare drilling with the return to passive operation.
2. Run **Drill 30 s** and **Drill 120 s**. Listen at 3, 10, 14 and 24 seconds. The transient should soften and recover without the motor wavering. Use the loop-only search to audition each four-second boundary for at least three cycles.
3. Compare manual and automatic sync at least 400 ms apart. Check duplicate, multi-batch, failure, recovery and breakthrough suppression. Use **Lifecycle** to interrupt a hold. Choose **Fail ui_primary**, unlock and check the other 29 sounds. Choose **Repair ui_primary** and **Retry audio** to recover the missing sound on the same engine.
4. **Stop all** or Escape ends the simulation. Close the page and stop Vite with Ctrl+C. The review ZIP also includes a prebuilt lab with local serving instructions.

## Runtime contract

Import from `src/audio/index.ts` only when integration is authorized. One `AudioEngine` instance owns one lazy Web Audio context. Imports do no work on the page. The constructor reads only the browser-local preference key. The caller invokes `unlock()` on a deliberate gesture. The method constructs and resumes the context on that stack. Concurrent calls share one promise. Never await it on a gameplay path.

Four workers prioritize the primary UI, impact, sync and drill assets. Each unlock attempts each missing sound at most once. It returns true when the engine is running and visible with at least one usable buffer. A later deliberate unlock can retry a blocked resume or failed fetch, decode or preparation. Successful buffers stay cached. Recovered sounds leave the failure list. There are no background retries or queued transients.

| Input | Behavior |
| --- | --- |
| `acceptedDig()` | One accepted event. Touch, keyboard and assistive input share this path. No acceptance logic, dig clock or delayed replay. |
| `startHold()`, `endHold(coast?)` | Idempotent motor transitions. Start the motor 290 ms into the attack, fade in over 45 ms and release over 65 ms. Pass false to omit a coast cue on cancellation. |
| `setPassive(active)` | Keep one bed as long as explicitly requested. Duck by 4 dB on a tap or hold, then recover. A pending decode checks current intent. |
| `orePickup()`, `cue(id)` | A shared 250 ms pickup gate grows to 1.2–1.8 s while held. UI, workshop, offline and robot cues are caller-driven. No chatter timer. |
| `beginSync(trigger)`, `finishSync(token, outcome)`, `connectionRestored()` | See confirmation rules below. |
| `setOwned(false)`, `stopAll()` | Invalidate operations, end holds and forget passive intent. Reassert passive state after ownership returns. |
| `preferences`, `setPreferences(patch)` | Normalize booleans and finite 0–1 volumes for master, SFX and future music. Storage failures leave usable in-memory controls. Key `deeper:audio:preferences:v1` is independent of accounts, saves and the ledger. |
| `diagnostics()`, `audition(id)` | Snapshot of the graph and last 64 events. Raw auditions bypass gameplay policy for lab use only. Loop auditions toggle. |
| `dispose()` | Terminal. Abort pending fetches and listeners, discard late decodes, cancel suspension, stop and disconnect sources and buses, clear buffers and close the context. Use a fresh instance after disposal. |

Page visibility and pagehide silence active sources over 40 ms and request suspension after 55 ms. Foregrounding can resume a previously unlocked context. Mute or zero user volume closes the playback gate and ramps down over 25 ms. Ownership, visibility and mute changes invalidate the current sync token. No transient event waits for a decode. Only still-requested continuous state may reconcile. A fresh hold is always required after interruption. The lab also exposes `setVisible()` to exercise the same path. Blur ends a hold. Application pointer cancellation remains the input owner's responsibility.

### Mix and resource limits

The registry supplies variant, pitch, gain, cooldown, priority, per-ID polyphony and loop metadata. Each voice uses `10 ** ((gainDb + offsetDb) / 20)`, where the offset includes variation, impact fatigue and any per-event duck. The independent passive gain adds its dynamic duck only. Nominal gains already include category balance. Master and SFX preferences start at unity and follow the voice mix. The passive nominal is −6.5 dB per V01.1, yielding −10.5 dB during drilling. A compressor at −6 dB, 3∶1, 6 dB knee, 3 ms attack and 120 ms release precedes fixed output trim of 0.67. This staging reached the measured target. Peaks can differ on other inputs and devices. The compressor cannot guarantee a ceiling.

Two reserved slots hold the motor and Auto-Rig. Eight dynamic slots honor the manifest's retrigger limits before considering priority. When saturated, reject equal or lower priority or fade the lowest priority over up to 4 ms. A replacement starts no earlier than that release ends. A pending start can be cancelled. Slot count includes scheduled starts and release tails. Raw connected node count includes gain, panning and processing nodes. Future music would use a separate stream outside these slots. Future beds, transitions and milestones can use the shared master with explicit priority and ducking. No extra categories are loaded here.

**V02 fatigue.** Each family has separate seeded probability, bag and tone streams. Four balanced impacts never immediately repeat across refills. Rock has its own four-variant bag with probability 0.62. Debris uses a balanced pair with probability 0.16 and pan ±0.14. Pitch ranges in semitones are ±0.65, ±0.85 and ±0.9 respectively. Gain ranges in dB are [−0.85, +0.55], [−1.1, +0.7] and [−1.3, +0.8]. No random event delays are introduced. The motor and rig run at rate 1. The authored 64 Hz motor receives no fatigue, gain or pitch variation.

Use the audio clock for hold duration. The V02 JSON specifies transitions of 0.8 s starting at 3 s and 1.2 s starting at 10 s, reaching −1.5 and −3 dB respectively. Only impacts receive that offset. During seconds 10–14 of each 14-second cycle, the per-hit dry/wet ratio follows 450 ms half-cosine edges into a 4.6 kHz low-pass with up to 0.8 dB extra trim. The wet path disappears outside the window. A release clears the entire curve immediately.

### Confirmation rules

The typed input models one active store operation. Start once, collect validated positive acknowledgments and finish once, including any partial outcome. `Receipt` carries `submissionId`, `acceptedRawPower`, `acceptedDeltaMeters` and `alreadyApplied`. Both accepted quantities must be positive integers and the server replay flag must be false. Operation identity fences stale completions. Consume all batch IDs even when a simultaneous breakthrough suppresses the cue. A set holds the latest 128 distinct IDs. Beyond that window and across restarts, correctness depends on the server's replay flag. No player data is persisted by the policy.

One new contribution wins over a partial failure. Manual success uses the authored −1.41 dB. Automatic success uses −9.41 dB. Only an explicit manual failure with no new progress can emit `sync_unavailable`. Background operations, polling, saving, retry starts, zero credit, stale results and replayed IDs generate no success. Restoration is an explicit edge with a 1.5 s retrigger limit. The batch includes no other standalone community sound.

## Rebuild and verify

The read-only source is [Batch 04A.1 masters](https://drive.google.com/file/d/1KS3V6pvjYu-Pvpd_ZQgfCC3aeb9IepGQ/view). Its [manifest](https://drive.google.com/file/d/1b1jJqDmnZmWXqSRrk3mg527CmQnHQ1JS/view) matched the embedded bytes. The [provenance report](https://drive.google.com/file/d/1J7elwvHtciRbp0ok0wqIVqK91mQFRj8m/view) declares original procedural SFX with no third-party samples. The [V01.1 mixing corrections](https://drive.google.com/file/d/15uxsrBbW9qU7NCC998jGwVqGQ0WfwBlY/view) and [V02 contract](https://drive.google.com/file/d/18JlooVvamtY_gWgS88D2PBvFyulkT2E-/view) supersede the initial demo pattern. The five reference demos and the signature WAV were inspected separately for format, duration, peak and RMS. They are absent from the runtime and review renders.

Use Info-ZIP unzip, FFmpeg and ffprobe (7.1.5 on Debian for the measured build). Keep both input files outside the checkout. The script pins SHA-256 before extraction, verifies the embedded manifest and every source, probes and fully decodes each conversion and checks the 500,000-byte ceiling. With `--check` it compares the complete rebuilt manifest and all encoded hashes to the branch. Omit that flag only to regenerate. Different FFmpeg builds may produce different bytes.

```sh
node scripts/audio/prepare-sfx.mjs /path/to/masters.zip /path/to/mixing-contract-v02.json --check
npm test -- tests/audio
node scripts/audio/loop-check.mjs
npm test
npm run typecheck
npm run build
node scripts/audio/isolation.mjs
npm run test:e2e
```

Follow the repository README for Docker and Chromium. Run each command separately. With the lab running on loopback, run these in another shell. The last command writes review WAVs to the specified directory. No recording, source archive or original WAV belongs in Git.

```sh
node scripts/audio/lab.mjs
node scripts/audio/browser.mjs
node scripts/audio/render.mjs ../audio-review
```

### Integrity and codec results

| Input | SHA-256 |
| --- | --- |
| 04A.1 ZIP | `c69a572b2085157f69d170fc77b2417adc565c4481240d8029e23ffc0367ca13` |
| 04A.1 manifest | `6c81c7c0e734be99a6eb1f5df928fea8135ca4bf4fe31e13cb475cad92780f83` |
| 04A.3.1 contract | `0c699a544520456d2e2e98f15f7d83a66868b29d2f72f3c04db054668fb322ff` |

[The runtime registry](../src/audio/manifest.json) maps all 30 IDs to files in `public/assets/deeper/audio/sfx/`. Each entry includes distinct master and runtime SHA-256 and byte counts. All WAV inputs were 48 kHz, 24-bit, mono PCM. All M4As are 48 kHz mono AAC-LC, 96 kbps target and fast start. The guard audio accounts for some of the difference from the original 218,847-byte benchmark.

| Category | IDs | WAV bytes | M4A bytes | Cache bytes at 48 kHz |
| --- | ---: | ---: | ---: | ---: |
| Drilling and excavation | 17 | 1,575,388 | 158,491 | 2,099,520 |
| UI and rewards | 7 | 285,860 | 32,072 | 380,736 |
| Synchronization and community | 3 | 107,412 | 12,641 | 143,040 |
| Robot personality | 3 | 200,292 | 20,190 | 266,880 |
| **Total** | **30** | **2,168,952** | **223,394** | **2,890,176** |

The payload is 218.16 KiB, down 89.70%. Each loop has 125 ms of its own periodic source on both sides. After decoding, take the central four seconds at the context rate and blend the trailing guard into the first 20 ms with complementary raised-cosine weights. This preserves period without doubling correlated gain or assuming a fixed AAC delay. Unexpected guard lengths fail closed. One-shots rely on decoder edit-list support.

| Chromium sample rate | Decoded frames per bed | Four-second interval, end exclusive | Seam jump / 95th percentile interior step, drill / rig |
| --- | ---: | --- | --- |
| 44,100 Hz | 187,424 | [5,512, 181,912) | 0.055 / 0.199 |
| 48,000 Hz | 204,000 | [6,000, 198,000) | 0.015 / 0.173 |

In four 120 s OfflineAudioContext renders, each cycle matched the first sample-for-sample. The longest run below −80 dBFS was one sample in the motor and five in the rig. Energy-weighted centers within ±4 Hz were 64.005 and 80.000 Hz, preserving the original sidebands. These are automated seam and pitch checks. Human click and fatigue review is pending.

## Browser and performance evidence

Measured with Node 24.22.3, npm 11.19.1 and Debian Chromium 156.0.8078.79 in a shared Linux VM. Times are observations from a local development server, sensitive to load, browser startup and routing. The full run overlapped an isolated gameplay test. No physical output latency was measured.

| Measurement | Result |
| --- | --- |
| Web Audio construction / running | 144.2 / 157.7 ms in the full run |
| First decoded buffer / playable cue / graph signal | 227.6 / 234.2 / 248 ms from gesture. An analyser sampled the final bus approximately every 4 ms. |
| All assets ready | 974 ms. Input can play already cached sounds before this resolves. |
| Cached accepted-dig scheduling | 0.3 ms median, 4 ms p95 over 720 events |
| Buffer allocation at 44.1 kHz | 2,743,472 bytes decoded including guards, 2,655,280 bytes retained after loop preparation. Stable across the entire session. |
| Idle | 0 voices, 30 cached, 1,583,004 JS heap bytes after GC. Chromium used 0.25 CPU seconds over 4.006 wall seconds. |
| Continuous drilling with rig | 120.001 s on the audio clock, 122.841 s wall time. 720 accepted digs, 1,314 plays including beds and accents, 0 drops. Peak 8 slots and 23 connected nodes. 1,671,092 JS heap bytes after GC, 9.24 CPU seconds. |
| Saturation, restarts, mute | Peak 10 slots and 27 connected nodes. The high-priority confirmation displaced low-priority work. 100 restart and 100 alternating mute cycles. 0 voices after settling. |
| Failure and disposal | Corrupt `ui_primary` left 29 playable buffers. Six sequential instances finished with 0 connected audio nodes, 0 slots and 0 cached buffers. The harness counted 14 listeners after first disposal and 14 after final disposal. Backing store was 105,199 bytes after each disposal sample. |
| Size | Standalone minified engine including registry, 29,053 bytes or 9,676 bytes gzipped. The game imports none of this code. Built distribution grew from 8,123,577 to 8,346,971 bytes (+223,394). Every pre-existing file matched the baseline SHA-256. |

CPU includes the whole Chromium process tree, audio service and page instrumentation. The comparison is roughly 6.2% and 7.5% of one logical core in the idle and sustained windows. JS heap is not total native memory. Buffer sizes count PCM channel data only. The harness counts connected source and processing nodes. Internal browser allocations are excluded. A preliminary wall-clock-paced 120 s run advanced Web Audio only 118.19 s. The final harness follows the audio clock for its full 720 events. The game will supply its own accepted events. A separate loopback copy of the same engine and assets used port 5278 for the final measurements to avoid reloading the E2E browser. The checked-in harness targets the lab on 5274.

### What to listen for

The review package contains 48 kHz stereo PCM16 WAVs from `OfflineAudioContext` with the real registry, decode path, event methods and output graph. Simulations suspend on the nearest 128-frame rendering quantum. This bounds the offline timing approximation to about 1.34 ms. The recordings have no normalization. The 30 s and 120 s runs include an additional 0.6 s to hear release. The comparison repeats manual then automatic three times. Both mute intervals were checked for digital silence.

| Scene | Sample peak dBFS | 4× peak dBFS |
| --- | ---: | ---: |
| Individual showcase | -7.16 | -7.16 |
| Single digs | -4.03 | -4.02 |
| 30 s hold | -3.89 | -3.88 |
| 120 s hold | -3.89 | -3.88 |
| Passive rig | -22.58 | -22.58 |
| Sync comparison | -9.24 | -9.24 |
| Combined simulation | -3.99 | -3.95 |
| Rapid restarts | -4.04 | -4.03 |
| Mute and recovery | -3.58 | -3.57 |
| Ten-slot stress | -1.88 | -1.87 |

Four-times resampling via FFmpeg estimates intersample peaks from the exported WAV. The sample column uses the floating-point graph output before PCM16 conversion. The 10-slot scene intentionally overloads UI, rewards and confirmations at once. A separate 16-seed sweep of that scene reached a worst sample peak of −1.72 dBFS. The normal hold scenes admitted 180 and 720 impacts without drops. These measurements do not establish universal codec support or human listening comfort.

### Regression results

Baseline `fd6cc05ed46fe4eecc9a4a6a524d067f70a21b51` passed 267 tests, typecheck and build before implementation. `npm ci` installed the existing lockfile with deprecation and install-script warnings. No package changes. All 347 tests across 20 files passed, including 80 dedicated audio tests. Client and server typecheck, strict lab typecheck, build, source regeneration, loop verification and Chromium lab checks passed.

An edit triggered a Vite reload during the first E2E hold test. A clean run then reached `scripts/auth-e2e.mjs:424` and failed the new-device comparison (expected 765 m, received 767 m). The returning-device screenshot already showed 767 m. An independent in-memory check of the unchanged store confirmed a possible timing issue. After an accepted sync set both totals to 767, a delayed `loadProfile` response could restore `profile.totalMeters` to 765 while `totalContributedMeters` stayed 767. The failing run’s exact response order was not recorded. The unmodified full suite passed on the next isolated run, including the new-device comparison and expected PostgREST outage (HTTP 500). The timing issue remains a separate investigation for the account owner.

The independent lab check covers pointer and Space input, recovery, both mix controls, receipt suppression, a corrupt decode, library filtering and widths 320, 390, 820, 940 and 1280 px. The production launch check serves only built files and a local world fixture, reaches START DIGGING and observes zero AudioContexts and zero audio requests. The lab has no production route or bundled entry. The existing large client chunk warning remains.

**Release gates.** Listen on physical iPhone Safari and Android Chrome with built-in speakers and earbuds, including at least ten minutes at six digs per second. Check unlock after popup and return, route changes, low-power mode, interruptions, AAC edit lists, loop seams and actual device latency. Test desktop Safari and Firefox separately. Browser builds without an AAC decoder degrade to silence. Independent engineering and listening approval must precede gameplay integration.

## Phase 4A.2 handoff (proposed only)

These integration points refer to `fd6cc05`. Recheck the tutorial and rendering branches after they land. All paths below are relative to `src/`.

- **Entry.** In `main.tsx`, let `Entry` own one lazy engine across launch and gameplay. Request unlock synchronously in `guest()` for both START DIGGING buttons. Wrap the Google click handlers in `launch/Launch.tsx` (`Actions`, linked resume) and `components/AccountAction.tsx` (`AccountAction`, sign-in). Call `account.google()` in the same gesture without awaiting audio. Keep popup cancellation silent. Returning players may bypass launch, so retry unlock on trusted gameplay input, including Space, Enter and assistive activation. Never block entry or replay missed taps. Dispose on teardown and tolerate StrictMode remounts.
- **Ownership.** Call `setOwned(false)` before entry. In `App.tsx`, read initial state and subscribe synchronously to `useGameStore`. Require `!entering && hydrated && !isSecondaryTab && !identityRetired` plus foreground visibility. `services/ownership.ts` already marks the tab secondary before waiting for sync in `handoff()`. At that edge call `setOwned(false)` immediately to cancel holds, clear passive intent and invalidate callbacks. Recompute passive state on reacquisition. Unsubscribe on teardown. Keep ownership and save logic independent of audio.
- **Dig.** In `components/DigTab.tsx`, emit one `acceptedDig()` alongside impact feedback in `dig()` only when `onDig()` returns positive ore. `stores/gameStore.ts` → `dig` already enforces the limiter. Route pickup accents through the shared cooldown. In `components/DigButton.tsx` use the existing 200 ms transition to `holding` inside `hold.start` to distinguish taps. End the motor whenever `controller.stop(input)` succeeds, covering release, cancellation, capture loss, focus loss, disabled state, hiding and unmount. Preserve `game/manualDig.ts` → `createDigHold` as the only source of repeat input.
- **Equipment and passive operation.** In `App.tsx`’s Workshop `onPurchase`, branch once on `purchaseUpgrade(id)` returning true, independent of `showDig`. Read the resulting level with `getEquipmentLevel` against `UPGRADES[id].maxLevel` to select `upgrade_max` or `upgrade_success`. Keep `celebrateOnReturn` visual only. Derive passive intent from `getDerivedStats(levels).orePerSecond > 0` during active simulation. Update on state edges, never every 200 ms tick or tab switch.
- **Offline.** `hydrateGame` and `reconcileOfflineProgress` already credit earnings. In `components/WelcomeBackBanner.tsx`, emit `offline_collect` once from `dismiss()` for a positive `summary.oreEarned`, before `onDismiss()` clears it. This acknowledges the displayed earnings without re-crediting them or replaying a mount effect.
- **Synchronization.** Pass optional audio callbacks from `App.tsx` → `triggerSync` into `stores/gameStore.ts` → `syncContributions`. Bind one `beginSync(trigger)` token to the new `activeSync` controller after eligibility checks. Only `manual` is user initiated. Treat `auto`, `first_session`, `offline_return` and `network_recovery` as automatic. Keep `background` silent. After `stillPending()` in the `ok` branch, take `submissionId`, `acceptedDeltaMeters`, `acceptedRawPower` and `alreadyApplied` from `services/sync.ts` → `submitDigBatch`. Require positive acceptance and suppress server replays even after local history expires. Pass the collected receipts once to `finishSync(token, outcome)`. Coalesce all batches (default maximum five) in the guarded `finally` path while `activeSync === controller`, the signal is live and the same owner remains active. Report genuine manual unavailability only after failure. Ignore no-ops, saves, retry starts, `pollWorld` and `lastAcceptedSummary` (cumulative, lacks IDs). Reserve `connection_restored` for an actual offline-to-connected edge.
- **Controls and later geology.** Add accessible master and SFX controls to the shared `App.tsx` masthead, bound to the engine’s browser preferences, independent of player identity. Compare `getLayerForDepth(confirmedGlobalDepthMeters).id` across live updates after hydration, following the transition guard in `components/GameCanvas.tsx`. Flag a breakthrough before finishing the corresponding sync so it wins. Seed the initial layer silently and keep any later ambience on its own bus independent of canvas mounts.
