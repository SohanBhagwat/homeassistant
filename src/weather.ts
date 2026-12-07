import { el, icon, moreInfo, setAttr, setChildren, setStyleProp, setText, type Hass, type Entity } from './types';
import css from './weather.css' with { type: 'text' };
import glass from './glass.css' with { type: 'text' };

/**
 * Weather: now, the next hours, and the week as temperature-range bars on one shared scale
 * (so a warm day visibly sits to the right of a cold one). Forecasts come from
 * weather.get_forecasts and refresh every 30 minutes or when the entity updates.
 */
export interface WeatherConfig { type?: string; entity: string; name?: string; }

interface Forecast { datetime: string; condition?: string; temperature?: number; templow?: number; precipitation?: number; wind_speed?: number; }

const LOOK: Record<string, [string, string, string]> = {
  // condition: [icon, night icon, tint]
  sunny: ['mdi:weather-sunny', 'mdi:weather-night', '#ffb340'],
  'clear-night': ['mdi:weather-night', 'mdi:weather-night', '#b7c4ff'],
  partlycloudy: ['mdi:weather-partly-cloudy', 'mdi:weather-night-partly-cloudy', '#ffb340'],
  cloudy: ['mdi:weather-cloudy', 'mdi:weather-cloudy', '#9aa7b9'],
  fog: ['mdi:weather-fog', 'mdi:weather-fog', '#9aa7b9'],
  rainy: ['mdi:weather-rainy', 'mdi:weather-rainy', '#3d9bff'],
  pouring: ['mdi:weather-pouring', 'mdi:weather-pouring', '#2f7fe0'],
  lightning: ['mdi:weather-lightning', 'mdi:weather-lightning', '#ffcc00'],
  'lightning-rainy': ['mdi:weather-lightning-rainy', 'mdi:weather-lightning-rainy', '#ffcc00'],
  snowy: ['mdi:weather-snowy', 'mdi:weather-snowy', '#9fd4ff'],
  'snowy-rainy': ['mdi:weather-snowy-rainy', 'mdi:weather-snowy-rainy', '#9fd4ff'],
  hail: ['mdi:weather-hail', 'mdi:weather-hail', '#9fd4ff'],
  windy: ['mdi:weather-windy', 'mdi:weather-windy', '#7fd1c7'],
  'windy-variant': ['mdi:weather-windy-variant', 'mdi:weather-windy-variant', '#7fd1c7'],
  exceptional: ['mdi:alert-circle-outline', 'mdi:alert-circle-outline', '#ff6b5a'],
};
const WORDS: Record<string, string> = {
  sunny: 'Sunny', 'clear-night': 'Clear', partlycloudy: 'Partly cloudy', cloudy: 'Cloudy', fog: 'Fog', rainy: 'Rain',
  pouring: 'Heavy rain', lightning: 'Thunder', 'lightning-rainy': 'Thunderstorms', snowy: 'Snow', 'snowy-rainy': 'Sleet',
  hail: 'Hail', windy: 'Windy', 'windy-variant': 'Windy', exceptional: 'Severe weather',
};

/** Temperature colour on an absolute scale, like Apple Weather's range bars. */
function tempColor(t: number) {
  const stops: [number, number[]][] = [[-5, [94, 92, 230]], [3, [90, 200, 250]], [10, [52, 199, 89]], [16, [255, 214, 10]], [22, [255, 159, 10]], [30, [255, 69, 58]]];
  if (t <= stops[0][0]) return `rgb(${stops[0][1]})`;
  for (let i = 1; i < stops.length; i++) {
    const [t1, c1] = stops[i];
    const [t0, c0] = stops[i - 1];
    if (t <= t1) {
      const f = (t - t0) / (t1 - t0);
      return `rgb(${c0.map((v, k) => Math.round(v + (c1[k] - v) * f)).join(',')})`;
    }
  }
  return `rgb(${stops[stops.length - 1][1]})`;
}

function isNight(when: Date) { const h = when.getHours(); return h < 7 || h >= 19; }

export class FlatwhiteWeatherCard extends HTMLElement {
  private root = this.attachShadow({ mode: 'open' });
  private config: WeatherConfig = { entity: '' };
  private data?: Hass;
  private nodes: Record<string, HTMLElement> = {};
  private daily: Forecast[] = [];
  private hourly: Forecast[] = [];
  private fetchedFor = '';
  private fetchedAt = 0;
  private timer?: ReturnType<typeof setInterval>;
  private hoursObserver?: ResizeObserver;
  private updateHourEdges = () => {
    const hours = this.nodes.hours;
    const max = hours.scrollWidth - hours.clientWidth;
    const rtl = getComputedStyle(hours).direction === 'rtl';
    const offset = rtl ? max + hours.scrollLeft : hours.scrollLeft;
    const left = offset > 2;
    const right = max - offset > 2;
    if (left || right) setAttr(hours, 'data-more', left ? right ? 'left right' : 'left' : 'right');
    else if (hours.hasAttribute('data-more')) hours.removeAttribute('data-more');
  };

