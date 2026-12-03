import { el, icon, connected, emitError, setChildren, setText, type Hass, type Entity } from './types';
import css from './tesla.css' with { type: 'text' };
import glass from './glass.css' with { type: 'text' };
import { photo as photoUrl, bindPhoto } from './photos';

/**
 * Tesla card: a photo of the car, battery with charge limit and range,
 * charging, lock / sentry / climate state and the few actions worth a tap.
 * Entities are derived from the Tesla Fleet device prefix (e.g. "my_model_3").
 */
export interface TeslaConfig {
  type?: string;
  prefix: string;
  name?: string;
}

type Action = { id: string; label: string; glyph: string; run: () => Promise<unknown>; active?: boolean; confirm?: string };

const CONFIRM_MS = 4000;

export class FlatwhiteTeslaCard extends HTMLElement {
  private root = this.attachShadow({ mode: 'open' });
  private config: TeslaConfig = { prefix: '' };
  private data?: Hass;
  private nodes: Record<string, HTMLElement> = {};
  private actionButtons: Record<string, HTMLButtonElement> = {};
  private armed = '';
  private armedTimer?: ReturnType<typeof setTimeout>;
  private busy = '';

  static get observedAttributes() { return ['appearance']; }
  attributeChangedCallback() { this.applyAppearance(); }

  setConfig(config: TeslaConfig) {
    if (!config.prefix) throw new Error('Set the Tesla entity prefix, e.g. my_model_3.');
    this.config = { ...config };
    this.build();
    this.update();
  }
  set hass(value: Hass) { this.data = value; this.update(); }
  get hass() { return this.data as Hass; }
  connectedCallback() { this.build(); this.update(); }
  disconnectedCallback() { if (this.armedTimer) clearTimeout(this.armedTimer); }
  getCardSize() { return 6; }
  getGridOptions() { return { columns: 12, rows: 5, min_columns: 6, min_rows: 4 }; }
  static getStubConfig(hass: Hass) {
    const id = Object.keys(hass.states).find((e) => e.startsWith('sensor.') && e.endsWith('_battery_range')) || 'sensor.tesla_battery_range';
    return { prefix: id.slice('sensor.'.length, -'_battery_range'.length), name: 'Model 3' };
  }

  private eid(domain: string, suffix: string) { return `${domain}.${this.config.prefix}_${suffix}`; }
  /**
   * Live state. While the car sleeps and Home Assistant only knows "unknown", the last
   * real value from history instead. Anything served from history marks the card as stale.
   */
  private e(domain: string, suffix: string): Entity | undefined {
    const id = this.eid(domain, suffix);
    const live = this.data?.states[id];
    if (live && known(live.state)) return live;
    const last = this.lastKnown[id];
    if (!last) return live;
    this.staleSince = Math.min(this.staleSince, last.t);
    return { ...(live ?? { entity_id: id, attributes: {} }), state: last.s } as Entity;
  }
  private lastKnown: Record<string, { s: string; t: number }> = {};
  private staleSince = Infinity;
  private historyAsked = false;

  /** Fetch the most recent real value of the key entities (once), for when the car is asleep. */
  private async loadHistory() {
    if (this.historyAsked || !this.data?.callWS) return;
    this.historyAsked = true;
    const ids = [['sensor', 'battery_level'], ['sensor', 'battery_range'], ['number', 'charge_limit'], ['lock', 'lock'],
      ['sensor', 'charging'], ['switch', 'sentry_mode'], ['device_tracker', 'location']].map(([d, x]) => this.eid(d, x));
    try {
      const res = await this.data.callWS({
        type: 'history/history_during_period', start_time: new Date(Date.now() - 21 * 864e5).toISOString(),
        entity_ids: ids, minimal_response: true, no_attributes: true, significant_changes_only: false,
      }) as Record<string, { s?: string; state?: string; lu?: number; last_updated?: string; lc?: number }[]>;
      for (const id of ids) {
        const rows = res?.[id] ?? [];
        for (let i = rows.length - 1; i >= 0; i--) {
          const st = rows[i].s ?? rows[i].state;
          if (!known(st)) continue;
          const t = rows[i].lu ?? rows[i].lc;
          this.lastKnown[id] = { s: st!, t: t ? t * 1000 : Date.parse(rows[i].last_updated ?? '') || Date.now() };
          break;
        }
      }
      this.update();
    } catch { /* history is a nicety; the card still says the car isn't reporting */ }
  }
  private num(domain: string, suffix: string) {
    const v = Number.parseFloat(this.e(domain, suffix)?.state ?? '');
    return Number.isFinite(v) ? v : undefined;
  }

