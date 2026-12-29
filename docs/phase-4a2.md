# DEEPER · Phase 4A.2 live gameplay audio

## Event map

The starting point is `fe4ee7ae889a51ee3d5cba29fcc1237f3cc01e98` (426 tests). The audio tree matches the reviewed `136c831`. This map was prepared against that baseline before wiring the game.

All cues require a visible, hydrated, active owner, available sound, running context, enabled mix and eligible gameplay. Entry, retirement and blocking dialogs silence gameplay. Completed excavation stops digging and motors. Each number in the last column is the manifest limit **per ID**, subject to the shared ten-source ceiling and priorities. Cooldowns are milliseconds per ID. Missing transients are discarded.

| Sound ID | Authority and timing | Additional suppression | Priority | Cooldown | Max |
| --- | --- | --- | ---: | ---: | ---: |
| dig_impact_01, dig_impact_02, dig_impact_03, dig_impact_04 | App.manualDig, immediately after store.dig returns positive ore | Rejected input, limiter, no adjacent repeat | 70 | 75 | 3 |
| rock_crunch_01, rock_crunch_02, rock_crunch_03, rock_crunch_04 | Same accepted action, independent 62% draw | Separate shuffle bag | 60 | 90 | 3 |
| debris_01, debris_02 | Same accepted action, independent 16% draw | Separate shuffle bag | 40 | 220 | 2 |
| ore_pickup_01, ore_pickup_02 | Same confirmed manual ore award | Shared 250 ms tap gate, 1.2–1.8 s sustained gate, no passive ticks | 65 | 250 | 2 |
| drill_start | DigButton sustained press with accepted work, once | Tap, stale press, continuing motor | 75 | 200 | 1 |
| drill_loop | Sustained hold, start overlap from 290 ms or eligible handoff | Release, missing loop, duplicate request | 75 | 0 | 1 |
| drill_stop_01, drill_stop_02 | Genuine hold release, alternate 345/405 ms tails | Interrupted owner or hidden page, superseded coast | 72 | 180 | 1 |
| passive_rig | App foreground simulation running with positive ore/s | No simulation, completed excavation, manual dominance | 25 | 0 | 1 |
| ui_primary | World How to Play activation | No launch or sign-in cue | 68 | 60 | 2 |
| ui_secondary | Tutorial Next or Skip | No automatic tutorial advancement | 55 | 50 | 2 |
| ui_tab | Changed mobile tab or desktop Cinematic mode | Reselection, resize or initial preference restore | 62 | 70 | 1 |
| upgrade_success | Workshop transaction returns true and advances drill, Auto-Rig or capacitor | Rejected, failed save or unchanged level, final level uses dedicated cue | 85 | 180 | 1 |
| upgrade_max | Same transaction reaches its cap | Already at cap | 90 | 300 | 1 |
| insufficient_ore | Unused | Unaffordable controls are disabled, no accepted rejection action | 60 | 160 | 1 |
| offline_collect | Welcome Back dismissal of positive credited earnings | No hydration, re-credit, mount or duplicate dismissal | 88 | 500 | 1 |
| sync_success | End of guarded contribution operation with fresh positive receipt, manual at nominal gain, automatic −8 dB | No request start, profile, replay, zero meters, background, stale identity or duplicate batch | 92 | 400 | 1 |
| sync_unavailable | Definitive manual failure without fresh acceptance | No cancellation, automatic retry or no-op | 78 | 400 | 1 |
| connection_restored | Observed offline to connected edge | Initial connection and routine polling without a transition | 58 | 1500 | 1 |
| robot_happy | Unused | No distinct companion reward event | 80 | 500 | 1 |
| robot_sleepy | Unused | No authorized sleep event | 65 | 800 | 1 |
| robot_wakeup | Unused | Offline acknowledgement already has one dedicated cue | 82 | 800 | 1 |

### Authority boundaries

- The store's token bucket and simulation decide dig acceptance. The existing hold controller owns pointer, keyboard and assistive activation. The tutorial consumes the same accepted result. The renderer derives pilot contact and natural resting phase from accepted impulses. Its 16 → 10 → 6 → 3 → 0 FPS release lasts 400 ms with a passive floor of 6 FPS. Sound never drives those clocks.
- The 5 Hz simulation, visibility and ownership determine passive work. Hydration and offline reconciliation credit earnings. The banner acknowledges them. Workshop purchases are synchronous. The delayed visual celebration on returning to DIG has no audio authority.
- The scheduler calls the same guarded store operation as manual Sync. The current submission ID and validated receipt after the pending check establish acceptance. A retry retains that ID. PR #15 can reconcile a missing or null player snapshot later. Profile refreshes and server depth alone cannot confirm a sound.
- The tab controller marks a retiring owner secondary before awaiting a stalled sync. Identity retirement, provider transitions, save recovery, dialogs, visibility, pagehide and teardown all take precedence over sound. A Google popup keeps its existing direct gesture handler.

