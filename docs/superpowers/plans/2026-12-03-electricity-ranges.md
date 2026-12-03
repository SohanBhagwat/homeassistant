# Electricity card: Day, Week and Month views — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the Electricity card a Day | Week | Month switch with ‹ › paging, stacked night/day/peak daily bars with peak day and average, a period summary, and tap-to-read bars that work on a phone.

**Architecture:** All date and number logic moves into a new pure module, `src/energy-range.ts`, tested with `bun test`. `src/energy.ts` keeps the DOM: it holds the view state, fetches hourly statistics per window (with a cache), and renders either the existing Day layout or the new Week/Month chart. `src/energy.css` gets the controls and the stacked-bar chart.

**Tech Stack:** TypeScript, plain custom elements (no framework), Bun 1.4 (`bun test`, `bun build`), Home Assistant WebSocket `recorder/statistics_during_period`.

**Spec:** `docs/superpowers/specs/2026-12-03-electricity-ranges-design.md`

## Global Constraints

- Week = 7 days ending on the anchor day; Month = 30 days ending on the anchor day. Rolling windows, not calendar periods.
- The anchor day at offset 0 = the latest day the meter reported, preferring one with all 24 hours (the current `latestDay()` rule).
- ‹ › move by 1 (Day), 7 (Week) or 30 (Month) days. › is disabled at offset 0.
- The card opens on Day at offset 0. The view isn't persisted.
- Peak day = the highest daily total in the window. Days with no readings: empty slot, "no reading" on tap, add nothing to the total, left out of the average and the comparison.
- Band defaults are unchanged: night 23–08, peak 17–19, `bands: false` = all "day".
- No horizontal overflow at 375 px viewport; 30 bars must fit the card width.
- No refetch on Home Assistant state updates. Fetch only when the window changes or the 30-minute `REFRESH_MS` expires.
- Existing config keys stay valid; no new required keys.

## Review Focus

1. **Clock changes (Ireland: last Sunday of March and October):** a window spanning one still has exactly 7 or 30 days, and the 23- or 25-hour day keeps every hour in the right day. Pinned in Task 1 (`addDays across DST`, `summarize 25-hour day`).
2. **The latest day is incomplete (today, "so far"):** Week/Month end on the latest *complete* day, so a half day never shows as a "low" bar. Pinned in Task 1 (`anchor prefers complete day`).
3. **A window with no readings at all (stepping back past the start of the ESB history):** shows "No readings for this period", not 0 kWh or NaN%, and ‹ is disabled. Pinned in Task 1 (`summarize empty window`) and checked in Task 3.
4. **Previous window partly empty:** the comparison uses per-day averages over days with readings; if the previous window has readings on fewer than half its days, the comparison is hidden. Pinned in Task 1 (`compare hides thin previous`).
5. **Rapid taps on ‹ while a fetch is in flight:** the last requested window wins; a slower earlier response doesn't overwrite it. Pinned in Task 2 (request token check), checked by hand in Task 5.

---

### Task 1: Pure range module

**Files:**
- Create: `src/energy-range.ts`
- Create: `tests/energy-range.test.ts`
- Modify: `package.json` (add `"test": "bun test"` to `scripts`)

**Interfaces:**
- Produces:
  - `type Point = { start: number; change: number }`
  - `type Band = 'night' | 'day' | 'peak'`
  - `type View = 'day' | 'week' | 'month'`
  - `const VIEW_DAYS: Record<View, number>` = `{ day: 1, week: 7, month: 30 }`
  - `startOfDay(t: number): number` (moved from energy.ts)
  - `addDays(day: number, n: number): number` — local-calendar add via `Date.setDate`, result at local midnight
  - `bandOf(hour: number, cfg: { night?: [number, number]; peak?: [number, number]; bands?: boolean }): Band`
  - `anchorDay(hourly: Point[], daily: Point[]): { day: number; complete: boolean } | undefined` — the existing `latestDay()` rule
  - `windowFor(view: View, anchor: number, offset: number): { from: number; to: number; days: number[] }` — `days` are local midnights, oldest first; `to` = `addDays(last, 1)`
  - `type DaySummary = { day: number; total: number; bands: Record<Band, number>; hasData: boolean }`
  - `type RangeSummary = { days: DaySummary[]; total: number; bands: Record<Band, number>; average: number; peakDay?: number; daysWithData: number }`
  - `summarize(hourly: Point[], days: number[], band: (hour: number) => Band): RangeSummary`
  - `comparePct(current: RangeSummary, previous: RangeSummary): number | null`

