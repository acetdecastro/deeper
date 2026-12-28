# Phase 3A rendering and art handoff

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
imports the two JSON manifests at build time. Use plain filenames.
The loader caches decode promises per local URL. Bad or missing strips
fall back to simple shapes. Missing optional layers are skipped.

## Batch 01C

1. Copy the approved transparent horizontal strips into `characters/`.
   Each frame includes the full untrimmed 64 × 64 rectangle. Do not bake
   cockpit glass, lighting, controls or an alignment guide into the pilot.
2. Replace the fixture entry in `src/rendering/clips.json`. Set file,
   frame count and durations from the export. Add `pilot.dig` for the
   effort pose. Include blink frames in idle if supplied as part of idle.
   The idle strip is also the temporary companion. Keep the shared 32 × 32
   leaderboard avatar independent of the sheets.

```json
{
  "schemaVersion": 1,
  "clips": [{
    "id": "pilot.idle", "file": "deeper-pilot-idle.png",
    "frameWidth": 64, "frameHeight": 64, "frameCount": 4,
    "frameDurationMs": [150, 150, 150, 150], "loop": true,
    "pivot": { "x": 32, "y": 58 }, "events": []
  }]
}
```

3. Supply one positive duration per frame. The player selects by elapsed
   milliseconds. A one-shot holds its last frame and reports completion.
   Reduced motion selects frame zero. Optional events use zero-based
   `{ "frame": 1, "name": "blink" }`. Call eventsBetween(previous, now)
   for presentation cues. It excludes the previous boundary and coalesces
   missed cycles. Start at -1 to include frame zero. Never use a cue to dig.
4. Confirm the image width equals frame width times frame count. Verify
   idle, effort, sustained holds and reduced motion. Remove replaced fixtures
   only when no manifest refers to them.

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
