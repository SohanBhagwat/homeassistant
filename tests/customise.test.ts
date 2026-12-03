import { describe, expect, test } from 'bun:test';
import { CARD_KEYS, customiseRooms, overviewHidden, overviewOrder, withoutHidden, type Room } from '../src/customise';

const room = (id: string): Room => ({ id, name: id.toUpperCase(), icon: 'mdi:home' });
const abc = [room('a'), room('b'), room('c')];
const ids = (rs: Room[]) => rs.map(r => r.id);

describe('customiseRooms', () => {
  test('orders, renames and re-icons', () => {
    const { all } = customiseRooms(abc, { rooms: { order: ['c', 'a'], names: { a: 'A2' }, icons: { b: 'mdi:x' } } });
    expect(ids(all)).toEqual(['c', 'a', 'b']);
    expect(all.find(r => r.id === 'a')!.name).toBe('A2');
    expect(all.find(r => r.id === 'b')!.icon).toBe('mdi:x');
  });
  test('new rooms follow at the end', () => {
    const { all } = customiseRooms([...abc, room('d')], { rooms: { order: ['b', 'a'] } });
    expect(ids(all)).toEqual(['b', 'a', 'c', 'd']);
  });
  test('unknown ids are ignored', () => {
    const { all } = customiseRooms(abc, { rooms: { order: ['zzz', 'b'], hidden: ['zzz'], names: { zzz: 'Z' } } });
    expect(ids(all)).toEqual(['b', 'a', 'c']);
    expect(all.some(r => r.name === 'Z')).toBe(false);
  });
  test('hidden rooms leave visible but stay in all', () => {
    const { all, visible } = customiseRooms(abc, { rooms: { hidden: ['b'] } });
    expect(ids(visible)).toEqual(['a', 'c']);
    expect(ids(all)).toEqual(['a', 'b', 'c']);
  });
  test('no customise = unchanged', () => {
    const { all, visible } = customiseRooms(abc);
    expect(all).toEqual(abc);
    expect(visible).toEqual(abc);
  });
});

describe('overviewOrder', () => {
  test('listed keys first, the rest in default order', () => {
    const o = overviewOrder({ overview: { order: ['energy', 'weather'] } });
    expect(o.energy).toBe(0);
    expect(o.weather).toBe(1);
    const rest = CARD_KEYS.filter(k => k !== 'energy' && k !== 'weather');
    rest.forEach((k, i) => expect(o[k]).toBe(i + 2));
  });
  test('no customise = CARD_KEYS order', () => {
    const o = overviewOrder();
    CARD_KEYS.forEach((k, i) => expect(o[k]).toBe(i));
  });
});

test('overviewHidden', () => {
  expect([...overviewHidden({ overview: { hidden: ['tesla'] } })]).toEqual(['tesla']);
  expect(overviewHidden().size).toBe(0);
});

test('withoutHidden', () => {
  const lights = [{ entity: 'x' }, { entity: 'y' }];
  expect(withoutHidden(lights, { hidden_entities: ['y'] })).toEqual([{ entity: 'x' }]);
  expect(withoutHidden(lights)).toEqual(lights);
});
