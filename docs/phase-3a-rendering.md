# Phase 3A rendering and art handoff

For current Crust cameras, the modular machine and grounding checks, see [Phase 3B.2](phase-3b2.md). The provisional Batch 02B instructions below are historical.

## One simulation, one scene

App owns the same save, authentication, leadership, polling and settlement
controllers at every breakpoint. The full community snapshot uses the existing
staleness check when the World panel opens. The activity ticker and profile
use real records. The small default avatar export is shared by every rank.

React renders the ore, depth, progress, contribution estimates, feedback
messages, accessible buttons, workshop, profile, leaderboard, navigation
and notices. The decorative canvas paints the cave, crew, machine and
transient effects. Its frame clock has no authority to grant rewards.

Pointer, touch, focused DIG activation and Space share one hold owner.
The store returns the ore awarded by applyManualDig, or zero when rejected.
Only a positive return triggers the impact animation. Repeated accepted
impacts sustain the spin. GameCanvas subscribes to equipment, accepted
summaries and layer changes for short effects. Drone level controls the
passive bit speed. No effects enter the game save. Activity outside the
mounted scene is never replayed for animation.

## Locked desktop references

**Desktop V02.2 Standard** supersedes Desktop V01. The logo sits at top
left, the depth and next geological threshold at top center, and ore and
the cinematic toggle at top right. Audio and settings remain future slots.
The Workshop and World panels collapse independently. World retains all
ten leaderboard positions when populated, recent contributions, world
information and the profile editor. Scroll within the panel for more.

**Desktop Cinematic Mode** reveals the same panorama. Only the depth and
layer HUD, compact DIG and Show HUD controls remain during ordinary play.
The rig, pilot, miners, parallax, sparks and recoil continue. The scene
suppresses floating labels. Use Show HUD or Escape to return. A dialog or
another interaction that consumes Escape has priority.

On every device the Workshop contains its heading and three purchase rows
for Carbide Drill Bit, Auto-Rig Drone and Core Capacitor. Icons, levels,
effects, prices and disabled states follow the existing economy. The panel
ends after the third row. There is no Workshop illustration or second
scene. Find personal statistics in Dig under Diagnostics & Detailed Stats.

## Framing and lifecycle

- Below 1280 CSS pixels the bottom navigation opens one view at a time.
  Tablets and compact desktops get a full-width cavern and bounded panels.
  Short landscape windows condense the HUD. Scroll for details or notices.
- Starting at 1280, one viewport-sized canvas runs behind both overlays.
  The center grid track protects the rig and companions in both modes.
  The camera reserves the same HUD and control space even when hidden.
  The mode toggle keeps both panels mounted and changes label visibility
  in the existing renderer. It stores a boolean at `deeper:ui:cinematic`.
  No mode transition recreates the renderer, game timers or asset cache.
- For Phase 3B, use the existing far and near planes in cavern.ts for
  parallax. Draw moving props such as elevators and lanterns in scene.ts
  using the same scene clock and camera. Keep ambient effects bounded.
- The rig origin is bottom center. One scale preserves its aspect ratio.
  ResizeObserver updates the camera and rebuilds the two cached cave planes.
  Nearest-neighbor sampling keeps pixel edges sharp. DPR is limited to 2,
  the main buffer to 2560 × 1600 and approximately 2.4 million pixels
  (about 9.2 MiB of RGBA before compositing and caches).
- A single requestAnimationFrame callback uses a maximum 64 ms step.
  Hiding cancels it and resets the clock. Leaving Dig disposes the observer,
  media and visibility listeners, store subscription and frame. Reduced
  motion draws a static frame and wakes for invalidation or brief labels.
  The effect pool recycles 64 slots. Performance samples use the live
  Chromium clock. Frame intervals include browser scheduling and rendering.
  JS heap samples omit GPU and native allocations.

## Runtime files

Keep only optimized game exports in `public/assets/deeper/`. Use
`characters/` for robot strips and the shared avatar, `rig/` for machine
layers, `environments/` for cave planes, `ui/` for interface art and
`effects/` for effect sheets as they arrive. Keep guides, sources, ZIPs
and review images outside the game. The registry in `src/rendering/assets.ts`
imports the two JSON manifests at build time. Paths are relative to the
asset family. Only safe, nonempty segments are accepted. The loader encodes
each segment and caches decode promises by local URL. Missing strips use
the idle pose where available, otherwise that character is skipped.

