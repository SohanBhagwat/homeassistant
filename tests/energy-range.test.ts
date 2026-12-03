// Run with TZ=Europe/Dublin (see package.json "test"): the clock-change cases depend on it.
import { describe, expect, test } from 'bun:test';
import { addDays, anchorDay, bandOf, comparePct, startOfDay, summarize, windowFor, type Point, type RangeSummary } from '../src/energy-range';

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
  test('anchor prefers complete day', () => {
    const hourly = [...hoursOf(D(2026, 12, 1), 24, 0.3), ...hoursOf(D(2026, 12, 2), 10, 0.3)];
    expect(anchorDay(hourly, [])).toEqual({ day: D(2026, 12, 1), complete: true });
  });
  test('falls back to the latest daily total', () => {
    expect(anchorDay([], [{ start: D(2026, 11, 30), change: 9 }, { start: D(2026, 12, 1), change: 0 }])).toEqual({ day: D(2026, 11, 30), complete: true });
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
