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
/** Defines a card class once, under `tag` or a test tag. */
function define(cls: CustomElementConstructor, tag = `fw-test-${tags.size + 1}`) {
  if (!tags.has(cls)) { tags.set(cls, tag); customElements.define(tag, cls); }
  return tags.get(cls)!;
}
/** A new card of `cls`. */
function mount<T extends HTMLElement>(cls: CustomElementConstructor): T { return document.createElement(define(cls)) as T; }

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

describe('Home card: an identical update changes no DOM node', async () => {
  const { FlatwhiteHomeCard } = await import('../src/home');
  const { FlatwhiteWeatherCard } = await import('../src/weather');
  // The home card creates its sub-cards with `new`, so they need a definition.
  define(FlatwhiteWeatherCard);
  const ent = (entity_id: string, state: string, attributes: Record<string, unknown> = {}) => ({ entity_id, state, attributes });
  const makeHass = (kitchen = 'on') => ({
    states: Object.fromEntries([
      ent('light.kitchen', kitchen, { brightness: 128, supported_color_modes: ['brightness'] }),
      ent('light.sofa', 'off', { supported_color_modes: ['onoff'] }),
      ent('media_player.living', 'playing', { media_title: 'Song', media_artist: 'Band', volume_level: 0.3, supported_features: 16 | 32 | 1 | 4 }),
      ent('weather.home', 'rainy', { temperature: 9, temperature_unit: '°C' }),
    ].map(e => [e.entity_id, e])),
    user: { name: 'Sam Tester', is_admin: false }, locale: { language: 'en-IE' }, themes: { darkMode: false }, connection: { connected: true },
    callService: async () => undefined, callWS: async () => ({}),
  });
  const config = {
    discover: false, weather: 'weather.home',
    rooms: [{ id: 'kitchen', name: 'Kitchen', icon: 'mdi:silverware' }, { id: 'living', name: 'Living room', icon: 'mdi:sofa' }],
    lights: [{ entity: 'light.kitchen', name: 'Kitchen', room: 'kitchen' }, { entity: 'light.sofa', name: 'Sofa', room: 'living' }],
    media: [{ entity: 'media_player.living', name: 'Living', room: 'living' }],
  };
  const setup = async () => {
    const card = mount<any>(FlatwhiteHomeCard);
    card.setConfig(config);
    document.body.append(card);
    const hass = makeHass();
    card.hass = hass;
    await settle();
    return { card, hass, root: card.shadowRoot as ShadowRoot };
  };

  test('overview', async () => {
    const { card, hass, root } = await setup();
    expect(root.querySelectorAll('.room-row').length).toBe(2);
    expect(root.querySelector('.media-card')).not.toBeNull();
    expect(root.querySelector('.weather-temperature')?.textContent).toBe('9°C');
    expect(domChanges(root, () => { card.hass = again(hass); })).toBe(0);
  });
  test('a room page', async () => {
    const { card, hass, root } = await setup();
    (root.querySelector('.room-open') as HTMLElement).click();
    await settle();
    expect(root.querySelector('.light-tile, [class*=light]')).not.toBeNull();
    expect(domChanges(root, () => { card.hass = again(hass); })).toBe(0);
  });
  test('the scroll net counts only updates that change a card (home or its sub-cards)', async () => {
    const { card, hass, root } = await setup();
    const guard = card.scrollGuard;
    guard.lastUpdate = -Infinity;
    // happy-dom reports a null old value for a same-value attribute write (browsers report the
    // value), so the guard learns each attribute's value on the first update; prime it once.
    card.hass = again(hass);
    await settle();
    guard.lastUpdate = -Infinity;
    card.hass = again(hass);
    await settle();
    expect(guard.lastUpdate).toBe(-Infinity);
    card.hass = makeHass('off');
    await settle();
    expect(guard.lastUpdate).toBeGreaterThan(-Infinity);
    // A change inside a sub-card's own shadow root counts too.
    guard.lastUpdate = -Infinity;
    const sub = (card as any).weatherCard?.shadowRoot as ShadowRoot | undefined;
    expect(sub).toBeTruthy();
    sub!.append(document.createElement('i'));
    await settle();
    expect(guard.lastUpdate).toBeGreaterThan(-Infinity);
  });
  test('a light turning off changes its texts, not the page', async () => {
    const { card, root } = await setup();
    const rows = Array.from(root.querySelectorAll('.room-row, article'));
    card.hass = makeHass('off');
    expect(same(root.querySelectorAll('.room-row, article'), rows)).toBe(true);
  });
});