## Batch 01C integration (Phase 3B.1)

The checked-in PNGs and manifest are sufficient to build the game.
To reproduce the import, install unzip and run the following after npm ci.

```sh
node --import tsx scripts/import-characters.ts /path/to/deeper-batch-01c-character-animations-v01-runtime.zip
npm test
```

The importer pins the v01 ZIP SHA-256, reads only the manifest and referenced
strips, validates paths and dimensions, and writes unmodified PNG bytes.
It normalizes the archive paths into pilot, miners and sleeper directories
and retains the exported per-frame metadata in src/rendering/clips.json.
For a later export, verify provenance and review schema and timing changes
before changing the pin. Tests check all 14 strips (96 frames), the shared
avatar, attachment data, event timing and reduced-motion frames.

- The rig owns the cockpit anchor. Draw the external 64 × 64 pilot between
  chassis and controls, keeping pivot (32, 58). Pilot idle takes 600 ms.
  Blinks start on idle seams. Positive store results schedule one 167 ms
  dig cycle plus at most one pending cycle. The 33 ms contact starts
  recoil and sparks. An upgrade or layer transition queues a single
  900 ms celebration after recovery. A successful mobile purchase defers
  its celebration until Dig opens. Visual events cannot award ore.
- Each ledge uses a dedicated 32 or 48 px miner at integer backing scale.
  Both sizes share frame timing. Keep the feet on the ledge by anchoring
  at (34, 42) or (51, 63). Reflect edge coordinates as width minus x.
  The pick strike at 560 ms only emits particles. Rates and phases are
  independent. Labels identify recent contributors from the existing
  activity snapshot and make no online claim. Hide them when space is
  tight or Cinematic Mode is active.
- The banner loads the 104 × 96 sleeper on demand. Native stepped keyframes
  show breathing and waking independently of the Canvas clock. Dismiss
  clears the summary immediately. Wake finishes in a noninteractive overlay
  and can be interrupted safely. Reduced motion selects each exported
  reducedMotionFrame, including the final seated pose on dismissal.
- The animation player samples cumulative durations. Events use the
  half-open interval (previous, current] and coalesce skipped cycles.
  The shared renderer retains actor state through HUD mode switches.

## Batch 02B

1. Copy the approved transparent parts at native resolution to `rig/`.
   Replace `src/rendering/rig.json` with the assembly. Use a common origin
   at top left, x right, y down. Layer coordinates are top-left offsets.
   Sort order is increasing z. The pilot is external.

```json
{
  "schemaVersion": 1,
  "canvas": { "width": 192, "height": 256 },
  "layers": [
    { "id": "rig.chassis.rear", "file": "rear.png", "x": 0, "y": 0, "z": 0 },
    { "id": "rig.chassis.front", "file": "front.png", "x": 0, "y": 0, "z": 2 }
  ],
  "anchors": { "pilot": { "x": 96, "y": 90, "z": 1 } }
}
```

2. Replace the provisional size and anchor with the approved coordinates.
   The pilot source origin equals the anchor minus (32, 58), currently
   (64, 32). Keep the 46 × 53 visible silhouette clear. Check the glove
   targets (20, 48) and (44, 48) in idle, (21, 51) and (43, 51) in effort,
   relative to the pilot origin. Put glass, grips and sill in front.
   The temporary controls follow these hand targets at rest and contact.
   In the 710 × 934 study the illustrated sticks sit roughly 40 source
   pixels too far outward per side at the proposed 3× placement. Adjust
   the replacement grips and verify glass and sill clearance during 3B.2.
3. Use layer ID `rig.bit` for the replacement spiral. A decoded bit
   suppresses the procedural fallback. For a horizontal animated part, add
   a matching `rig.*` clip ID and filename to clips.json. Use the same ID in
   the layer list. Its x and y then locate the pivot, so use (0, 0) to keep
   top-left placement. The bit follows the spin clock. Other rig strips
   follow scene time. Check ground contact, tread overlap
   and the full recoil range at phone and desktop sizes.
4. For both batches, follow the README isolation instructions. Stop the
   dev stack before E2E. Run `npm test`, `npm run typecheck`, `npm run build`
   and `npm run test:e2e` in sequence. Review the ignored `test-results/`
   screenshots. Confirm no new requests during repeated holds and inspect
   the result on physical mobile Safari before release.