- [ ] **Step 1: Write the failing tests** in `tests/energy-range.test.ts` (run with `TZ=Europe/Dublin`):
  - `addDays across DST`: `addDays(Date 2026-10-24 00:00, 2)` → local 2026-10-26 00:00; `addDays(2026-03-28 00:00, 2)` → 2026-03-30 00:00.
  - `windowFor week`: anchor 2026-12-01, offset 0 → 7 days, first 2026-11-25, last 2026-12-01; offset 1 → last 2026-11-24.
  - `windowFor month`: anchor 2026-12-01, offset 0 → 30 days, first 2026-11-02.
  - `windowFor across DST`: anchor 2026-10-28, view week → 7 distinct local midnights including 2026-10-25.
  - `bandOf`: 23→night, 7→night, 8→day, 17→peak, 19→day; `bands:false` → day for all.
  - `anchor prefers complete day`: hourly with 2026-12-02 hours 0–9 and 2026-12-01 hours 0–23 → `{ day: 2026-12-01, complete: true }`.
  - `summarize`: 2 days, day A hours 0–23 at 0.5 kWh, day B no points → A total 12, B `hasData:false`, total 12, average 12, `peakDay` = A, `daysWithData` 1; A bands = night 4.5 (9 hours), peak 1.0, day 6.5.
  - `summarize 25-hour day`: 2026-10-25 with 25 hourly points of 1 kWh → that day's total 25, no hour attributed to 10-24 or 10-26.
  - `summarize empty window`: no points → total 0, average 0, `peakDay` undefined, `daysWithData` 0.
  - `comparePct`: current total 90 (7 days with data) vs previous 100 (7 days) → -10.
  - `compare hides thin previous`: previous has 3 of 7 days with data → `null`; previous total 0 → `null`.

- [ ] **Step 2: Run and see them fail**
  Run: `TZ=Europe/Dublin bun test`
  Expected: FAIL, cannot find module `../src/energy-range`

- [ ] **Step 3: Implement `src/energy-range.ts`** with the signatures above. In `summarize`, assign a point to `startOfDay(point.start)` and skip points whose day isn't in `days`. `average = total / daysWithData` (0 when none). `comparePct` compares per-day averages, so missing days don't skew it: `Math.round((cur.average / prev.average - 1) * 100)`; return `null` when `cur.daysWithData === 0`, `prev.daysWithData < prev.days.length / 2`, or `prev.average === 0`.

- [ ] **Step 4: Run the tests and see them pass**
  Run: `TZ=Europe/Dublin bun test && bun run check`
  Expected: all pass; tsc no errors

- [ ] **Step 5: Commit**
  ```bash
  git add src/energy-range.ts tests/energy-range.test.ts package.json
  git commit -m "Electricity: pure date and range helpers with tests"
  ```

### Task 2: Window fetching with a cache

**Files:**
- Modify: `src/energy.ts` (imports; `refresh()`; new `loadWindow()`; remove local `startOfDay`, `within`, `band()` in favour of Task 1)

**Interfaces:**
- Consumes: Task 1 `addDays`, `startOfDay`, `windowFor`, `VIEW_DAYS`, `bandOf`, `anchorDay`, `Point`, `View`
- Produces (private members on `FlatwhiteEnergyCard`):
  - `view: View = 'day'`, `offset = 0`, `selected?: number` (a day or hour start time)
  - `windows: Map<string, { hourly: Point[]; cost: Point[] }>` keyed `${from}-${to}`
  - `loadWindow(from: number, to: number): Promise<void>` — fetches `statistic` (hour) and `cost` (day, if set) for `[from, to)`, stores in `windows`, then `render()`
  - `request = 0` — incremented per `loadWindow`; a response whose token isn't the latest is stored in the cache but doesn't call `render()`

- [ ] **Step 1: Move to Task 1 helpers.** Replace `within`/`startOfDay`/`this.band()`/`latestDay()` with `bandOf(hour, this.config)` and `anchorDay(this.hourly, this.daily)`. Day view must render exactly as before.
- [ ] **Step 2: Verify no visible change.** Run `bun run check && bun run build`; expected success. Then on the dashboard (Home Studio, built-in browser) the Day view shows Tue 1 Dec, 8.1 kWh, Night 1.7 / Day 5.6 / Peak 0.8, as before.
- [ ] **Step 3: Add `loadWindow`** and call it from `render()` when the shown window (current + previous of the same length, i.e. `from = addDays(window.from, -VIEW_DAYS[view])`) isn't cached. `refresh()` clears `windows` when `REFRESH_MS` expires. Use the request token rule above. Day view at `offset > 0` takes its hours from the cached window instead of the 4-day `this.hourly`; at offset 0 it keeps using `this.hourly`.
- [ ] **Step 4: Verify.** `bun run check && bun run build` succeed.
- [ ] **Step 5: Commit** `git commit -am "Electricity: fetch hourly statistics per window with a cache"`

### Task 3: Header controls and period label

**Files:**
- Modify: `src/energy.ts` (`build()` header; `render()` entry)
- Modify: `src/energy.css` (switch, arrows)

