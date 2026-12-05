import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import { GlobalRegistrator } from '@happy-dom/global-registrator';

GlobalRegistrator.register({ url: 'http://localhost/' });
afterAll(() => GlobalRegistrator.unregister());
afterEach(() => document.body.replaceChildren());

const { discover } = await import('../src/discover');
const { FlatwhiteTeslaCard, carGlance, carIds, chargeState } = await import('../src/tesla');
customElements.define('fw-car-test', FlatwhiteTeslaCard);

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
    const card = document.createElement('fw-car-test') as any;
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

describe('Car card with a Tesla (unchanged)', () => {
  test('prefix entities, six actions, Tesla charging text', () => {
    const states = Object.fromEntries([
      ent('sensor.m3_battery_level', '55'), ent('sensor.m3_battery_range', '300', { unit_of_measurement: 'km' }),
      ent('number.m3_charge_limit', '90'), ent('sensor.m3_charging', 'charging'), ent('sensor.m3_charger_power', '11'),
      ent('binary_sensor.m3_status', 'on'), ent('lock.m3_lock', 'locked'), ent('switch.m3_sentry_mode', 'on'),
    ].map(e => [e.entity_id, e]));
    const card = document.createElement('fw-car-test') as any;
    card.setConfig({ prefix: 'm3', name: 'Model 3' });
    document.body.append(card);
    card.hass = { states, connection: { connected: true }, callService: async () => {} };
    const root = card.shadowRoot as ShadowRoot;
    expect(root.querySelector('.status')?.textContent).toBe('Awake · Locked · Sentry on');
    expect(root.querySelector('.charge')?.textContent).toBe('Charging · 11 kW');
    expect([...root.querySelectorAll('.action .label')].map(n => n.textContent)).toEqual(['Locked', 'Climate', 'Sentry', 'Charge port', 'Frunk', 'Flash']);
  });
});
