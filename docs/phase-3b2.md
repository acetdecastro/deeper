# Crust V03 and Batch 02B.2 A/B

> Historical handoff. For the current importer, recoil and grounding checks, see [Phase 3B.3](phase-3b3.md).

This handoff supersedes the provisional cave and rig coordinates in the Phase 3A guide.
The game uses local PNGs only. No art service, Python installation or source archive is
needed for normal builds.

## Reproduce the import

With Python 3 and Pillow installed, run from the project root.

```sh
python3 scripts/import-crust.py /path/to/deeper-env-02a-crust-v03-runtime-approved.zip \
  /path/to/deeper-batch-02b2-drill-proof-v01.zip \
  /path/to/deeper-rig-02b1-static-384-v01-approved.png
```

The importer pins all three inputs by SHA-256, rejects unsafe paths, checks dimensions
and V03 PNG digests, and reads named members in memory. It composites the 15 parts,
compares every RGBA sample with the approved unpiloted machine and checks that
frame zero of the 12-cell strip equals the static drill. Only the strip is shipped.
Keep source masters, ZIPs, studies, comparison renders and recordings outside Git.

## Composition

The Crust camera selects one of nine registered views, or adapts a shared portrait
or landscape template. The native center is floored before doubling. Composite at
2× and present once with nearest sampling into the DPR-limited canvas. The 390 × 844
camera uses 335 × 724 at 7/6. Camera selection ignores HUD visibility.

For intermediate views, one uniform scale covers both dimensions within the art
limits (384 × 800 portrait, 944 × 560 panoramic). Center the crop with at least
one extra output pixel above and below for the downward impact shake. Near-square
splits use the panorama once the aspect ratio fits its 480 × 560 minimum-width
framing. The nine registered cameras retain the supplied scales and crops.

The static excavation plane includes the bed, foundation, supports and both shadows.
Insert the actors at the view's externalCastBeforeZ, before the two foreground contact
rocks and scree. Keep the original masks. The absolute top-left is (−96, −136.5).
The correction is already included. Treads end at 59.5, rock continues at 60, the
tip reaches 115 and impact effects start at 110. The same presentation offset moves
everything together on impact.

The one external Batch 01C pilot registers at (96, 93) between controls and sill.
Phase 3B.2.1 temporarily locks the chassis, pilot registration and tracks together.
The A/B assets lack mechanical backing at source row 228. Lifting the chassis one
source pixel exposes both joints. Keep independent recoil disabled pending review
of the corrected Batch 02B.2.1 backing. Pilot animation, drill spin and whole-scene
shake continue. Hydraulic and tread animation await separate approval.
Accepted pilot contacts sustain 16 fps spin. The bit coasts to frame zero or
returns to 6 fps with a drone. Reduced motion forces the resting cell.

The environment loads per camera. An incomplete environment, Mantle or Core selects
the procedural cave. A development-only `?unlit` query skips all group 07 imagery,
sparks and shake. Combine it with reduced motion to inspect static contact.

## Verification

Follow the README for local isolation. Run npm test, npm run typecheck, npm run build
and npm run test:e2e in sequence. E2E exercises Crust before advancing the database
fixture into Mantle. The browser hashes the actual machine draw at 2× without the
pilot, checks the 57 left and 56 right joint pixels on all 12 drill frames and
compares the contact pose with rest. It checks both hand targets, samples below the rounded
treads without shadows, and measures foreground cover down the bore. Review the
ignored screenshots as well. Browser frame samples include scheduling and
compositing and do not predict performance or safe-area handling on physical Safari.

## Size and sampling

| Added PNGs | Count | Encoded bytes | Decoded RGBA bytes |
| --- | ---: | ---: | ---: |
| Crust, portrait | 33 | 1,180,916 | 6,929,844 |
| Crust, landscape | 31 | 1,569,995 | 9,054,300 |
| Crust, union | 37 | 1,718,253 | 9,703,244 |
| Rig including strip | 15 | 618,579 | 2,828,816 |

An orientation change can leave both texture sets in the URL cache. The working
stage and cached geology use approximately 20 bytes per logical pixel in total,
or 3.75–6.28 MiB across the nine cameras, plus the existing display buffer
(up to about 9.2 MiB). These estimates exclude transient fallback canvases,
browser overhead and compositor copies. The 2× surface is reused across
frames and cinematic toggles. The smaller geology cache is painted once per
camera. A resize never rewinds the pilot, companion or bit clocks.

Landscape phones keep the center clear by moving DIG to the right and sync
to the left. In short portrait, tablet and compact desktop layouts the sync
details can require scrolling below DIG. No HUD controls or upgrades were removed.
