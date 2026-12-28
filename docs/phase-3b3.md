# Phase 3B.3 · Modular drilling rig V02

This replaces the interim A/B rig and its rigid-body restriction in [Phase 3B.2](phase-3b2.md).
The Crust V03 environment, Batch 01C character sheets, gameplay and server contracts are unchanged.

## Verified inputs

| File | SHA-256 |
| --- | --- |
| Approved V02 runtime ZIP | `23c1d7945d4fdc00f0dce6d9ba8fd1e6edec8fb84ddc90387d4351f3d41fc882` |
| Bare 384 × 512 master | `9298eec5aebb9f3822c70f7c4e50abd37b9cc32121fdcbb8cb2250b244adf88f` |
| Piloted 384 × 512 master | `6cbb5a9de120e2e6d126665ee515d210b548b8201168f25177e7759464d8c114` |
| Existing Crust V03 archive | `e9490c5dee471d95ac45f0839286fac551282ae8cf94acbcf4ba8a6aa52c4d29` |
| Existing 12-cell steel drill | `515bfd8db64917dc97a0d0bfc872ff6380cbdaeb81869ad5f31b334af60b75f3` |

The runtime needs only the committed files. To repeat the import from the repository root,
use Python 3.9+ with Pillow 9.1+ and the three approved inputs, in this order.

```sh
python3 scripts/import-crust.py /path/to/rig-v02.zip /path/to/bare.png /path/to/piloted.png
```

Only add `--environment /path/to/crust-v03.zip` when deliberately restoring the environment.
The default checks all 37 existing textures. The importer verifies the archive before reading
named members in memory, checks the two manifests against one another, validates the strips,
and reconstructs both masters before writing. The only scaling in the comparison is the pilot's
specified 2× nearest-neighbor draw. All shipped PNG bytes come directly from verified inputs.
The normalized assembly, poses and timing are in `src/rendering/rig.json`.

For a future approved replacement, review the pinned digests, motion groups, z-order, dimensions
and timing together. Check references before removing obsolete files. Review the diff of the
normalized manifest, runtime inventory and `tests/crust-checksums.json`. Keep the source archive,
bare master, proofs and recordings outside Git. The piloted master doubles as the static fallback.

## Registration and draw order

Draw at world (−96, −136.5), or (cx − 192, cy − 273) in doubled stage pixels.
This includes the full grounding correction. The source rectangle is 384 × 512, or
192 × 256 logical units. Crust inserts the assembly before layer 74 in portrait and 77
in panorama. Draw the two contact rocks and scree in front. Present the shared stage once
with nearest-neighbor sampling. The camera, DPR cap and geology cache are unchanged.

| z | Parts | Motion |
| --- | --- | --- |
| 10 | Structural rear with suspension backing | Fixed |
| 12 | Cowling, rollbar and exhausts | Recoil |
| 20, 21 | Tracks | Fixed, four tread cells |
| 30, 31 | Hydraulic cylinders | Fixed lower pivots, five poses |
| 40 | Bit | 12 cells at a fixed pivot |
| 45, 50 | Drill mount and main chassis | Recoil |
| 60, 65, 70, 90, 95 | Interior, controls, external pilot, foreground and hazard plate | Recoil together |
| 100–102, 110–112 | Roof and two headlights, then their glows | Recoil together |

Round displacement once in source pixels. Both cylinders choose the nearest pose from
0, +2, +4, +6, −2 in frame order, breaking ties toward larger displacement. All cockpit
parts share the pilot's offset from registration (96, 93). The track bottom remains at
59.5 with supporting rock at 60. The tip stays at (0, 115), with 13 buried source rows.
Small particles originate at (0, 110). Shake translates the composed stage by at most
one CSS pixel downward.

Maximum rebound raised the lamp into the HUD by 0.21 CSS px on the 440 × 642 case
with 62/34 insets. The compact gauge loses one pixel of bottom margin there. Short
landscape also needed less vertical padding and the existing compact gauge dimensions
at 640 × 320 and 1000 × 530. The breakpoints, typography and camera registrations stay fixed.

## Visual clock