  private applyAppearance() {
    const card = this.nodes.card;
    if (!card) return;
    const dark = this.getAttribute('appearance') === 'dark';
    card.classList.toggle('dark', dark);
    card.classList.toggle('light', !dark);
  }

  private build() {
    if (this.nodes.card || !this.config.prefix) return;
    const style = el('style');
    style.textContent = css + glass;
    const card = el('article', 'tesla light');
    this.nodes.card = card;

    const head = el('header');
    const titles = el('div', 'titles');
    this.nodes.name = el('h2');
    this.nodes.status = el('p', 'status');
    titles.append(this.nodes.name, this.nodes.status);
    this.nodes.where = el('span', 'chip');
    head.append(titles, this.nodes.where);

    const stage = el('div', 'stage');
    this.nodes.car = el('div', 'car');
    const photo = el('img');
    bindPhoto(photo, photoUrl('car.webp'), this.nodes.carFallback = el('span', 'car-fallback'), { reserve: true });
    this.nodes.carFallback.append(icon('mdi:car-electric-outline'));
    photo.alt = '';
    photo.decoding = 'async';
    const badge = el('span', 'charging-badge');
    badge.append(icon('mdi:lightning-bolt'), el('span', '', 'Charging'));
    this.nodes.car.append(photo, this.nodes.carFallback, badge);
    stage.append(this.nodes.car);

    // Battery: a 270° arc gauge (with the charge-limit tick) beside the range, like an instrument cluster.
    const battery = el('section', 'battery');
    const gauge = el('div', 'gauge');
    gauge.setAttribute('role', 'meter');
    gauge.setAttribute('aria-label', 'Battery');
    gauge.setAttribute('aria-valuemin', '0');
    gauge.setAttribute('aria-valuemax', '100');
    this.nodes.bar = gauge;
    gauge.innerHTML = `<svg viewBox="0 0 120 120" aria-hidden="true">
      <circle class="g-track" cx="60" cy="60" r="50" pathLength="360" />
      <circle class="g-fill" cx="60" cy="60" r="50" pathLength="360" />
      <line class="g-limit" x1="60" y1="4" x2="60" y2="18" />
    </svg>`;
    const centre = el('div', 'g-centre');
    this.nodes.level = el('span', 'level');
    this.nodes.gaugeIcon = el('span', 'g-icon');
    centre.append(this.nodes.level, this.nodes.gaugeIcon);
    gauge.append(centre);
    this.nodes.fill = gauge.querySelector('.g-fill') as unknown as HTMLElement;
    this.nodes.limit = gauge.querySelector('.g-limit') as unknown as HTMLElement;
    const readout = el('div', 'readout');
    this.nodes.range = el('span', 'range');
    this.nodes.charge = el('p', 'charge');
    const facts = el('div', 'facts');
    this.nodes.cabin = el('span', 'fact');
    this.nodes.outside = el('span', 'fact');
    facts.append(this.nodes.cabin, this.nodes.outside);
    readout.append(el('span', 'r-label', 'Range'), this.nodes.range, this.nodes.charge, facts);
    battery.append(gauge, readout);

    const actions = el('div', 'actions');
    this.nodes.actions = actions;

    this.nodes.error = el('p', 'error');
    this.nodes.error.setAttribute('role', 'alert');
    this.nodes.error.hidden = true;

    card.append(head, stage, battery, el('hr', 'divider'), actions, this.nodes.error);
    this.root.replaceChildren(style, card);
    this.applyAppearance();
  }

