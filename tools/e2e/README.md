# Chromium bundle tests

This reproduces the scratchpad testing approach in the repository. It serves the **built distribution bundle**, mounts `flatwhite-home-card`, supplies fake Home Assistant registries/states, records service calls and echoes delayed acknowledgements. Playwright clicks the real rendered controls across shadow roots.

## Run

```sh
bun install
bunx playwright install chromium
bun run test:e2e
```

For functional coverage only (also used in CI):

```sh
bun run test:e2e --functional-only
```

Outputs are in `artifacts/e2e/` (ignored by Git): JSON results, desktop (1280×900), Pixel 10 Pro and iPhone 17 Pro profile screenshots of the overview and individual cards, and Chromium traces. Set `E2E_OUTPUT` to change the destination. A failing run exits nonzero and saves a failure screenshot.

Functional navigation uses real wheel input to reveal offscreen cards. This keeps programmatic test scrolls from being mistaken for the phantom jumps that Flatwhite intentionally restores after a tap/state update.

The functional scenarios cover two German-named Stellantis cars, explicit selection and selection changes, delayed command confirmation, unlock confirmation, charging/limit actions, photo and room placement, missing devices, discovery disabled, room-grouped light switching, camera privacy/offline/visibility, pan/tilt, presets, sensitivity restoration and simulated service failure/recovery. The page receives 20 unrelated state updates per second throughout these scenarios.

The default run also performs four Android-profile scroll passes at 4× CPU slowdown: 0 or 20 updates/second, with and without refraction. Each pass sends native touch start and two moves, then touch end and a wheel gesture. Chromium 159 on macOS suppresses wheel input while a native touch remains active, so this differs from the scratchpad sequence by ending the touch before the wheel. Actual scroll positions are checked; a no-op scroll fails the run. The report includes rAF FPS and frame p50/p95, CDP task/script/style/layout durations, trace paint/raster/style durations, and style invalidation reasons. Raster totals sum work across raster threads and can exceed wall time. Traces can be opened in Chrome's Performance panel or Perfetto for paint/raster/style investigation. Performance figures are observations, not pass/fail thresholds; local load and headless rendering affect them.

For a performance-only comparison against an alternate bundle served from inside the repo:

```sh
E2E_BUNDLE=/artifacts/base.bundle.js E2E_OUTPUT=artifacts/baseline node tools/e2e/run.mjs --perf-only
```

The performance fixture puts the selected car first in discovery order for both bundles, so an older bundle without the selector can render the same car and layout. The functional fixture keeps the second car selected to reproduce the bug. Reports record the bundle SHA-256, checkout commit and Chromium version.

## Interactive harness

```sh
bun run build
node tools/e2e/server.mjs
```

Open the printed loopback URL. Query parameters:

- `extra=1`: two Stellantis cars, Tapo camera and grouped lights, alongside 8 lights, 2 TVs, 3 rooms and 40 unrelated sensors.
- `device=car1` / `device=car2`: choose a car; omit to test automatic selection.
- `multiCamera=1` with `extra=1`: add a second Tapo device for tabs/grid testing.
- `wallbox=1` with `extra=1&energy=1`: stale car reports plus a live wallbox; tests safe association, fallback and controls.
- `today=1` with `energy=1`: return today’s partial statistics instead of delayed history.
- `privacy=1`: privacy on initially.
- `churn=20`: 20 unrelated state changes per second.
- `bundle=/path/from/repo/root.js`: load an alternate browser bundle.
- `nolens`: emulate reduced transparency to turn refraction off.

`window.harness` exposes `calls`, `states`, `patch(entityId, state)`, `configure(config)`, `clearCalls()` and `rejectNext()` for manual inspection. The server serves placeholders for `/api/camera_proxy/*` and `/local/*` and binds only to loopback.

## Boundaries

This is browser integration coverage with a **fake HA backend**. `ha-card` and `ha-icon` are stubs; the icon stub renders the real MDI paths for visual review. Individual-card screenshots temporarily hide the fixed room dock so it does not cover the captured card. Photos and camera snapshots are placeholders. The real `ha-camera-stream`, authentication, websocket entity registries, Tapo hardware and Stellantis command processing are not exercised. Phone profiles are Chromium emulation, including the iPhone profile; physical Android and iOS/Safari still require manual testing. A passing run supports reviewing/merging the implementation and trying a beta, but does not establish physical-device compatibility.


`?energy=1` adds realistic Energy preferences with grid import/export, solar, battery and an EV charger device, plus optional live power sensors. The browser suite tests Day/Week/Month, signed power, missing sensors and statistics retry on desktop, Android and a 320px dark layout. Numbers are illustrative. History requests return hourly or daily statistics and do not call a real Home Assistant server.

To measure scrolling with the energy diagram in view, including its visibility-gated line motion, run:

```sh
E2E_OUTPUT=artifacts/energy-perf bun run test:e2e --perf-only --energy-perf
```
