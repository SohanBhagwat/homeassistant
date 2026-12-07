import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { CARD_KEYS, applyEdits, customiseRooms, customiseYaml, findCards, isDefaultOverviewOrder, overviewHidden, overviewOrder, replaceAt, withoutHidden, type CardKey, type Room } from '../src/customise';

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

describe('default overview order', () => {
  test('is the order the overview always had: lights then network, vacuum then printer', () => {
    expect(CARD_KEYS).toEqual(['weather', 'rooms', 'media', 'coffee', 'tv', 'lights', 'network', 'climate', 'dishwasher', 'tesla', 'vacuum', 'printer', 'camera', 'energy']);
  });
  test("matches home.css's `.bento > … { order }` rules, ties broken by the order home.ts appends the cards", () => {
    const css = readFileSync(new URL('../src/home.css', import.meta.url), 'utf8');
    const selector: Record<CardKey, string> = {
      weather: 'flatwhite-weather-card', rooms: '.rooms-card', coffee: 'flatwhite-coffee-card', media: '.media-card', lights: '.lights-section', climate: '.climate-section', tv: 'flatwhite-tv-card',
      dishwasher: 'flatwhite-dishwasher-card', tesla: 'flatwhite-tesla-card', vacuum: 'flatwhite-vacuum-card', printer: 'flatwhite-printer-card', network: 'flatwhite-network-card', energy: 'flatwhite-energy-card', camera: 'flatwhite-camera-card',
    };
    const appended: CardKey[] = ['weather', 'rooms', 'coffee', 'media', 'lights', 'climate', 'tv', 'dishwasher', 'tesla', 'vacuum', 'printer', 'network', 'camera', 'energy'];
    const rank = (k: CardKey) => {
      const m = css.match(new RegExp(`(?:^|[\\s}])\\.bento > ${selector[k].replace('.', '\\.')} \\{ order: (\\d+)`, 'm'));
      expect(m).not.toBeNull();
      return Number(m![1]);
    };
    const css_order = [...appended].sort((a, b) => rank(a) - rank(b) || appended.indexOf(a) - appended.indexOf(b));
    expect(CARD_KEYS).toEqual(css_order);
  });
});

