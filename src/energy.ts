import { el, icon, moreInfo, setAttr, setChildren, setStyleProp, setText, type Hass } from './types';
import { addDays, anchorDay, bandOf, comparePct, monthToDate, startOfDay, summarize, VIEW_DAYS, windowFor, WindowCache, type Band, type Point, type View } from './energy-range';
import {EnergyFlow} from './energy-flow';
import {powerLabel,watts as powerWatts,type EnergyFlowConfig,type EnergySources} from './energy-sources';
import css from './energy.css' with { type: 'text' };
import glass from './glass.css' with { type: 'text' };

/**
 * Electricity card: the latest day from the meter against your usual, that day hour by hour
 * (coloured by night, day and peak rates), the last seven days, and the month so far.
 * Reads Home Assistant's long-term statistics, so it works with meters that report a day late
 * (ESB Networks) as well as live ones. An optional power sensor adds a live reading.
 */
export interface EnergyConfig {
  flow?: EnergyFlowConfig;
  /** Source statistics discovered from Home Assistant’s Energy preferences. */
  sources?: EnergySources;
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
const DAY = 86400000;
const REFRESH_MS = 30 * 60000;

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
  private view: View = 'day';
  private offset = 0;
  private selected?: number;
  /** Hourly (and daily cost) points per fetched window, keyed `${from}-${to}`. */
  private windows = new WindowCache<{ hourly: Point[]; cost: Point[] }>(async (from, to) => {
    const [hourly, cost] = await Promise.all([
      this.stats(this.config.statistic, 'hour', from, to),
      this.config.cost ? this.stats(this.config.cost, 'day', from, to) : Promise.resolve([] as Point[]),
    ]);
    return { hourly, cost };
  });
  /** Oldest day the 70-day daily totals cover. */
  private dailyFrom = 0;
  /** The card's height when render() started, kept while a period loads. */
  private heldHeight = 0;
  private flowView?: EnergyFlow;

  static get observedAttributes() { return ['appearance']; }
  attributeChangedCallback() { this.applyAppearance(); }
  static getStubConfig() { return { statistic: '' }; }

  setConfig(config: EnergyConfig) {
    if (!config?.statistic) throw Error('Set statistic to your grid consumption (as chosen in Settings → Energy).');
    const changed = config.statistic !== this.config.statistic || config.cost !== this.config.cost;
    this.config = { ...config };
    if (changed) { this.fetchedAt = 0; this.hourly = []; this.daily = []; this.costDaily = []; this.windows.clear(); this.dailyFrom = 0; }
    this.build();
    this.update();
  }
  set hass(value: Hass) { this.data = value; this.update(); }
  get hass() { return this.data as Hass; }
  connectedCallback() { this.build(); this.update(); this.tick = setInterval(() => this.update(), 60000); }
  disconnectedCallback() { if (this.tick) clearInterval(this.tick); this.flowView?.destroy(); }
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

    // Which period: Day, Week or Month, and ‹ › to page through them.
    const controls = el('div', 'controls');
    const views = el('div', 'views');
    views.setAttribute('role', 'group');
    views.setAttribute('aria-label', 'Period');
    for (const [v, text] of [['day', 'Day'], ['week', 'Week'], ['month', 'Month']] as [View, string][]) {
      const b = el('button', 'view', text) as HTMLButtonElement;
      b.type = 'button';
      b.dataset.view = v;
      b.addEventListener('click', () => this.setView(v));
      views.append(b);
    }
    const prev = el('button', 'step prev') as HTMLButtonElement;
    prev.type = 'button';
    prev.setAttribute('aria-label', 'Earlier');
    prev.append(icon('mdi:chevron-left'));
    prev.addEventListener('click', () => this.step(-1));
    const next = el('button', 'step next') as HTMLButtonElement;
    next.type = 'button';
    next.setAttribute('aria-label', 'Later');
    next.append(icon('mdi:chevron-right'));
    next.addEventListener('click', () => this.step(1));
    controls.append(views, el('span', 'spacer'), prev, next);
    Object.assign(this.nodes, { views, prev, next });

