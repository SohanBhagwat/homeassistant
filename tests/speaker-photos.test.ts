import {describe,expect,test} from 'bun:test';
import {speakerKind} from '../src/home';
import type {Hass} from '../src/types';

const hass=(id:string,manufacturer:string,model:string,device_class?:string):Hass=>({states:{[id]:{entity_id:id,state:'idle',attributes:device_class?{device_class}:{}}},entities:{[id]:{device_id:'d'}},devices:{d:{manufacturer,model}},callService:async()=>{}});

describe('speaker photos', () => {
  test('a Sonos Ray in the TV room is a speaker, not a TV', () => {
    expect(speakerKind({entity:'media_player.tv_room',name:'TV Room'},hass('media_player.tv_room','Sonos','Ray','speaker'))).toEqual({files:['sonos-ray.webp','sonos-one.webp','speaker.webp'],glyph:'mdi:speaker'});
  });
  test('a TV named without "TV" is a TV', () => {
    expect(speakerKind({entity:'media_player.samsung_qn700b_55',name:'Samsung QN700B 55'},hass('media_player.samsung_qn700b_55','Samsung Electronics','QE55QN700BTXXH','tv')).files).toEqual(['samsung-qe55qn700btxxh.webp','tv.webp']);
  });
  test('a TV maker\'s player without device_class is a TV', () => {
    expect(speakerKind({entity:'media_player.samsung_qn700b_55',name:'Samsung QN700B 55'},hass('media_player.samsung_qn700b_55','Samsung Electronics','QE55QN700BTXXH')).glyph).toBe('mdi:television');
  });
  test('a HomePod named after its room still gets the HomePod photo', () => {
    expect(speakerKind({entity:'media_player.office',name:'Office'},hass('media_player.office','Apple','HomePod Mini')).files).toEqual(['apple-homepod-mini.webp','homepod-mini.webp','speaker.webp']);
  });
  test('without device info it falls back to the name', () => {
    expect(speakerKind({entity:'media_player.living_room_tv',name:'TV'}).files).toEqual(['tv.webp']);
    expect(speakerKind({entity:'media_player.kitchen',name:'Kitchen'}).files).toEqual(['speaker.webp']);
  });
});

import {devicePhoto} from '../src/photos';
test('a device photo is named by maker (first word) and model', () => {
  const h={entities:{'light.x':{device_id:'d'}},devices:{d:{manufacturer:'Signify Netherlands B.V.',model:'Hue color lamp'}}};
  expect(devicePhoto(h,'light.x')).toBe('signify-hue-color-lamp.webp');
  expect(devicePhoto(h,'light.none')).toBeUndefined();
});