  private observeHours() {
    if (!this.isConnected || !this.nodes.hours || this.hoursObserver || typeof ResizeObserver === 'undefined') return;
    this.hoursObserver = new ResizeObserver(this.updateHourEdges);
    this.hoursObserver.observe(this.nodes.hours);
  }

  static get observedAttributes() { return ['appearance']; }
  attributeChangedCallback() { this.applyAppearance(); }

  setConfig(config: WeatherConfig) {
    if (!config.entity?.startsWith('weather.')) throw new Error('Select a weather entity.');
    this.config = { ...config };
    this.build();
    this.update();
  }
  set hass(value: Hass) { this.data = value; this.update(); }
  get hass() { return this.data as Hass; }
  connectedCallback() { this.build(); this.observeHours(); this.update(); if (!this.timer) this.timer = setInterval(() => { this.fetchedAt = 0; this.update(); }, 30 * 60000); }
  disconnectedCallback() { this.hoursObserver?.disconnect(); this.hoursObserver = undefined; if (this.timer) clearInterval(this.timer); this.timer = undefined; }
  getCardSize() { return 5; }

  private get entity(): Entity | undefined { return this.data?.states[this.config.entity]; }
  private get locale() { return this.data?.locale?.language || navigator.language; }

  private applyAppearance() {
    const card = this.nodes.card;
    if (!card) return;
    const dark = this.getAttribute('appearance') === 'dark';
    card.classList.toggle('dark', dark);
    card.classList.toggle('light', !dark);
  }

  private build() {
    if (this.nodes.card || !this.config.entity) return;
    const style = el('style');
    style.textContent = css + glass;
    const card = el('article', 'weather light');
    this.nodes.card = card;

    const now = el('button', 'now');
    now.type = 'button';
    now.setAttribute('aria-label', 'Open weather details');
    now.addEventListener('click', () => moreInfo(this, this.config.entity));
    this.nodes.glyph = el('span', 'glyph');
    const reading = el('div', 'reading');
    this.nodes.temp = el('span', 'temp');
    this.nodes.cond = el('span', 'cond');
    this.nodes.range = el('span', 'range');
    reading.append(this.nodes.temp, this.nodes.cond, this.nodes.range);
    now.append(this.nodes.glyph, reading);

    this.nodes.facts = el('div', 'facts');
    this.nodes.hours = el('div', 'hours');
    this.nodes.hours.setAttribute('aria-label', 'Next hours');
    this.nodes.hours.addEventListener('scroll', this.updateHourEdges, { passive: true });
    this.observeHours();
    const left = el('div', 'left');
    left.append(now, this.nodes.facts, this.nodes.hours);

    this.nodes.days = el('div', 'days');
    this.nodes.days.setAttribute('aria-label', 'Next days');

    card.append(left, this.nodes.days);
    this.root.replaceChildren(style, card);
    this.applyAppearance();
  }

  private async fetchForecasts() {
    const e = this.entity;
    if (!e || !this.data?.callWS) return;
    const key = `${this.config.entity}|${e.last_changed ?? ''}`;
    if (this.fetchedFor === key && Date.now() - this.fetchedAt < 30 * 60000) return;
    this.fetchedFor = key;
    this.fetchedAt = Date.now();
    const get = async (type: 'daily' | 'hourly') => {
      try {
        const r = await this.data!.callWS!({ type: 'call_service', domain: 'weather', service: 'get_forecasts', service_data: { type }, target: { entity_id: this.config.entity }, return_response: true });
        return (r?.response?.[this.config.entity]?.forecast ?? []) as Forecast[];
      } catch { return []; }
    };
    [this.daily, this.hourly] = await Promise.all([get('daily'), get('hourly')]);
    this.render();
  }

  private update() {
    if (!this.nodes.card || !this.data) return;
    void this.fetchForecasts();
    this.render();
  }

  private look(condition = '', when = new Date()) {
    const [day, night, tint] = LOOK[condition] ?? ['mdi:weather-cloudy', 'mdi:weather-cloudy', '#9aa7b9'];
    return { glyph: isNight(when) ? night : day, tint };
  }

