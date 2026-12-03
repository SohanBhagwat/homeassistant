import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import { GlobalRegistrator } from '@happy-dom/global-registrator';

// A minimal DOM for this file only; src modules are imported after it exists.
GlobalRegistrator.register({ url: 'http://localhost/' });
afterAll(() => GlobalRegistrator.unregister());
// Cards clear their timers when they leave the page.
afterEach(() => document.body.replaceChildren());
const { setAttr, setChildren, setStyleProp, setText } = await import('../src/types');

/** The node additions, removals and text changes `act` causes under `root`. */
function domChanges(root: Node, act: () => void) {
  const mo = new MutationObserver(() => {});
  mo.observe(root, { childList: true, subtree: true, characterData: true });
  act();
  const records = mo.takeRecords();
  mo.disconnect();
  return records.length;
}

describe('setText', () => {
  test('writes when the text differs', () => {
    const p = document.createElement('p');
    setText(p, 'a');
    expect(p.textContent).toBe('a');
    setText(p, 'b');
    expect(p.textContent).toBe('b');
  });
  test('leaves the DOM untouched when the text is the same', () => {
    const p = document.createElement('p');
    p.textContent = 'same';
    const node = p.firstChild;
    expect(domChanges(p, () => setText(p, 'same'))).toBe(0);
    expect(p.firstChild).toBe(node);
  });
});

describe('setChildren', () => {
  test('builds on first use and again only when the key changes', () => {
    const ul = document.createElement('ul');
    let builds = 0;
    const build = (n: number) => () => { builds++; return Array.from({ length: n }, () => document.createElement('li')); };
    setChildren(ul, '2', build(2));
    expect(ul.children.length).toBe(2);
    const first = ul.firstChild;
    expect(domChanges(ul, () => setChildren(ul, '2', build(2)))).toBe(0);
    expect(ul.firstChild).toBe(first);
    expect(builds).toBe(1);
    setChildren(ul, '3', build(3));
    expect(ul.children.length).toBe(3);
    expect(builds).toBe(2);
  });
  test('keys are per parent', () => {
    const a = document.createElement('div'), b = document.createElement('div');
    setChildren(a, 'k', () => [document.createElement('i')]);
    setChildren(b, 'k', () => [document.createElement('b')]);
    expect(b.firstElementChild?.tagName).toBe('B');
  });
  test('accepts strings', () => {
    const d = document.createElement('div');
    setChildren(d, 'x', () => ['hello ', document.createElement('b')]);
    expect(d.textContent).toBe('hello ');
    expect(d.childNodes.length).toBe(2);
  });
  test('setText on the same parent forgets the key, so the next setChildren rebuilds', () => {
    const d = document.createElement('div');
    setChildren(d, 'k', () => [document.createElement('b')]);
    setText(d, 'plain');
    setChildren(d, 'k', () => [document.createElement('b')]);
    expect(d.firstElementChild?.tagName).toBe('B');
  });
});

describe('setAttr / setStyleProp', () => {
  test('write only when different', () => {
    const d = document.createElement('div');
    const mo = new MutationObserver(() => {});
    mo.observe(d, { attributes: true });
    setAttr(d, 'aria-label', 'x');
    setAttr(d, 'aria-label', 'x');
    setStyleProp(d, '--h', '10%');
    setStyleProp(d, '--h', '10%');
    expect(mo.takeRecords().length).toBe(2);
    mo.disconnect();
    expect(d.getAttribute('aria-label')).toBe('x');
    expect(d.style.getPropertyValue('--h')).toBe('10%');
  });
});

/** Lets pending fetches (resolved promises) and the renders after them run. */
const settle = async () => { for (let i = 0; i < 10; i++) await new Promise(r => setTimeout(r, 0)); };
/** A copy of `hass` as Home Assistant sends one: a new object with the same states. */
const again = <T extends object>(hass: T): T => ({ ...hass, states: { ...(hass as any).states } });
/** The very same nodes, in order (toEqual would walk the whole DOM). */
const same = (now: ArrayLike<Node>, before: Node[]) => now.length === before.length && before.every((b, i) => now[i] === b);
const tags = new Map<CustomElementConstructor, string>();
/** A new card of `cls`, defined under a test tag the first time. */
function mount<T extends HTMLElement>(cls: CustomElementConstructor): T {
  if (!tags.has(cls)) { tags.set(cls, `fw-test-${tags.size + 1}`); customElements.define(tags.get(cls)!, cls); }
  return document.createElement(tags.get(cls)!) as T;
}