describe('ScrollGuard on a page', async () => {
  const { ScrollGuard } = await import('../src/scroll-guard');
  const frame = () => new Promise(r => requestAnimationFrame(() => r(undefined)));
  const microtask = () => new Promise(r => setTimeout(r, 0));
  const page = () => document.scrollingElement as HTMLElement;
  /** A guard on a fake clock watching a card's shadow root, with the page at rest at 6768 px. */
  const setup = (dragging = false) => {
    let t = 10000;
    const guard = new ScrollGuard(() => dragging, () => t);
    const host = document.createElement('div');
    document.body.append(host);
    const root = host.attachShadow({ mode: 'open' });
    const label = document.createElement('span');
    label.className = 'label';
    label.textContent = 'Ready';
    root.append(label);
    guard.watch([root]);
    page().scrollTop = 6768;
    guard.start();
    const scroll = (top: number, after = 0) => { t += after; page().scrollTop = top; document.dispatchEvent(new Event('scroll')); };
    const at = (after: number) => { t += after; };
    const tap = () => { document.dispatchEvent(new Event('touchstart')); document.dispatchEvent(new Event('touchend')); };
    /** A card changes what it shows; the observer notes it on its microtask. */
    const change = async (text: string) => { label.textContent = text; await microtask(); };
    return { guard, scroll, at, tap, change, label };
  };
  afterEach(() => { page().scrollTop = 0; });

  test('puts back an 860 px jump 0.6 s after a tap, right after a DOM change', async () => {
    const { guard, scroll, at, tap, change } = setup();
    tap();
    at(400); await change('Running');
    scroll(5908, 200);
    await frame();
    expect(page().scrollTop).toBe(6768);
    // The restore's own scroll event, and a second jump straight after, are left alone.
    scroll(6768, 16);
    scroll(5000, 300);
    await frame();
    expect(page().scrollTop).toBe(5000);
    guard.stop();
  });
  test('an update that changed nothing does not count', async () => {
    const { guard, scroll, at, tap, label } = setup();
    tap();
    at(400);
    // Same-value writes still queue mutation records; they must not count as a change.
    label.setAttribute('class', 'label');
    await microtask();
    at(50);
    label.setAttribute('class', 'label');
    label.hidden = false;
    await microtask();
    scroll(5908, 200);
    await frame();
    expect(page().scrollTop).toBe(5908);
    guard.stop();
  });
  test('a real attribute change (hidden) counts', async () => {
    const { guard, scroll, at, tap, label } = setup();
    tap();
    at(400); label.hidden = true; await microtask();
    scroll(5908, 200);
    await frame();
    expect(page().scrollTop).toBe(6768);
    guard.stop();
  });
  test('no tap, or a tap too long ago: left alone', async () => {
    for (const tapAgo of [Infinity, 2500]) {
      const { guard, scroll, at, tap, change } = setup();
      if (tapAgo !== Infinity) { tap(); at(tapAgo - 200); }
      await change(`x${tapAgo}`);
      scroll(5908, 200);
      await frame();
      expect(page().scrollTop).toBe(5908);
      guard.stop();
    }
  });
  test("leaves the user's scrolls, Flatwhite's own and drags alone", async () => {
    for (const kind of ['finger', 'own', 'drag', 'stopped']) {
      const { guard, scroll, at, tap, change } = setup(kind === 'drag');
      tap();
      if (kind === 'finger') document.dispatchEvent(new Event('touchstart'));
      at(400); await change(kind);
      if (kind === 'own') guard.ownScroll(() => {});
      if (kind === 'stopped') guard.stop();
      scroll(5908, 200);
      await frame();
      expect(page().scrollTop).toBe(5908);
      document.dispatchEvent(new Event('touchend'));
      guard.stop();
    }
  });
  test('stop() cancels a restore still waiting for its frame', async () => {
    const { guard, scroll, at, tap, change } = setup();
    tap();
    at(400); await change('Running');
    scroll(5908, 200);
    guard.stop();
    await frame();
    expect(page().scrollTop).toBe(5908);
  });
});

