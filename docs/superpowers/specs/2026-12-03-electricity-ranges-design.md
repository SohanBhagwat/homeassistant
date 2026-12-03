# Electricity card: day, week and month views

Status: draft for approval · 2026-12-03

## Why

The Electricity card shows only the latest day the meter reported. Fabio wants the basics of looking into his usage: pick a day, the last week or the last month, see what stands out (the peak day, the busiest hours), and get a graph that answers something rather than decorating the card. It must work on a phone.

## Goals

- A **Day | Week | Month** switch in the card header.
- **‹ ›** to step back and forward through earlier periods of the same length.
- **Day:** 24 hourly bars coloured night / day / peak, as today.
- **Week and Month:** one bar per day, stacked night / day / peak, with the **peak day** marked and a dashed **average** line.
- Summary for the shown period: total kWh, change against the previous period of the same length, and the night / day / peak split in % and kWh. Cost too when `cost:` is configured.
- **Tap any bar** to see its value. This replaces hover-only tooltips, so it works on touch.
- **Tap a day** in Week or Month to open that day in Day view.

## Non-goals

- A full-screen explorer, heatmaps, or custom date ranges (that was option B; it may come later on top of this).
- New Home Assistant setup. The card keeps reading the same `statistic` (and optional `cost`).

## Anti-goals

- No sideways scroll or cut-off bars at 375 px. A month of bars must fit the card width.
- Don't make the card slow: no refetching on every Home Assistant state update.

## Approaches

- **A. Range switcher inside the card. Chosen.** Basic functionality in the card's current space, works the same on a phone, and B can be built on it later.
- B. Card as a summary that opens a full-screen explorer. More room, but about twice the work and an extra tap for every check.
- C. Link to Home Assistant's Energy page. Cheapest, but it has no night/day/peak split or peak-day marker and doesn't look like Flatwhite.

## Decided in conversation

- Option A, with the views Day, Week and Month, peak day highlighted, tap-friendly.

## My calls (correct any)

1. **Week = the 7 days ending on the latest complete day; Month = the 30 days ending there.** These are rolling windows, not calendar weeks or months, because ESB data runs a day or two late and a calendar month would always end half-empty. ‹ › moves by 1, 7 or 30 days. › stops at the latest day.
2. **The card opens on Day, latest complete day**, as now. The chosen view isn't remembered between visits, so the card always opens on fresh data.
3. **Data:** fetch hourly statistics for the shown period plus the previous one (at most 60 days ≈ 1,440 points) when the view or period changes, and cache them per period. Daily bars are summed from the hourly points, so the night / day / peak split is exact. The existing 70-day daily fetch stays for "usual" and the month-so-far line.
4. **Peak day** = the day with the highest total in the shown period. In Day view, the busiest hour is marked instead, as now.
5. **Tap a bar** shows its value in a small label above the chart (for example "Thu 27 Nov · 19.8 kWh", or "19:00 · 0.83 kWh"). Tapping elsewhere or the same bar again clears it. In Week/Month, a second tap on the same day opens it in Day view.
6. The existing **7-day strip** under the hourly chart is removed: Week view replaces it. The **"December 8 kWh, 64% less than last month"** line stays in Day view only.
7. Days with no readings show as empty bar slots with "no reading" on tap. They add nothing to the total and are left out of the average and the period comparison.

## Left to the builder

- Exact bar widths, gaps and label density at 30 bars; it must stay legible at 375 px.
- How the period label reads ("Last 7 days · 24–30 Nov", "Tue 1 Dec").
- Loading state while a new period is fetched.
- Keyboard and screen-reader access for the switch, arrows and bars (buttons with `aria-label`s, like the rest of Flatwhite).
