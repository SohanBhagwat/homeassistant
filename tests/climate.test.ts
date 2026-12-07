import {describe,expect,test} from 'bun:test';
import {climateStatus,hvacMode,roomTemperature,stepTarget,tileMode} from '../src/climate';
import {discover} from '../src/discover';
import type {Entity,Hass} from '../src/types';

const ac=(state:string,attributes:Record<string,any>={}):Entity=>({entity_id:'climate.bedroom',state,attributes:{hvac_modes:['off','heat','cool','heat_cool'],min_temp:16,max_temp:30,target_temp_step:0.5,...attributes}});

describe('climate tile', () => {
  test('offers Auto as heat_cool when the device has no auto mode', () => {
    expect(hvacMode(ac('off'),'auto')).toBe('heat_cool');
    expect(hvacMode(ac('off',{hvac_modes:['off','auto']}),'auto')).toBe('auto');
    expect(hvacMode(ac('off',{hvac_modes:['off','cool']}),'heat')).toBeUndefined();
    expect(tileMode('heat_cool')).toBe('auto');
  });
  test('steps the target inside the device range', () => {
    expect(stepTarget(ac('heat'),22,1)).toBe(22.5);
    expect(stepTarget(ac('heat'),30,1)).toBe(30);
    expect(stepTarget(ac('heat'),16,-1)).toBe(16);
    expect(stepTarget(ac('heat',{target_temp_step:1}),21,-1)).toBe(20);
  });
  test('says what it is doing', () => {
    expect(climateStatus(ac('heat',{hvac_action:'heating',temperature:22}))).toBe('Heating to 22°');
    expect(climateStatus(ac('cool',{hvac_action:'idle',temperature:24}))).toBe('Idle');
    expect(climateStatus(ac('off'))).toBe('Off');
    expect(climateStatus(ac('unavailable'))).toBe('Unavailable');
  });
});

function hass(states:Entity[],entities:Record<string,any>,devices:Record<string,any>={}):Hass{
  return {states:Object.fromEntries(states.map(s=>[s.entity_id,s])),entities,devices,areas:{bedroom:{area_id:'bedroom',name:'Bedroom'},kitchen:{area_id:'kitchen',name:'Kitchen'}},floors:{},callService:async()=>{}};
}

describe('climate discovery', () => {
  const states:Entity[]=[
    {entity_id:'climate.bedroom_ac',state:'heat',attributes:{friendly_name:'Bedroom AC',current_temperature:20.5}},
    {entity_id:'sensor.bedroom_ac_temperature',state:'21',attributes:{device_class:'temperature',unit_of_measurement:'°C'}},
    {entity_id:'sensor.bedroom_thermometer',state:'19.4',attributes:{device_class:'temperature',unit_of_measurement:'°C'}},
    {entity_id:'sensor.kitchen_humidity',state:'50',attributes:{device_class:'humidity',unit_of_measurement:'%'}},
  ];
  const h=hass(states,{
    'climate.bedroom_ac':{device_id:'ac',platform:'x'},'sensor.bedroom_ac_temperature':{device_id:'ac',platform:'x'},
    'sensor.bedroom_thermometer':{device_id:'th',platform:'y'},'sensor.kitchen_humidity':{area_id:'kitchen',platform:'y'},
  },{ac:{area_id:'bedroom'},th:{area_id:'bedroom'}});
  const found=discover(h);
  test('finds air conditioners by area, named without the room', () => {
    expect(found.climate).toEqual([{entity:'climate.bedroom_ac',name:'AC',room:'bedroom'}]);
    expect(found.rooms?.map(r=>r.id)).toEqual(['bedroom']);
  });
  test("prefers a room's own thermometer over the air conditioner's", () => {
    expect(found.temperatures).toEqual({bedroom:'sensor.bedroom_thermometer'});
    expect(roomTemperature(h,'bedroom',found.temperatures,found.climate)).toBe(19.4);
    expect(roomTemperature(h,'bedroom',{},found.climate)).toBe(20.5);
    expect(roomTemperature(h,'kitchen',found.temperatures,found.climate)).toBeUndefined();
  });
});
