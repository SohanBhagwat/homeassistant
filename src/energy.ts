import { el, icon, moreInfo, type Hass } from './types';
import css from './energy.css' with { type: 'text' };
import glass from './glass.css' with { type: 'text' };

/**
 * Electricity card: the latest day from the meter against your usual, that day hour by hour
 * (coloured by night, day and peak rates), the last seven days, and the month so far.
 * Reads Home Assistant's long-term statistics, so it works with meters that report a day late
 * (ESB Networks) as well as live ones. An optional power sensor adds a live reading.
 */
export interface EnergyConfig {
  type?: string;
  name?: string;
  /** Statistic id or sensor of the grid consumption in kWh, e.g. the one chosen in Settings → Energy. */
  statistic: string;
  /** Statistic id or sensor of the cost of that consumption. */
  cost?: string;
  /** Live power sensor (W or kW). */
  power?: string;
  /** Rate bands by hour. Defaults to Ireland's standard smart tariff: night 23–08, peak 17–19. */
  night?: [number, number];
  peak?: [number, number];
  /** false: one colour for every hour. */
  bands?: boolean;
}
type Point = { start: number; change: number };
type Band = 'night' | 'day' | 'peak';
const DAY = 86400000;
const REFRESH_MS = 30 * 60000;

/** Hours from `from` up to (not including) `to`, wrapping past midnight. */
function within(hour: number, [from, to]: [number, number]) { return from <= to ? hour >= from && hour < to : hour >= from || hour < to; }
function startOfDay(t: number) { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); }
function median(values: number[]) { const s = [...values].sort((a, b) => a - b); const m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : 0; }

export class FlatwhiteEnergyCard extends HTMLElement {
  private root = this.attachShadow({ mode: 'open' });
  private config: EnergyConfig = { statistic: '' };
  private data?: Hass;
  private nodes: Record<string, HTMLElement> = {};
  private hourly: Point[] = [];
  private daily: Point[] = [];
  private costDaily: Point[] = [];
  private fetchedAt = 0;
  private fetching = false;
  private failed = '';
  private tick?: ReturnType<typeof setInterval>;

  static get observedAttributes() { return ['appearance']; }
  attributeChangedCallback() { this.applyAppearance(); }
  static getStubConfig() { return { statistic: '' }; }

  setConfig(config: EnergyConfig) {
    if (!config?.statistic) throw Error('Set statistic to your grid consumption (as chosen in Settings → Energy).');
    const changed = config.statistic !== this.config.statistic || config.cost !== this.config.cost;
    this.config = { ...config };
    if (changed) { this.fetchedAt = 0; this.hourly = []; this.daily = []; this.costDaily = []; }
    this.build();
    this.update();
  }
  set hass(value: Hass) { this.data = value; this.update(); }
  get hass() { return this.data as Hass; }
  connectedCallback() { this.build(); this.update(); this.tick = setInterval(() => this.update(), 60000); }
  disconnectedCallback() { if (this.tick) clearInterval(this.tick); }
  getCardSize() { return 5; }
  getGridOptions() { return { columns: 12, rows: 4, min_columns: 6, min_rows: 4 }; }

  private applyAppearance() {
    const card = this.nodes.card;
    if (!card) return;
    const dark = this.getAttribute('appearance') === 'dark';
    card.classList.toggle('dark', dark);
    card.classList.toggle('light', !dark);
  }

  private build() {
    if (this.nodes.card) return;
    const style = el('style');
    style.textContent = css + glass;
    const card = el('article', 'energy light');
    this.nodes.card = card;

    const head = el('header');
    const titles = el('div', 'titles');
    this.nodes.name = el('h2');
    this.nodes.when = el('div', 'when');
    titles.append(this.nodes.name, this.nodes.when);
    const live = el('button', 'live');
    (live as HTMLButtonElement).type = 'button';
    live.addEventListener('click', () => moreInfo(this, this.config.power ?? ''));
    this.nodes.liveValue = el('span', 'live-value');
    live.append(el('span', 'live-dot'), this.nodes.liveValue);
    this.nodes.live = live;
    const glyph = el('span', 'glyph');
    glyph.append(icon('mdi:flash-outline'));
    head.append(titles, live, glyph);

    // The day: total, how it compares, cost, and the split by rate.
    const summary = el('section', 'summary');
    const figure = el('div', 'figure');
    this.nodes.kwh = el('span', 'kwh');
    figure.append(this.nodes.kwh, el('span', 'unit', 'kWh'));
    this.nodes.compare = el('div', 'compare');
    this.nodes.cost = el('div', 'cost');
    this.nodes.bands = el('div', 'bands');
    summary.append(figure, this.nodes.compare, this.nodes.cost, this.nodes.bands);

    // That day hour by hour.
    const hours = el('section', 'hours');
    hours.setAttribute('aria-label', 'Hour by hour');
    this.nodes.hourBars = el('div', 'hour-bars');
    const ticks = el('div', 'ticks');
    for (const t of ['00', '06', '12', '18', '24']) ticks.append(el('span', '', t));
    hours.append(this.nodes.hourBars, ticks);

    // The last seven days and the month so far.
    const week = el('section', 'week');
    week.setAttribute('aria-label', 'Last seven days');
    this.nodes.dayBars = el('div', 'day-bars');
    this.nodes.month = el('div', 'month');
    week.append(this.nodes.dayBars, this.nodes.month);

    this.nodes.empty = el('p', 'empty');
    card.append(head, summary, hours, week, this.nodes.empty);
    this.root.replaceChildren(style, card);
    this.applyAppearance();
  }