describe('Appliance cards: an identical update changes no DOM node', async () => {
  const ent = (entity_id: string, state: string, attributes: Record<string, unknown> = {}) => [entity_id, { entity_id, state, attributes, last_changed: '2026-12-03T09:00:00Z' }] as const;
  /** Mounts a card, gives it `states`, and counts what a second identical update changes. */
  const identical = async (cls: CustomElementConstructor, config: object, states: ReturnType<typeof ent>[]) => {
    const card = mount<any>(cls);
    card.setConfig(config);
    document.body.append(card);
    const hass = { states: Object.fromEntries(states), locale: { language: 'en-IE' }, user: { is_admin: false }, connection: { connected: true }, callService: async () => undefined, callWS: async () => [] };
    card.hass = hass;
    await settle();
    card.hass = again(hass);
    await settle();
    const root = card.shadowRoot as ShadowRoot;
    expect(root.childNodes.length).toBeGreaterThan(0);
    return domChanges(root, () => { card.hass = again(hass); });
  };

  test('TV', async () => {
    const { FlatwhiteTvCard } = await import('../src/tv');
    expect(await identical(FlatwhiteTvCard, { entity: 'media_player.tv' }, [
      ent('media_player.tv', 'playing', { volume_level: 0.2, is_volume_muted: false, source: 'Netflix', source_list: ['Netflix', 'YouTube', 'HDMI 1'], media_title: 'Show' }),
    ])).toBe(0);
  });
  test('Dishwasher', async () => {
    const { FlatwhiteDishwasherCard } = await import('../src/dishwasher');
    expect(await identical(FlatwhiteDishwasherCard, { prefix: 'dw' }, [
      ent('sensor.dw_operation_state', 'run'), ent('sensor.dw_program_progress', '40'), ent('sensor.dw_program_finish_time', new Date(Date.now() + 3600000).toISOString()),
      ent('sensor.dw_door', 'closed'), ent('binary_sensor.dw_remote_start', 'on'), ent('select.dw_active_program', 'eco_50'),
      ent('select.dw_selected_program', 'eco_50', { options: ['eco_50', 'auto_2', 'quick_45'] }),
    ])).toBe(0);
  });
  test('Network', async () => {
    const { FlatwhiteNetworkCard } = await import('../src/network');
    expect(await identical(FlatwhiteNetworkCard, { ping: 'binary_sensor.one', speedtest: 'speedtest', dns: 'home_dns', devices: [{ prefix: 'laptop', name: 'Laptop' }] }, [
      ent('binary_sensor.one', 'on'), ent('sensor.one_round_trip_time_average', '12'), ent('sensor.one_packet_loss', '0'),
      ent('sensor.speedtest_download', '500'), ent('sensor.speedtest_upload', '50'), ent('sensor.speedtest_ping', '9'),
      ent('switch.home_dns_enable_ad_blocking', 'on'), ent('sensor.home_dns_total_queries', '1000'), ent('sensor.home_dns_blocked_queries', '120'),
      ent('sensor.laptop_last_seen', new Date(Date.now() - 3600000).toISOString()),
    ])).toBe(0);
  });
  test('Tesla', async () => {
    const { FlatwhiteTeslaCard } = await import('../src/tesla');
    expect(await identical(FlatwhiteTeslaCard, { prefix: 'car' }, [
      ent('sensor.car_battery_level', '64'), ent('sensor.car_battery_range', '310', { unit_of_measurement: 'km' }), ent('number.car_charge_limit', '80'),
      ent('sensor.car_charging', 'charging'), ent('sensor.car_charger_power', '7'), ent('binary_sensor.car_status', 'on'), ent('lock.car_lock', 'locked'),
      ent('switch.car_sentry_mode', 'off'), ent('device_tracker.car_location', 'home'), ent('sensor.car_inside_temperature', '18'), ent('sensor.car_outside_temperature', '6'),
    ])).toBe(0);
  });
  test('Vacuum', async () => {
    const { FlatwhiteVacuumCard } = await import('../src/vacuum');
    expect(await identical(FlatwhiteVacuumCard, { entity: 'vacuum.robo' }, [
      ent('vacuum.robo', 'cleaning', { battery_level: 80 }), ent('sensor.robo_current_room', 'Kitchen'), ent('sensor.robo_cleaned_area', '12'), ent('sensor.robo_cleaning_time', '15'),
      ent('select.robo_cleaning_mode', 'sweeping', { options: ['sweeping', 'mopping', 'sweeping_and_mopping'] }),
      ent('select.robo_suction_level', 'strong', { options: ['quiet', 'standard', 'strong', 'turbo'] }),
    ])).toBe(0);
  });
  test('Vacuum keeps its own report separate from command failures', async () => {
    const { FlatwhiteVacuumCard } = await import('../src/vacuum');
    const card = mount<any>(FlatwhiteVacuumCard);
    card.setConfig({entity:'vacuum.robo'});
    document.body.append(card);
    const states = {
      'vacuum.robo': {entity_id:'vacuum.robo', state:'paused', attributes:{}},
      'sensor.robo_error': {entity_id:'sensor.robo_error', state:'water_tank_dry', attributes:{}},
    };
    const hass = {states, callService:async () => {throw Error('offline');}};
    card.hass = hass;
    const root = card.shadowRoot as ShadowRoot;
    const chip = root.querySelector<HTMLElement>('.issue')!;
    const error = root.querySelector<HTMLElement>('.error')!;
    expect(chip.hidden).toBe(false);
    expect(chip.textContent).toBe('Water tank dry');
    expect(chip.querySelector('ha-icon')?.getAttribute('icon')).toBe('mdi:water-off-outline');
    expect(error.hidden).toBe(true);
    root.querySelector<HTMLButtonElement>('.primary')!.click();
    await settle();
    expect(error.textContent).toContain("The vacuum didn't respond");
    expect(chip.textContent).toBe('Water tank dry');
    states['sensor.robo_error'].state = 'None';
    card.hass = {...hass};
    expect(chip.hidden).toBe(true);
    expect(error.hidden).toBe(false);
  });
  test('3D printer', async () => {
    const { FlatwhitePrinterCard } = await import('../src/printer');
    expect(await identical(FlatwhitePrinterCard, { prefix: 'p1s' }, [
      ent('sensor.p1s_print_status', 'running'), ent('sensor.p1s_current_stage', 'printing'), ent('sensor.p1s_task_name', 'Benchy'), ent('sensor.p1s_print_progress', '42'),
      ent('sensor.p1s_current_layer', '20'), ent('sensor.p1s_total_layer_count', '120'), ent('sensor.p1s_remaining_time', '1.5'),
      ent('sensor.p1s_nozzle_temperature', '220'), ent('sensor.p1s_nozzle_target_temperature', '220'), ent('sensor.p1s_bed_temperature', '60'),
      ent('image.p1s_cover_image', 'ok', { entity_picture: '/api/image/cover' }), ent('light.p1s_chamber_light', 'on'),
      ent('sensor.p1s_ams_1_tray_1', 'PLA', { color: '#ff0000ff', active: true, remain: 80, name: 'Bambu PLA' }),
    ])).toBe(0);
  });
  test('La Marzocco', async () => {
    const { FlatwhiteCoffeeCard } = await import('../src/coffee');
    expect(await identical(FlatwhiteCoffeeCard, { entity: 'switch.micra' }, [ent('switch.micra', 'on')])).toBe(0);
  });
});