## Activation, control and lifetime

- The entry root owns a lazy `GameplayAudio` adapter. Its constructor only reads the existing local preference. START DIGGING calls unlock on the trusted guest click stack, then continues without waiting for decode. Launch and the 600 ms First Descent have no sound. Google entry and in-game account actions leave popup activation to the provider.
- The returning path accepts a primary button press, Space or Enter activation, the existing Space shortcut or a trusted assistive click. Touch release can resume the same context if the browser deferred activation. Calls made while unlocking share work. Unsupported Web Audio, blocked resume, unsupported AAC and storage denial do not block play. A cold tap can be silent. No late decode replays it.
- Four workers prioritize the original early cues. Only missing entries are retried. One subsequent gesture can retry immediately. Further unsuccessful passes require a gesture after a 1, 2, 4, 8, 16, then 30 second minimum interval. An online event clears the interval. Deliberate unmute can also try immediately. There is no retry timer. Disconnecting the root aborts loads, ignores late decodes, disconnects nodes and closes the context.
- A synchronous store subscription observes hydration, ownership, retirement, completion and Auto-Rig level. The app reports its actual foreground simulation start and stop. An eligible rig requires positive derived ore per second. Sync, offline status and the selected panel do not by themselves indicate whether the rig is working. There are no audio render ticks or per-frame React updates.
- A retiring tab loses permission before lock release. Entry, account busy state, account collision, blocking native dialogs (including save recovery), a hidden page and pagehide also remove permission. Stops invalidate pending sync feedback. Explicit close on removal of the save warning keeps observers current even when autosave clears it. Hidden audio fades out and suspends after 55 ms. Foregrounding rechecks the simulation. Resume can require another gesture. Strict Mode cleanup removes the subscription, observer and listeners. No account identifiers are used for sound settings.
- The one native Sound button exposes `aria-pressed` for enabled state. It uses the approved on/muted sprites, with On/Off in the existing type treatment on image failure. No art request is outstanding. The mast keeps its height. The 44 px target uses existing space alongside ore and the desktop view control. It needs neither a panel nor a second toggle.
- `deeper:audio:preferences:v1` remains local to the browser. New users default to enabled with playback locked. Mute closes the master gate and retires loops with a 25 ms ramp. Explicit enable clears both mute flags and restores unity only for a zero volume. Other nonzero levels survive. Music fields are untouched. Other tabs adopt changes through storage events without echoing writes or granting autoplay.

## Accepted actions and mix

The existing 6/s token bucket, interval, press ownership, 200 ms holding pose and release paths remain authoritative. Positive earned ore schedules the impact and ore gate immediately. A sustained accepted press starts the motor once. An accepted re-press within 80 ms can reverse an unfinished handoff without waiting for the holding pose again. Blur, cancellation, release and unmount retire the hold. Disabled, background and rejected actions cannot manufacture an award.

The approved independent bags, 62% crunch and 16% debris draws, pitch bounds and variation ranges are unchanged. The impact loses 1.5 dB over 800 ms starting at second 3, then another 1.5 dB over 1.2 s at second 10. Seconds 10–14 of each 14 s cycle ease in and out of an additional 0.8 dB reduction and 4.6 kHz low-pass blend. Release resets the hold age. Ore has a shared 250 ms tap gate and randomized 1.2–1.8 s sustained gate. Passive sound ducks 4 dB under manual activity.

Levels are applied once at the source, with separate SFX and master preferences. The existing compressor (−6 dB threshold, 6 dB knee, 3:1, 3 ms attack, 120 ms release) manages dynamics. The output trim is 0.67. Peaks must be measured because this chain cannot guarantee a brick-wall ceiling.

## Shared mechanical motor

