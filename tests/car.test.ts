import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import { GlobalRegistrator } from '@happy-dom/global-registrator';

GlobalRegistrator.register({ url: 'http://localhost/' });
afterAll(() => GlobalRegistrator.unregister());
afterEach(() => document.body.replaceChildren());

const { discover } = await import('../src/discover');
const { FlatwhiteTeslaCard, carGlance, carDataAge, carIds, chargeState, fullTime } = await import('../src/tesla');
customElements.define('flatwhite-tesla-card', FlatwhiteTeslaCard);

const ent = (entity_id: string, state: string, attributes: Record<string, unknown> = {}) => ({ entity_id, state, attributes });

/** A Peugeot set up in German: the ids are German, the translation keys are not. */
function stellantisHass(over: Record<string, string> = {}) {
  const rows: [string, string, string, Record<string, unknown>?][] = [
    ['sensor.vr3_batterie', 'battery', '64', { unit_of_measurement: '%' }],
    ['sensor.vr3_reichweite', 'autonomy', '212', { unit_of_measurement: 'km' }],
    ['binary_sensor.vr3_ladt', 'battery_charging', 'off'],
    ['binary_sensor.vr3_eingesteckt', 'battery_plugged', 'on'],
    ['binary_sensor.vr3_ladelimit', 'battery_charging_limit', 'on'],
    ['sensor.vr3_laderate', 'battery_charging_rate', '0', { unit_of_measurement: 'km/h' }],
    ['binary_sensor.vr3_turen', 'doors', 'off'],
    ['binary_sensor.vr3_vorklimatisierung', 'preconditioning', 'off'],
    ['binary_sensor.vr3_fahrt', 'moving', 'off'],
    ['binary_sensor.vr3_motor', 'engine', 'off'],
    ['sensor.vr3_temperatur', 'temperature', '7', { unit_of_measurement: '°C' }],
    ['device_tracker.vr3_fahrzeug', 'vehicle', 'home', { entity_picture: '/local/stellantis_vehicles/vr3.png' }],
    ['button.vr3_verriegeln', 'doors_lock', 'unknown'],
    ['button.vr3_entriegeln', 'doors_unlock', 'unknown'],
    ['button.vr3_klima_start', 'preconditioning_start', 'unknown'],
    ['button.vr3_klima_stopp', 'preconditioning_stop', 'unknown'],
    ['button.vr3_laden_start', 'charge_start', 'unknown'],
    ['button.vr3_laden_stopp', 'charge_stop', 'unknown'],
    ['button.vr3_limit_an', 'charge_limit_on', 'unknown'],
    ['button.vr3_limit_aus', 'charge_limit_off', 'unknown'],
    ['button.vr3_aufwecken', 'wakeup', 'unknown'],
  ];
  const calls: unknown[][] = [];
  return {
    calls,
    hass: {
      states: Object.fromEntries(rows.map(([id, , state, attrs]) => [id, ent(id, over[id] ?? state, attrs)])),
      entities: Object.fromEntries(rows.map(([id, tk]) => [id, { entity_id: id, platform: 'stellantis_vehicles', translation_key: tk, device_id: 'car1' }])),
      devices: { car1: { id: 'car1', name: 'e-208', area_id: 'drive' } },
      areas: { drive: { area_id: 'drive', name: 'Driveway' } }, floors: {},
      connection: { connected: true }, locale: { language: 'en-IE' },
      callService: async (...args: unknown[]) => { calls.push(args); },
    } as any,
  };
}

describe('Stellantis discovery', () => {
  test('maps entities by translation_key, whatever language their ids are in', () => {
    const found = discover(stellantisHass().hass);
    expect(found.tesla?.make).toBe('stellantis');
    expect(found.tesla?.name).toBe('e-208');
    expect(found.tesla?.entities?.level).toBe('sensor.vr3_batterie');
    expect(found.tesla?.entities?.range).toBe('sensor.vr3_reichweite');
    expect(found.tesla?.entities?.unlock_btn).toBe('button.vr3_entriegeln');
    expect(found.placement?.tesla).toBe('drive');
    // Wake-up drains the 12 V battery, so it is never mapped.
    expect(Object.values(found.tesla?.entities ?? {})).not.toContain('button.vr3_aufwecken');
  });
});