describe('bindPhoto', async () => {
  const { bindFirstPhoto, bindPhoto } = await import('../src/photos');
  const remember = (ratios: Record<string, number>) => localStorage.setItem('flatwhite-photo-ratios', JSON.stringify(ratios));
  test('tries model photos first and ignores results from an older binding', async () => {
    const original = globalThis.Image;
    const pending = new Map<string, Probe>();
    class Probe {
      onload?: () => void;
      onerror?: () => void;
      set src(url: string) { pending.set(url, this); }
    }
    globalThis.Image = Probe as unknown as typeof Image;
    try {
      remember({});
      const img = document.createElement('img'), fallback = document.createElement('span');
      bindFirstPhoto(img, ['/p/model.webp', '/p/generic.webp'], fallback);
      expect(pending.has('/p/generic.webp')).toBe(false);
      pending.get('/p/model.webp')!.onerror!();
      await settle();
      expect(fallback.hidden).toBe(false);
      expect(pending.has('/p/generic.webp')).toBe(true);
      bindFirstPhoto(img, ['/p/other.webp'], fallback);
      pending.get('/p/other.webp')!.onload!();
      await settle();
      pending.get('/p/generic.webp')!.onload!();
      await settle();
      expect(img.getAttribute('src')).toBe('/p/other.webp');
      expect(fallback.hidden).toBe(true);
    } finally { globalThis.Image = original; }
  });
  test("a photo seen before takes its box at once, so loading it can't change the card's height", () => {
    remember({ '/p/car.webp': 2.5 });
    const img = document.createElement('img'), fallback = document.createElement('span');
    bindPhoto(img, '/p/car.webp', fallback);
    expect(img.hidden).toBe(false);
    expect(img.getAttribute('src')).toBe('/p/car.webp');
    expect(img.style.aspectRatio).toMatch(/^2.5( \/ 1)?$/);
    expect(fallback.hidden).toBe(true);
    // Once it has loaded its own shape takes over: no inline leftovers anywhere.
    img.dispatchEvent(new Event('load'));
    expect(img.style.aspectRatio).toBe('');
    expect(fallback.getAttribute('style')).toBeNull();
  });
  test('a photo never seen: hidden behind the fallback until it loads, as before', () => {
    remember({});
    const img = document.createElement('img'), fallback = document.createElement('span');
    bindPhoto(img, '/p/new.webp', fallback);
    expect(img.hidden).toBe(true);
    expect(img.getAttribute('src')).toBeNull();
    expect(fallback.hidden).toBe(false);
    expect(img.style.aspectRatio).toBe('');
  });
});