The gameplay adapter enables `motorHandoff` on the existing engine. The isolated lab retains its independent two-bed audition mode. Runtime files, loop periods and 64 Hz drill / 80 Hz passive fundamentals are unchanged. An accepted sustained action charges once. A cold drill enters its loop at 290 ms into the 340 ms start. If another motor is already spinning, the transfer begins immediately and supplies the incoming attack. The 345/405 ms alternating stop tails follow the renderer’s 400 ms braking recovery. Re-engagement during coast retires the stop transients over 10 ms and skips a redundant charge. No phase reset, retiming or resampling of the renderer or motor occurs. A suspended or interrupted context clears transients and manual intent. Resuming restores only eligible passive operation.

The V01.3 reference archive verified against SHA-256 `3732b77a4f9177bb3e65a090876ddd463b478a1ba636fc50b35395f269040bcc`. Only the motor allocation and continuity rules apply. One active motor holds a protected bed at priority 95. A transfer borrows one dynamic slot for the second physical source, leaving seven regular slots until settlement, then eight. The environment bed has no active source. The live mixer counts pending starts and fading tails toward the ten-source limit. If another preemption would exceed it, the earliest-ending tail is disconnected. Critical cues at priority 92 or higher can preempt strictly lower protected dynamic voices after unprotected voices are exhausted. The music stream remains separate and unused.

The original A and incoming B keep their physical identities. Normalized transfer gains sample cosine and sine of πφ/2 at 64 points, separate from nominal levels and passive ducking. The phase φ interpolates between the last start and target on the audio clock. Same-target requests coalesce. A reversal starts at the calculated current phase, changing only the target and duration. The remaining distance times 80 ms determines duration with a 15 ms minimum. The stored start and end include the 10 µs spacing after the gain pin. The losing gain reaches zero on the audio clock. A timer and subsequent mixer calls check that clock before disconnecting the loser. A delayed timer can leave a silent node connected until that check. No third loop is created.

**Browser adaptation.** Cancelling an active Web Audio value curve with `cancelScheduledValues` in Chromium 156 exposed a stale gain for one sample, with a step as high as 0.0436. Native `cancelAndHoldAtTime` uses the supplied sampled curve. The fallback interpolates the same 64 cosine/sine points in individually cancellable intervals, completing the interrupted interval at the analytical gain. Neither path reads the gain value to reconstruct phase.

Run `node scripts/audio/motor.mjs` with Chromium available. Offline rendering at both rates and with both cancellation paths exercised 86 reversals per run, including 40 and 40.1 ms. The measured double-reversal phase was 0.49875, with zero analytical discontinuity. Maximum rendered normalized gain steps were 0.000446 at 44.1 kHz and 0.000410 at 48 kHz. Maximum absolute normalized power error was below 0.000156. An additional playback test at both rates used the approved AAC sources, mixer and four in-place reversals across two transfers. Peak magnitude stayed below 0.275. The longest sub−80 dBFS gap during active playback was seven samples, with digital silence after release. Hardware output, OS interruption behavior and physical listening still require device verification.

## Settlement and duplicate suppression

The store accepts an optional observer factory after the existing concurrency and eligibility guards. A settled, still-pending success contributes only the submission ID, accepted raw power, accepted meters and replay flag. The callback runs once after the operation clears its syncing state, with the profile session, retirement and ownership guards still in force. Later optional profile refreshes have no audio hook. Either callback may throw without changing the operation. The observer cannot mutate the receipt, gate saving, schedule a retry or create an API call.

The existing sync policy requires fresh positive integer raw power and meters. It consumes one operation token, remembers up to 128 submission IDs and always honors the server replay flag. A zero-meter receipt or replay alone is silent. Multiple fresh batches produce one confirmation, including when a subsequent batch fails. Manual confirmation is nominal and foreground automatic confirmation is 8 dB quieter. An explicit manual failure without new acceptance can play unavailable. Cancellation, background sync, session replacement and ownership loss invalidate feedback. Missing or null player snapshots do not affect this decision. Unresolved submissions, fractional remainders and profile freshness remain with the store.