The existing RAF drives a per-scene `RigMotion`. Only the existing accepted impact
feedback starts a manual stroke. The timer, token bucket, simulation and server do not
depend on this clock. The pilot carries the 167 ms remainder and holds at most one
pending cycle. A repeat arriving just after a frame boundary retains the elapsed
remainder up to the 33 ms contact. Contact is a single output from `advance` for the
current frame. There is no audio or deferred event list.

- Initial idle uses drill cell zero, lit lamps and no glow, with normal pilot blink and
  cave animation. After an ordinary release the drill holds its natural stopping angle.
- A tap spins at 18 fps. Recoil reaches +6 at contact, +4 at 83 ms, −2 at 125 ms
  and rest at 167 ms. The peak overlay alpha is 0.32.
- Repeated accepted actions use the loop at 16 fps. At 0, 33, 95 and 140 ms the
  offsets are +2, +6, +4 and +2. Glow peaks at 0.30. The bit keeps fractional phase.
- Release takes 400 ms after the stroke. The hold recovers through +2, −2 and 0
  at 0, 80 and 160 ms. A tap has already rebounded.
- Passive operation uses 6 fps, stationary treads, 0.12 glow and a 600 ms cycle
  from 0 to +2 and back. A small spark burst at compression replaces the manual strike.
- Reduced motion fixes the canonical seated pose with default lit lamps, no glow,
  recoil, shake or sparks. Ore and accessible feedback still work. Hiding the page
  suspends RAF and returning starts with zero elapsed time. Resizing or toggling
  Cinematic leaves the clock alive.

### Phase 3B.3.1 · Natural deceleration

The bit follows a linear ramp between each pair of authored rates. At 0, 100,
200, 300 and 400 ms the rates are 16, 10, 6, 3 and 0 sprite cells per second.
For each elapsed interval, add the difference between the two cumulative integrals
to the fractional phase, wrapping forward modulo 12. A new accepted stroke interrupts
braking immediately and continues from that phase. Ordinary idle keeps the fraction
as well as the visible cell. Initial idle, reduced motion, canonical reconstruction
and the precomposed fallback retain the approved frame-zero pose.

With Auto-Rig the rate stays at or above 6 cells per second. It reaches that floor
at 200 ms and travels 3.3 cells in 400 ms when active throughout. If the first
drone is bought during recovery, the floor applies only to subsequent elapsed time.

Ordinary release averages 13, 8, 4.5 and 1.5 cells per second in successive
100 ms intervals and travels 2.7 cells. Starting from phase zero, the 16 ms render
cadence with 167 ms input repeats gave resting phases of 5.706, 8.364, 1.708,
3.068 and 5.740 after 1, 2, 4, 9 and 10 digs. At nine digs the first interval
previously averaged 35.33 cells per second to force a return to cell zero.

The unit tests also align each repeat exactly with the stroke boundary. At that
cadence the initial 18 fps lasts 7 ms longer before switching to 16 fps, adding
0.014 cells to the release phase for repeated digs. Braking travel stays the same.

`tests/rigMotion.test.ts` compares continuous displacement to within 1e−10 cells
at 30, 60 and 120 Hz and with irregular steps. It checks non-increasing speed
within 1e−9 cells per second, all 12 starting cells, wraparound, interruption,
drone purchase and stable idle.

## Recovery and verification

Each lamp supports lit, dim and unlit. All gameplay presets specify lit. Glow overlays use
a saved additive pass at the end of the draw. Missing glow affects just that overlay.
A missing optional variant uses the default lit texture. Failure or bad dimensions of a
required component, lit lamp, strip or pilot clip triggers one cached request for the
approved piloted image. The renderer draws it alone at the same origin. While incomplete,
or if that fallback fails, the existing procedural bit keeps the scene playable.

Run `npm test`, `npm run typecheck`, `npm run build`, then `npm run test:e2e`
with the isolated stack stopped. The browser checks both raw RGBA hashes, then tests
12 bit frames × 4 tread frames × (5 authored poses + 8 midpoint choices). It checks
rows 227 and 228, flood-fills exterior transparency, samples both soles across all four
tread cells and checks the foreground mask. It compares each of the 21 cockpit frames
at all five poses and checks the hand anchors. A development-only `?unlit` session
removes environmental effect layers, lamp glows, sparks and shake for visual inspection.
Use Cinematic to hide ore labels, or reduced motion to freeze the resting pose.