    // The day: total, how it compares, cost, and the split by rate.
    const summary = el('section', 'summary');
    const figure = el('div', 'figure');
    this.nodes.kwh = el('span', 'kwh');
    figure.append(this.nodes.kwh, el('span', 'unit', 'kWh'));
    this.nodes.compare = el('div', 'compare');
    this.nodes.cost = el('div', 'cost');
    this.nodes.bands = el('div', 'bands');
    this.nodes.month = el('div', 'month');
    summary.append(figure, this.nodes.compare, this.nodes.cost, this.nodes.bands, this.nodes.month);

    // That day hour by hour.
    const hours = el('section', 'hours');
    hours.setAttribute('aria-label', 'Hour by hour');
    this.nodes.hourBars = el('div', 'hour-bars');
    const ticks = el('div', 'ticks');
    for (const t of ['00', '06', '12', '18', '24']) ticks.append(el('span', '', t));
    hours.append(this.nodes.hourBars, ticks);

    this.nodes.hours = hours;

    // Week or Month: one bar per day, stacked by rate, with the average and the peak day.
    const range = el('section', 'range');
    range.setAttribute('aria-label', 'Day by day');
    const plot = el('div', 'plot');
    this.nodes.rangeBars = el('div', 'range-bars');
    this.nodes.avg = el('div', 'avg');
    plot.append(this.nodes.rangeBars, this.nodes.avg);
    this.nodes.rangeLabels = el('div', 'range-labels');
    range.append(plot, this.nodes.rangeLabels);
    this.nodes.range = range;

    // What the tapped bar says; one node, moved into whichever chart is showing.
    this.nodes.readout = el('div', 'readout');
    this.nodes.readout.setAttribute('aria-live', 'polite');
    this.nodes.hourBars.addEventListener('click', e => this.tap(e, 'hour'));
    this.nodes.rangeBars.addEventListener('click', e => this.tap(e, 'day'));