  private locale() { return this.data?.locale?.language || navigator.language; }
  private money(value: number) {
    const currency = (this.data as any)?.config?.currency || 'EUR';
    try { return new Intl.NumberFormat(this.locale(), { style: 'currency', currency }).format(value); } catch { return value.toFixed(2); }
  }
  private band(hour: number): Band {
    if (this.config.bands === false) return 'day';
    if (within(hour, this.config.peak ?? [17, 19])) return 'peak';
    if (within(hour, this.config.night ?? [23, 8])) return 'night';
    return 'day';
  }

  /** Long-term statistics for a statistic id, or for a sensor's own statistics. */
  private async stats(id: string, period: 'hour' | 'day', from: number, to: number): Promise<Point[]> {
    const res = await this.data!.callWS!({ type: 'recorder/statistics_during_period', start_time: new Date(from).toISOString(), end_time: new Date(to).toISOString(), statistic_ids: [id], period, types: ['change'], units: { energy: 'kWh' } });
    return (res?.[id] || []).map((p: any) => ({ start: typeof p.start === 'number' ? p.start : Date.parse(p.start), change: Number(p.change) || 0 }));
  }

  private async refresh() {
    if (this.fetching || !this.data?.callWS) return;
    this.fetching = true;
    this.fetchedAt = Date.now();
    try {
      const now = Date.now();
      const today = startOfDay(now);
      const [hourly, daily, costDaily] = await Promise.all([
        this.stats(this.config.statistic, 'hour', today - 4 * DAY, now),
        this.stats(this.config.statistic, 'day', startOfDay(today - 70 * DAY), now),
        this.config.cost ? this.stats(this.config.cost, 'day', startOfDay(today - 70 * DAY), now) : Promise.resolve([]),
      ]);
      this.hourly = hourly; this.daily = daily; this.costDaily = costDaily; this.failed = '';
    } catch (e: any) {
      this.failed = e?.message || 'Could not read the energy statistics.';
    } finally {
      this.fetching = false;
      this.render();
    }
  }

  private update() {
    if (!this.nodes.card) return;
    this.nodes.name.textContent = this.config.name || 'Electricity';
    const p = this.config.power ? this.data?.states[this.config.power] : undefined;
    const watts = p ? Number(p.state) * (/^kW$/i.test(p.attributes.unit_of_measurement || '') ? 1000 : 1) : NaN;
    this.nodes.live.hidden = !Number.isFinite(watts);
    if (Number.isFinite(watts)) this.nodes.liveValue.textContent = watts >= 1000 ? `${(watts / 1000).toFixed(watts >= 10000 ? 0 : 1)} kW now` : `${Math.round(watts)} W now`;
    if (this.data && Date.now() - this.fetchedAt > REFRESH_MS) void this.refresh();
    else this.render();
  }

  /** The most recent day the meter has reported, preferring one with all 24 hours in. */
  private latestDay() {
    const byDay = new Map<number, Point[]>();
    for (const h of this.hourly) { const d = startOfDay(h.start); if (!byDay.has(d)) byDay.set(d, []); byDay.get(d)!.push(h); }
    const days = [...byDay.entries()].filter(([, hs]) => hs.some(h => h.change > 0)).sort((a, b) => b[0] - a[0]);
    const complete = days.find(([, hs]) => hs.some(h => new Date(h.start).getHours() === 23));
    const chosen = complete ?? days[0];
    if (chosen) return { day: chosen[0], hours: chosen[1], complete: !!complete && chosen === complete };
    const last = [...this.daily].reverse().find(d => d.change > 0);
    return last ? { day: startOfDay(last.start), hours: [] as Point[], complete: true } : undefined;
  }

