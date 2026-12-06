import { el, icon, connected, emitError, setChildren, setText, type Hass, type Entity } from './types';
import {wallboxReading,type ChargerContext} from './car-charger';
import {powerLabel} from './energy-sources';
import css from './tesla.css' with { type: 'text' };
import glass from './glass.css' with { type: 'text' };
import { photo as photoUrl, bindPhoto } from './photos';

/**
 * Car card: a photo of the car, battery with charge limit and range,
 * charging, lock / sentry / climate state and the few actions worth a tap.
 *
 * Tesla (Tesla Fleet and friends): entities are derived from the device prefix (e.g. "my_model_3").
 * Stellantis (Peugeot, Citroën, Opel, DS, Fiat … via stellantis_vehicles): its entity ids are in
 * the user's language, so discovery maps them by translation_key into `entities` instead.
 * The card reads everything through these logical keys, whichever make it is.
 */
export type CarKey =
  | 'level' | 'range' | 'limit' | 'limit_on' | 'charging' | 'plugged' | 'power' | 'full'
  | 'status' | 'moving' | 'engine' | 'lock' | 'doors' | 'sentry' | 'location' | 'climate' | 'precond'
  | 'port' | 'frunk' | 'flash' | 'wake' | 'cabin' | 'outside'
  | 'lock_btn' | 'unlock_btn' | 'precond_start' | 'precond_stop' | 'charge_start' | 'charge_stop' | 'limit_on_btn' | 'limit_off_btn';
export type CarMake = 'tesla' | 'stellantis';

export interface TeslaConfig {
  /** Home Assistant device identity and other discovered household cars. */
  device?: string;
  vehicles?: TeslaConfig[];
  /** Explicit wallbox power sensor; independent of the car integration telemetry. */
  charger?: string;
  /** Household identities and candidate wallboxes, supplied by the dashboard. */
  chargerContext?: ChargerContext;
  type?: string;
  /** Tesla device prefix, e.g. "my_model_3". */
  prefix?: string;
  name?: string;
  make?: CarMake;
  /** Entity ids by key; for Stellantis this is the whole mapping, for Tesla it overrides the prefix. */
  entities?: Partial<Record<CarKey, string>>;
}

/** Tesla Fleet: [domain, suffix after the device prefix]. */
const TESLA: Partial<Record<CarKey, [string, string]>> = {
  level: ['sensor', 'battery_level'], range: ['sensor', 'battery_range'], limit: ['number', 'charge_limit'],
  charging: ['sensor', 'charging'], power: ['sensor', 'charger_power'], full: ['sensor', 'time_to_full_charge'],
  status: ['binary_sensor', 'status'], lock: ['lock', 'lock'], sentry: ['switch', 'sentry_mode'], location: ['device_tracker', 'location'],
  climate: ['climate', 'climate'], port: ['cover', 'charge_port_door'], frunk: ['cover', 'frunk'],
  flash: ['button', 'flash_lights'], wake: ['button', 'wake'], cabin: ['sensor', 'inside_temperature'], outside: ['sensor', 'outside_temperature'],
};

/** stellantis_vehicles: [domain, translation_key] (as of 2026.11.2). `wakeup` is left out: it drains the 12 V battery. */
export const STELLANTIS: Partial<Record<CarKey, [string, string]>> = {
  level: ['sensor', 'battery'], range: ['sensor', 'autonomy'], limit_on: ['binary_sensor', 'battery_charging_limit'],
  charging: ['binary_sensor', 'battery_charging'], plugged: ['binary_sensor', 'battery_plugged'],
  power: ['sensor', 'battery_charging_rate'], full: ['sensor', 'battery_charging_end'],
  moving: ['binary_sensor', 'moving'], engine: ['binary_sensor', 'engine'], doors: ['binary_sensor', 'doors'],
  precond: ['binary_sensor', 'preconditioning'], location: ['device_tracker', 'vehicle'], outside: ['sensor', 'temperature'],
  lock_btn: ['button', 'doors_lock'], unlock_btn: ['button', 'doors_unlock'],
  precond_start: ['button', 'preconditioning_start'], precond_stop: ['button', 'preconditioning_stop'],
  charge_start: ['button', 'charge_start'], charge_stop: ['button', 'charge_stop'],
  limit_on_btn: ['button', 'charge_limit_on'], limit_off_btn: ['button', 'charge_limit_off'],
};
/** The charge limit the integration's limit switch sets. */
const STELLANTIS_LIMIT = 80;