  private actions(): Action[] {
    const lockState = this.e('lock', 'lock')?.state;
    const locked = lockState === 'locked';
    const lockKnown = known(lockState);
    const climateState = this.e('climate', 'climate')?.state;
    const climateOn = known(climateState) && climateState !== 'off';
    const sentry = this.e('switch', 'sentry_mode')?.state === 'on';
    const portOpen = this.e('cover', 'charge_port_door')?.state === 'open';
    const svc = (domain: string, service: string, entity: string, data: Record<string, unknown> = {}) =>
      () => this.data!.callService(domain, service, { entity_id: entity, ...data });
    return [
      {
        // Toggles name their state; the tap does the opposite.
        id: 'lock', label: !lockKnown ? 'Lock' : locked ? 'Locked' : 'Unlocked', glyph: !lockKnown ? 'mdi:lock-question' : locked ? 'mdi:lock' : 'mdi:lock-open-variant', active: locked,
        run: svc('lock', locked ? 'unlock' : 'lock', this.eid('lock', 'lock')), confirm: locked ? 'Tap again to unlock' : undefined,
      },
      {
        id: 'climate', label: climateOn ? 'Climate on' : 'Climate', glyph: 'mdi:fan', active: climateOn,
        run: svc('climate', climateOn ? 'turn_off' : 'turn_on', this.eid('climate', 'climate')),
      },
      {
        id: 'sentry', label: 'Sentry', glyph: 'mdi:shield-car', active: sentry,
        run: svc('switch', sentry ? 'turn_off' : 'turn_on', this.eid('switch', 'sentry_mode')),
      },
      {
        id: 'port', label: portOpen ? 'Port open' : 'Charge port', glyph: 'mdi:ev-plug-type2', active: portOpen,
        run: svc('cover', portOpen ? 'close_cover' : 'open_cover', this.eid('cover', 'charge_port_door')),
      },
      {
        id: 'frunk', label: 'Frunk', glyph: 'mdi:car-select',
        run: svc('cover', 'open_cover', this.eid('cover', 'frunk')), confirm: 'Tap again to open the frunk',
      },
      // While the car sleeps, the last slot wakes it (so the card can refresh); awake, it flashes the lights.
      this.data?.states[this.eid('binary_sensor', 'status')]?.state === 'on'
        ? { id: 'utility', label: 'Flash', glyph: 'mdi:car-light-high', run: svc('button', 'press', this.eid('button', 'flash_lights')) }
        : { id: 'utility', label: 'Wake', glyph: 'mdi:power-sleep', run: svc('button', 'press', this.eid('button', 'wake')) },
    ];
  }

  private async press(action: Action) {
    if (this.busy) return;
    if (action.confirm && this.armed !== action.id) {
      this.armed = action.id;
      if (this.armedTimer) clearTimeout(this.armedTimer);
      this.armedTimer = setTimeout(() => { this.armed = ''; this.update(); }, CONFIRM_MS);
      this.update();
      return;
    }
    this.armed = '';
    this.busy = action.id;
    this.setError('');
    this.update();
    try {
      await action.run();
    } catch (err) {
      const message = `${action.label} didn't go through: ${(err as Error)?.message || 'the car may be asleep'}`;
      this.setError(message);
      emitError(this, message);
    } finally {
      this.busy = '';
      this.update();
    }
  }

  private setError(message: string) {
    if (!this.nodes.error) return;
    setText(this.nodes.error, message);
    this.nodes.error.hidden = !message;
  }

  private renderActions() {
    const list = this.actions();
    const host = this.nodes.actions;
    for (const action of list) {
      let b = this.actionButtons[action.id];
      if (!b) {
        b = el('button', 'action');
        b.type = 'button';
        const ring = el('span', 'ring');
        ring.append(icon(action.glyph));
        b.append(ring, el('span', 'label'));
        host.append(b);
        this.actionButtons[action.id] = b;
      }
      b.onclick = () => void this.press(action);
      const armed = this.armed === action.id;
      b.classList.toggle('active', !!action.active);
      b.classList.toggle('armed', armed);
      b.querySelector('ha-icon')?.setAttribute('icon', action.glyph);
      const text = armed && action.confirm ? 'Confirm' : action.label;
      setText(b.querySelector('.label')!, text);
      b.setAttribute('aria-label', armed && action.confirm ? action.confirm : action.label);
      b.setAttribute('aria-pressed', String(!!action.active));
      b.disabled = !connected(this.data) || (!!this.busy && this.busy !== action.id);
      b.classList.toggle('busy', this.busy === action.id);
    }
  }