describe('Charging vocabulary', () => {
  const st = (m: Record<string, string>) => (k: string) => m[k];
  test('Stellantis binary sensors', () => {
    expect(chargeState('stellantis', st({ charging: 'on', plugged: 'on' }))).toBe('charging');
    expect(chargeState('stellantis', st({ charging: 'off', plugged: 'off' }))).toBe('disconnected');
    expect(chargeState('stellantis', st({ charging: 'off', plugged: 'on' }), 64, 80)).toBe('stopped');
    expect(chargeState('stellantis', st({ charging: 'off', plugged: 'on' }), 80, 80)).toBe('complete');
  });
  test('Tesla text states are unchanged', () => {
    expect(chargeState('tesla', st({ charging: 'Starting' }))).toBe('charging');
    expect(chargeState('tesla', st({ charging: 'no_power' }))).toBe('disconnected');
    expect(carIds({ prefix: 'm3' }).level).toBe('sensor.m3_battery_level');
  });
});

describe('Car card with a Stellantis car', () => {
  const setup = (over: Record<string, string> = {}) => {
    const { hass, calls } = stellantisHass(over);
    const config = discover(hass).tesla!;
    const card = document.createElement('flatwhite-tesla-card') as any;
    card.setConfig(config);
    document.body.append(card);
    card.hass = hass;
    return { card, hass, calls, root: card.shadowRoot as ShadowRoot };
  };
  const text = (root: ShadowRoot, sel: string) => root.querySelector(sel)?.textContent;
  const labels = (root: ShadowRoot) => [...root.querySelectorAll('.action .label')].map(n => n.textContent);

  test('shows battery, range, charge state, lock and the car\'s own picture', () => {
    const { root } = setup();
    expect(text(root, 'h2')).toBe('e-208');
    expect(text(root, '.level')).toBe('64');
    expect(text(root, '.range')).toBe('212 km');
    expect(text(root, '.charge')).toBe('Plugged in, not charging · limit 80%');
    expect(text(root, '.status')).toBe('Parked · Locked');
    expect(text(root, '.fact:not([hidden])')).toBe('Outside 7°');
    expect(root.querySelector('.car img')?.getAttribute('data-photo')).toBe('/local/stellantis_vehicles/vr3.png');
    expect(labels(root)).toEqual(['Locked', 'Climate', 'Charge', 'Limit 80%']);
  });

  test('unlock asks first, then presses the unlock button', async () => {
    const { root, calls } = setup();
    const lock = root.querySelector('.action') as HTMLButtonElement;
    lock.click();
    expect(calls.length).toBe(0);
    expect(labels(root)[0]).toBe('Confirm');
    lock.click();
    await Promise.resolve();
    expect(calls[0]).toEqual(['button', 'press', { entity_id: 'button.vr3_entriegeln' }]);
  });

  test('charging: start becomes stop, and the overview sees it', () => {
    const { root, hass } = setup({ 'binary_sensor.vr3_ladt': 'on', 'sensor.vr3_laderate': '30' });
    expect(text(root, '.charge')).toBe('Charging · 30 km/h');
    expect(labels(root)[2]).toBe('Charging');
    expect(carGlance(hass, discover(hass).tesla)).toEqual({ charging: true, level: 64, name: 'e-208' });
  });
});

