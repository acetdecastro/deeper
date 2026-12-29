# Phase 3E • Meet Mole

## What changes

Mole offers three short hints in gameplay. Each has Skip. World → Miner Profile → How to Play
starts a manual replay. Players can earn, spend, navigate and sync normally throughout.

| Local milestone | When the hint appears | What moves it forward |
| --- | --- | --- |
| `dig` | After 800 ms of settled, interactive gameplay | A positive result from the existing manual dig, including one made before the hint appears |
| `workshop` | An available upgrade passes `canPurchaseUpgrade` and DIG has been released | Opening Workshop or expanding it while prompted, choosing Got it, or owning a purchased upgrade |
| `world` | Back in the digging view with the depth display or World navigation available | Let's dig! or deliberately visiting World while prompted |
| `skipped`, `completed` | Manual replay only | Replay leaves the prior choice intact |

The automatic guide never opens a panel. On phones, the World hint waits for the player to
return from Workshop. On desktop, simply having a panel open does not count as discovery.
The current equipment order and prices come from the game. A purchase before the second
hint, including one already saved at reload, satisfies that hint silently. Passive production
can cross an affordability threshold but cannot supply a manual dig.

The DIG handler passes the original result back to the renderer. Its callback and the
hold-state callback stay stable while hints change. The existing controller owns pointer
capture, keyboard repeats, cancellation and the six-digs-per-second limit. The guide
schedules no simulation work and sends no requests.

## Entry, continuation and account safety

The launch boundary passes a fresh-entry signal only for a deliberate start whose second
save inspection still finds no return signal or account checkpoint. The guide mounts after
the descent and only for a hydrated owner. It checks for local progression, including
pending submissions. For Google or an anonymous session restored before guest creation, it waits for the existing profile read. An
established profile does not enroll, and a failed read defers automatic guidance. For a
known returning player, a missing or malformed preference alone does nothing.

The only stored data is one of the five strings above in `deeper:ui:tutorial:v1`. Absence
means no choice yet. Writes occur at milestones, separately from the game save and revision
ledger. If access fails the loaded document retains its choice in memory. Clearing browser
data removes this preference. It does not travel to another browser.

An unfinished step resumes on ordinary reload or takeover. Losing ownership unmounts
the guide, clears its timer, disconnects observers and removes the target outline. The next
owner re-reads the preference. An account checkpoint retires an unfinished sequence as
skipped so it cannot follow the next miner. Terminal choices are shared on this browser.
Linking the same guest pauses presentation and keeps that miner's progress.

Manual replay uses the same messages with Next on the first two steps. It requires no
ore, unowned equipment, connection or new contribution. It stays in the current view.
The replay cursor is temporary. Finishing or skipping a replay during an unfinished
automatic tour also retires that tour. Previous completed and skipped choices are preserved.

## Presentation and accessibility

Account work, ownership recovery, open dialogs, save warnings, Welcome Back, active sync,
hidden documents, sustained holds and Cinematic Mode take precedence. A new connection
or sync status, purchase or geological layer change restarts the automatic settling delay.
A persistent nonblocking connection message can coexist with the guide. The automatic
Workshop and World delays are 700 ms. A failure inside the guide has a separate React
error boundary so the game and its input controller stay mounted.

A resize observer measures the mast, current card, canvas and desktop Workshop. Placement
uses the registered camera and fully rebounded roof. On short portraits the readout compacts
temporarily, retaining World Depth. Landscape uses the clear area beside the cockpit. Desktop
uses the rail beneath Workshop. Replay in a phone panel takes its own space above the scrolling
content. An intersection observer hides the callout when its target leaves view. The camera,
physical rig, artwork, scene companions and navigation positions are unchanged.

The portrait is a native-size crop of the existing 32 px companion idle sheet. The card,
button skins and Jersey fonts come from the current HUD. Emphasis is static under both
motion settings. A polite live region announces the instruction, separately from the buttons.
Actions are native controls with at least 44 CSS pixels per dimension. There is no focus
trap, keyboard listener or focus transfer away from DIG.

## Verification and limits

- `tests/tutorial.test.ts` checks entry, actions, prices, maximum levels and preference failures.
- `scripts/tutorial-e2e.mjs` exercises the real controls, hold cadence, progression, interruption,
  offline replay, receipts and ownership transfer. `scripts/auth-e2e.mjs` covers local Auth
  Emulator account flows. Existing camera and HUD fixtures explicitly model a completed player.
- `scripts/tutorial-layout-e2e.mjs` checks 32 viewport and inset combinations, three lessons
  and both loaded and blocked fonts, plus collapsed desktop panels. It checks hit testing,
  the camera projection through all recoil poses, miner bounds and canvas continuity.
  The measurements are in the ignored `test-results/tutorial-layout.json` after `npm run test:e2e`.
- Use Node 24 and the repository's isolated local prerequisites. Run `npm ci`, `npm test`,
  `npm run typecheck`, `npm run build` and `npm run test:e2e`. Never point the emulator suite
  at a live project.

Headless Chromium and simulated safe areas do not validate actual phone browser chrome,
physical touch, screen-reader speech or real provider consent. Retain pre-release iPhone Safari,
Android Chrome, real Google OAuth, low-memory, desktop long-frame and reduced-motion checks.
The existing Vite chunk-size warning remains open.


### Existing landscape caption

On the baseline at 844 × 390 with 59 px side insets, the Crust threshold can wrap
“km” to its own line. With fallback fonts the empty Sync helper can similarly wrap “m”.
The controls remain accessible. This phase leaves the original caption styles intact.