**Interfaces:**
- Consumes: Task 2 `view`, `offset`, `loadWindow`; Task 1 `windowFor`
- Produces: `setView(v: View)` (resets `offset` to 0 and clears `selected`), `step(delta: -1 | 1)`; nodes `n.switch`, `n.prev`, `n.next`, `n.period`

- [ ] **Step 1: Build the controls.** A segmented switch of three `button`s (`Day`, `Week`, `Month`, `aria-pressed`), and ‹ › `button`s with `aria-label="Earlier"` / `"Later"`. The `when` line becomes the period label: Day = existing label ("Tuesday 1 Dec · latest from the meter"); Week/Month = `Last 7 days · 25 Nov – 1 Dec` at offset 0, otherwise just the date range.
- [ ] **Step 2: Wire them.** › disabled at offset 0. ‹ disabled when the shown window's summary has `daysWithData === 0`. An empty window shows `n.empty` = "No readings for this period." Remove the 7-day strip (`.week`/`.day-bars`); the month line stays in Day view only.
- [ ] **Step 3: Verify.** `bun run check && bun run build`. On the dashboard: switching views and stepping updates the label; › is disabled on the latest period; stepping far back reaches "No readings for this period." with ‹ disabled.
- [ ] **Step 4: Commit** `git commit -am "Electricity: Day/Week/Month switch and paging"`

### Task 4: Week and Month chart and summary

**Files:**
- Modify: `src/energy.ts` (`renderRange()` called from `render()` for week/month)
- Modify: `src/energy.css` (`.range-bars`, `.seg`, `.avg`, `.peak-mark`, `.empty-slot`)

**Interfaces:**
- Consumes: Task 1 `summarize`, `comparePct`; Task 2 window cache; Task 3 `n.period`
- Produces: `renderRange(sum: RangeSummary, prev: RangeSummary)`; daily bar elements are `button.range-day` with `data-day` = day start

- [ ] **Step 1: Summary.** Big figure = `sum.total` kWh. Compare line = `comparePct` as "N% below/above the previous 7 days" (or "30 days"; "About the same as …" under 5%), hidden when `null`. Bands chips show the window's night/day/peak kWh with each band's % of the total. Cost = sum of the window's daily cost points, when `cost` is configured.
- [ ] **Step 2: Chart.** One `button.range-day` per day in `sum.days`, inside a grid of `repeat(N, minmax(0, 1fr))` with gap 3px (week) or 2px (month). Each bar stacks three `span.seg` (night bottom, day, peak top), heights as % of the window's max day. Days without data get `.empty-slot` (3px track, like `.bar.missing`). A dashed `.avg` line at `average / max`. The peak day gets `.peak-mark` and a small label above it with its total. X labels: week = weekday initials; month = day-of-month on every 5th bar only.
- [ ] **Step 3: Verify at both widths.** `bun run check && bun run build`. On the dashboard, desktop and 375 px (`resize_window` preset mobile): Week shows 7 stacked bars, Month 30, the peak day marked, average line visible, `document.documentElement.scrollWidth === 375` at mobile.
- [ ] **Step 4: Commit** `git commit -am "Electricity: stacked week and month chart with peak day and average"`

### Task 5: Tap to read, tap to open a day

**Files:**
- Modify: `src/energy.ts` (bar elements become `button`s; one delegated click handler per chart; `n.readout`)
- Modify: `src/energy.css` (`.readout`, selected bar style)

**Interfaces:**
- Consumes: Task 3 `setView`, Task 4 `button.range-day[data-day]`, Task 2 `selected`
- Produces: `select(t: number | undefined)`; Day-view hour bars are `button.bar[data-hour]`

- [ ] **Step 1: Readout.** Tapping a bar sets `selected` and shows `n.readout` above the chart: hours `19:00 · 0.83 kWh`; days `Thu 27 Nov · 19.8 kWh` (night/day/peak kWh after it); missing `… · no reading`. Tapping the same bar again in Day view, or tapping outside the chart, clears it. The `title` tooltips stay for mouse users.
- [ ] **Step 2: Open a day.** In Week/Month, a second tap on the selected day calls `setView('day')` with `offset` set so that day is shown: `offset = round((anchor − day) / DAY)`, computed with `addDays` stepping to stay DST-safe.
- [ ] **Step 3: Access.** Every bar `button` has an `aria-label` equal to its readout text; the readout has `aria-live="polite"`.
- [ ] **Step 4: Verify by hand** on the dashboard at 375 px: tap an hour → readout; tap a day in Month → readout; tap it again → Day view of that date, label updated; tap ‹ five times quickly in Month → the label and bars end on the fifth window, with no flicker back to an earlier one.
- [ ] **Step 5: Commit, push, PR.**
  ```bash
  git commit -am "Electricity: tap a bar to read it, tap a day again to open it"
  git push -u origin feat/electricity-ranges
  gh pr create --base main --title "Electricity card: Day, Week and Month views"
  ```
