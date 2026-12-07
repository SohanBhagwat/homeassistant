import {el,button,moreInfo,connected,setText,type Hass,type Entity} from './types';

/** An air conditioner or heat pump (`climate.*`) and the room it is in. */
export interface Climate {entity:string;name:string;room:string;icon?:string;}
/** The modes a tile offers, when the device supports them. `auto` also matches Home Assistant's `heat_cool`. */
const MODES:[string,string,string][]=[['heat','Heat','mdi:fire'],['cool','Cool','mdi:snowflake'],['auto','Auto','mdi:thermostat-auto']];
const valid=(s?:string)=>!!s&&s!=='unknown'&&s!=='unavailable';
const num=(v:unknown)=>v!==null&&v!==undefined&&v!==''&&Number.isFinite(Number(v))?Number(v):undefined;

/** Home Assistant's mode for a tile mode: `auto` is `auto` when offered, else `heat_cool`. */
export function hvacMode(e:Entity|undefined,mode:string):string|undefined{const modes:string[]=Array.isArray(e?.attributes.hvac_modes)?e!.attributes.hvac_modes:[];if(mode==='auto')return modes.includes('auto')?'auto':modes.includes('heat_cool')?'heat_cool':undefined;return modes.includes(mode)?mode:undefined;}
/** The tile mode a state shows as selected. */
export function tileMode(state?:string){return state==='heat_cool'?'auto':state;}
/** One decimal at most, in the device's unit: 21.5°, 22°. */
export function degrees(v:number|undefined){return v===undefined?'—':`${Math.round(v*10)/10}°`;}
/** The next target: one step up or down, kept inside the device's range. */
export function stepTarget(e:Entity|undefined,current:number,dir:1|-1){const configuredStep=num(e?.attributes.target_temp_step);const step=configuredStep&&configuredStep>0?configuredStep:0.5;const min=num(e?.attributes.min_temp)??7,max=num(e?.attributes.max_temp)??35;return Math.min(max,Math.max(min,Math.round((current+dir*step)/step)*step));}
/** What it is doing, in words: "Heating to 22°", "Cooling", "Off". */
export function climateStatus(e:Entity|undefined){if(!valid(e?.state))return 'Unavailable';if(e!.state==='off')return 'Off';const action=e!.attributes.hvac_action as string|undefined;const target=num(e!.attributes.temperature);const verb=action==='heating'?'Heating':action==='cooling'?'Cooling':action==='idle'?'Idle':action==='drying'?'Drying':action==='fan'?'Fan':({heat:'Heat',cool:'Cool',auto:'Auto',heat_cool:'Auto',dry:'Dry',fan_only:'Fan'} as Record<string,string>)[e!.state]||e!.state;return target!==undefined&&action!=='idle'?`${verb} to ${degrees(target)}`:verb;}

type TargetField = 'temperature' | 'target_temp_low' | 'target_temp_high';
type Target = {temperature: number} | {target_temp_low: number; target_temp_high: number};
type TargetEdit = {mode: string; value: Target; until: number; timer?: ReturnType<typeof setTimeout>};

function reportedTarget(entity: Entity | undefined): Target | undefined {
  const temperature = num(entity?.attributes.temperature);
  const low = num(entity?.attributes.target_temp_low);
  const high = num(entity?.attributes.target_temp_high);
  if (low !== undefined && high !== undefined && (entity?.state === 'heat_cool' || temperature === undefined)) {
    return {target_temp_low: low, target_temp_high: high};
  }
  if (temperature !== undefined) return {temperature};
}

function sameTarget(a: Target | undefined, b: Target) {
  if (!a) return false;
  return 'temperature' in b
    ? 'temperature' in a && a.temperature === b.temperature
    : 'target_temp_low' in a && a.target_temp_low === b.target_temp_low && a.target_temp_high === b.target_temp_high;
}

/** Target edits belong to the dashboard so overview and room tiles share the debounce. */
export class ClimateControls {
  private edits = new Map<string, TargetEdit>();
  private lastMode = new Map<string, string>();

  constructor(private hass: () => Hass | undefined, private refresh: () => void, private error: (message: string) => void) {}

  target(id: string) {
    const entity = this.hass()?.states[id];
    const actual = reportedTarget(entity);
    const edit = this.edits.get(id);
    if (edit && edit.mode === entity?.state && Date.now() < edit.until) {
      if (edit.timer !== undefined || !sameTarget(actual, edit.value)) return edit.value;
      this.edits.delete(id);
    }
    return actual;
  }

