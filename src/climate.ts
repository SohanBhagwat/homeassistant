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
export function stepTarget(e:Entity|undefined,current:number,dir:1|-1){const step=num(e?.attributes.target_temp_step)??0.5;const min=num(e?.attributes.min_temp)??7,max=num(e?.attributes.max_temp)??35;return Math.min(max,Math.max(min,Math.round((current+dir*step)/step)*step));}
/** What it is doing, in words: "Heating to 22°", "Cooling", "Off". */
export function climateStatus(e:Entity|undefined){if(!valid(e?.state))return 'Unavailable';if(e!.state==='off')return 'Off';const action=e!.attributes.hvac_action as string|undefined;const target=num(e!.attributes.temperature);const verb=action==='heating'?'Heating':action==='cooling'?'Cooling':action==='idle'?'Idle':action==='drying'?'Drying':action==='fan'?'Fan':({heat:'Heat',cool:'Cool',auto:'Auto',heat_cool:'Auto',dry:'Dry',fan_only:'Fan'} as Record<string,string>)[e!.state]||e!.state;return target!==undefined&&action!=='idle'?`${verb} to ${degrees(target)}`:verb;}

interface Tile {config:Climate;element:HTMLElement;toggle:HTMLButtonElement;state:HTMLElement;now:HTMLElement;modes:{mode:string;button:HTMLButtonElement}[];target:HTMLElement;down:HTMLButtonElement;up:HTMLButtonElement;}

/**
 * The Climate section: one glass tile per air conditioner, like the light tiles: power, the room's
 * temperature now, Heat / Cool / Auto, and the target with − and +. A changed target is shown at once
 * and sent when the taps stop, so several taps make one call.
 */
export class ClimateSection {
  readonly element=el('section','climate-section');private tiles:Tile[]=[];private hass?:Hass;private targets=new Map<string,{value:number;until:number}>();private timers=new Map<string,ReturnType<typeof setTimeout>>();private error:(message:string)=>void;
  constructor(list:Climate[],opts:{title:string;roomName:(id:string)=>string|undefined;hidden:Set<string>;onError:(message:string)=>void}){
    this.error=opts.onError;const heading=el('div','section-heading');heading.append(el('h2','',opts.title));this.element.append(heading);const grid=el('div','lights-grid climate-grid');
    for(const c of list){const card=el('article','light-tile climate-tile');card.dataset.entity=c.entity;card.dataset.name=c.name;card.classList.toggle('left-out',opts.hidden.has(c.entity));
      const top=el('div','tile-top');const toggle=button(`Turn ${c.name} on`,c.icon||'mdi:air-conditioner',()=>void this.power(c),'power-toggle');const state=el('div','device-state');top.append(toggle,state);
      const label=el('button','device-name',c.name);label.addEventListener('click',()=>moreInfo(this.element,c.entity));const room=opts.roomName(c.room);const now=el('div','climate-now');
      const modes=el('div','climate-modes');modes.setAttribute('role','radiogroup');modes.setAttribute('aria-label',`${c.name} mode`);const modeButtons=MODES.map(([mode,name,glyph])=>{const b=button(name,glyph,()=>void this.setMode(c,mode),'climate-mode');b.setAttribute('role','radio');modes.append(b);return {mode,button:b};});
      const stepper=el('div','climate-target');const down=button(`Lower ${c.name} temperature`,'mdi:minus',()=>this.nudge(c,-1),'climate-step');const target=el('span','climate-target-value');target.setAttribute('aria-live','polite');const up=button(`Raise ${c.name} temperature`,'mdi:plus',()=>this.nudge(c,1),'climate-step');stepper.append(down,target,up);
      card.append(top,label);if(room)card.append(el('div','climate-room',room));card.append(now,modes,stepper);grid.append(card);this.tiles.push({config:c,element:card,toggle,state,now,modes:modeButtons,target,down,up});}
    this.element.append(grid);
  }
  set data(hass:Hass){this.hass=hass;this.update();}
  private entity(id:string){return this.hass?.states[id];}
  /** The target to show: what was just tapped until Home Assistant reports it (or 5 s pass), else the device's. */
  private target(id:string){const e=this.entity(id);const real=num(e?.attributes.temperature);const t=this.targets.get(id);if(t&&(Date.now()<t.until&&real!==t.value))return t.value;this.targets.delete(id);return real;}
  update(){for(const t of this.tiles){const e=this.entity(t.config.entity);const online=connected(this.hass)&&valid(e?.state);const on=online&&e!.state!=='off';const mode=tileMode(e?.state);
    t.element.classList.toggle('on',on);for(const m of ['heat','cool','auto'])t.element.classList.toggle(`mode-${m}`,on&&mode===m);
    setText(t.state,climateStatus(e));const current=num(e?.attributes.current_temperature);setText(t.now,current===undefined?'':`${degrees(current)} now`);t.now.hidden=current===undefined;
    t.toggle.disabled=!online;t.toggle.setAttribute('aria-pressed',String(on));t.toggle.setAttribute('aria-label',`Turn ${t.config.name} ${on?'off':'on'}`);t.toggle.title=t.toggle.getAttribute('aria-label')!;
    for(const m of t.modes){const supported=!!hvacMode(e,m.mode);m.button.hidden=!supported;const selected=on&&mode===m.mode;m.button.classList.toggle('selected',selected);m.button.setAttribute('aria-checked',String(selected));m.button.disabled=!online;}
    t.modes[0].button.parentElement!.hidden=!t.modes.some(m=>!m.button.hidden);
    const target=this.target(t.config.entity);const settable=target!==undefined;setText(t.target,degrees(target));t.target.parentElement!.hidden=!settable;t.down.disabled=t.up.disabled=!on||!settable;}}
  private async call(id:string,service:string,data:Record<string,unknown>={}){if(!this.hass||!connected(this.hass))return;try{await this.hass.callService('climate',service,{entity_id:id,...data});}catch{this.targets.delete(id);this.error('That air conditioner did not respond. Please try again.');this.update();}}
  private power(c:Climate){const e=this.entity(c.entity);if(!valid(e?.state))return;void this.call(c.entity,e!.state==='off'?'turn_on':'turn_off');}
  private setMode(c:Climate,mode:string){const m=hvacMode(this.entity(c.entity),mode);if(m)void this.call(c.entity,'set_hvac_mode',{hvac_mode:m});}
  private nudge(c:Climate,dir:1|-1){const e=this.entity(c.entity);const current=this.target(c.entity);if(current===undefined)return;const next=stepTarget(e,current,dir);this.targets.set(c.entity,{value:next,until:Date.now()+5000});this.update();clearTimeout(this.timers.get(c.entity));this.timers.set(c.entity,setTimeout(()=>{this.timers.delete(c.entity);const t=this.targets.get(c.entity);if(t){t.until=Date.now()+5000;void this.call(c.entity,'set_temperature',{temperature:t.value});}},700));}
  destroy(){for(const t of this.timers.values())clearTimeout(t);this.timers.clear();}
}

/** The room's temperature: its thermometer when it has one, else what an air conditioner there measures. */
export function roomTemperature(hass:Hass|undefined,room:string,sensors:Record<string,string>|undefined,climates:Climate[]|undefined){
  const s=sensors?.[room];const v=s?num(hass?.states[s]?.state):undefined;if(v!==undefined)return v;
  for(const c of climates||[])if(c.room===room){const t=num(hass?.states[c.entity]?.attributes.current_temperature);if(t!==undefined)return t;}
  return undefined;
}