describe('Car card with a Stellantis car: review fixes', () => {
  const mountCar = (hass: any) => {
    const card = document.createElement('flatwhite-tesla-card') as any;
    card.setConfig(discover(hass).tesla!);
    document.body.append(card);
    card.hass = hass;
    return { card, root: card.shadowRoot as ShadowRoot };
  };
  const labels = (root: ShadowRoot) => [...root.querySelectorAll('.action .label')].map(n => n.textContent);

  test('without a picture of its own, the drawn car, not the household\'s car.webp', () => {
    const { hass } = stellantisHass();
    hass.states['device_tracker.vr3_fahrzeug'] = { ...hass.states['device_tracker.vr3_fahrzeug'], attributes: {} };
    const { root } = mountCar(hass);
    const img = root.querySelector('.car img') as HTMLImageElement;
    expect(img.hidden).toBe(true);
    expect(img.getAttribute('src')).toBeNull();
    expect((root.querySelector('.car-fallback') as HTMLElement).hidden).toBe(false);
    expect(root.querySelector('.car')!.classList.contains('photo')).toBe(false);
  });

  test('its own picture gets the photo frame', () => {
    const { root } = mountCar(stellantisHass().hass);
    expect(root.querySelector('.car')!.classList.contains('photo')).toBe(true);
  });

  test('an action that is no longer offered disappears (no unlock button, once locked)', () => {
    const { hass } = stellantisHass({ 'binary_sensor.vr3_turen': 'on' });
    for (const id of ['button.vr3_entriegeln']) { delete hass.states[id]; delete hass.entities[id]; }
    const { card, root } = mountCar(hass);
    expect(labels(root)[0]).toBe('Unlocked');
    card.hass = { ...hass, states: { ...hass.states, 'binary_sensor.vr3_turen': { ...hass.states['binary_sensor.vr3_turen'], state: 'off' } } };
    expect(labels(root)).toEqual(['Climate', 'Charge', 'Limit 80%']);
  });

  test('a sent command says so until the car confirms it', async () => {
    const { hass, calls } = stellantisHass();
    const { card, root } = mountCar(hass);
    const climate = [...root.querySelectorAll<HTMLButtonElement>('.action')][1];
    climate.click();
    await new Promise(r => setTimeout(r, 0));
    expect(calls[0]).toEqual(['button', 'press', { entity_id: 'button.vr3_klima_start' }]);
    expect(labels(root)[1]).toBe('Sending…');
    expect([...root.querySelectorAll<HTMLButtonElement>('.action')][0].disabled).toBe(true);
    card.hass = { ...hass, states: { ...hass.states, 'binary_sensor.vr3_vorklimatisierung': { ...hass.states['binary_sensor.vr3_vorklimatisierung'], state: 'on' } } };
    expect(labels(root)[1]).toBe('Climate on');
    expect([...root.querySelectorAll<HTMLButtonElement>('.action')][0].disabled).toBe(false);
  });

  test('charging rate rounded, and "full at" names the day when it isn\'t today', () => {
    const { root } = mountCar(stellantisHass({ 'binary_sensor.vr3_ladt': 'on', 'sensor.vr3_laderate': '11.04999' }).hass);
    expect(root.querySelector('.charge')?.textContent).toBe('Charging · 11 km/h');
    const at = new Date(2026, 11, 6, 15, 6), now = new Date(2026, 11, 5, 12, 0);
    expect(fullTime(at, 'en-IE', now)).toBe(new Intl.DateTimeFormat('en-IE', { weekday: 'short', hour: '2-digit', minute: '2-digit' }).format(at));
    expect(fullTime(new Date(2026, 11, 5, 15, 6), 'en-IE', now)).toBe('15:06');
  });
});

describe('Car card with a Tesla (unchanged)', () => {
  test('prefix entities, six actions, Tesla charging text', () => {
    const states = Object.fromEntries([
      ent('sensor.m3_battery_level', '55'), ent('sensor.m3_battery_range', '300', { unit_of_measurement: 'km' }),
      ent('number.m3_charge_limit', '90'), ent('sensor.m3_charging', 'charging'), ent('sensor.m3_charger_power', '11'),
      ent('binary_sensor.m3_status', 'on'), ent('lock.m3_lock', 'locked'), ent('switch.m3_sentry_mode', 'on'),
    ].map(e => [e.entity_id, e]));
    const card = document.createElement('flatwhite-tesla-card') as any;
    card.setConfig({ prefix: 'm3', name: 'Model 3' });
    document.body.append(card);
    card.hass = { states, connection: { connected: true }, callService: async () => {} };
    const root = card.shadowRoot as ShadowRoot;
    expect(root.querySelector('.status')?.textContent).toBe('Awake · Locked · Sentry on');
    expect(root.querySelector('.charge')?.textContent).toBe('Charging · 11 kW');
    expect([...root.querySelectorAll('.action .label')].map(n => n.textContent)).toEqual(['Locked', 'Climate', 'Sentry', 'Charge port', 'Frunk', 'Flash']);
  });
});


