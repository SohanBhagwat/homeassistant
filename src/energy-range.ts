/**
 * Date and number logic for the Electricity card, kept free of the DOM so it can be tested.
 * Days are local midnights; stepping uses the calendar (Date.setDate), so clock changes
 * (23- and 25-hour days) never shift a day.
 */
export type Point = { start: number; change: number };
export type Band = 'night' | 'day' | 'peak';
export type View = 'day' | 'week' | 'month';
export const VIEW_DAYS: Record<View, number> = { day: 1, week: 7, month: 30 };

export type DaySummary = { day: number; total: number; bands: Record<Band, number>; hasData: boolean };
export type RangeSummary = { days: DaySummary[]; total: number; bands: Record<Band, number>; average: number; peakDay?: number; daysWithData: number };

export function startOfDay(t: number) { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); }
export function addDays(day: number, n: number) { const d = new Date(day); d.setDate(d.getDate() + n); d.setHours(0, 0, 0, 0); return d.getTime(); }

/** Hours from `from` up to (not including) `to`, wrapping past midnight. */
function within(hour: number, [from, to]: [number, number]) { return from <= to ? hour >= from && hour < to : hour >= from || hour < to; }

/** Rate band for an hour. Defaults to Ireland's standard smart tariff: night 23–08, peak 17–19. */
export function bandOf(hour: number, cfg: { night?: [number, number]; peak?: [number, number]; bands?: boolean }): Band {
  if (cfg.bands === false) return 'day';
  if (within(hour, cfg.peak ?? [17, 19])) return 'peak';
  if (within(hour, cfg.night ?? [23, 8])) return 'night';
  return 'day';
}

/** The most recent day the meter has reported, preferring one with all 24 hours in. */
export function anchorDay(hourly: Point[], daily: Point[]): { day: number; complete: boolean } | undefined {
  const byDay = new Map<number, Point[]>();
  for (const h of hourly) { const d = startOfDay(h.start); if (!byDay.has(d)) byDay.set(d, []); byDay.get(d)!.push(h); }
  const days = [...byDay.entries()].filter(([, hs]) => hs.some(h => Number.isFinite(h.change) && h.change >= 0)).sort((a, b) => b[0] - a[0]);
  const complete = days.find(([, hs]) => hs.some(h => new Date(h.start).getHours() === 23));
  const chosen = complete ?? days[0];
  if (chosen) return { day: chosen[0], complete: !!complete && chosen === complete };
  const last = [...daily].reverse().find(d => Number.isFinite(d.change) && d.change >= 0);
  return last ? { day: startOfDay(last.start), complete: true } : undefined;
}

/** The days shown for a view, ending `offset` periods before the anchor day. */
export function windowFor(view: View, anchor: number, offset: number): { from: number; to: number; days: number[] } {
  const n = VIEW_DAYS[view];
  const last = addDays(anchor, -offset * n);
  const days = Array.from({ length: n }, (_, i) => addDays(last, i - (n - 1)));
  return { from: days[0], to: addDays(last, 1), days };
}

const zero = (): Record<Band, number> => ({ night: 0, day: 0, peak: 0 });

export function summarize(hourly: Point[], days: number[], band: (hour: number) => Band): RangeSummary {
  const byDay = new Map<number, DaySummary>(days.map(day => [day, { day, total: 0, bands: zero(), hasData: false }]));
  for (const p of hourly) {
    const s = byDay.get(startOfDay(p.start));
    if (!s) continue;
    s.hasData = true;
    s.total += p.change;
    s.bands[band(new Date(p.start).getHours())] += p.change;
  }
  const list = days.map(d => byDay.get(d)!);
  const bands = zero();
  let total = 0, daysWithData = 0, peak: DaySummary | undefined;
  for (const s of list) {
    total += s.total;
    for (const b of Object.keys(bands) as Band[]) bands[b] += s.bands[b];
    if (s.hasData) { daysWithData++; if (s.total > 0 && (!peak || s.total > peak.total)) peak = s; }
  }
  return { days: list, total, bands, average: daysWithData ? total / daysWithData : 0, peakDay: peak?.day, daysWithData };
}

/** % change of the per-day average against the previous period, or null when it would mislead. */
export function comparePct(current: RangeSummary, previous: RangeSummary): number | null {
  if (!current.daysWithData || previous.daysWithData < previous.days.length / 2 || !previous.average) return null;
  return Math.round((current.average / previous.average - 1) * 100);
}

/**
 * Fetched windows by `${from}-${to}`. A window being fetched isn't fetched twice, an error is
 * reported instead of being cached as "no readings", and `load` resolves true only for the
 * window requested last, so a slow earlier response never takes over the screen.
 */
export class WindowCache<T> {
  private done = new Map<string, T>();
  private pending = new Map<string, Promise<void>>();
  private errors = new Map<string, string>();
  private latest = '';
  constructor(private fetch: (from: number, to: number) => Promise<T>) {}
  get(from: number, to: number) { return this.done.get(`${from}-${to}`); }
  errorFor(from: number, to: number) { return this.errors.get(`${from}-${to}`); }
  clear() { this.done.clear(); this.errors.clear(); }
  /** Fetch unless cached or already in flight; `force` refetches while keeping the old value showing. */
  async load(from: number, to: number, force = false): Promise<boolean> {
    const key = `${from}-${to}`;
    this.latest = key;
    if ((!force && this.done.has(key)) || this.pending.has(key)) return false;
    const p = this.fetch(from, to)
      .then(v => { this.done.set(key, v); this.errors.delete(key); })
      .catch((e: any) => { this.errors.set(key, e?.message || 'Could not read the energy statistics.'); })
      .finally(() => this.pending.delete(key));
    this.pending.set(key, p);
    await p;
    return this.latest === key;
  }
}

/**
 * The month so far up to `day`, and the same days of the month before. Null when the month
 * starts before `coveredFrom` (the oldest daily total fetched); `last` is null when only the
 * previous month is out of reach, so a partial sum never poses as a comparison.
 */
export function monthToDate(daily: Point[], day: number, coveredFrom: number): { month: number; last: number | null } | null {
  const first = new Date(day); first.setDate(1); first.setHours(0, 0, 0, 0);
  const monthStart = first.getTime();
  if (monthStart < coveredFrom) return null;
  const prev = new Date(first); prev.setMonth(prev.getMonth() - 1);
  const prevStart = prev.getTime();
  let span = 0;
  while (addDays(monthStart, span) < day) span++;
  const prevEnd = addDays(prevStart, span);
  const sum = (a: number, b: number) => daily.filter(p => { const s = startOfDay(p.start); return s >= a && s <= b; }).reduce((t, p) => t + p.change, 0);
  return { month: sum(monthStart, day), last: prevStart < coveredFrom ? null : sum(prevStart, prevEnd) };
}