  nudge(id: string, field: TargetField, direction: 1 | -1) {
    const entity = this.hass()?.states[id];
    if (!entity || !connected(this.hass()) || !valid(entity.state) || entity.state === 'off') return;
    const target = this.target(id);
    let next: Target;
    if (target && 'temperature' in target && field === 'temperature') {
      next = {temperature: stepTarget(entity, target.temperature, direction)};
    } else if (target && 'target_temp_low' in target && field !== 'temperature') {
      const adjusted = stepTarget(entity, target[field], direction);
      next = field === 'target_temp_low'
        ? {...target, target_temp_low: Math.min(adjusted, target.target_temp_high)}
        : {...target, target_temp_high: Math.max(adjusted, target.target_temp_low)};
    } else return;
    if (sameTarget(target, next)) return;

    this.cancel(id);
    const edit: TargetEdit = {mode: entity.state, value: next, until: Date.now() + 5000};
    this.edits.set(id, edit);
    edit.timer = setTimeout(() => {
      edit.timer = undefined;
      edit.until = Date.now() + 5000;
      if (this.hass()?.states[id]?.state !== edit.mode) {
        this.edits.delete(id);
        return;
      }
      void this.call(id, 'set_temperature', edit.value, edit);
    }, 700);
    this.refresh();
  }

  powerAction(entity: Entity | undefined) {
    if (!entity || !valid(entity.state)) return;
    const modes: string[] = entity.attributes.hvac_modes || [];
    const features = num(entity.attributes.supported_features);
    if (entity.state === 'off') {
      if (features === undefined || features & 256) return {service: 'turn_on'};
      const previous = this.lastMode.get(entity.entity_id);
      const mode = previous && modes.includes(previous) ? previous : modes.find(mode => mode !== 'off');
      if (mode) return {service: 'set_hvac_mode', data: {hvac_mode: mode}};
    } else {
      this.lastMode.set(entity.entity_id, entity.state);
      if (features === undefined || features & 128) return {service: 'turn_off'};
      if (modes.includes('off')) return {service: 'set_hvac_mode', data: {hvac_mode: 'off'}};
    }
  }

  power(id: string) {
    const action = this.powerAction(this.hass()?.states[id]);
    if (action) {
      this.cancel(id);
      void this.call(id, action.service, action.data);
    }
  }

  mode(id: string, mode: string) {
    const actualMode = hvacMode(this.hass()?.states[id], mode);
    if (actualMode) {
      this.cancel(id);
      void this.call(id, 'set_hvac_mode', {hvac_mode: actualMode});
    }
  }

  private cancel(id: string) {
    clearTimeout(this.edits.get(id)?.timer);
    this.edits.delete(id);
  }

  private async call(id: string, service: string, data = {}, edit?: TargetEdit) {
    const hass = this.hass();
    if (!hass || !connected(hass)) {
      if (edit && this.edits.get(id) === edit) this.cancel(id);
      return;
    }
    try {
      await hass.callService('climate', service, {entity_id: id, ...data});
    } catch {
      if (edit && this.edits.get(id) === edit) this.cancel(id);
      this.error('The climate device did not respond. Please try again.');
    }
    this.refresh();
  }
}

interface Stepper {
  field: TargetField;
  element: HTMLElement;
  value: HTMLElement;
  down: HTMLButtonElement;
  up: HTMLButtonElement;
}

interface Tile {
  config: Climate;
  element: HTMLElement;
  toggle: HTMLButtonElement;
  state: HTMLElement;
  now: HTMLElement;
  modes: {mode: string; button: HTMLButtonElement}[];
  targets: Stepper[];
}

export class ClimateSection {
  readonly element = el('section', 'climate-section');
  private tiles: Tile[] = [];