describe('TV photo', async () => {
  const { FlatwhiteTvCard } = await import('../src/tv');
  test('seen before: the photo frame is laid out at once instead of the drawn panel', () => {
    localStorage.setItem('flatwhite-photo-ratios', JSON.stringify({ '/local/flatwhite-home/photos/tv.webp': 1.6 }));
    const card = mount<any>(FlatwhiteTvCard);
    card.setConfig({ entity: 'media_player.tv' });
    document.body.append(card);
    const root = card.shadowRoot as ShadowRoot;
    const photo = root.querySelector('.photo') as HTMLImageElement;
    expect(photo.hidden).toBe(false);
    expect(root.querySelector('.frame')!.classList.contains('drawn')).toBe(false);
    expect(photo.style.aspectRatio).toMatch(/^1.6( \/ 1)?$/);
  });
});

describe('Dishwasher refill warnings', async () => {
  const {FlatwhiteDishwasherCard} = await import('../src/dishwasher');
  test('shows active Home Connect refill events, each warning on its own', () => {
    const card = mount<any>(FlatwhiteDishwasherCard);
    card.setConfig({prefix:'kitchen'});
    document.body.append(card);
    const states:any = {
      'sensor.kitchen_salt_nearly_empty':{state:'present',attributes:{}},
      'sensor.kitchen_rinse_aid_nearly_empty':{state:'unavailable',attributes:{}},
    };
    const hass={states,connection:{connected:true},callService:async()=>undefined};
    card.hass=hass;
    const root=card.shadowRoot as ShadowRoot;
    const warnings=()=>[...root.querySelectorAll<HTMLElement>('.supply-warning')];
    expect(warnings()[0].textContent).toBe('Salt needs refilling');
    // Unavailable (the dishwasher is off Wi-Fi) isn't a warning.
    expect(warnings()[1].hidden).toBe(true);
    states['sensor.kitchen_salt_nearly_empty']={state:'off',attributes:{}};
    states['sensor.kitchen_rinse_aid_nearly_empty']={state:'confirmed',attributes:{}};
    card.hass={...hass,states:{...states}};
    expect(warnings()[0].hidden).toBe(true);
    expect(warnings()[1].textContent).toBe('Rinse aid needs refilling');
    states['sensor.kitchen_salt_lack']={state:'present',attributes:{}};
    states['sensor.kitchen_rinse_aid_nearly_empty']={state:'off',attributes:{}};
    card.hass={...hass,states:{...states}};
    expect(warnings()[0].textContent).toBe('Salt needs refilling');
    expect(warnings()[1].hidden).toBe(true);
    card.hass={...hass,states:{}};
    expect(warnings().every(n=>n.hidden)).toBe(true);
  });
});

