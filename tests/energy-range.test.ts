// Run with TZ=Europe/Dublin (see package.json "test"): the clock-change cases depend on it.
import { describe, expect, test } from 'bun:test';
import { addDays, anchorDay, bandOf, comparePct, monthToDate, startOfDay, summarize, windowFor, WindowCache, type Point, type RangeSummary } from '../src/energy-range';

const D = (y: number, m: number, d: number) => new Date(y, m - 1, d).getTime();
const H = 3600000;
const hoursOf = (day: number, n: number, kwh: number): Point[] => Array.from({ length: n }, (_, i) => ({ start: day + i * H, change: kwh }));
const band = (h: number) => bandOf(h, {});

describe('addDays', () => {
  test('addDays across DST', () => {
    expect(addDays(D(2026, 10, 24), 2)).toBe(D(2026, 10, 26));
    expect(addDays(D(2026, 3, 28), 2)).toBe(D(2026, 3, 30));
  });
});

describe('windowFor', () => {
  test('windowFor week', () => {
    const w = windowFor('week', D(2026, 12, 1), 0);
    expect(w.days.length).toBe(7);
    expect(w.days[0]).toBe(D(2026, 11, 25));
    expect(w.days[6]).toBe(D(2026, 12, 1));
    expect(w.from).toBe(D(2026, 11, 25));
    expect(w.to).toBe(D(2026, 12, 2));
    expect(windowFor('week', D(2026, 12, 1), 1).days[6]).toBe(D(2026, 11, 24));
  });
  test('windowFor month', () => {
    const w = windowFor('month', D(2026, 12, 1), 0);
    expect(w.days.length).toBe(30);
    expect(w.days[0]).toBe(D(2026, 11, 2));
  });
  test('windowFor day', () => {
    expect(windowFor('day', D(2026, 12, 1), 2).days).toEqual([D(2026, 11, 29)]);
  });
  test('windowFor across DST', () => {
    const w = windowFor('week', D(2026, 10, 28), 0);
    expect(new Set(w.days).size).toBe(7);
    expect(w.days).toContain(D(2026, 10, 25));
    expect(w.days.every(d => d === startOfDay(d))).toBe(true);
  });
});

describe('bandOf', () => {
  test('default Irish bands', () => {
    expect(band(23)).toBe('night');
    expect(band(7)).toBe('night');
    expect(band(8)).toBe('day');
    expect(band(17)).toBe('peak');
    expect(band(19)).toBe('day');
  });
  test('bands false is all day', () => {
    expect(bandOf(23, { bands: false })).toBe('day');
    expect(bandOf(17, { bands: false })).toBe('day');
  });
});

describe('anchorDay', () => {
  test('anchor includes latest partial day instead of locking behind yesterday', () => {
    const hourly = [...hoursOf(D(2026, 12, 1), 24, 0.3), ...hoursOf(D(2026, 12, 2), 10, 0.3)];
    expect(anchorDay(hourly, [])).toEqual({ day: D(2026, 12, 2), complete: false });
    expect(anchorDay(hoursOf(D(2026, 12, 1), 24, 0.3), [])).toEqual({ day: D(2026, 12, 1), complete: true });
  });
  test('falls back to the latest daily total, including a real zero', () => {
    expect(anchorDay([], [{ start: D(2026, 11, 30), change: 9 }, { start: D(2026, 12, 1), change: 0 }])).toEqual({ day: D(2026, 12, 1), complete: true });
  });
});

describe('summarize', () => {
  test('totals, bands, average and peak day', () => {
    const a = D(2026, 12, 1), b = D(2026, 12, 2);
    const s = summarize(hoursOf(a, 24, 0.5), [a, b], band);
    expect(s.days[0]).toMatchObject({ day: a, total: 12, hasData: true });
    expect(s.days[0].bands.night).toBeCloseTo(4.5);
    expect(s.days[0].bands.peak).toBeCloseTo(1);
    expect(s.days[0].bands.day).toBeCloseTo(6.5);
    expect(s.days[1]).toMatchObject({ day: b, total: 0, hasData: false });
    expect(s.total).toBe(12);
    expect(s.average).toBe(12);
    expect(s.peakDay).toBe(a);
    expect(s.daysWithData).toBe(1);
  });
  test('summarize 25-hour day', () => {
    const d = D(2026, 10, 25);
    const s = summarize(hoursOf(d, 25, 1), [D(2026, 10, 24), d, D(2026, 10, 26)], band);
    expect(s.days.map(x => x.total)).toEqual([0, 25, 0]);
  });
  test('summarize empty window', () => {
    const s = summarize([], [D(2026, 12, 1)], band);
    expect(s.total).toBe(0);
    expect(s.average).toBe(0);
    expect(s.peakDay).toBeUndefined();
    expect(s.daysWithData).toBe(0);
  });
  test('ignores points outside the window', () => {
    const s = summarize(hoursOf(D(2026, 11, 30), 24, 1), [D(2026, 12, 1)], band);
    expect(s.total).toBe(0);
  });
});