The [approved synchronization master](https://drive.google.com/file/d/13XeMUDR9xiNf4648ViXoQuaw09gVgysl/view) matches the original source hash `4b2dfde8072c10cf7f616a1656065ccb862337f288542a123895996319df296a`. The runtime still uses the existing AAC conversion. The [V01.3 guide](https://drive.google.com/file/d/1hI3NKgH0U_PInquUs-E7Za8ZUmq_Sy2i/view) and [manifest](https://drive.google.com/file/d/1KrFVhGVzFgatMrILIAdgpdo4VBadN_0e/view) apply only to shared motor behavior.

## Contract decisions and scope

All 30 files and the runtime manifest are unchanged. The four unused cues are listed in the map. The live allocation, overlapping transfer attack, cancellation fallback and coast re-engagement above are the integration adjustments to the original independent motor playback. Sound ID priority and cooldown still apply to dynamic plays. The protected shared motor is allocated as a bed even though the original per-ID metadata continues to describe its standalone audition. No compressor, trim, probability, asset pitch, gain or loop point was retuned. No environmental, layer, achievement, haptic or music events are wired.

## Verification procedure

Use Node 24.21 or newer within 24.x, Chromium, FFmpeg and the existing local E2E prerequisites. Audio fixtures intercept browser requests and use only local data. No production account or deployment is required.

```sh
npm ci
npm test
npm test -- tests/audio
npm run typecheck
npm run build
node scripts/audio/isolation.mjs
node scripts/audio/motor.mjs
node scripts/audio/loop-check.mjs
node --import tsx scripts/audio/layouts.mjs /tmp/deeper-audio-review
node scripts/guards.mjs
npm run test:e2e
```

For the lab, run Vite on 127.0.0.1 port 5274 with strict port selection. Run `node scripts/audio/lab.mjs /tmp`, `node scripts/audio/render.mjs /tmp/deeper-audition` and `node scripts/audio/browser.mjs`. Follow the source conversion check in [Phase 4A.1](phase-4a1.md) when the approved private masters are available. The original silent-production assertions are superseded by built-client silent launch, gesture, retry, keyboard, pointer cancellation, mute, visibility, suspension, takeover, unsupported browser and laboratory exclusion checks. For startup verification, prune a disposable copy of the production build with `npm prune --omit=dev`, then serve it on loopback with Node 22. Check health, entry HTML and each of the 30 served files.

The pruned Node 22.21.1 loopback server serves .m4a as `application/octet-stream`. An initial smoke check expected an audio MIME type. All 30 responses passed a byte comparison against the build and a Chromium `fetch` → `arrayBuffer` → `decodeAudioData` check at 48 kHz. This is the path the engine uses. No server change was necessary. Include these responses in cross-browser checks.

## Performance and device review

The verified baseline passed 426 tests across 22 files. The integration passed 464 across 24 files including 122 audio tests. Client and server typechecks, strict lab and changed-test checks and the production build passed on Node 24.22.3. Both builds warn about an entry chunk over 500 kB. Sizes below sum each emitted file separately, using gzip level 6.

| Production bytes | Coordinated main | Live | Change |
| --- | ---: | ---: | ---: |
| Client JavaScript | 608,581 | 649,997 | +41,416 |
| Client JavaScript gzip | 169,443 | 182,936 | +13,493 |
| CSS gzip | 10,299 | 10,406 | +107 |
| Runtime AAC, 30 files | 223,394 | 223,394 | 0 |

A local Chromium 156 trace at 390 × 844 compared instrumented builds from coordinated main and this integration. The same 17 s hold produced 103 versus 102 accepted digs over slightly different frame timings. The integrated trace scheduled 102 impacts. Median accepted-store-update to source scheduling was 0.4 ms, p95 2.2 ms and maximum 4.6 ms. This excludes hardware output latency. Frame callbacks averaged 58.15 versus 57.37/s, React commits 122 versus 121 and Canvas replacements zero in both. Browser process CPU time was 91.76% versus 104.81% of one core. This single software-rendered run includes instrumentation overhead.

One cold unlock in the trace took 163.1 ms synchronously (155.5 ms inside the native AudioContext constructor), 458.7 ms to first decoded buffer and 1272.4 ms through the last worker. The decode span was 841.4 ms. One context retained 2,655,280 bytes of sample data at 44.1 kHz. There were 30 asset requests and no repeated requests during drilling. The hold peaked at six voices. After hiding, the context was suspended with zero voices. Twenty simulated hide/restore cycles began and ended at 250 listeners and 338 DOM nodes. Post-GC JS heap changed from 5,036,920 to 5,163,976 bytes. A short run cannot rule out longer-term growth.

Nine local gameplay captures used browser input, instrumented builds and local auth, save and contribution fixtures. A parallel AudioWorklet copied the post-trim stereo output. Frame timestamps and event logs were aligned to context time, including suspension gaps. Of 2,012 accepted actions, 1,993 scheduled impacts and 19 were muted. Observed peak concurrency was eight physical sources including up to two loops. The three-minute run produced 1,080 impacts with no consecutive repetition, 659 crunches, 165 debris accents and 111 pickups from one continuous hold. Under capture load the highest observed scheduling delay was 19.4 ms. These timings and counts vary with the host and gameplay session.

Chromium passed 432 control measurements across 22 sizes and 12 safe-area variants, including fallback fonts, a 15 px gutter, reduced motion and 396 blocked hit points under the ownership notice. The existing bottom labels are tightly spaced at 320 × 568 with both font failure and the forced scrollbar. The original end-to-end suite passed in full, including all 392 tutorial layouts. Earlier attempts stopped once on a detached tutorial element and once on reduced-motion canvas equality. A separate 834 × 980 probe on both the baseline and this build found that first-session sync temporarily removed the hint and restored an identical 456 × 62 rectangle. The frame comparison was intermittent. No acceptance assertions were relaxed.

The multi-page development test reported 36 and 11 fps at 390 and 1440 px in the passing run, versus 41 and 21 fps in an earlier attempt. These figures come from a loaded software renderer. The single-page production-build comparison above is the paired measurement. The separate real-time lab played 720 dig events in 120 seconds without drops. Stress reached ten voices, then returned to zero. The ten offline lab renders peaked at −1.87 dBFS after 4× oversampling.

Physical device review is outstanding. Check the first cold touch, touch-release activation, interruption and recovery, back/forward cache, Google popup, lock handoff, speaker audibility of the two low fundamentals, Bluetooth delay, long-session comfort and thermal cost on iOS Safari and Android Chrome. Repeat on desktop Safari and Firefox with AAC support and restricted autoplay. Verify missing codec fallback and listen for clicks under rapid reversal on actual hardware.

### Handoff for Phase 4A.3

Reuse the same eligibility, ownership, preference and disposal gates. Keep a separate environment bed within the existing mixer and account for any geological transfer against the remaining single borrow, four continuous sources, six guaranteed regular slots and ten physical voices. Recheck worst-case handoff and release pressure with both transfers before enabling environment sounds. No environment assets or listeners ship here.

## 4A.2.1 · stalled loading and interrupted holds

The reviewed baseline was `b4e9589899be06d19c1fe5c28936ec8c4d6fd092`. With four never-settling loaders and 120 s of fake time, it made four requests, cached nothing and returned the same pending unlock. A single stuck load kept the promise pending even with 29 usable sounds. After interruption or suspension the engine cleared its hold while the adapter still considered it active. Six more accepted sustained digs did not restart the loop.

### Asset deadlines

Each of the four workers gives a sound a shared **10 second** wall-clock allowance for fetch, response body and decode. This is deliberately generous for a 223,394 byte local asset set, while allowing healthy entries behind a stall to progress. It bounds four simultaneous stalls to one deadline and all 30 stalled assets to eight waves (approximately 80 s with active timers). A throttled document or a blocked main thread can defer timer delivery. Nothing in gameplay awaits this pass. Context creation and browser permission to resume remain gesture-bound.

The per-attempt AbortController cancels both fetch and body reads and listens for engine disposal. Timeout or disposal releases the worker even if a loader ignores abort. A late fetch cannot start decode. Only the winning worker can prepare or cache a buffer. Native decode has no cancellation API. A still-running operation retains its slot until underlying settlement. Each ID can have at most two unresolved operations, allowing one replacement alongside a stalled predecessor. If both never return, that sound remains unavailable on this engine until one returns or the engine is disposed. This deliberately favors bounded resource use. There is no replacement timer. Further gestures reuse the existing context, shared promise and good buffers, with the existing gameplay backoff.

After the fix, four stalled requests leave 26 cached entries after the first pass. A deliberate retry brings the total to 34 requests and 30 cached entries. The equivalent one-stall case ends at 31 requests. Tests also hold the response body and decoder, resolve expired work late, cap repeated uncooperative loads and dispose without releasing the test gates.

### Live hold recovery

The engine advances a generation counter when silencing the graph. The adapter records the generation of its successful hold. A context transition invalidates that generation without scheduling a restart. Restoration only reconciles current passive work. The next accepted sustained callback can acquire a new generation. A release against an invalidated generation clears it without a stop cue or coast window. Existing eligibility gates still govern visibility, ownership, blocking UI, completion and mute. The engine does not retain or replay missed transient effects. Motor transfer automation, allocation, asset metadata and gains remain unchanged.

The focused browser audio pairs use a post-trim AudioWorklet tap on the real production-built client with test-only observation and local API fixtures. Motor clips keep a touch down across a real context suspension of about 600 ms and resume. Time is on the audio clock, which stops during suspension. Preload clips begin after a 10.8 s wait with four intentionally non-settling asset fetches. A new gesture retries and a hold follows. The baseline preload WAV is silent by design. Matching CSVs show accepted actions and source starts. These examples target exceptional recovery behavior. Original A–I recordings remain the creative baseline.

### Cold activation and CPU

Chromium 156 on Linux used a new process per row below, 390 × 844, local HTTP interception, the game’s normal inputs and an instrumented production build. Times are milliseconds from unlock unless a duration is specified. The first unmute follows a muted hold. The rig uses an eligible save. Each pass used one context and 30 requests.

| Scenario | Native constructor | Synchronous unlock | First decode | End of preload | Slowest request + body | Mean decode duration |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Fresh guest | 266.8 | 276.8 | 790.7 | 1895.4 | 219.6 | 94.18 |
| Returning tap | 112.8 | 116.0 | 427.3 | 1280.9 | 308.8 | 33.93 |
| Returning hold | 250.1 | 254.7 | 482.4 | 1211.6 | 218.8 | 31.07 |
| First unmute | 322.0 | 324.6 | 441.0 | 1036.0 | 90.0 | 28.93 |
| Passive rig | 209.2 | 214.8 | 572.8 | 1902.2 | 293.5 | 51.10 |

The earlier trace recorded 155.5 ms of 163.1 ms in context construction, 458.7 ms to first decode and 1272.4 ms to completion. Here 96–99% of the synchronous cost was native construction. Remaining stack time (2.6–10 ms) includes graph setup, the resume call and instrumentation. Request and decode windows overlap. These timings include local browser routing and scheduling, and do not predict a cellular connection. Keep construction and resume in the gesture for mobile compatibility. Deadline work starts after resume. There is no synchronous preload or extra work on silent launch. The first cold tap earned ore but had no buffer. The first cold hold sounded 10 of 12 actions. None of the missed sounds were replayed.

In a paired 7.5 s hold in the same process, muted versus enabled, Chromium used 106.79% versus 121.17% of a logical core (+14.38 percentage points, prior measurement +13.05). Animation callbacks averaged 56.52 versus 49.05/s. The disabled pass made no audio requests. The warm pass scheduled all 46 impacts, p95 4.6 ms from accepted action to source scheduling. With the rig, 46/46 scheduled, p95 3.3 ms. These short measurements include the renderer, normal game activity and observer overhead. Software scheduling excludes physical output latency.

Idle foreground, simulated hidden and restored CPU were 94.42%, 19.69% and 101.86%. With passive generation they were 127.08%, 14.27% and 116.22%. Both hidden contexts suspended with zero voices, restoring only the eligible rig. Run-to-run variation is substantial. These numbers cannot isolate the CPU of the rig from passive simulation and rendering. Real device, speaker, thermal and battery checks remain open.

### Verification and investigation

Node 24.22.3 passed 480 tests (464 previously), including the 138-test audio run (122 previously), application and lab typechecks, strict checking of the changed audio tests and production build. Client JS grew 918 bytes or 281 gzip bytes against a rebuild of b4e9589. CSS and the 30 runtime AAC hashes match. The built-client activation suite, conversion, audio lab, ten offline renders, two-minute live stress, loop checks, both cancellation paths at 44.1/48 kHz and 432 sound-control layouts passed. The disposable pruned Node 22.21.1 build served the expected HTML and all 30 matching assets. Chromium decoded each HTTP response. No hardware verification was performed.

The four initial red cases reproduced the two defects. During test development, the simulated gain lacked curve scheduling and the body mock returned one-shot data for both loops. Adding the missing mock operation, correct bytes per ID and explicit sample rates fixed these fixture errors. No prior test was removed. A standalone guard subprocess returned null under load. All 11 configuration guards passed unchanged on rerun and during end-to-end startup.

Two complete end-to-end attempts stopped at step 3, first at 768 × 897 with zero-size bounds, then at 1280 × 720 with hidden text. On both b4e9589 and this build the focused 768 × 897 probe found that first-session sync detached the measured hint. Its former handle returned 0 × 0 while its replacement retained a 456 × 62 rectangle at (156, 108). This is consistent with both failures. The second failure was not separately reproduced in isolation. The test helper now checks connectivity after asynchronous imports and reacquires a detached handle once. It still fails on a second detachment, missing element or any failed layout assertion. The final full run passed all 392 tutorial layouts without logging a reacquisition. Tutorial behavior and timing are unchanged.