describe('Electricity card: an identical update changes no DOM node', async () => {
  const { FlatwhiteEnergyCard } = await import('../src/energy');
  const HOUR = 3600000;
  /** Long-term statistics: every hour has a reading, so every day and week has data. */
  const stats = (msg: any) => {
    const from = Date.parse(msg.start_time), to = Math.min(Date.parse(msg.end_time), Date.now());
    const step = msg.period === 'hour' ? HOUR : 24 * HOUR;
    const pts = [];
    for (let t = from; t < to; t += step) { const h = new Date(t).getHours(); pts.push({ start: t, change: msg.period === 'hour' ? 0.2 + (h % 5) * 0.1 + ((t / HOUR) % 7) * 0.01 : 12 + ((t / step) % 4) }); }
    return { [msg.statistic_ids[0]]: pts };
  };
  const makeHass = (watts = '850') => ({
    states: { 'sensor.power': { entity_id: 'sensor.power', state: watts, attributes: { unit_of_measurement: 'W' } } },
    locale: { language: 'en-IE' }, config: { currency: 'EUR' },
    callService: async () => undefined,
    callWS: async (msg: any) => stats(msg),
  });
  const setup = async () => {
    const card = mount<any>(FlatwhiteEnergyCard);
    card.setConfig({ statistic: 'sensor.energy', cost: 'sensor.cost', power: 'sensor.power' });
    document.body.append(card);
    const hass = makeHass();
    card.hass = hass;
    await settle();
    return { card, hass, root: card.shadowRoot as ShadowRoot };
  };
  const click = (root: ShadowRoot, sel: string) => (root.querySelector(sel) as HTMLElement).click();

  test('day view', async () => {
    const { card, hass, root } = await setup();
    expect(root.querySelectorAll('.hour').length).toBe(24);
    expect(domChanges(root, () => { card.hass = again(hass); })).toBe(0);
  });
  test('week and month views, and an earlier day', async () => {
    const { card, hass, root } = await setup();
    for (const sel of ['[data-view=week]', '[data-view=month]', '[data-view=day]']) {
      click(root, sel);
      await settle();
      expect(domChanges(root, () => { card.hass = again(hass); })).toBe(0);
    }
    click(root, '.prev');
    await settle();
    expect(domChanges(root, () => { card.hass = again(hass); })).toBe(0);
  });
  test('with a bar selected', async () => {
    const { card, hass, root } = await setup();
    click(root, '.hour:nth-child(10)');
    expect(root.querySelector('.readout')?.textContent).toContain('09:00');
    expect(domChanges(root, () => { card.hass = again(hass); })).toBe(0);
  });
  test('the graph updates in place: paging keeps the same bar elements', async () => {
    const { card, root } = await setup();
    const bars = Array.from(root.querySelectorAll('.hour'));
    click(root, '.prev');
    await settle();
    expect(same(root.querySelectorAll('.hour'), bars)).toBe(true);
    click(root, '[data-view=week]');
    await settle();
    const days = Array.from(root.querySelectorAll('.range-day'));
    expect(days.length).toBe(7);
    click(root, '.prev');
    await settle();
    expect(same(root.querySelectorAll('.range-day'), days)).toBe(true);
  });
  test('a new power reading changes only the live reading', async () => {
    const { card, root } = await setup();
    const live = root.querySelector('.live-value')!;
    const mo = new MutationObserver(() => {});
    mo.observe(root, { childList: true, subtree: true, characterData: true });
    card.hass = makeHass('1200');
    const targets = new Set(mo.takeRecords().map(r => r.target));
    mo.disconnect();
    expect(live.textContent).toBe('1.2 kW now');
    expect(targets.size === 1 && targets.has(live)).toBe(true);
  });
});

describe('Weather card: an identical update changes no DOM node', async () => {
  const { FlatwhiteWeatherCard } = await import('../src/weather');
  const HOUR = 3600000, now = Date.now();
  const hourly = Array.from({ length: 12 }, (_, i) => ({ datetime: new Date(now + i * HOUR).toISOString(), condition: i % 3 ? 'rainy' : 'cloudy', temperature: 8 + i % 4, precipitation: i % 2 ? 0.4 : 0 }));
  const daily = Array.from({ length: 7 }, (_, i) => ({ datetime: new Date(now + i * 24 * HOUR).toISOString(), condition: 'partlycloudy', temperature: 10 + i, templow: 3 + i % 3, precipitation: i }));
  const makeHass = (temperature = 9.4) => ({
    states: { 'weather.home': { entity_id: 'weather.home', state: 'rainy', last_changed: '2026-12-03T10:00:00Z', attributes: { temperature, temperature_unit: '°C', humidity: 81, wind_speed: 14, wind_bearing: 200, uv_index: 1 } } },
    locale: { language: 'en-IE' }, callService: async () => undefined,
    callWS: async (msg: any) => ({ response: { 'weather.home': { forecast: msg.service_data.type === 'daily' ? daily : hourly } } }),
  });
  const setup = async () => {
    const card = mount<any>(FlatwhiteWeatherCard);
    card.setConfig({ entity: 'weather.home' });
    document.body.append(card);
    const hass = makeHass();
    card.hass = hass;
    await settle();
    return { card, hass, root: card.shadowRoot as ShadowRoot };
  };

  test('with forecasts', async () => {
    const { card, hass, root } = await setup();
    expect(root.querySelectorAll('.day').length).toBe(6);
    expect(root.querySelectorAll('.hour').length).toBe(10);
    expect(domChanges(root, () => { card.hass = again(hass); })).toBe(0);
  });
  test('a new temperature changes only the reading and the dot, not the rows', async () => {
    const { card, root } = await setup();
    const rows = Array.from(root.querySelectorAll('.day, .hour, .fact'));
    card.hass = makeHass(12.2);
    expect(root.querySelector('.temp')?.textContent).toBe('12°');
    expect(same(root.querySelectorAll('.day, .hour, .fact'), rows)).toBe(true);
  });
});