  constructor(list: Climate[], private controls: ClimateControls, opts: {
    title: string; roomName: (id: string) => string | undefined; hidden: Set<string>;
  }) {
    const heading = el('div', 'section-heading');
    heading.append(el('h2', '', opts.title));
    const grid = el('div', 'lights-grid climate-grid');
    this.element.append(heading, grid);

    for (const config of list) {
      const {entity, name} = config;
      const card = el('article', 'light-tile climate-tile');
      card.dataset.entity = entity;
      card.dataset.name = name;
      card.classList.toggle('left-out', opts.hidden.has(entity));
      const top = el('div', 'tile-top');
      const toggle = button(`Turn ${name} on`, config.icon || 'mdi:air-conditioner', () => controls.power(entity), 'power-toggle');
      const state = el('div', 'device-state');
      top.append(toggle, state);
      const label = el('button', 'device-name', name);
      label.addEventListener('click', () => moreInfo(this.element, entity));
      const room = opts.roomName(config.room);
      const now = el('div', 'climate-now');
      const modes = el('div', 'climate-modes');
      modes.setAttribute('role', 'group');
      modes.setAttribute('aria-label', `${name} mode`);
      const modeButtons = MODES.map(([mode, name, glyph]) => {
        const control = button(name, glyph, () => controls.mode(entity, mode), 'climate-mode');
        modes.append(control);
        return {mode, button: control};
      });

      const targets = [
        this.stepper(config, 'temperature', 'temperature'),
        this.stepper(config, 'target_temp_low', 'heating target', 'Heat to'),
        this.stepper(config, 'target_temp_high', 'cooling target', 'Cool to'),
      ];
      card.append(top, label);
      if (room) card.append(el('div', 'climate-room', room));
      card.append(now, modes, ...targets.map(target => target.element));
      grid.append(card);
      this.tiles.push({config, element: card, toggle, state, now, modes: modeButtons, targets});
    }
  }

  private stepper(config: Climate, field: TargetField, description: string, label?: string): Stepper {
    const element = el('div', 'climate-target');
    const down = button(`Lower ${config.name} ${description}`, 'mdi:minus', () => this.controls.nudge(config.entity, field, -1), 'climate-step');
    const up = button(`Raise ${config.name} ${description}`, 'mdi:plus', () => this.controls.nudge(config.entity, field, 1), 'climate-step');
    const readout = el('div', 'climate-target-readout');
    if (label) readout.append(el('span', 'climate-target-label', label));
    const value = el('span', 'climate-target-value');
    value.setAttribute('aria-live', 'polite');
    readout.append(value);
    element.append(down, readout, up);
    return {field, element, value, down, up};
  }

  set data(hass: Hass) {
    for (const tile of this.tiles) {
      const entity = hass.states[tile.config.entity];
      const online = connected(hass) && valid(entity?.state);
      const on = online && entity?.state !== 'off';
      const mode = tileMode(entity?.state);
      tile.element.classList.toggle('on', on);
      for (const name of ['heat', 'cool', 'auto']) {
        tile.element.classList.toggle(`mode-${name}`, on && mode === name);
      }
      setText(tile.state, climateStatus(entity));
      const current = num(entity?.attributes.current_temperature);
      setText(tile.now, current === undefined ? '' : `${degrees(current)} now`);
      tile.now.hidden = current === undefined;
      tile.toggle.disabled = !online || !this.controls.powerAction(entity);
      tile.toggle.setAttribute('aria-pressed', String(on));
      tile.toggle.setAttribute('aria-label', `Turn ${tile.config.name} ${on ? 'off' : 'on'}`);
      tile.toggle.title = tile.toggle.getAttribute('aria-label')!;
      for (const item of tile.modes) {
        item.button.hidden = !hvacMode(entity, item.mode);
        const selected = on && mode === item.mode;
        item.button.classList.toggle('selected', selected);
        item.button.setAttribute('aria-pressed', String(selected));
        item.button.disabled = !online;
      }
      tile.modes[0].button.parentElement!.hidden = tile.modes.every(item => item.button.hidden);
      const target = this.controls.target(tile.config.entity);
      for (const stepper of tile.targets) {
        const value = (target as Partial<Record<TargetField, number>> | undefined)?.[stepper.field];
        setText(stepper.value, degrees(value));
        stepper.element.hidden = value === undefined;
        stepper.down.disabled = stepper.up.disabled = !on || value === undefined;
      }
    }
  }
}

/** The room's temperature: its thermometer when it has one, else what an air conditioner there measures. */
export function roomTemperature(hass:Hass|undefined,room:string,sensors:Record<string,string>|undefined,climates:Climate[]|undefined){
  const s=sensors?.[room];const v=s?num(hass?.states[s]?.state):undefined;if(v!==undefined)return v;
  for(const c of climates||[])if(c.room===room){const t=num(hass?.states[c.entity]?.attributes.current_temperature);if(t!==undefined)return t;}
  return undefined;
}
