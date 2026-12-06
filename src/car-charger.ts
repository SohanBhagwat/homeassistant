import { watts, type EnergySources } from './energy-sources';
import type { Hass } from './types';

export interface ChargerCar { key: string; plugged?: string; charging?: string; make?: string; charger?: string; }
export interface ChargerContext { candidates: string[]; cars: ChargerCar[]; }
export function carIdentity(c?: { device?: string; prefix?: string; entities?: { level?: string; range?: string } }) { return c?.device || c?.prefix || c?.entities?.level || c?.entities?.range || ''; }

/** Only clearly identified EV devices qualify; a household power sensor is not a charger. */
export function energyChargers(hass: Hass, explicit?: string, sources?: EnergySources, exclude: string[] = []): string[] {
  const excluded=new Set(exclude);
  if(explicit)return excluded.has(explicit)?[]:[explicit];
  const result:string[]=[];
  for(const source of sources?.devices||[]){
    if(excluded.has(source.statistic))continue;
    const statisticEntry=hass.entities?.[source.statistic],powerEntry=hass.entities?.[source.power||''];
    const entry=statisticEntry?.device_id?statisticEntry:powerEntry||statisticEntry;
    const device=entry?.device_id, info=hass.devices?.[device];
    const text=[source.name,source.statistic,source.power,hass.states[source.statistic]?.attributes.friendly_name,hass.states[source.power||'']?.attributes.friendly_name,info?.name_by_user,info?.name,info?.manufacturer,info?.model,entry?.platform].join(' ');
    const ev=/(?:^|[^a-z])ev(?:[^a-z]|$)|electric.vehicle|wallbox|ladestation|ladebox|go[-_ ]?e(?:\W|_|$)|goecharger|ev[_-]?(charger|station)|\bocpp\b|easee|zaptec/i.test(text)||String(hass.states[source.power||'']?.attributes.icon||'').startsWith('mdi:ev-');
    if(!ev)continue;
    if(source.power){if(!excluded.has(source.power))result.push(source.power);continue;}
    if(!device)continue;
    const sensors=Object.keys(hass.states).filter(id=>!excluded.has(id)&&hass.entities?.[id]?.device_id===device&&hass.states[id].attributes.device_class==='power'&&['W','kW'].includes(hass.states[id].attributes.unit_of_measurement));
    if(sensors.length===1)result.push(sensors[0]);
  }
  return [...new Set(result)];
}
function plugged(hass:Hass,car:ChargerCar):boolean|undefined {
  if(car.plugged){const state=hass.states[car.plugged]?.state;return state==='on'?true:state==='off'?false:undefined;}
  if(car.make==='stellantis')return undefined;
  const state=hass.states[car.charging||'']?.state.toLowerCase();
  return ['charging','starting','complete','stopped'].includes(state||'')?true:state==='disconnected'?false:undefined;
}
/** An explicit association wins. Shared chargers require one known connected car and no unknown peers. */
export function wallboxReading(hass:Hass,config?:{charger?:string;chargerContext?:ChargerContext;device?:string;prefix?:string;entities?:{level?:string;range?:string}}){
  if(!config)return undefined;
  const context=config.chargerContext,key=carIdentity(config);
  let entity=config.charger;
  if(entity){
    if(context?.cars.some(c=>c.key!==key&&c.charger===entity))return undefined;
  }else{
    if(!context)return undefined;
    const cars=context.cars.map(car=>({...car,plugged:plugged(hass,car)}));
    if(cars.some(c=>c.plugged===undefined))return undefined;
    const connected=cars.filter(c=>c.plugged);
    if(connected.length!==1||connected[0].key!==key)return undefined;
    const reserved=new Set(cars.map(c=>c.charger).filter(Boolean));
    const candidates=[...new Set(context.candidates)].filter(id=>!reserved.has(id));
    if(candidates.length!==1)return undefined;
    entity=candidates[0];
  }
  const power=watts(hass,entity);
  if(power===undefined||power<0)return undefined;
  // More than standby draw is needed to advertise charging.
  return {entity,power,active:power>100};
}