describe('isDefaultOverviewOrder', () => {
  test('no customise, no order or an empty one is the default', () => {
    expect(isDefaultOverviewOrder()).toBe(true);
    expect(isDefaultOverviewOrder({ overview: { hidden: ['tv'] } })).toBe(true);
    expect(isDefaultOverviewOrder({ overview: { order: [] } })).toBe(true);
  });
  test('an order that comes out the same as the default is the default', () => {
    expect(isDefaultOverviewOrder({ overview: { order: [...CARD_KEYS] } })).toBe(true);
    expect(isDefaultOverviewOrder({ overview: { order: ['weather', 'rooms'] } })).toBe(true);
  });
  test('any other order is not', () => {
    expect(isDefaultOverviewOrder({ overview: { order: ['energy'] } })).toBe(false);
    expect(isDefaultOverviewOrder({ overview: { order: ['weather', 'rooms', 'media', 'coffee', 'tv', 'lights', 'dishwasher', 'network'] } })).toBe(false);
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

const T = 'custom:flatwhite-home-card';

describe('applyEdits', () => {
  test('groups lights and restores the default without retaining an override', () => {
    const base = { type: T, lights: [{ entity: 'light.desk' }], placement: { printer: 'office' } };
    const grouped = applyEdits(base, [{ kind: 'lightsGrouping', grouping: 'room' }]);
    expect(grouped.lights_grouping).toBe('room');
    expect(base).not.toHaveProperty('lights_grouping');
    expect(applyEdits(grouped, [{ kind: 'lightsGrouping' }])).toEqual(base);
    expect(applyEdits(grouped, [{ kind: 'roomName', id: 'office', name: 'Study' }]).lights_grouping).toBe('room');
  });
  test('sets orders and names', () => {
    const out = applyEdits({ type: T, name: 'X' }, [{ kind: 'roomOrder', order: ['b', 'a'] }, { kind: 'roomName', id: 'a', name: 'A2' }]);
    expect(out.customise.rooms.order).toEqual(['b', 'a']);
    expect(out.customise.rooms.names.a).toBe('A2');
    expect(out.name).toBe('X');
  });
  test('does not mutate its input', () => {
    const card = { type: T, customise: { rooms: { hidden: ['g'] } } };
    const copy = structuredClone(card);
    applyEdits(card, [{ kind: 'hide', list: 'rooms', id: 's', hidden: true }]);
    expect(card).toEqual(copy);
  });
  test('hide and unhide', () => {
    const hidden = applyEdits({ type: T }, [{ kind: 'hide', list: 'rooms', id: 'storage', hidden: true }]);
    expect(hidden.customise.rooms.hidden).toEqual(['storage']);
    const back = applyEdits(hidden, [{ kind: 'hide', list: 'rooms', id: 'storage', hidden: false }]);
    expect(back.customise).toBeUndefined();
  });
  test('hide maps overview and entities lists, and is idempotent', () => {
    const out = applyEdits({ type: T }, [
      { kind: 'hide', list: 'overview', id: 'tesla', hidden: true },
      { kind: 'hide', list: 'entities', id: 'light.x', hidden: true },
      { kind: 'hide', list: 'entities', id: 'light.x', hidden: true },
      { kind: 'hide', list: 'entities', id: 'light.nope', hidden: false },
    ]);
    expect(out.customise).toEqual({ overview: { hidden: ['tesla'] }, hidden_entities: ['light.x'] });
  });
  test('empty name or icon clears it', () => {
    const out = applyEdits({ type: T, customise: { rooms: { names: { a: 'A' }, icons: { a: 'mdi:x' } } } }, [{ kind: 'roomName', id: 'a', name: '' }, { kind: 'roomIcon', id: 'a' }]);
    expect(out.customise).toBeUndefined();
  });
  test('place and clear', () => {
    const out = applyEdits({ type: T, placement: { dishwasher: 'kitchen' } }, [
      { kind: 'place', card: 'tesla', room: 'garage' },
      { kind: 'place', card: 'printer', room: 'none' },
      { kind: 'place', card: 'tesla' },
    ]);
    expect(out.placement).toEqual({ dishwasher: 'kitchen', printer: 'none' });
  });
  test('removes empty placement', () => {
    const out = applyEdits({ type: T, placement: { tesla: 'garage' } }, [{ kind: 'place', card: 'tesla' }]);
    expect(out.placement).toBeUndefined();
  });
  test('does not touch exclude, rooms, lights', () => {
    const card = { type: T, exclude: ['light.x'], rooms: [{ id: 'a', name: 'A' }], lights: [{ entity: 'light.y' }] };
    const out = applyEdits(card, [{ kind: 'roomOrder', order: ['a'] }, { kind: 'hide', list: 'entities', id: 'light.y', hidden: true }, { kind: 'place', card: 'tesla', room: 'a' }]);
    expect(out.exclude).toEqual(card.exclude);
    expect(out.rooms).toEqual(card.rooms);
    expect(out.lights).toEqual(card.lights);
  });
  test('applies onto a fresh config', () => {
    const out = applyEdits({ type: T, customise: { rooms: { hidden: ['garage'] } } }, [{ kind: 'hide', list: 'rooms', id: 'storage', hidden: true }]);
    expect(out.customise.rooms.hidden).toEqual(['garage', 'storage']);
  });
  test('overviewOrder edit', () => {
    expect(applyEdits({ type: T }, [{ kind: 'overviewOrder', order: ['energy', 'tv'] }]).customise.overview.order).toEqual(['energy', 'tv']);
  });
});

describe('findCards and replaceAt', () => {
  const dash = () => ({
    title: 'D',
    views: [
      { title: 'one', panel: true, cards: [{ type: T, name: 'top' }] },
      { title: 'two', sections: [{ cards: [{ type: 'vertical-stack', cards: [{ type: 'markdown' }, { type: T, name: 'nested' }] }] }] },
      { title: 'three', cards: [{ type: 'conditional', card: { type: T, name: 'cond' } }] },
    ],
  });
  test('finds the card inside sections, stacks and conditionals', () => {
    expect(findCards(dash())).toEqual([['views', 0, 'cards', 0], ['views', 1, 'sections', 0, 'cards', 0, 'cards', 1], ['views', 2, 'cards', 0, 'card']]);
  });
  test('finds a card under any key, so a second Flatwhite card anywhere counts', () => {
    const d = {
      views: [
        { cards: [{ type: T }] },
        { cards: [{ type: 'custom:state-switch', states: { day: { type: T } } }] },
        { cards: [{ type: 'custom:tabbed-card', tabs: [{ card: { type: T } }] }] },
        { cards: [{ type: 'custom:popup', content: { type: 'vertical-stack', cards: [{ type: T }] } }] },
      ],
    };
    expect(findCards(d)).toEqual([
      ['views', 0, 'cards', 0],
      ['views', 1, 'cards', 0, 'states', 'day'],
      ['views', 2, 'cards', 0, 'tabs', 0, 'card'],
      ['views', 3, 'cards', 0, 'content', 'cards', 0],
    ]);
    for (const path of findCards(d)) expect(replaceAt(d, path, { type: T, name: 'x' })).not.toEqual(d);
  });
  test('replaceAt changes only the target', () => {
    const d = dash();
    const out = replaceAt(d, ['views', 1, 'sections', 0, 'cards', 0, 'cards', 1], { type: T, name: 'new' });
    expect(out.views[1].sections[0].cards[0].cards[1].name).toBe('new');
    expect(out.views[0]).toEqual(dash().views[0]);
    expect(out.views[2]).toEqual(dash().views[2]);
    expect(d).toEqual(dash());
  });
});

describe('customiseYaml', () => {
  test('emits customise and placement', () => {
    const y = customiseYaml({ type: T, customise: { rooms: { order: ['a'] } }, placement: { printer: 'none' } });
    expect(y).toContain('customise:');
    expect(y).toContain('order:');
    expect(y).toContain('- a');
    expect(y).toContain('printer: none');
    expect(y).not.toContain('type:');
  });
  test('includes grouping and explicitly clears it in a YAML fallback', () => {
    expect(customiseYaml({ lights_grouping: 'room' })).toBe('lights_grouping: room\n');
    expect(customiseYaml({}, [{ kind: 'lightsGrouping' }])).toBe('lights_grouping: null\n');
    expect(customiseYaml({})).toBe('');
  });
  test('quotes strings that need it', () => {
    const y = customiseYaml({ customise: { rooms: { names: { a: 'Mum: Dad', b: '#hash', c: 'yes' } } } });
    expect(y).toContain('a: "Mum: Dad"');
    expect(y).toContain('b: "#hash"');
    expect(y).toContain('c: "yes"');
  });
});