export function carMake(config?: TeslaConfig): CarMake { return config?.make === 'stellantis' ? 'stellantis' : 'tesla'; }
/** Entity ids by key for this car. */
export function carIds(config?: TeslaConfig): Partial<Record<CarKey, string>> {
  if (!config) return {};
  if (carMake(config) === 'stellantis') return { ...config.entities };
  const ids: Partial<Record<CarKey, string>> = {};
  if (config.prefix) for (const [key, [domain, suffix]] of Object.entries(TESLA)) ids[key as CarKey] = `${domain}.${config.prefix}_${suffix}`;
  return { ...ids, ...config.entities };
}
/** Whether there is a car to show. */
export function hasCar(config?: TeslaConfig) { const ids = carIds(config); return !!(ids.level || ids.range); }

export type ChargeState = 'charging' | 'complete' | 'stopped' | 'disconnected' | '';
/** One charging vocabulary for both makes. */
export function chargeState(make: CarMake, state: (key: CarKey) => string | undefined, level?: number, limit?: number): ChargeState {
  if (make === 'tesla') {
    const c = (state('charging') ?? '').toLowerCase();
    return c === 'charging' || c === 'starting' ? 'charging' : c === 'complete' ? 'complete' : c === 'stopped' ? 'stopped'
      : c === 'disconnected' || c === 'no_power' ? 'disconnected' : '';
  }
  if (state('charging') === 'on') return 'charging';
  const plugged = state('plugged');
  if (plugged === 'off') return 'disconnected';
  if (plugged !== 'on') return '';
  return level !== undefined && level >= (limit ?? 100) - 1 ? 'complete' : 'stopped';
}
/** Age of the latest telemetry HA received, not how long a value has stayed unchanged. */
export function carDataAge(hass: Hass, config?: TeslaConfig, now = Date.now()): number | undefined {
  const ids = carIds(config);
  const times = (['charging', 'level', 'power'] as CarKey[]).map(key => {
    const e = hass.states[ids[key] ?? ''];
    if (!e || !known(e.state)) return NaN;
    const reported = Date.parse(e.last_reported ?? '');
    return Number.isFinite(reported) ? reported : Date.parse(e.last_updated ?? '');
  }).filter(at => Number.isFinite(at) && at <= now);
  return times.length ? now - Math.max(...times) : undefined;
}
const STALE_DATA_MS = 60 * 60 * 1000;
function staleData(hass: Hass, config?: TeslaConfig) { return (carDataAge(hass, config) ?? 0) >= STALE_DATA_MS; }
function ageText(age: number) {
  const hours = Math.floor(age / STALE_DATA_MS);
  return hours < 24 ? `${hours}h ago` : `${Math.floor(hours / 24)}d ago`;
}
/** What the overview needs: whether the car is charging and its battery level. */
export function carGlance(hass: Hass, config?: TeslaConfig) {
  const ids = carIds(config), make = carMake(config);
  const state = (key: CarKey) => { const id = ids[key]; return id ? hass.states[id]?.state : undefined; };
  const level = Number.parseFloat(state('level') ?? '');
  const lvl = Number.isFinite(level) ? level : undefined;
  const limit = make === 'stellantis' ? (state('limit_on') === 'on' ? STELLANTIS_LIMIT : undefined) : Number.parseFloat(state('limit') ?? '') || undefined;
  return { charging: (chargeState(make, state, lvl, limit) === 'charging' && !staleData(hass, config)) || !!wallboxReading(hass,config)?.active, level: lvl, name: config?.name || (make === 'tesla' ? 'Tesla' : 'Car') };
}