describe('Lights grouped by room', async () => {
  const { FlatwhiteHomeCard, lightGroups } = await import('../src/home');
  const rooms = [{ id: 'kitchen', name: 'Kitchen', icon: 'mdi:silverware' }, { id: 'living', name: 'Living room', icon: 'mdi:sofa' }];
  const lights = [
    { entity: 'light.sofa', name: 'Sofa', room: 'living' }, { entity: 'light.island', name: 'Island', room: 'kitchen' },
    { entity: 'light.lamp', name: 'Lamp', room: 'living' }, { entity: 'light.attic', name: 'Attic', room: 'attic' },
  ];
  test('rooms in the room bar\'s order; lights of rooms not shown come last', () => {
    expect(lightGroups(lights, rooms).map(g => [g.room?.id, g.lights.map(l => l.name)])).toEqual([
      ['kitchen', ['Island']], ['living', ['Sofa', 'Lamp']], [undefined, ['Attic']],
    ]);
  });
  test('a room hidden from the room bar keeps its name, after the visible ones', () => {
    const all = [...rooms, { id: 'attic', name: 'Attic', icon: 'mdi:archive-outline' }];
    expect(lightGroups(lights, rooms, all).map(g => [g.room?.name, g.lights.map(l => l.name)])).toEqual([
      ['Kitchen', ['Island']], ['Living room', ['Sofa', 'Lamp']], ['Attic', ['Attic']],
    ]);
  });
  const ent = (entity_id: string, state: string) => ({ entity_id, state, attributes: { brightness: 200, supported_color_modes: ['brightness'] } });
  const setup = async (grouping?: 'room') => {
    const calls: unknown[][] = [];
    const card = mount<any>(FlatwhiteHomeCard);
    card.setConfig({ discover: false, rooms, lights, lights_grouping: grouping });
    document.body.append(card);
    card.hass = {
      states: Object.fromEntries([ent('light.sofa', 'on'), ent('light.island', 'off'), ent('light.lamp', 'off'), ent('light.attic', 'off')].map(e => [e.entity_id, e])),
      user: { name: 'Sam' }, locale: { language: 'en-IE' }, themes: { darkMode: false }, connection: { connected: true },
      callService: async (...a: unknown[]) => { calls.push(a); }, callWS: async () => ({}),
    };
    await settle();
    return { calls, root: card.shadowRoot as ShadowRoot };
  };
  test('a heading and an all on / off button per room', async () => {
    const { root, calls } = await setup('room');
    const section = root.querySelector('.lights-section')!;
    expect([...section.querySelectorAll('.light-group h3')].map(h => h.textContent)).toEqual(['Kitchen', 'Living room', 'Other']);
    expect(section.querySelectorAll('.light-tile').length).toBe(4);
    const toggles = [...section.querySelectorAll<HTMLButtonElement>('.light-group .room-toggle')];
    expect(toggles.length).toBe(2);
    expect(toggles.map(t => t.classList.contains('on'))).toEqual([false, true]);
    expect(toggles[1].getAttribute('aria-label')).toBe('Turn off all lights in Living room');
    toggles[1].click();
    await settle();
    expect(JSON.stringify(calls)).toContain('light.sofa');
    expect(JSON.stringify(calls)).not.toContain('light.island');
  });
  test('without the option, one grid as before', async () => {
    const { root } = await setup();
    expect(root.querySelector('.light-group')).toBeNull();
    expect(root.querySelectorAll('.lights-section > .lights-grid .light-tile').length).toBe(4);
  });
});