  private update() {
    if (!this.nodes.card || !this.data) return;
    const n = this.nodes;
    if (!known(this.data.states[this.eid('sensor', 'battery_level')]?.state)) void this.loadHistory();
    this.staleSince = Infinity;
    const level = this.num('sensor', 'battery_level');
    const limit = this.num('number', 'charge_limit');
    const rangeEntity = this.e('sensor', 'battery_range');
    const range = this.num('sensor', 'battery_range');
    const unit = rangeEntity?.attributes.unit_of_measurement || 'km';
    const charging = (this.e('sensor', 'charging')?.state ?? '').toLowerCase();
    const isCharging = charging === 'charging' || charging === 'starting';
    const statusState = this.e('binary_sensor', 'status')?.state;
    const awake = statusState === 'on';
    const lockState = this.e('lock', 'lock')?.state;
    const locked = lockState === 'locked';
    const sentry = this.e('switch', 'sentry_mode')?.state === 'on';
    const where = this.e('device_tracker', 'location')?.state;

    setText(n.name, this.config.name || 'Tesla');
    // Asleep cars report "unknown" until they wake: say so rather than guessing.
    const bits = [awake ? 'Awake' : statusState === 'off' || this.staleSince < Infinity ? 'Asleep' : 'Not reporting'];
    bits.push(!known(lockState) ? 'Lock state unknown' : locked ? 'Locked' : 'Unlocked');
    if (sentry) bits.push('Sentry on');
    if (this.staleSince < Infinity) {
      const at = new Date(this.staleSince);
      const sameDay = at.toDateString() === new Date().toDateString();
      bits.push(`as of ${new Intl.DateTimeFormat(this.data.locale?.language || undefined, sameDay ? { hour: '2-digit', minute: '2-digit' } : { weekday: 'short', hour: '2-digit', minute: '2-digit' }).format(at)}`);
    }
    setText(n.status, bits.join(' · '));
    n.card.classList.toggle('stale', this.staleSince < Infinity);
    setText(n.where, where === 'home' ? 'Home' : where === 'not_home' ? 'Away' : where ? where.replace(/_/g, ' ') : '');
    n.where.hidden = !where || where === 'unknown' || where === 'unavailable';

    n.car.classList.toggle('charging', isCharging);
    n.car.classList.toggle('asleep', !awake);

    const pct = Math.max(0, Math.min(100, level ?? 0));
    setText(n.level, level !== undefined ? String(Math.round(level)) : '–');
    setText(n.range, range !== undefined ? `${Math.round(range)} ${unit}` : '–');
    n.fill.style.strokeDasharray = `${(pct / 100) * 270} 360`;
    n.bar.classList.toggle('low', level !== undefined && level <= 20);
    n.bar.classList.toggle('charging', isCharging);
    const gauge = isCharging ? 'mdi:lightning-bolt' : level !== undefined && level <= 20 ? 'mdi:battery-alert-variant-outline' : 'mdi:battery-high';
    setChildren(n.gaugeIcon, gauge, () => [icon(gauge)]);
    (n.limit as unknown as SVGElement).style.display = limit === undefined ? 'none' : '';
    if (limit !== undefined) (n.limit as unknown as SVGElement).style.transform = `rotate(${-135 + (Math.max(0, Math.min(100, limit)) / 100) * 270}deg)`;
    n.bar.setAttribute('aria-valuenow', String(Math.round(level ?? 0)));
    n.bar.setAttribute('aria-valuetext', level !== undefined ? `${Math.round(level)}%${limit !== undefined ? `, limit ${Math.round(limit)}%` : ''}` : 'Unknown');

    setText(n.charge, this.chargeLine(charging, limit));

    const cabin = this.num('sensor', 'inside_temperature');
    const outside = this.num('sensor', 'outside_temperature');
    setText(n.cabin, cabin !== undefined ? `Cabin ${Math.round(cabin)}°` : '');
    setText(n.outside, outside !== undefined ? `Outside ${Math.round(outside)}°` : '');
    n.cabin.hidden = cabin === undefined;
    n.outside.hidden = outside === undefined;

    this.renderActions();
  }

  private chargeLine(charging: string, limit?: number) {
    const limitText = limit !== undefined ? ` · limit ${Math.round(limit)}%` : '';
    if (charging === 'charging' || charging === 'starting') {
      const power = this.num('sensor', 'charger_power');
      const full = this.e('sensor', 'time_to_full_charge')?.state;
      const fullAt = full && !Number.isNaN(Date.parse(full))
        ? new Date(full).toLocaleTimeString(this.data?.locale?.language || undefined, { hour: '2-digit', minute: '2-digit' })
        : '';
      return ['Charging', power ? `${power} kW` : '', fullAt ? `full at ${fullAt}` : ''].filter(Boolean).join(' · ');
    }
    if (charging === 'complete') return `Charged${limitText}`;
    if (charging === 'stopped') return `Plugged in, not charging${limitText}`;
    if (charging === 'disconnected' || charging === 'no_power') return `Not plugged in${limitText}`;
    return limitText ? `Charge limit ${Math.round(limit!)}%` : '';
  }
}
function known(state?: string) { return !!state && state !== 'unknown' && state !== 'unavailable'; }