describe('comparePct', () => {
  const week = (totals: number[]): RangeSummary => {
    const start = D(2026, 11, 1);
    const days = totals.map((t, i) => addDays(start, i));
    return summarize(totals.flatMap((t, i) => (t ? [{ start: days[i] + 12 * H, change: t }] : [])), days, band);
  };
  test('comparePct', () => {
    expect(comparePct(week([90 / 7, 90 / 7, 90 / 7, 90 / 7, 90 / 7, 90 / 7, 90 / 7]), week([100 / 7, 100 / 7, 100 / 7, 100 / 7, 100 / 7, 100 / 7, 100 / 7]))).toBe(-10);
  });
  test('compare hides thin previous', () => {
    expect(comparePct(week([10, 10, 10, 10, 10, 10, 10]), week([10, 10, 10, 0, 0, 0, 0]))).toBeNull();
    expect(comparePct(week([10, 10, 10, 10, 10, 10, 10]), week([0, 0, 0, 0, 0, 0, 0]))).toBeNull();
  });
  test('compare hides empty current', () => {
    expect(comparePct(week([0, 0, 0, 0, 0, 0, 0]), week([10, 10, 10, 10, 10, 10, 10]))).toBeNull();
  });
});

describe('WindowCache', () => {
  const deferred = <T,>() => { let resolve!: (v: T) => void, reject!: (e: any) => void; const promise = new Promise<T>((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
  test('dedupes a window already in flight', async () => {
    let calls = 0; const d = deferred<string>();
    const c = new WindowCache<string>(() => { calls++; return d.promise; });
    const a = c.load(1, 2), b = c.load(1, 2);
    d.resolve('x'); await Promise.all([a, b]);
    expect(calls).toBe(1);
    expect(c.get(1, 2)).toBe('x');
  });
  test('an error is reported, not cached as empty, and can be retried', async () => {
    let calls = 0;
    const c = new WindowCache<string>(async () => { calls++; if (calls === 1) throw new Error('socket closed'); return 'ok'; });
    await c.load(1, 2);
    expect(c.get(1, 2)).toBeUndefined();
    expect(c.errorFor(1, 2)).toBe('socket closed');
    await c.load(1, 2);
    expect(c.get(1, 2)).toBe('ok');
    expect(c.errorFor(1, 2)).toBeUndefined();
  });
  test('the latest requested window wins', async () => {
    const slow = deferred<string>(), fast = deferred<string>();
    const c = new WindowCache<string>(from => (from === 1 ? slow.promise : fast.promise));
    const a = c.load(1, 2), b = c.load(3, 4);
    fast.resolve('b'); expect(await b).toBe(true);
    slow.resolve('a'); expect(await a).toBe(false);
    expect(c.get(1, 2)).toBe('a');
  });
  test('force refetches but keeps the old value until the new one arrives', async () => {
    let n = 0; const d = deferred<string>();
    const c = new WindowCache<string>(() => (++n === 1 ? Promise.resolve('old') : d.promise));
    await c.load(1, 2);
    const again = c.load(1, 2, true);
    expect(c.get(1, 2)).toBe('old');
    d.resolve('new'); await again;
    expect(c.get(1, 2)).toBe('new');
  });
  test('a cached window is not fetched again', async () => {
    let calls = 0;
    const c = new WindowCache<string>(async () => { calls++; return 'x'; });
    await c.load(1, 2); await c.load(1, 2);
    expect(calls).toBe(1);
  });
});

describe('monthToDate', () => {
  const daily = (from: number, n: number, kwh: number): Point[] => Array.from({ length: n }, (_, i) => ({ start: addDays(from, i), change: kwh }));
  test('month so far against the same days last month', () => {
    const data = daily(D(2026, 10, 1), 70, 10);
    expect(monthToDate(data, D(2026, 11, 5), D(2026, 10, 1))).toEqual({ month: 50, last: 50 });
  });
  test('no comparison when last month is older than the data fetched', () => {
    const data = daily(D(2026, 9, 25), 70, 10);
    expect(monthToDate(data, D(2026, 10, 28), D(2026, 9, 25))).toEqual({ month: 280, last: null });
  });
  test('nothing when the month itself starts before the data fetched', () => {
    expect(monthToDate(daily(D(2026, 9, 25), 70, 10), D(2026, 9, 28), D(2026, 9, 25))).toBeNull();
  });
});