    this.nodes.empty = el('p', 'empty');
    this.nodes.flowHost = el('div', 'flow-host');
    const gridLabel = el('h3', 'grid-label', 'Grid import'); this.nodes.gridLabel=gridLabel;
    card.append(head, controls, this.nodes.flowHost, gridLabel, summary, hours, range, this.nodes.empty);
    // A tap anywhere outside the bars clears the reading.
    card.addEventListener('click', e => {
      if (this.selected === undefined) return;
      if (e.composedPath().some(t => t === this.nodes.hourBars || t === this.nodes.rangeBars)) return;
      this.selected = undefined; this.render();
    });
    this.root.replaceChildren(style, card);
    this.applyAppearance();
  }

  private locale() { return this.data?.locale?.language || navigator.language; }
  private money(value: number) {
    const currency = (this.data as any)?.config?.currency || 'EUR';
    try { return new Intl.NumberFormat(this.locale(), { style: 'currency', currency }).format(value); } catch { return value.toFixed(2); }
  }
  private band(hour: number): Band { return bandOf(hour, this.config); }

  /** Long-term statistics for a statistic id, or for a sensor's own statistics. */
  private async stats(id: string, period: 'hour' | 'day', from: number, to: number): Promise<Point[]> {
    const res = await this.data!.callWS!({ type: 'recorder/statistics_during_period', start_time: new Date(from).toISOString(), end_time: new Date(to).toISOString(), statistic_ids: [id], period, types: ['change'], units: { energy: 'kWh' } });
    return (res?.[id] || []).filter((p: any) => p.change !== null && p.change !== undefined && Number.isFinite(Number(p.change))).map((p: any) => ({ start: typeof p.start === 'number' ? p.start : Date.parse(p.start), change: Number(p.change) }));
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
        this.stats(this.config.statistic, 'day', addDays(today, -70), now),
        this.config.cost ? this.stats(this.config.cost, 'day', addDays(today, -70), now) : Promise.resolve([]),
      ]);
      this.hourly = hourly; this.daily = daily; this.costDaily = costDaily; this.failed = ''; this.dailyFrom = addDays(today, -70);
      // Past windows don't change; refetch the shown one in the background only if it reaches the last few days.
      const anchor = anchorDay(this.hourly, this.daily);
      if (anchor && (this.view !== 'day' || this.offset > 0)) {
        const r = this.shownRange(anchor.day);
        if (r.to > addDays(today, -4)) void this.loadWindow(r.from, r.to, true);
      }
    } catch (e: any) {
      this.failed = e?.message || 'Could not read the energy statistics.';
    } finally {
      this.fetching = false;
      this.render();
    }
  }

  /** The shown window plus the one before it, fetched once and cached. The latest request wins. */
  private shownRange(anchor: number) {
    const shown = windowFor(this.view, anchor, this.offset);
    return { shown, from: addDays(shown.from, -VIEW_DAYS[this.view]), to: shown.to };
  }
  private cached(from: number, to: number) { return this.windows.get(from, to); }
  /** Fetches a window unless it is cached or already on its way; re-renders if it is still the one asked for. */
  private async loadWindow(from: number, to: number, force = false) {
    if (!this.data?.callWS) return;
    if (await this.windows.load(from, to, force)) this.render();
  }
  /** "Couldn't read the meter: …" for a window whose fetch failed; ‹ › stay usable and a tap on Retry tries again. */
  private showError(from: number, to: number) {
    const n = this.nodes, err = this.windows.errorFor(from, to);
    if (!err) return false;
    n.card.toggleAttribute('data-none', true);
    this.loading(false);
    setChildren(n.empty, `error ${from}-${to} ${err}`, () => {
      const retry = el('button', 'retry', 'Try again') as HTMLButtonElement;
      retry.type = 'button';
      retry.addEventListener('click', () => { setText(n.empty, 'Reading the meter…'); void this.loadWindow(from, to); });
      return [`Couldn't read the meter: ${err} `, retry];
    });
    (n.prev as HTMLButtonElement).disabled = false;
    return true;
  }

  private update() {
    if (!this.nodes.card) return;
    setText(this.nodes.name, this.config.name || 'Electricity');
    if(this.nodes.gridLabel)setText(this.nodes.gridLabel,this.config.sources&&this.config.sources.grid.length>1?'Grid import · primary meter':'Grid import');
    const watts = this.data ? powerWatts(this.data,this.config.power) : undefined;
    this.nodes.live.hidden = watts === undefined;
    if (watts !== undefined) setText(this.nodes.liveValue, `${powerLabel(watts,this.locale())}${watts < 0 ? ' out' : ' now'}`);
    if (this.data && Date.now() - this.fetchedAt > REFRESH_MS) void this.refresh();
    this.render();
  }


  /** First tap reads a bar; a second tap on the same hour clears it, on the same day opens that day. */
  private tap(e: Event, kind: 'hour' | 'day') {
    const b = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null;
    const t = Number(kind === 'hour' ? b?.dataset.t : b?.dataset.day);
    if (!b || !Number.isFinite(t)) return;
    if (this.selected !== t) { this.selected = t; this.render(); return; }
    if (kind === 'hour') { this.selected = undefined; this.render(); return; }
    const anchor = anchorDay(this.hourly, this.daily);
    if (!anchor) return;
    let back = 0;
    while (addDays(t, back) < anchor.day) back++;
    this.view = 'day'; this.offset = back; this.selected = undefined; this.render();
  }
  /** Marks the selected bar and puts its reading above the chart. */
  private showSelection(section: HTMLElement, bars: HTMLElement) {
    const n = this.nodes;
    if (n.readout.parentElement !== section) section.prepend(n.readout);
    let text = '';
    for (const b of Array.from(bars.children) as HTMLElement[]) {
      const on = this.selected !== undefined && Number(b.dataset.t ?? b.dataset.day) === this.selected;
      b.classList.toggle('selected', on);
      setAttr(b, 'aria-pressed', String(on));
      if (on) text = b.getAttribute('aria-label') || '';
    }
    setText(n.readout, text || (bars === n.rangeBars ? 'Tap a day for details; tap again to see its hours' : 'Tap an hour for details'));
    n.readout.classList.toggle('hint', !text);
  }

  private setView(v: View) { this.view = v; this.offset = 0; this.selected = undefined; this.render(); }
  /** -1 = earlier, 1 = later. */
  private step(dir: -1 | 1) { this.offset = Math.max(0, this.offset - dir); this.selected = undefined; this.render(); }

  /** "25 Nov – 1 Dec", or "18–24 Nov" within one month. */
  private span(from: number, to: number) {
    const loc = this.locale();
    const sameMonth = new Date(from).getMonth() === new Date(to).getMonth();
    const d = new Intl.DateTimeFormat(loc, { day: 'numeric' }), dm = new Intl.DateTimeFormat(loc, { day: 'numeric', month: 'short' });
    return sameMonth ? `${d.format(from)}–${dm.format(to)}` : `${dm.format(from)} – ${dm.format(to)}`;
  }

  /** Week or Month: the period's total for now; the chart comes with it. */
  private renderRange(range: ReturnType<FlatwhiteEnergyCard['shownRange']>, fmt: (v: number, digits?: number) => string) {
    const n = this.nodes, card = n.card;
    const count = VIEW_DAYS[this.view];
    const last = range.shown.days[count - 1];
    setText(n.when, `${this.offset === 0 ? `Last ${count} days · ` : ''}${this.span(range.shown.from, last)}`);
    n.compare.hidden = n.cost.hidden = n.bands.hidden = n.month.hidden = true;
    const cached = this.cached(range.from, range.to);
    if (!cached) {
      if (this.showError(range.from, range.to)) return;
      void this.loadWindow(range.from, range.to);
      this.loading(true, this.heldHeight);
      (n.prev as HTMLButtonElement).disabled = false;
      setText(n.empty, 'Reading the meter…');
      return;
    }
    this.loading(false);
    const sum = summarize(cached.hourly, range.shown.days, h => this.band(h));
    (n.prev as HTMLButtonElement).disabled = !sum.daysWithData;
    card.toggleAttribute('data-none', !sum.daysWithData);
    setText(n.empty, sum.daysWithData ? '' : 'No readings for this period.');
    setText(n.kwh, fmt(sum.total));
    if (!sum.daysWithData) return;
    const locale = this.locale();
    const anchor = range.shown.days[count - 1];
    const before = summarize(cached.hourly, windowFor(this.view, addDays(anchor, -count), 0).days, h => this.band(h));

    // How it compares with the period before, by daily average so gaps don't skew it.
    const pct = comparePct(sum, before);
    n.compare.hidden = pct === null;
    if (pct !== null) {
      const what = `the previous ${count} days`;
      setText(n.compare, Math.abs(pct) < 5 ? `About the same as ${what}` : `${Math.abs(pct)}% ${pct < 0 ? 'below' : 'above'} ${what}`);
      n.compare.dataset.trend = Math.abs(pct) < 5 ? 'same' : pct < 0 ? 'down' : 'up';
    }
    const inWindow = new Set(range.shown.days);
    const cost = cached.cost.filter(p => inWindow.has(startOfDay(p.start))).reduce((t, p) => t + p.change, 0);
    n.cost.hidden = !this.config.cost || !cost;
    if (!n.cost.hidden) setText(n.cost, this.money(cost));
    this.renderBands(sum.bands, sum.total, fmt);

    // The bars.
    const top = Math.max(0.0001, ...sum.days.map(d => d.total));
    const weekday = new Intl.DateTimeFormat(locale, { weekday: 'narrow' });
    const dayNum = new Intl.DateTimeFormat(locale, { day: 'numeric' });
    const long = new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short' });
    setStyleProp(n.rangeBars, '--n', String(count));
    setStyleProp(n.rangeLabels, '--n', String(count));
    for (const g of [n.rangeBars, n.rangeLabels]) g.classList.toggle('dense', count > 7);
    // The bars stay; only their heights, segments and labels change. A new set only when the count does.
    if (n.rangeBars.children.length !== count) n.rangeBars.replaceChildren(...sum.days.map(() => {
      const b = el('button', 'range-day') as HTMLButtonElement;
      b.type = 'button';
      const stack = el('span', 'stack');
      for (const band of ['night', 'day', 'peak'] as Band[]) stack.append(el('span', `seg ${band}`));
      b.append(stack, el('span', 'peak-tag'));
      return b;
    }));
    sum.days.forEach((d, i) => {
      const b = n.rangeBars.children[i] as HTMLElement;
      const [stack, tag] = Array.from(b.children) as HTMLElement[];
      setAttr(b, 'data-day', String(d.day));
      const split = this.config.bands === false || !d.total ? '' : ` · night ${fmt(d.bands.night)} · day ${fmt(d.bands.day)} · peak ${fmt(d.bands.peak)}`;
      const text = `${long.format(d.day)} · ${d.hasData ? `${fmt(d.total)} kWh${split}` : 'no reading'}`;
      setAttr(b, 'title', text);
      setAttr(b, 'aria-label', text);
      const peak = d.hasData && d.day === sum.peakDay;
      b.classList.toggle('empty-slot', !d.hasData);
      b.classList.toggle('peak-day', peak);
      stack.toggleAttribute('hidden', !d.hasData);
      tag.toggleAttribute('hidden', !peak);
      if (!d.hasData) return;
      const h = `${Math.max(3, (d.total / top) * 100)}%`;
      setStyleProp(stack, '--h', h);
      (['night', 'day', 'peak'] as Band[]).forEach((band, k) => {
        const seg = stack.children[k] as HTMLElement;
        seg.toggleAttribute('hidden', !d.bands[band]);
        if (d.bands[band]) setStyleProp(seg, 'flex-grow', String(d.bands[band]));
      });
      if (peak) { setText(tag, fmt(d.total)); setStyleProp(tag, '--h', h); }
    });
    setStyleProp(n.avg, '--h', `${(sum.average / top) * 100}%`);
    setAttr(n.avg, 'title', `Average ${fmt(sum.average)} kWh a day`);
    setAttr(n.avg, 'data-label', `avg ${fmt(sum.average)}`);
    this.showSelection(n.range, n.rangeBars);
    const labels = sum.days.map((d, i) => count === 7 ? weekday.format(d.day) : (count - 1 - i) % 5 === 0 ? dayNum.format(d.day) : '');
    setChildren(n.rangeLabels, JSON.stringify(labels), () => labels.map(t => el('span', '', t)));
  }

  /** Night / Day / Peak chips; with a share of the total for a week or month. */
  private renderBands(bands: Record<Band, number>, total: number, fmt: (v: number, digits?: number) => string) {
    const n = this.nodes;
    n.bands.hidden = this.config.bands === false || !total;
    if (n.bands.hidden) return;
    const share = this.view !== 'day';
    const names = ['night', 'day', 'peak'] as Band[];
    setChildren(n.bands, share ? 'with share' : 'plain', () => names.map(b => {
      const chip = el('span', `band ${b}`);
      chip.append(el('span', 'swatch'), el('span', 'band-name', b === 'night' ? 'Night' : b === 'day' ? 'Day' : 'Peak'), el('span', 'band-value'));
      if (share) chip.append(el('span', 'band-share'));
      return chip;
    }));
    names.forEach((b, i) => {
      const chip = n.bands.children[i];
      setText(chip.querySelector('.band-value')!, fmt(bands[b]));
      if (share) setText(chip.querySelector('.band-share')!, `${Math.round((bands[b] / total) * 100)}%`);
    });
  }

  /**
   * While a period loads, keep the card at least as tall as it was and dim what it showed.
   * Collapsing it made the page shorter, so at the bottom of a dashboard the browser
   * scrolled up (on iOS it stays there).
   */
  private loading(on: boolean, height = 0) {
    const card = this.nodes.card;
    card.toggleAttribute('data-loading', on);
    card.style.minHeight = on ? `${Math.max(height, parseFloat(card.style.minHeight) || 0)}px` : '';
  }

  private render() {
    const n = this.nodes;
    if (!n.card) return;
    this.heldHeight = n.card.offsetHeight;
    const anchor = anchorDay(this.hourly, this.daily);
    const sources = this.config.sources;
    const enhanced = !!this.config.flow || !!(sources && (sources.solar.length || sources.discharge.length || sources.charge.length || sources.export.length || sources.devices.length));
    n.flowHost.hidden = !enhanced;
    if (enhanced && this.data) {
      if (!this.flowView) { this.flowView = new EnergyFlow(); n.flowHost.append(this.flowView.element); }
      const period = windowFor(this.view, anchor?.day ?? startOfDay(Date.now()), this.offset);
      this.flowView.update(this.data, this.config, period.from, period.to);
    }
    const card = n.card;
    card.toggleAttribute('data-empty', !anchor);
    if (!anchor) {
      setText(n.when, this.fetching || !this.fetchedAt ? 'Reading the meter…' : '');
      setText(n.empty, this.failed || (this.fetching || !this.fetchedAt ? '' : 'No readings yet. Meters that report through ESB Networks arrive a day or two late, so check back tomorrow.'));
      return;
    }
    const locale = this.locale();
    const fmt = (v: number, digits = 1) => v.toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits });
    for (const b of Array.from(n.views.children) as HTMLElement[]) setAttr(b, 'aria-pressed', String(b.dataset.view === this.view));
    (n.next as HTMLButtonElement).disabled = this.offset === 0;
    card.dataset.view = this.view;
    const range = this.shownRange(anchor.day);
    if (this.view !== 'day') { this.renderRange(range, fmt); return; }
    n.month.hidden = false;
    const day = range.shown.days[range.shown.days.length - 1];
    let hours: Point[];
    if (this.offset === 0) hours = this.hourly.filter(h => startOfDay(h.start) === day);
    else {
      const cached = this.cached(range.from, range.to);
      if (!cached && this.showError(range.from, range.to)) return;
      if (!cached) void this.loadWindow(range.from, range.to);
      hours = (cached?.hourly ?? []).filter(h => startOfDay(h.start) === day);
    }
    const complete = this.offset > 0 || anchor.complete;
    const waiting = this.offset > 0 && !this.cached(range.from, range.to);
    const none = this.offset > 0 && !waiting && !hours.length;
    (n.prev as HTMLButtonElement).disabled = none;
    card.toggleAttribute('data-none', none);
    this.loading(waiting, this.heldHeight);
    setText(n.empty, none ? 'No readings for this day.' : waiting ? 'Reading the meter…' : '');
    const today = startOfDay(Date.now());
    const label = day === today ? 'Today' : day === addDays(today, -1) ? 'Yesterday' : new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'short' }).format(day);
    setText(n.when, this.offset > 0 ? label : `${label}${complete ? '' : ' so far'} · ${day >= addDays(today, -1) ? 'latest reading' : 'latest from the meter'}`);

    const dayTotal = hours.length ? hours.reduce((s, h) => s + h.change, 0) : this.daily.find(d => startOfDay(d.start) === day)?.change ?? 0;
    setText(n.kwh, fmt(dayTotal));
    const before = this.daily.filter(d => { const s = startOfDay(d.start); return s < day && s >= day - 28 * DAY && d.change > 0; }).map(d => d.change);
    const usual = median(before);
    n.compare.hidden = !complete || before.length < 5 || !usual;
    if (!n.compare.hidden) {
      const pct = Math.round((dayTotal / usual - 1) * 100);
      setText(n.compare, Math.abs(pct) < 5 ? `About your usual ${fmt(usual)} kWh` : `${Math.abs(pct)}% ${pct < 0 ? 'below' : 'above'} your usual ${fmt(usual)} kWh`);
      n.compare.dataset.trend = Math.abs(pct) < 5 ? 'same' : pct < 0 ? 'down' : 'up';
    }
    const cost = this.costDaily.find(d => startOfDay(d.start) === day)?.change;
    n.cost.hidden = cost === undefined || !cost;
    if (!n.cost.hidden) setText(n.cost, this.money(cost!));

    // Hours, coloured by rate.
    const perHour = new Array(24).fill(NaN) as number[];
    for (const h of hours) { const k = new Date(h.start).getHours(); perHour[k] = (perHour[k] || 0) + h.change; }
    const peakHour = Math.max(0.0001, ...perHour.filter(v => !Number.isNaN(v)));
    const sums: Record<Band, number> = { night: 0, day: 0, peak: 0 };
    // The 24 bars are built once; after that only their heights, colours and labels change.
    if (n.hourBars.children.length !== perHour.length) n.hourBars.replaceChildren(...perHour.map(() => {
      const col = el('button', 'hour') as HTMLButtonElement;
      col.type = 'button';
      col.append(el('span', 'bar'));
      return col;
    }));
    perHour.forEach((v, hour) => {
      const band = this.band(hour);
      const col = n.hourBars.children[hour] as HTMLElement, bar = col.firstElementChild as HTMLElement;
      setAttr(col, 'data-t', String(new Date(day).setHours(hour)));
      setAttr(bar, 'class', `bar ${band}${Number.isNaN(v) ? ' missing' : ''}`);
      if (!Number.isNaN(v)) sums[band] += v;
      setStyleProp(bar, '--h', `${Number.isNaN(v) ? 0 : Math.max(3, (v / peakHour) * 100)}%`);
      const text = `${String(hour).padStart(2, '0')}:00 · ${Number.isNaN(v) ? 'no reading' : fmt(v, 2) + ' kWh'}`;
      setAttr(col, 'title', text);
      setAttr(col, 'aria-label', text);
    });
    setAttr(n.hourBars, 'aria-label', `Busiest hour ${String(perHour.indexOf(peakHour)).padStart(2, '0')}:00`);
    this.renderBands(sums, hours.length ? dayTotal : 0, fmt);
    this.showSelection(n.hours, n.hourBars);

    // Month so far against the same days last month.
    // Only from the 70 days of daily totals in hand: older months get no line rather than a wrong one.
    const mtd = monthToDate(this.daily, day, this.dailyFrom);
    n.month.hidden = !mtd;
    if (!mtd) return;
    const { month, last } = mtd;
    const name = new Intl.DateTimeFormat(locale, { month: 'long' }).format(day);
    const pct = last ? Math.round((month / last - 1) * 100) : 0;
    const vs = last ? (Math.abs(pct) < 3 ? 'same as last month' : `${Math.abs(pct)}% ${pct < 0 ? 'less' : 'more'} than last month`) : '';
    const value = `${fmt(month, 0)} kWh`;
    setChildren(n.month, JSON.stringify([name, value, vs]), () => [el('span', 'month-name', name), el('span', 'month-value', value), ...(vs ? [el('span', 'month-compare', vs)] : [])]);
  }
}