describe('Choosing a car by Home Assistant device', () => {
  function twoCars() {
    const fixture = stellantisHass();
    const { hass } = fixture;
    for (const [id, state] of Object.entries(hass.states) as [string, any][]) {
      const second = id.replace('vr3_', 'vr4_');
      hass.states[second] = { ...state, entity_id: second };
      hass.entities[second] = { ...hass.entities[id], entity_id: second, device_id: 'car2' };
    }
    hass.states['sensor.vr4_batterie'].state = '42';
    hass.states['device_tracker.vr4_fahrzeug'].attributes = { entity_picture: '/local/stellantis_vehicles/vr4.png' };
    hass.devices.car2 = { id: 'car2', name_by_user: 'Family car', area_id: 'garage' };
    hass.areas.garage = { area_id: 'garage', name: 'Garage' };
    return fixture;
  }

  test('selects either German-named car, including its placement, without mixing entities', () => {
    const { hass } = twoCars();
    expect(discover(hass).tesla?.name).toBe('e-208');
    const second = discover(hass, [], { device: 'car2' });
    expect(second.tesla?.name).toBe('Family car');
    expect(second.placement?.tesla).toBe('garage');
    expect(Object.values(second.tesla?.entities ?? {}).every(id => id.includes('vr4_'))).toBe(true);
    expect(discover(hass, [], { device: 'car1' }).tesla?.name).toBe('e-208');
    expect(discover(hass, [], { device: 'missing' }).tesla).toBeUndefined();
    expect(discover(hass, ['sensor.vr4_batterie', 'sensor.vr4_reichweite'], { device: 'car2' }).tesla).toBeUndefined();
  });

  test('an explicit Stellantis selection wins even when a Tesla is present', () => {
    const { hass } = twoCars();
    hass.states['sensor.model3_battery_range'] = ent('sensor.model3_battery_range', '300');
    hass.entities['sensor.model3_battery_range'] = { platform: 'tesla_fleet', device_id: 'tesla1' };
    expect(discover(hass).tesla?.prefix).toBe('model3');
    expect(discover(hass, [], { device: 'car2' }).tesla?.make).toBe('stellantis');
    expect(discover(hass, [], { device: 'tesla1' }).tesla?.prefix).toBe('model3');
  });

  test('the home card renders and controls only the selected car, and can change selection', async () => {
    await import('../src/index');
    const { hass, calls } = twoCars();
    const home = document.createElement('flatwhite-home-card') as any;
    home.setConfig({ car: { device: 'car2' } });
    document.body.append(home);
    home.hass = hass;
    const car = () => { const outer = home.shadowRoot.querySelector('flatwhite-tesla-card'); return outer?.shadowRoot.querySelector('flatwhite-tesla-card:not([hidden])') || outer; };
    expect(car()?.shadowRoot.querySelector('h2')?.textContent).toBe('Family car');
    expect(car()?.shadowRoot.querySelector('.level')?.textContent).toBe('42');
    expect(car()?.shadowRoot.querySelector('.car img')?.getAttribute('data-photo')).toBe('/local/stellantis_vehicles/vr4.png');
    const actions = car().shadowRoot.querySelectorAll('.action');
    actions[1].click();
    await Promise.resolve();
    expect(calls).toEqual([['button', 'press', { entity_id: 'button.vr4_klima_start' }]]);
    home.setConfig({ car: { device: 'car1' } });
    expect(car()?.shadowRoot.querySelector('h2')?.textContent).toBe('e-208');
    home.setConfig({ car: { device: 'missing' }, tesla: { prefix: 'other' } });
    expect(car()).toBeNull();
    home.setConfig({ discover: false, car: { device: 'car2' } });
    expect(car()?.shadowRoot.querySelector('h2')?.textContent).toBe('Family car');
  });

  test('uses the model for VIN device names, preserving explicit user names', () => {
    const { hass } = twoCars();
    hass.devices.car1 = { ...hass.devices.car1, name: 'VF3ABCD1234567890', model: 'Peugeot e-208' };
    expect(discover(hass).tesla?.name).toBe('Peugeot e-208');
    hass.devices = { ...hass.devices, car1: { ...hass.devices.car1, name_by_user: 'My car' } };
    expect(discover(hass).tesla?.name).toBe('My car');
    hass.devices = { ...hass.devices, car1: { ...hass.devices.car1, name_by_user: undefined, model: undefined } };
    expect(discover(hass).tesla?.name).toBeUndefined();
    expect(discover(hass).tesla?.vehicles?.[0].name).toBeUndefined();
  });

  test('each car keeps its own controls, pending command and unlock confirmation', async () => {
    const { hass, calls } = twoCars();
    const config = discover(hass).tesla!;
    expect(config.vehicles?.length).toBe(2);
    const card = document.createElement('flatwhite-tesla-card') as any;
    card.setConfig(config); document.body.append(card); card.hass = hass;
    const root = card.shadowRoot as ShadowRoot;
    const active = () => root.querySelector('flatwhite-tesla-card:not([hidden])')!.shadowRoot!;
    const choose = (name: string) => ([...root.querySelectorAll('button')] as HTMLButtonElement[]).find(b => b.textContent === name)!.click();
    expect(active().querySelector('h2')?.textContent).toBe('e-208');
    (active().querySelectorAll('button.action')[0] as HTMLElement).click();
    expect(active().querySelector('.armed')).not.toBeNull();
    choose('Family car');
    expect(active().querySelector('.armed')).toBeNull();
    expect(active().querySelector('.level')?.textContent).toBe('42');
    (active().querySelectorAll('button.action')[1] as HTMLElement).click();
    await Promise.resolve(); await Promise.resolve();
    expect(calls).toEqual([['button', 'press', { entity_id: 'button.vr4_klima_start' }]]);
    expect(active().querySelector('.busy')?.textContent).toContain('Sending');
    choose('e-208');
    expect(active().querySelector('.busy')).toBeNull();
    choose('Family car');
    expect(active().querySelector('.busy')?.textContent).toContain('Sending');
    hass.states['binary_sensor.vr4_vorklimatisierung'] = { ...hass.states['binary_sensor.vr4_vorklimatisierung'], state: 'on' };
    card.hass = { ...hass, states: { ...hass.states } };
    expect(active().querySelector('.busy')).toBeNull();
    expect(active().textContent).toContain('Climate on');
  });

  test('unrelated state updates preserve the selected car and every child node', () => {
    const { hass } = twoCars();
    const card = document.createElement('flatwhite-tesla-card') as any;
    card.setConfig(discover(hass).tesla!); document.body.append(card); card.hass = hass;
    const root = card.shadowRoot as ShadowRoot;
    (root.querySelectorAll('.car-tab')[1] as HTMLElement).click();
    const child = root.querySelector('flatwhite-tesla-card:not([hidden])')!;
    const nodes = [...child.shadowRoot!.querySelectorAll('*')];
    card.hass = { ...hass, states: { ...hass.states, 'sensor.unrelated': ent('sensor.unrelated', '99') } };
    expect(card.activeConfig.device).toBe('car2');
    expect([...child.shadowRoot!.querySelectorAll('*')]).toEqual(nodes);
  });

  test('vertical gestures and gestures on action buttons never switch cars', () => {
    const { hass } = twoCars();
    const card = document.createElement('flatwhite-tesla-card') as any;
    card.setConfig(discover(hass).tesla!); document.body.append(card); card.hass = hass;
    const child = card.shadowRoot.querySelector('flatwhite-tesla-card:not([hidden])');
    const send = (target: HTMLElement, type: string, touches: any[], changedTouches: any[] = []) => {
      const event = new Event(type, { bubbles: true, composed: true });
      Object.assign(event, { touches, changedTouches }); target.dispatchEvent(event);
    };
    const photo = child.shadowRoot.querySelector('.car');
    send(photo, 'touchstart', [{ clientX: 200, clientY: 100 }]);
    send(photo, 'touchend', [], [{ clientX: 100, clientY: 260 }]);
    expect(card.activeConfig.device).toBe('car1');
    const action = child.shadowRoot.querySelector('.action');
    send(action, 'touchstart', [{ clientX: 200, clientY: 100 }]);
    send(action, 'touchend', [], [{ clientX: 80, clientY: 100 }]);
    expect(card.activeConfig.device).toBe('car1');
  });

  test('tabs support arrow keys and single-car cards have no switcher', () => {
    const { hass } = twoCars();
    const card = document.createElement('flatwhite-tesla-card') as any;
    card.setConfig(discover(hass).tesla!); document.body.append(card); card.hass = hass;
    const root = card.shadowRoot as ShadowRoot;
    const tabs = root.querySelectorAll('.car-tab');
    tabs[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(tabs[1].getAttribute('aria-selected')).toBe('true');
    expect(card.activeConfig.device).toBe('car2');
    const one = discover(stellantisHass().hass).tesla!;
    card.setConfig(one);
    expect(root.querySelector('.car-tabs')).toBeNull();
    expect(root.querySelector('h2')?.textContent).toBe('e-208');
  });

});


describe('Charging data age', () => {
  function mount(over: Record<string, string> = {}) {
    const { hass } = stellantisHass({ 'binary_sensor.vr3_ladt': 'on', 'sensor.vr3_laderate': '56', ...over });
    const config = discover(hass).tesla!;
    const card = document.createElement('flatwhite-tesla-card') as any;
    card.setConfig(config);
    document.body.append(card);
    card.hass = hass;
    return { hass, config, card, root: card.shadowRoot as ShadowRoot };
  }
  test('hides an expired full-at timestamp but preserves a future estimate', () => {
    const { hass, config, card, root } = mount();
    config.entities!.full = 'sensor.vr3_full';
    hass.states['sensor.vr3_full'] = ent('sensor.vr3_full', new Date(Date.now() - 60000).toISOString());
    card.setConfig(config);
    card.hass = hass;
    expect(root.querySelector('.charge')?.textContent).toBe('Charging · 56 km/h');
    hass.states['sensor.vr3_full'].state = new Date(Date.now() + 3600000).toISOString();
    card.hass = hass;
    expect(root.querySelector('.charge')?.textContent).toContain('full at ');
  });
  test('labels stale charging without advertising it as current activity', () => {
    const { hass, config, card, root } = mount();
    const at = new Date(Date.now() - 15 * 3600000).toISOString();
    for (const e of Object.values(hass.states) as any[]) e.last_updated = at;
    card.hass = hass;
    expect(root.querySelector('.status')?.textContent).toContain('Last update 15h ago');
    expect(root.querySelector('.charge')?.textContent).toBe('Last reported charging');
    expect(root.querySelector('.car')?.classList.contains('charging')).toBe(false);
    expect(root.querySelector('.gauge')?.classList.contains('charging')).toBe(false);
    expect(carGlance(hass, config).charging).toBe(false);
    expect([...root.querySelectorAll('.action .label')].map(n => n.textContent)).toContain('Charging');
  });
  test('uses fresh reports of unchanged values, and never treats last_changed as data age', () => {
    const { hass, config, card, root } = mount();
    const old = new Date(Date.now() - 15 * 3600000).toISOString();
    const now = new Date().toISOString();
    for (const e of Object.values(hass.states) as any[]) { e.last_changed = old; e.last_updated = old; }
    hass.states['sensor.vr3_batterie'].last_reported = now;
    card.hass = hass;
    expect(root.querySelector('.status')?.textContent).not.toContain('Last update');
    expect(carGlance(hass, config).charging).toBe(true);
    expect(carDataAge(hass, config)!).toBeLessThan(1000);
    for (const e of Object.values(hass.states) as any[]) { delete e.last_updated; delete e.last_reported; }
    expect(carDataAge(hass, config)).toBeUndefined();
    card.hass = hass;
    expect(root.querySelector('.status')?.textContent).not.toContain('Last update');
  });
  test('another car and unrelated attributes do not refresh this car', () => {
    const { hass, config } = mount();
    const old = new Date(Date.now() - 15 * 3600000).toISOString();
    hass.states['sensor.vr3_batterie'].last_updated = old;
    hass.states['sensor.other_battery'] = { ...ent('sensor.other_battery', '90'), last_reported: new Date().toISOString() };
    expect(carDataAge(hass, config)!).toBeGreaterThanOrEqual(15 * 3600000);
  });
});


describe('Wallbox readings alongside car telemetry', () => {
  const context = (configs: any[], candidates=['sensor.wallbox']) => ({ candidates, cars: configs.map(c=>({key:c.device,make:c.make,plugged:c.entities.plugged,charging:c.entities.charging,charger:c.charger})) });
  function fleet() {
    const {hass,calls}=stellantisHass({'binary_sensor.vr3_ladt':'on'});
    for(const [id,e] of Object.entries(hass.states) as [string,any][]){
      const peer=id.replace('vr3_','vr4_');hass.states[peer]={...e,entity_id:peer};hass.entities[peer]={...hass.entities[id],entity_id:peer,device_id:'car2'};
    }
    hass.devices.car2={id:'car2',name:'Partner car'};
    hass.states['binary_sensor.vr4_eingesteckt'].state='off';
    const at=new Date(Date.now()-15*3600000).toISOString();
    for(const e of Object.values(hass.states) as any[])e.last_updated=at;
    hass.states['sensor.wallbox']={...ent('sensor.wallbox','10.2',{unit_of_measurement:'kW',device_class:'power'}),last_updated:new Date().toISOString()};
    const found=discover(hass).tesla!,configs=found.vehicles!;
    return {hass,calls,configs,config:{...configs[0],chargerContext:context(configs)}};
  }
  test('shared power belongs only to one known connected car, never ambiguous peers or chargers', async () => {
    const {wallboxReading}=await import('../src/car-charger');const {hass,configs,config}=fleet();
    expect(wallboxReading(hass,config)?.power).toBe(10200);
    expect(wallboxReading(hass,{...configs[1],chargerContext:config.chargerContext})).toBeUndefined();
    hass.states['binary_sensor.vr4_eingesteckt'].state='on';expect(wallboxReading(hass,config)).toBeUndefined();
    hass.states['binary_sensor.vr4_eingesteckt'].state='unknown';expect(wallboxReading(hass,config)).toBeUndefined();
    hass.states['binary_sensor.vr4_eingesteckt'].state='off';config.chargerContext.candidates.push('sensor.other');
    expect(wallboxReading(hass,config)).toBeUndefined();
  });
  test('explicit mappings work with two plugged cars, reserve their charger and reject duplicates', async () => {
    const {wallboxReading}=await import('../src/car-charger');const {hass,configs}=fleet();
    configs[0].charger='sensor.wallbox';const ctx=context(configs);
    expect(wallboxReading(hass,{...configs[0],chargerContext:ctx})?.active).toBe(true);
    hass.states['binary_sensor.vr3_eingesteckt'].state='off';hass.states['binary_sensor.vr4_eingesteckt'].state='on';
    expect(wallboxReading(hass,{...configs[1],chargerContext:ctx})).toBeUndefined();
    configs[1].charger='sensor.wallbox';const duplicate=context(configs);
    for(const c of configs)expect(wallboxReading(hass,{...c,chargerContext:duplicate})).toBeUndefined();
  });
  test('unavailable, invalid, offline and energy readings cannot become charging; standby is not charging', async () => {
    const {wallboxReading}=await import('../src/car-charger');const {hass,config}=fleet();
    for(const state of ['unavailable','unknown','','NaN','-1']){hass.states['sensor.wallbox'].state=state;expect(wallboxReading(hass,config)).toBeUndefined();}
    hass.states['sensor.wallbox'].state='0';expect(wallboxReading(hass,config)?.active).toBe(false);
    hass.states['sensor.wallbox'].state='0.05';expect(wallboxReading(hass,config)?.active).toBe(false);
    hass.states['sensor.wallbox'].attributes.unit_of_measurement='kWh';expect(wallboxReading(hass,config)).toBeUndefined();
    hass.states['sensor.wallbox'].attributes.unit_of_measurement='kW';hass.states['sensor.wallbox'].state='10.2';hass.connection.connected=false;expect(wallboxReading(hass,config)).toBeUndefined();
  });
  test('wallbox activity preserves old car values and age, with stop still targeting the car', async () => {
    const {hass,config,calls}=fleet();const card=document.createElement('flatwhite-tesla-card') as any;
    card.setConfig(config);document.body.append(card);card.hass=hass;const root=card.shadowRoot as ShadowRoot;
    expect(root.querySelector('.status')?.textContent).toContain('Last update 15h ago');
    expect(root.querySelector('.level')?.textContent).toBe('64');expect(root.querySelector('.range')?.textContent).toBe('212 km');
    expect(root.querySelector('.charge')?.textContent).toBe('Last reported charging');
    expect(root.querySelector('.wallbox')?.textContent).toBe('Charging · 10.2 kW (wallbox)');
    expect(root.querySelector('.car')?.classList.contains('charging')).toBe(true);expect(carGlance(hass,config).charging).toBe(true);
    const charge=root.querySelectorAll<HTMLButtonElement>('.action')[2];charge.click();charge.click();await Promise.resolve();
    expect(calls).toEqual([['button','press',{entity_id:'button.vr3_laden_stopp'}]]);
    hass.states['sensor.wallbox'].state='0';card.hass=hass;
    expect(root.querySelector('.wallbox')?.textContent).toBe('Wallbox · 0 W');expect(carGlance(hass,config).charging).toBe(false);
    hass.states['sensor.wallbox'].state='unavailable';card.hass=hass;
    expect((root.querySelector('.wallbox') as HTMLElement).hidden).toBe(true);
    expect(root.querySelector('.status')?.textContent).toContain('Last update 15h ago');
  });
  test('Home supplies shared context to each car without rebuilding on unrelated updates', async () => {
    await import('../src/index');const {hass}=fleet();
    const home=document.createElement('flatwhite-home-card') as any;home.setConfig({energy:{flow:{charger:'sensor.wallbox'}}});document.body.append(home);home.hass=hass;
    const outer=home.shadowRoot.querySelector('flatwhite-tesla-card');const children=[...outer.shadowRoot.querySelectorAll('flatwhite-tesla-card')];
    expect(children[0].shadowRoot.querySelector('.wallbox').textContent).toContain('10.2 kW');expect(children[1].shadowRoot.querySelector('.wallbox').hidden).toBe(true);
    expect(home.shadowRoot.querySelector('[data-key=tesla]')?.textContent).toContain('10.2 kW (wallbox)');
    expect(home.shadowRoot.querySelector('[data-key=energy-charger]')===null).toBe(true);
    home.hass={...hass,states:{...hass.states}};expect(home.shadowRoot.querySelector('flatwhite-tesla-card')===outer).toBe(true);
    hass.states['binary_sensor.vr3_eingesteckt'].state='off';hass.states['binary_sensor.vr4_eingesteckt'].state='on';home.hass={...hass};
    expect(children[0].shadowRoot.querySelector('.wallbox').hidden).toBe(true);expect(children[1].shadowRoot.querySelector('.wallbox').textContent).toContain('10.2 kW');
    outer.shadowRoot.querySelectorAll('[role=tab]')[1].click();expect(home.shadowRoot.querySelector('[data-key=tesla]')?.textContent).toContain('Partner car');
  });
  test('Home pins an explicit charger to its device, independent of the selected tab', async () => {
    await import('../src/index');const {hass}=fleet();hass.states['binary_sensor.vr4_eingesteckt'].state='on';
    const home=document.createElement('flatwhite-home-card') as any;home.setConfig({car:{device:'car2',charger:'sensor.wallbox'}});document.body.append(home);home.hass=hass;
    const outer=home.shadowRoot.querySelector('flatwhite-tesla-card'),children=[...outer.shadowRoot.querySelectorAll('flatwhite-tesla-card')];
    expect(children[0].shadowRoot.querySelector('.wallbox').hidden).toBe(true);expect(children[1].shadowRoot.querySelector('.wallbox').hidden).toBe(false);
    outer.shadowRoot.querySelectorAll('[role=tab]')[0].click();expect(children[0].shadowRoot.querySelector('.wallbox').hidden).toBe(true);
  });
  test('per-device charger maps support separate wallboxes without leaking readings', async () => {
    await import('../src/index');const {hass}=fleet();hass.states['binary_sensor.vr4_eingesteckt'].state='on';hass.states['sensor.second_wallbox']=ent('sensor.second_wallbox','7400',{unit_of_measurement:'W'});
    const home=document.createElement('flatwhite-home-card') as any;home.setConfig({car:{device:'car2',chargers:{car1:'sensor.wallbox',car2:'sensor.second_wallbox'}}});document.body.append(home);home.hass=hass;
    const children=[...home.shadowRoot.querySelector('flatwhite-tesla-card').shadowRoot.querySelectorAll('flatwhite-tesla-card')];
    expect(children[0].shadowRoot.querySelector('.wallbox').textContent).toContain('10.2 kW');expect(children[1].shadowRoot.querySelector('.wallbox').textContent).toContain('7.4 kW');
  });
  test('Home discovers an EV device power sensor from Energy settings', async () => {
    await import('../src/index');const {hass}=fleet();hass.callWS=async(req:any)=>req.type==='energy/get_prefs'?{energy_sources:[{type:'grid',stat_energy_from:'sensor.grid_import'}],device_consumption:[{stat_consumption:'sensor.ev_energy',name:'EV charger',stat_rate:'sensor.wallbox'}]}:{};
    const home=document.createElement('flatwhite-home-card') as any;home.setConfig({});document.body.append(home);home.hass=hass;await new Promise(r=>setTimeout(r,15));
    const first=home.shadowRoot.querySelector('flatwhite-tesla-card').shadowRoot.querySelector('flatwhite-tesla-card');
    expect(first.shadowRoot.querySelector('.wallbox').textContent).toContain('10.2 kW');
  });
  test('Tesla connection vocabulary participates in safe shared association', async () => {
    const {wallboxReading}=await import('../src/car-charger');const {hass,config}=fleet();
    config.chargerContext.cars[1]={key:'car2',make:'tesla',charging:'sensor.tesla_charging'};
    hass.states['sensor.tesla_charging']=ent('sensor.tesla_charging','Disconnected');expect(wallboxReading(hass,config)?.active).toBe(true);
    hass.states['sensor.tesla_charging'].state='Complete';expect(wallboxReading(hass,config)).toBeUndefined();
    hass.states['sensor.tesla_charging'].state='No_power';expect(wallboxReading(hass,config)).toBeUndefined();
  });
  test('Energy device detection accepts EV power and a unique device power sensor, not unrelated consumption', async () => {
    const {energyChargers}=await import('../src/car-charger');const {hass}=fleet();
    const sources:any={devices:[{statistic:'sensor.ev_energy',name:'EV charger',power:'sensor.wallbox'},{statistic:'sensor.oven_energy',name:'Oven',power:'sensor.oven_power'}]};
    expect(energyChargers(hass,undefined,sources)).toEqual(['sensor.wallbox']);
    expect(energyChargers(hass,'sensor.wallbox',sources,['sensor.wallbox'])).toEqual([]);
    sources.devices=[{statistic:'sensor.ev_energy',name:'go-e Charger'}];hass.entities['sensor.ev_energy']={device_id:'goe'};hass.entities['sensor.wallbox']={device_id:'goe'};
    expect(energyChargers(hass,undefined,sources)).toEqual(['sensor.wallbox']);
    hass.states['sensor.phase_power']=ent('sensor.phase_power','500',{device_class:'power',unit_of_measurement:'W'});hass.entities['sensor.phase_power']={device_id:'goe'};
    expect(energyChargers(hass,undefined,sources)).toEqual([]);
  });
});
