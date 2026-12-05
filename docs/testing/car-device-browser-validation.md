# Car device selection: browser validation (2026-12-05)

The built bundle with the #12 car selector passed the desktop (1280×900), Pixel 7 and privacy-on-load browser scenarios. This supports merging the implementation and trying a beta; it does not establish physical-device compatibility.

## Functional evidence

- Playwright drives headless Chromium 159.0.8154.6 against a loopback server and the built `dist/flatwhite-home.js`.
- Desktop and Pixel 7 tests run with 20 unrelated state updates per second and delayed fake HA acknowledgements.
- Both verify selected-car battery/photo/actions, pending/confirmed commands, unlock confirmation, charging/limit actions, activity, selected room placement, changing selection, missing selection and `discover: false`.
- Grouped lights preserve a hidden room's heading and target only that room's lights. Camera floodlight/speaker stay out of the normal lists.
- Camera tests verify loaded snapshots, privacy on/off, offscreen suspension, pan/tilt, saved position, detection off/on sensitivity restoration, service failure/recovery and offline controls.
- No page/console errors or horizontal overflow in either functional run. Individual desktop/mobile card screenshots were inspected; images and icons are test placeholders.
- Running the same second-car selection scenario against the pre-fix bundle fails: expected **Family car**, received **e-208**. This confirms that the browser regression test detects the reported bug.

## Scroll observations

Pixel 7 emulation, 4× CPU slowdown, four downward touch/wheel passes per variant. Both baseline and fixed bundles render the same car/layout for this comparison. Refraction is checked to be active (2 lensed panels) or disabled (0), and actual scroll movement is required.

| State updates/s | Refraction | Baseline FPS | Fixed FPS | Baseline p95 ms | Fixed p95 ms |
| --- | --- | ---: | ---: | ---: | ---: |
| 0 | on | 58.2 | 58.6 | 16.8 | 16.8 |
| 0 | off | 58.2 | 58.9 | 16.8 | 16.8 |
| 20 | on | 58.9 | 58.5 | 16.7 | 16.8 |
| 20 | off | 58.2 | 58.6 | 16.8 | 16.8 |

These short local runs show no obvious frame-rate regression. They are not a statistical performance guarantee: scroll distances vary with browser gesture processing, tracing adds overhead, and the laptop's 4× slowdown is not a calibrated phone. CDP main-thread/script/style/layout durations and paint/raster/style trace data are saved in the JSON report and Chromium traces. Recorded style invalidation reasons include animation, inline style mutation and (under churn) attributes; this is not attribution to a specific application function.

Chromium 159 on macOS suppresses wheel input during an active native touch. The harness therefore sends touch start, two moves, touch end, then the wheel gesture, rather than holding touch until after the wheel as in the earlier scratchpad. The initial held-touch version was rejected because it did not scroll enough.

## Reproduction and identities

See [the harness instructions](../../tools/e2e/README.md). Run `bun run test:e2e`; functional-only CI coverage runs on pull requests and uploads screenshots/results. Local `artifacts/` files are ignored by Git.

- Baseline source commit: `3347a58d000bbd4a0a8ba6e38c09350757883a9b` (built from the parent of the selector commit).
- Selector source commit: `2ff0ba7705976f62e99dc62caf56563579408739`.
- Baseline bundle SHA-256: `59f172d38d967230d0b61a607855da2b87c0a81c113f223851b69f7b92e91738`.
- Fixed bundle SHA-256: `8af64b10848b062d0a12ec2a21d96ee829881c4854c4bdc25fe4e57c778be310`.

The test backend, `ha-card`, and `ha-icon` are stubs. The real `ha-camera-stream`, authentication/websocket backend, actual Tapo/Stellantis responses and physical Android/iOS have not been tested. Real-car charging rate and “full at” still require the reporter's feedback. No merge or release was performed as part of this validation.