## Size and performance

| Item | Merged PR #5 | V02 |
| --- | ---: | ---: |
| Rig files on disk | 15 | 26 |
| Encoded rig bytes including fallback | 618,579 | 895,564 |
| Normal rig decoded RGBA bytes | 2,828,816 | 3,325,588 |
| Client JS bytes | 493,765 | 498,739 |
| Client JS gzip bytes (level 9) | 134,415 | 135,961 |
| Complete dist bytes | 2,955,375 | 3,235,834 |

The 25 regular rig files total 690,152 bytes and 3.17 MiB decoded. The 205,412-byte
fallback is requested only on critical failure and adds at most 786,432 decoded bytes.
These estimates exclude driver copies and independent character and world textures.
The 37 Crust PNGs remain byte-identical at 1,718,253 bytes. No new buffers, packages,
timers or network paths were added. The clean production-only dependency install
and distribution together measured about 62 MiB before compression, within 250 MiB.
The pruned Hono process served health, HTML and sampled PNGs locally using a dummy
project ID. No deployment was performed.

The same headless Cloud Chromium script held Space for 2.4 seconds of warm-up followed
by at least 15 seconds per measurement on the local development stack. Each run earned
105 ore. The existing density cap made the DPR 3 backing store 739 × 1600. No images
were fetched during holds. The only API traffic was existing world polling, three or
four GETs per run.

| Viewport and DPR | Revision | Average FPS | Median ms | p95 ms | Worst ms | Intervals >50 ms |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 390 × 844 @1 | 8d5e9ca | 59.0 | 16.7 | 16.8 | 100.0 | 3 |
| 390 × 844 @1 | V02 | 58.0 | 16.7 | 16.8 | 166.6 | 5 |
| 390 × 844 @3 | 8d5e9ca | 58.1 | 16.7 | 16.8 | 116.7 | 3 |
| 390 × 844 @3 | V02 | 57.1 | 16.7 | 16.8 | 83.5 | 6 |
| 1440 × 900 @1 | 8d5e9ca | 58.5 | 16.7 | 16.8 | 100.0 | 2 |
| 1440 × 900 @1 | V02 | 56.7 | 16.7 | 16.8 | 100.0 | 5 |

The median and p95 held steady. The averages fell by 1.0–1.8 fps and long intervals
increased. Both builds showed long render callbacks. The longest V02 interval overlapped
a 107 ms scheduler task and a 62 ms render callback. The samples showed no CPU quota
throttling. The timings include browser scheduling and compositing.

A second 15-second desktop pass timed the synchronous canvas calls from the rear frame
up to the first contact rock. Median submission time was 0.1 ms for each build. The
p95 was 0.2 ms on main and 0.3 ms on V02, with maxima of 5.8 ms and 3.9 ms. Neither
pass spent 50 ms inside that span. Whole-frame averages in this instrumented pass
were 58.40 and 55.94 fps, with two and seven long intervals respectively. This
comparison cannot isolate deferred rasterization or explain all scheduling stalls.
In an additional desktop comparison, aborting all three glow loads still yielded
eight long intervals and 56.54 fps. Repeating with all overlays gave five and
57.94 fps. Disabling the glows did not remove the stalls. Keep the approved effects
and recheck pacing on hardware before sign-off.

## Remaining checks

The browser suite covers 53 responsive cases including the original 51 and all nine
registered cameras. A separate production-CSS sweep exercised 1,280 portrait layouts
with each of zero and 15 px scrollbar gutters. Minimum envelope clearances across the
2,560 cases were 0.79 px at the roof, 16.47 px at the cockpit and 8.42 px at the impact
after allowing one pixel of downward shake. At 768 × 896 and 768 × 897 with 24/20
insets the roof cleared by 71.11 and 19.14 px respectively. At 440 × 642 with 62/34
insets the corresponding roof, cockpit and impact gaps were 0.79, 16.47 and 8.46 px.

All measurements used Cloud Chromium 156. There is no physical iPhone Safari result.
Review the narrow roof margin with expanded and collapsed browser bars, real touch
holds, orientation changes, frame pacing after sustained use and resume from background.
The 60 fps target remains a device validation item.