  private render() {
    const n = this.nodes;
    const e = this.entity;
    if (!n.card || !e) return;
    const a = e.attributes;
    const unit = a.temperature_unit || '°C';
    const now = new Date();
    const cond = e.state;
    const lk = this.look(cond, now);
    setChildren(n.glyph, lk.glyph, () => [icon(lk.glyph)]);
    setStyleProp(n.glyph, '--tint', lk.tint);
    setText(n.temp, Number.isFinite(Number(a.temperature)) ? `${Math.round(Number(a.temperature))}°` : '–');
    setText(n.cond, WORDS[cond] ?? cond.replace(/-/g, ' '));
    const today = this.daily[0];
    setText(n.range, today ? `H ${Math.round(today.temperature ?? 0)}°  L ${Math.round(today.templow ?? 0)}°` : '');

    // Wind (arrow points where the wind blows to), humidity, UV. Rebuilt only when one of them changes.
    const factsKey = JSON.stringify([a.wind_speed, a.wind_bearing, a.wind_speed_unit, a.humidity, a.uv_index]);
    setChildren(n.facts, factsKey, () => {
      const facts: HTMLElement[] = [];
      if (Number.isFinite(Number(a.wind_speed))) {
        const f = el('span', 'fact');
        const arrow = icon('mdi:navigation');
        arrow.style.transform = `rotate(${(Number(a.wind_bearing) || 0) + 180}deg)`;
        f.append(arrow, el('span', '', `${Math.round(Number(a.wind_speed))} ${a.wind_speed_unit || 'km/h'}`));
        f.title = 'Wind';
        facts.push(f);
      }
      if (Number.isFinite(Number(a.humidity))) { const f = el('span', 'fact'); f.append(icon('mdi:water-percent'), el('span', '', `${Math.round(Number(a.humidity))}%`)); f.title = 'Humidity'; facts.push(f); }
      if (Number.isFinite(Number(a.uv_index))) { const f = el('span', 'fact'); f.append(icon('mdi:sun-wireless-outline'), el('span', '', `UV ${Math.round(Number(a.uv_index))}`)); f.title = 'UV index'; facts.push(f); }
      return facts;
    });

    // Hours: now plus the next 9.
    const hourFmt = new Intl.DateTimeFormat(this.locale, { hour: '2-digit' });
    const upcoming = this.hourly.filter((h) => new Date(h.datetime).getTime() > now.getTime() - 30 * 60000).slice(0, 10);
    const hoursKey = JSON.stringify([this.locale, upcoming.map(h => [h.datetime, this.look(h.condition, new Date(h.datetime)), h.precipitation, h.temperature])]);
    let hoursChanged = false;
    setChildren(n.hours, hoursKey, () => {
      hoursChanged = true;
      return upcoming.map((h, i) => {
        const when = new Date(h.datetime);
        const cell = el('div', 'hour');
        const l = this.look(h.condition, when);
        const g = el('span', 'hglyph'); g.style.setProperty('--tint', l.tint); g.append(icon(l.glyph));
        const rain = (h.precipitation ?? 0) >= 0.2 ? el('span', 'rain', `${(h.precipitation ?? 0).toFixed(1)}`) : el('span', 'rain', '');
        cell.append(el('span', 'htime', i === 0 ? 'Now' : hourFmt.format(when)), g, rain, el('span', 'htemp', `${Math.round(h.temperature ?? 0)}°`));
        return cell;
      });
    });
    n.hours.hidden = !upcoming.length;
    if (hoursChanged) this.updateHourEdges();

    // Days: one shared min..max scale across the week.
    const days = this.daily.slice(0, 6);
    const lo = Math.min(...days.map((d) => d.templow ?? d.temperature ?? 0));
    const hi = Math.max(...days.map((d) => d.temperature ?? 0));
    const span = Math.max(1, hi - lo);
    const dayFmt = new Intl.DateTimeFormat(this.locale, { weekday: 'short' });
    const current = Number(a.temperature);
    // The rows change with the forecast; the current temperature only moves today's dot (below).
    const daysKey = JSON.stringify([this.locale, Number.isFinite(current), days]);
    setChildren(n.days, daysKey, () => days.map((d, i) => {
      const when = new Date(d.datetime);
      const row = el('div', 'day');
      const l = this.look(d.condition, new Date(when.setHours(12)));
      const g = el('span', 'dglyph'); g.style.setProperty('--tint', l.tint); g.append(icon(l.glyph));
      const low = d.templow ?? d.temperature ?? 0;
      const high = d.temperature ?? 0;
      const bar = el('span', 'bar');
      const fill = el('span', 'fill');
      fill.style.left = `${((low - lo) / span) * 100}%`;
      fill.style.right = `${100 - ((high - lo) / span) * 100}%`;
      fill.style.background = `linear-gradient(90deg, ${tempColor(low)}, ${tempColor(high)})`;
      bar.append(fill);
      if (i === 0 && Number.isFinite(current)) {
        bar.append(el('span', 'dot'));
      }
      const rain = (d.precipitation ?? 0) >= 0.5 ? `${Math.round(d.precipitation ?? 0)} mm` : '';
      row.append(el('span', 'dname', i === 0 ? 'Today' : dayFmt.format(new Date(d.datetime))), g, el('span', 'drain', rain), el('span', 'dlow', `${Math.round(low)}°`), bar, el('span', 'dhigh', `${Math.round(high)}°`));
      return row;
    }));
    const dot = n.days.querySelector<HTMLElement>('.dot');
    if (dot) {
      setStyleProp(dot, 'left', `${Math.max(0, Math.min(100, ((current - lo) / span) * 100))}%`);
      setAttr(dot, 'title', `Now ${Math.round(current)}°`);
    }
    n.days.hidden = !days.length;
    setAttr(n.card, 'aria-label', `Weather: ${n.temp.textContent}${unit.replace('°', '')}, ${n.cond.textContent}`);
  }
}