/** `watch`: an entity the car updates when the command lands; until it changes the button says it is sending. */
type Action = { id: string; label: string; glyph: string; run: () => Promise<unknown>; active?: boolean; confirm?: string; watch?: string };

const CONFIRM_MS = 4000;
/** How long a sent command waits for the car to confirm before the card says it hasn't heard back. */
const PENDING_MS = 90000;

export class FlatwhiteTeslaCard extends HTMLElement {
  private root = this.attachShadow({ mode: 'open' });
  private config: TeslaConfig = { prefix: '' };
  private data?: Hass;
  private nodes: Record<string, HTMLElement> = {};
  private actionButtons: Record<string, HTMLButtonElement> = {};
  private armed = '';
  private armedTimer?: ReturnType<typeof setTimeout>;
  private ageTimer?: ReturnType<typeof setInterval>;
  private busy = '';
  /** A command the car hasn't confirmed yet: which action, the watched entity and its state when sent. */
  private pending?: { id: string; entity: string; state?: string; timer: ReturnType<typeof setTimeout> };

  static get observedAttributes() { return ['appearance']; }
  attributeChangedCallback() { this.applyAppearance(); }

  setConfig(config: TeslaConfig) {
    if (!hasCar(config)) throw new Error('Set the Tesla entity prefix, e.g. my_model_3 (or the car\'s entities).');
    this.config = { ...config };
    const fleet = !!config.vehicles?.length && config.vehicles.length > 1;
    if (!fleet && this.fleet) { this.root.replaceChildren();this.fleet=undefined;this.vehicleCards.clear();this.vehicleTabs.clear();this.nodes={};this.actionButtons={}; }
    this.build();
    this.update();
  }
  set hass(value: Hass) { this.data = value; this.update(); }
  get hass() { return this.data as Hass; }
  connectedCallback() { this.build(); this.update(); if (!this.ageTimer) this.ageTimer = setInterval(() => this.update(), 60000); }
  disconnectedCallback() { if (this.ageTimer) clearInterval(this.ageTimer); this.ageTimer = undefined; if (this.armedTimer) clearTimeout(this.armedTimer); if (this.pending) clearTimeout(this.pending.timer); this.pending = undefined; }
  getCardSize() { return 6; }
  getGridOptions() { return { columns: 12, rows: 5, min_columns: 6, min_rows: 4 }; }
  static getStubConfig(hass: Hass) {
    const id = Object.keys(hass.states).find((e) => e.startsWith('sensor.') && e.endsWith('_battery_range')) || 'sensor.tesla_battery_range';
    return { prefix: id.slice('sensor.'.length, -'_battery_range'.length), name: 'Model 3' };
  }

