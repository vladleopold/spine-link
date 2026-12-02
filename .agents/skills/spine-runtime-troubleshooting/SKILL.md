---
name: spine-runtime-troubleshooting
description: Diagnose Spine-Link runtime, skeleton, atlas, animation-selection, and responsive player failures.
---

# Spine Runtime Troubleshooting

## Objective
Find the earliest failing layer in the path from project assets to an actual rendered animation.

## Diagnostic order
1. **Asset inventory:** confirm skeleton JSON or supported binary, atlas text, and every referenced texture exist.
2. **Path integrity:** resolve atlas page paths exactly; detect case mismatches, missing files, and duplicate basenames.
3. **Version compatibility:** identify the Spine data/runtime version and compare it with the installed Spine Player/runtime. Do not claim compatibility based only on successful parsing.
4. **Initialization:** inspect player construction, asset loading, and runtime errors. Distinguish network, decode, parser, and renderer failures.
5. **Animation state:** enumerate available animations and verify a valid animation is selected. A player canvas without an active animation is not a pass.
6. **Layout:** verify fit/scale and canvas dimensions at desktop and mobile sizes. Ensure controls remain visible and usable.
7. **Regression:** add or update a focused test before changing runtime behavior; run the repository's actual test and build commands.
8. **Acceptance:** use the licensed Spine Editor for authoring/import validation when required. A web-player smoke test is not a substitute for licensed editor validation.

## Failure classification
Use one primary category per failure: missing asset, invalid path, unsupported format/version, parser/runtime error, no animation selected, render/layout failure, or licensed-editor validation unavailable.

## Reporting
Include the affected item, expected behavior, observed behavior, first failing stage, reproducible evidence, and whether the result was verified in browser or licensed editor.

## Safety
Never fabricate missing source images or claim that a synthetic fixture proves production import. Do not bypass licensing checks or expose private project assets.