  private render() {
    const n = this.nodes;
    if (!n.card) return;
    const latest = this.latestDay();
    const card = n.card;
    card.toggleAttribute('data-empty', !latest);
    if (!latest) {
      n.when.textContent = this.fetching || !this.fetchedAt ? 'Reading the meter…' : '';
      n.empty.textContent = this.failed || (this.fetching || !this.fetchedAt ? '' : 'No readings yet. Meters that report through ESB Networks arrive a day or two late, so check back tomorrow.');
      return;
    }
    n.empty.textContent = '';
    const locale = this.locale();
    const fmt = (v: number, digits = 1) => v.toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits });
    const { day, hours, complete } = latest;
    const today = startOfDay(Date.now());
    const label = day === today ? 'Today' : day === today - DAY ? 'Yesterday' : new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'short' }).format(day);
    n.when.textContent = `${label}${complete ? '' : ' so far'} · ${day >= today - DAY ? 'latest reading' : 'latest from the meter'}`;

    const dayTotal = hours.length ? hours.reduce((s, h) => s + h.change, 0) : this.daily.find(d => startOfDay(d.start) === day)?.change ?? 0;
    n.kwh.textContent = fmt(dayTotal);
    const before = this.daily.filter(d => { const s = startOfDay(d.start); return s < day && s >= day - 28 * DAY && d.change > 0; }).map(d => d.change);
    const usual = median(before);
    n.compare.hidden = !complete || before.length < 5 || !usual;
    if (!n.compare.hidden) {
      const pct = Math.round((dayTotal / usual - 1) * 100);
      n.compare.textContent = Math.abs(pct) < 5 ? `About your usual ${fmt(usual)} kWh` : `${Math.abs(pct)}% ${pct < 0 ? 'below' : 'above'} your usual ${fmt(usual)} kWh`;
      n.compare.dataset.trend = Math.abs(pct) < 5 ? 'same' : pct < 0 ? 'down' : 'up';
    }
    const cost = this.costDaily.find(d => startOfDay(d.start) === day)?.change;
    n.cost.hidden = cost === undefined || !cost;
    if (!n.cost.hidden) n.cost.textContent = this.money(cost!);

    // Hours, coloured by rate.
    const perHour = new Array(24).fill(NaN) as number[];
    for (const h of hours) { const k = new Date(h.start).getHours(); perHour[k] = (perHour[k] || 0) + h.change; }
    const peakHour = Math.max(0.0001, ...perHour.filter(v => !Number.isNaN(v)));
    const sums: Record<Band, number> = { night: 0, day: 0, peak: 0 };
    n.hourBars.replaceChildren(...perHour.map((v, hour) => {
      const band = this.band(hour);
      const bar = el('span', `bar ${band}`);
      if (Number.isNaN(v)) bar.classList.add('missing'); else sums[band] += v;
      bar.style.setProperty('--h', `${Number.isNaN(v) ? 0 : Math.max(3, (v / peakHour) * 100)}%`);
      bar.title = `${String(hour).padStart(2, '0')}:00 · ${Number.isNaN(v) ? 'no reading' : fmt(v, 2) + ' kWh'}`;
      return bar;
    }));
    n.hourBars.setAttribute('aria-label', `Busiest hour ${String(perHour.indexOf(peakHour)).padStart(2, '0')}:00`);
    n.bands.hidden = this.config.bands === false || !hours.length;
    if (!n.bands.hidden) n.bands.replaceChildren(...(['night', 'day', 'peak'] as Band[]).map(b => {
      const chip = el('span', `band ${b}`);
      chip.append(el('span', 'swatch'), el('span', 'band-name', b === 'night' ? 'Night' : b === 'day' ? 'Day' : 'Peak'), el('span', 'band-value', `${fmt(sums[b])}`));
      return chip;
    }));

    // Last seven days ending on the latest day.
    const days = Array.from({ length: 7 }, (_, i) => day - (6 - i) * DAY);
    const totals = days.map(d => this.daily.find(p => startOfDay(p.start) === d)?.change ?? (d === day ? dayTotal : 0));
    const top = Math.max(0.0001, ...totals);
    const short = new Intl.DateTimeFormat(locale, { weekday: 'narrow' });
    n.dayBars.replaceChildren(...days.map((d, i) => {
      const col = el('span', 'wday' + (d === day ? ' current' : ''));
      const bar = el('span', 'day-bar');
      bar.style.setProperty('--h', `${totals[i] ? Math.max(4, (totals[i] / top) * 100) : 0}%`);
      col.title = `${new Intl.DateTimeFormat(locale, { weekday: 'long' }).format(d)} · ${fmt(totals[i])} kWh`;
      col.append(bar, el('span', 'day-label', short.format(d)));
      return col;
    }));

    // Month so far against the same days last month.
    const first = new Date(day); first.setDate(1);
    const monthStart = first.getTime();
    const prev = new Date(first); prev.setMonth(prev.getMonth() - 1);
    const span = Math.round((day - monthStart) / DAY);
    const prevEnd = startOfDay(prev.getTime() + span * DAY);
    const sum = (a: number, b: number) => this.daily.filter(p => { const s = startOfDay(p.start); return s >= a && s <= b; }).reduce((t, p) => t + p.change, 0);
    const month = sum(monthStart, day), last = sum(prev.getTime(), prevEnd);
    const name = new Intl.DateTimeFormat(locale, { month: 'long' }).format(day);
    n.month.replaceChildren(el('span', 'month-name', name), el('span', 'month-value', `${fmt(month, 0)} kWh`));
    if (last > 0) { const pct = Math.round((month / last - 1) * 100); n.month.append(el('span', 'month-compare', Math.abs(pct) < 3 ? 'same as last month' : `${Math.abs(pct)}% ${pct < 0 ? 'less' : 'more'} than last month`)); }
  }
}