  private vehicleCards = new Map<string, FlatwhiteTeslaCard>();
  private vehicleTabs = new Map<string, HTMLButtonElement>();
  private selectedVehicle = '';
  private fleet?: HTMLElement;
  private requestedVehicle = '';
  private vehicleSequence = 0;
  get activeConfig(): TeslaConfig { return this.vehicleCards.get(this.selectedVehicle)?.activeConfig || this.config; }
  private vehicleKey(config: TeslaConfig) { return config.device || config.prefix || config.entities?.level || config.entities?.range || ''; }
  private buildVehicles() {
    const options = this.config.vehicles!.filter(v => hasCar(v));
    const requested = this.vehicleKey(this.config);
    if (!this.fleet) {
      this.root.replaceChildren(); this.nodes = {}; this.actionButtons = {};
      const style = el('style'); style.textContent = css;
      this.fleet = el('div', 'fleet');
      const tabs = el('div', 'car-tabs'); tabs.setAttribute('role', 'tablist'); tabs.setAttribute('aria-label', 'Cars');
      const panels = el('div', 'car-panels'); this.fleet.append(tabs, panels); this.root.append(style, this.fleet);
      let start: { x:number; y:number } | undefined;
      // Swipe only the photo/stats area; never turn a control gesture into a car change.
      this.fleet.addEventListener('touchstart', e => {
        start = undefined;
        if(e.touches.length!==1||e.composedPath().some(n=>n instanceof HTMLElement&&n.matches('button,input,select,a')))return;
        start={x:e.touches[0].clientX,y:e.touches[0].clientY};
      }, {passive:true});
      this.fleet.addEventListener('touchmove', e=>{if(e.touches.length!==1)start=undefined}, {passive:true});
      this.fleet.addEventListener('touchcancel', ()=>{start=undefined}, {passive:true});
      this.fleet.addEventListener('touchend', e=>{
        const before=start;start=undefined;if(!before||e.touches.length||!e.changedTouches.length)return;
        const dx=e.changedTouches[0].clientX-before.x,dy=e.changedTouches[0].clientY-before.y;
        if(Math.abs(dx)>=60&&Math.abs(dx)>Math.abs(dy)*1.5)this.stepVehicle(dx<0?1:-1);
      }, {passive:true});
    }
    const tabs=this.fleet.querySelector('.car-tabs')!,panels=this.fleet.querySelector('.car-panels')!;
    const keys=new Set(options.map(v=>this.vehicleKey(v)));
    for(const [key,child] of this.vehicleCards)if(!keys.has(key)){child.remove();this.vehicleCards.delete(key);this.vehicleTabs.get(key)?.remove();this.vehicleTabs.delete(key);}
    options.forEach((v,i)=>{
      const key=this.vehicleKey(v);let child=this.vehicleCards.get(key),tab=this.vehicleTabs.get(key);
      if(!child){child=new FlatwhiteTeslaCard();child.setAttribute('role','tabpanel');child.style.setProperty('--car-selector-space','56px');child.id=`car-panel-${this.vehicleSequence++}`;this.vehicleCards.set(key,child);panels.append(child);}
      child.setConfig({...v,vehicles:undefined,chargerContext:this.config.chargerContext});if(this.data)child.hass=this.data;
      if(child.getAttribute('appearance')!==(this.getAttribute('appearance')||'light'))child.setAttribute('appearance',this.getAttribute('appearance')||'light');
      if(!tab){tab=el('button','car-tab');tab.type='button';tab.setAttribute('role','tab');tab.id=`car-tab-${child.id}`;tab.addEventListener('click',()=>this.selectVehicle(key));tab.addEventListener('keydown',e=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;e.preventDefault();const all=[...this.vehicleCards.keys()];const next=e.key==='Home'?all[0]:e.key==='End'?all.at(-1)!:all[(all.indexOf(key)+(e.key==='ArrowRight'?1:-1)+all.length)%all.length];this.selectVehicle(next);this.vehicleTabs.get(next)?.focus({preventScroll:true});});this.vehicleTabs.set(key,tab);tabs.append(tab);}
      setText(tab,v.name||v.prefix||`Car ${i+1}`);tab.title=tab.textContent||'';tab.setAttribute('aria-controls',child.id);child.setAttribute('aria-labelledby',tab.id);
    });
    if(this.requestedVehicle!==requested||!keys.has(this.selectedVehicle))this.selectedVehicle=keys.has(requested)?requested:[...keys][0]||'';
    this.requestedVehicle=requested;this.showVehicle();
  }
  private stepVehicle(direction:number){const keys=[...this.vehicleCards.keys()];const at=keys.indexOf(this.selectedVehicle);const next=at+direction;if(next>=0&&next<keys.length)this.selectVehicle(keys[next]);}
  private selectVehicle(key:string){if(key===this.selectedVehicle||!this.vehicleCards.has(key))return;this.selectedVehicle=key;this.showVehicle();this.dispatchEvent(new CustomEvent('flatwhite-car-selected',{detail:{device:this.activeConfig.device,key},bubbles:true,composed:true}));}
  private showVehicle(){for(const [key,child] of this.vehicleCards){const on=key===this.selectedVehicle;child.hidden=!on;const tab=this.vehicleTabs.get(key)!;tab.setAttribute('aria-selected',String(on));tab.tabIndex=on?0:-1;}const tab=this.vehicleTabs.get(this.selectedVehicle),tabs=tab?.parentElement;if(tab&&tabs){if(tab.offsetLeft<tabs.scrollLeft)tabs.scrollLeft=tab.offsetLeft;else if(tab.offsetLeft+tab.offsetWidth>tabs.scrollLeft+tabs.clientWidth)tabs.scrollLeft=tab.offsetLeft+tab.offsetWidth-tabs.clientWidth;}}

  private ids: Partial<Record<CarKey, string>> = {};
  private get make() { return carMake(this.config); }
  private eid(key: CarKey) { return this.ids[key] ?? ''; }
  /**
   * Live state. While the car sleeps and Home Assistant only knows "unknown", the last
   * real value from history instead. Anything served from history marks the card as stale.
   */
  private e(key: CarKey): Entity | undefined {
    const id = this.ids[key];
    if (!id) return undefined;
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
    const ids = (['level', 'range', 'limit', 'limit_on', 'lock', 'doors', 'charging', 'plugged', 'sentry', 'location'] as CarKey[])
      .map((key) => this.ids[key]).filter((id): id is string => !!id);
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
  private num(key: CarKey) {
    const v = Number.parseFloat(this.e(key)?.state ?? '');
    return Number.isFinite(v) ? v : undefined;
  }

  private applyAppearance() {
    for(const child of this.vehicleCards.values())if(child.getAttribute('appearance')!==(this.getAttribute('appearance')||'light'))child.setAttribute('appearance',this.getAttribute('appearance')||'light');
    const card = this.nodes.card;
    if (!card) return;
    const dark = this.getAttribute('appearance') === 'dark';
    card.classList.toggle('dark', dark);
    card.classList.toggle('light', !dark);
  }

  private build() {
    if(this.config.vehicles&&this.config.vehicles.length>1){this.buildVehicles();return;}
    this.ids = carIds(this.config);
    if (this.nodes.card || !hasCar(this.config)) return;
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
    bindPhoto(photo, photoUrl('car.webp'), this.nodes.carFallback = el('span', 'car-fallback'));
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
    this.nodes.wallbox = el('p', 'wallbox');this.nodes.wallbox.hidden=true;
    const facts = el('div', 'facts');
    this.nodes.cabin = el('span', 'fact');
    this.nodes.outside = el('span', 'fact');
    facts.append(this.nodes.cabin, this.nodes.outside);
    readout.append(el('span', 'r-label', 'Range'), this.nodes.range, this.nodes.charge, this.nodes.wallbox, facts);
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
    const svc = (domain: string, service: string, entity: string, data: Record<string, unknown> = {}) =>
      () => this.data!.callService(domain, service, { entity_id: entity, ...data });
    const press = (key: CarKey) => svc('button', 'press', this.eid(key));
    if (this.make === 'stellantis') {
      // Every action is a button; the car answers in its own time.
      const doors = this.e('doors')?.state;
      const locked = doors === 'off';
      const precond = this.e('precond')?.state === 'on';
      const charging = this.e('charging')?.state === 'on' || !!wallboxReading(this.data!,this.config)?.active;
      const limitOn = this.e('limit_on')?.state === 'on';
      const list: (Action & { needs: CarKey })[] = [
        {
          id: 'lock', needs: locked ? 'unlock_btn' : 'lock_btn', label: !known(doors) ? 'Lock' : locked ? 'Locked' : 'Unlocked',
          glyph: !known(doors) ? 'mdi:lock-question' : locked ? 'mdi:lock' : 'mdi:lock-open-variant', active: locked,
          run: press(locked ? 'unlock_btn' : 'lock_btn'), confirm: locked ? 'Tap again to unlock' : undefined, watch: this.eid('doors'),
        },
        { id: 'climate', needs: precond ? 'precond_stop' : 'precond_start', label: precond ? 'Climate on' : 'Climate', glyph: 'mdi:fan', active: precond, run: press(precond ? 'precond_stop' : 'precond_start'), watch: this.eid('precond') },
        { id: 'charge', needs: charging ? 'charge_stop' : 'charge_start', label: charging ? 'Charging' : 'Charge', glyph: 'mdi:ev-station', active: charging, run: press(charging ? 'charge_stop' : 'charge_start'), confirm: charging ? 'Tap again to stop charging' : undefined, watch: this.eid('charging') },
        { id: 'limit', needs: limitOn ? 'limit_off_btn' : 'limit_on_btn', label: `Limit ${STELLANTIS_LIMIT}%`, glyph: 'mdi:battery-charging-80', active: limitOn, run: press(limitOn ? 'limit_off_btn' : 'limit_on_btn'), watch: this.eid('limit_on') },
      ];
      return list.filter((a) => this.ids[a.needs]);
    }
    const lockState = this.e('lock')?.state;
    const locked = lockState === 'locked';
    const lockKnown = known(lockState);
    const climateState = this.e('climate')?.state;
    const climateOn = known(climateState) && climateState !== 'off';
    const sentry = this.e('sentry')?.state === 'on';
    const portOpen = this.e('port')?.state === 'open';
    return [
      {
        // Toggles name their state; the tap does the opposite.
        id: 'lock', label: !lockKnown ? 'Lock' : locked ? 'Locked' : 'Unlocked', glyph: !lockKnown ? 'mdi:lock-question' : locked ? 'mdi:lock' : 'mdi:lock-open-variant', active: locked,
        run: svc('lock', locked ? 'unlock' : 'lock', this.eid('lock')), confirm: locked ? 'Tap again to unlock' : undefined,
      },
      {
        id: 'climate', label: climateOn ? 'Climate on' : 'Climate', glyph: 'mdi:fan', active: climateOn,
        run: svc('climate', climateOn ? 'turn_off' : 'turn_on', this.eid('climate')),
      },
      {
        id: 'sentry', label: 'Sentry', glyph: 'mdi:shield-car', active: sentry,
        run: svc('switch', sentry ? 'turn_off' : 'turn_on', this.eid('sentry')),
      },
      {
        id: 'port', label: portOpen ? 'Port open' : 'Charge port', glyph: 'mdi:ev-plug-type2', active: portOpen,
        run: svc('cover', portOpen ? 'close_cover' : 'open_cover', this.eid('port')),
      },
      {
        id: 'frunk', label: 'Frunk', glyph: 'mdi:car-select',
        run: svc('cover', 'open_cover', this.eid('frunk')), confirm: 'Tap again to open the frunk',
      },
      // While the car sleeps, the last slot wakes it (so the card can refresh); awake, it flashes the lights.
      this.data?.states[this.eid('status')]?.state === 'on'
        ? { id: 'utility', label: 'Flash', glyph: 'mdi:car-light-high', run: press('flash') }
        : { id: 'utility', label: 'Wake', glyph: 'mdi:power-sleep', run: press('wake') },
    ];
  }

  private async press(action: Action) {
    if (this.busy || this.pending) return;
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
    const watched = action.watch ? this.data?.states[action.watch]?.state : undefined;
    try {
      await action.run();
      // The car confirms in its own time (seconds to a minute): keep saying so until the watched state changes.
      if (action.watch) {
        const entity = action.watch;
        this.pending = {
          id: action.id, entity, state: watched,
          timer: setTimeout(() => {
            this.pending = undefined;
            this.setError(`No answer from the car yet. ${action.label} may still go through.`);
            this.update();
          }, PENDING_MS),
        };
      }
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
    // The car confirmed the pending command once its watched state moved.
    if (this.pending && this.data?.states[this.pending.entity]?.state !== this.pending.state) { clearTimeout(this.pending.timer); this.pending = undefined; }
    const list = this.actions();
    const host = this.nodes.actions;
    host.dataset.count = String(list.length);
    // Actions can come and go (a car without an unlock button, once locked): drop the buttons no longer offered.
    for (const [id, b] of Object.entries(this.actionButtons)) if (!list.some((a) => a.id === id)) { b.remove(); delete this.actionButtons[id]; }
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
      const sending = this.pending?.id === action.id;
      const text = sending ? 'Sending…' : armed && action.confirm ? 'Confirm' : action.label;
      setText(b.querySelector('.label')!, text);
      b.setAttribute('aria-label', sending ? `${action.label}: waiting for the car` : armed && action.confirm ? action.confirm : action.label);
      b.setAttribute('aria-pressed', String(!!action.active));
      b.disabled = !connected(this.data) || (!!this.busy && this.busy !== action.id) || (!!this.pending && !sending);
      b.classList.toggle('busy', this.busy === action.id || sending);
    }
  }

  private update() {
    if(this.fleet){for(const child of this.vehicleCards.values()){if(child.getAttribute('appearance')!==(this.getAttribute('appearance')||'light'))child.setAttribute('appearance',this.getAttribute('appearance')||'light');if(this.data)child.hass=this.data;}return;}
    if (!this.nodes.card || !this.data) return;
    const n = this.nodes;
    const stellantis = this.make === 'stellantis';
    if (!known(this.data.states[this.eid('level')]?.state)) void this.loadHistory();
    this.staleSince = Infinity;
    const level = this.num('level');
    const limit = stellantis ? (this.e('limit_on')?.state === 'on' ? STELLANTIS_LIMIT : undefined) : this.num('limit');
    const rangeEntity = this.e('range');
    const range = this.num('range');
    const unit = rangeEntity?.attributes.unit_of_measurement || 'km';
    const charge = chargeState(this.make, (key) => this.e(key)?.state, level, limit);
    const dataAge = carDataAge(this.data, this.config);
    const stale = (dataAge ?? 0) >= STALE_DATA_MS;
    const wallbox=wallboxReading(this.data,this.config);
    const isCharging = charge === 'charging' && !stale || !!wallbox?.active;
    const statusState = this.e('status')?.state;
    const awake = stellantis ? true : statusState === 'on';
    const lockState = stellantis ? this.e('doors')?.state : this.e('lock')?.state;
    const locked = stellantis ? lockState === 'off' : lockState === 'locked';
    const sentry = this.e('sentry')?.state === 'on';
    const tracker = this.e('location');
    const where = tracker?.state;

    setText(n.name, this.config.name || (stellantis ? 'Car' : 'Tesla'));
    // Asleep cars report "unknown" until they wake: say so rather than guessing.
    const bits = stellantis
      ? [this.e('moving')?.state === 'on' ? 'Driving' : this.e('engine')?.state === 'on' ? 'Engine on' : known(this.e('moving')?.state) ? 'Parked' : 'Not reporting']
      : [awake ? 'Awake' : statusState === 'off' || this.staleSince < Infinity ? 'Asleep' : 'Not reporting'];
    bits.push(!known(lockState) ? 'Lock state unknown' : locked ? 'Locked' : 'Unlocked');
    if (sentry) bits.push('Sentry on');
    if (this.staleSince < Infinity) {
      const at = new Date(this.staleSince);
      const sameDay = at.toDateString() === new Date().toDateString();
      bits.push(`as of ${new Intl.DateTimeFormat(this.data.locale?.language || undefined, sameDay ? { hour: '2-digit', minute: '2-digit' } : { weekday: 'short', hour: '2-digit', minute: '2-digit' }).format(at)}`);
    }
    if (stale) bits.push(`Last update ${ageText(dataAge!)}`);
    setText(n.status, bits.join(' · '));
    n.card.classList.toggle('stale', this.staleSince < Infinity || stale);
    setText(n.where, where === 'home' ? 'Home' : where === 'not_home' ? 'Away' : where ? where.replace(/_/g, ' ') : '');
    n.where.hidden = !where || where === 'unknown' || where === 'unavailable';

    // Stellantis serves a picture of the actual car on its tracker; Tesla uses the bundled photo.
    // That picture is a photo with its own background, so it gets a rounded frame instead of the cut-out's shadow.
    // Without one, a Stellantis car shows the drawn car: car.webp is the household's own (often a different) car.
    const picture = stellantis ? tracker?.attributes.entity_picture : undefined;
    const ownPicture = typeof picture === 'string' && !!picture;
    n.car.classList.toggle('photo', ownPicture);
    const img = n.car.querySelector('img');
    if (img && (ownPicture || !stellantis)) bindPhoto(img, ownPicture ? picture : photoUrl('car.webp'), n.carFallback);
    else if (img) { img.dataset.photo = ''; img.hidden = true; img.removeAttribute('src'); img.style.removeProperty('aspect-ratio'); n.carFallback.hidden = false; }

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

    setText(n.charge, stale && charge === 'charging' ? 'Last reported charging' : this.chargeLine(charge, limit));
    if(n.wallbox.hidden!==!wallbox)n.wallbox.hidden=!wallbox;
    setText(n.wallbox,wallbox?`${wallbox.active?'Charging':'Wallbox'} · ${powerLabel(wallbox.power,this.data.locale?.language)}${wallbox.active?' (wallbox)':''}`:'');

    const cabin = this.num('cabin');
    const outside = this.num('outside');
    setText(n.cabin, cabin !== undefined ? `Cabin ${Math.round(cabin)}°` : '');
    setText(n.outside, outside !== undefined ? `Outside ${Math.round(outside)}°` : '');
    n.cabin.hidden = cabin === undefined;
    n.outside.hidden = outside === undefined;

    this.renderActions();
  }

  private chargeLine(charge: ChargeState, limit?: number) {
    const limitText = limit !== undefined ? ` · limit ${Math.round(limit)}%` : '';
    if (charge === 'charging') {
      // Tesla reports kW; Stellantis a rate in its own unit (often km/h of range added).
      const rate = this.e('power');
      const value = Number.parseFloat(rate?.state ?? '');
      const lang = this.data?.locale?.language || undefined;
      const power = Number.isFinite(value) && value > 0 ? `${new Intl.NumberFormat(lang, { maximumFractionDigits: value < 10 ? 1 : 0 }).format(value)} ${rate?.attributes.unit_of_measurement || 'kW'}` : '';
      const full = this.e('full')?.state;
      const fullAt = full && !Number.isNaN(Date.parse(full)) ? (Date.parse(full) > Date.now() ? fullTime(new Date(full), lang) : '')
        : full && /^\d{1,2}:\d{2}/.test(full) ? full.slice(0, 5) : '';
      return ['Charging', power, fullAt ? `full at ${fullAt}` : ''].filter(Boolean).join(' · ');
    }
    if (charge === 'complete') return `Charged${limitText}`;
    if (charge === 'stopped') return `Plugged in, not charging${limitText}`;
    if (charge === 'disconnected') return `Not plugged in${limitText}`;
    return limitText ? `Charge limit ${Math.round(limit!)}%` : '';
  }
}
/** "15:06" today, "Sun 15:06" on another day. */
export function fullTime(at: Date, lang?: string, now = new Date()) {
  const sameDay = at.toDateString() === now.toDateString();
  return new Intl.DateTimeFormat(lang, sameDay ? { hour: '2-digit', minute: '2-digit' } : { weekday: 'short', hour: '2-digit', minute: '2-digit' }).format(at);
}
function known(state?: string) { return !!state && state !== 'unknown' && state !== 'unavailable'; }
