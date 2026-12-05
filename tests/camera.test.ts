import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import { GlobalRegistrator } from '@happy-dom/global-registrator';

GlobalRegistrator.register({ url: 'http://localhost/' });
afterAll(() => GlobalRegistrator.unregister());
afterEach(() => document.body.replaceChildren());

const { discover } = await import('../src/discover');
const { FlatwhiteCameraCard, detectState, onOption, cameraEvents } = await import('../src/camera');
customElements.define('fw-camera-test', FlatwhiteCameraCard);

const ent = (entity_id: string, state: string, attributes: Record<string, unknown> = {}) => ({ entity_id, state, attributes });
const detectOpts = { options: ['high', 'normal', 'low', 'off'] };

/** A Tapo C225 called "garden", with its floodlight and speaker, plus an ordinary lamp in the same area. */
function tapoHass(over: Record<string, string> = {}) {
  const rows: [string, string, Record<string, unknown>?, string?][] = [
    ['camera.garden_hd_stream', 'idle', { friendly_name: 'Garden HD Stream', access_token: 'abc' }],
    ['camera.garden_sd_stream', 'idle', { access_token: 'abc' }],
    ['switch.garden_privacy', 'off'],
    ['button.garden_move_up', 'unknown'], ['button.garden_move_down', 'unknown'], ['button.garden_move_left', 'unknown'], ['button.garden_move_right', 'unknown'],
    ['select.garden_move_to_preset', 'unknown', { options: ['Gate', 'Shed'] }],
    ['select.garden_motion_detection', 'normal', detectOpts], ['select.garden_person_detection', 'high', detectOpts], ['select.garden_pet_detection', 'off', detectOpts],
    ['binary_sensor.garden_person_detection', 'off', { device_class: 'occupancy' }],
    ['binary_sensor.garden_motion', 'off', { device_class: 'motion' }],
    ['light.garden_floodlight_timed', 'off'],
    ['media_player.garden_speaker', 'idle'],
    ['light.garden_lamp', 'on', {}, 'hue'],
  ];
  const calls: unknown[][] = [];
  return {
    calls,
    hass: {
      states: Object.fromEntries(rows.map(([id, state, attrs]) => [id, ent(id, over[id] ?? state, attrs)])),
      entities: Object.fromEntries(rows.map(([id, , , platform]) => [id, { entity_id: id, platform: platform ?? 'tapo_control', device_id: platform ? 'lamp' : 'cam', area_id: 'garden' }])),
      devices: { cam: { id: 'cam', name: 'Garden camera', area_id: 'garden' }, lamp: { id: 'lamp', area_id: 'garden' } },
      areas: { garden: { area_id: 'garden', name: 'Garden' } }, floors: {},
      connection: { connected: true }, locale: { language: 'en-IE' },
      callService: async (...a: unknown[]) => { calls.push(a); },
    } as any,
  };
}

describe('Camera discovery', () => {
  test('a Tapo camera with its prefix and event sensors; its floodlight and speaker stay out of Lights and Listening', () => {
    const found = discover(tapoHass().hass);
    expect(found.camera).toEqual({ entity: 'camera.garden_hd_stream', prefix: 'garden', name: 'Garden camera', events: ['binary_sensor.garden_person_detection', 'binary_sensor.garden_motion'] });
    expect(found.placement?.camera).toBe('garden');
    expect(found.lights?.map(l => l.entity)).toEqual(['light.garden_lamp']);
    expect(found.media).toBeUndefined();
  });
});

describe('Camera helpers', () => {
  test('detection as one choice', () => {
    expect(detectState('high', 'off')).toBe('people');
    expect(detectState('off', 'low')).toBe('pets');
    expect(detectState('normal', 'normal')).toBe('both');
    expect(detectState('off', 'unavailable')).toBe('off');
  });
  test('turning a detection on keeps its sensitivity, else normal', () => {
    expect(onOption(ent('select.x', 'low', detectOpts) as any)).toBe('low');
    expect(onOption(ent('select.x', 'off', detectOpts) as any)).toBe('normal');
    expect(onOption(ent('select.x', 'off', { options: ['on', 'off'] }) as any)).toBe('on');
  });
  test('what is happening, in words', () => {
    const { hass } = tapoHass({ 'binary_sensor.garden_person_detection': 'on', 'binary_sensor.garden_motion': 'on' });
    expect(cameraEvents(hass, discover(hass).camera)).toBe('Person and motion');
    expect(cameraEvents(tapoHass().hass, discover(tapoHass().hass).camera)).toBe('');
  });
});

describe('Camera card', () => {
  const setup = (over: Record<string, string> = {}, visible = true) => {
    const { hass, calls } = tapoHass(over);
    const card = document.createElement('fw-camera-test') as any;
    card.setConfig(discover(hass).camera);
    document.body.append(card);
    card.visible = visible;
    card.hass = hass;
    return { card, calls, root: card.shadowRoot as ShadowRoot };
  };
  const q = (root: ShadowRoot, sel: string) => root.querySelector<HTMLElement>(sel)!;

  test('live, with a snapshot when Home Assistant\'s stream element isn\'t there', () => {
    const { root } = setup();
    expect(q(root, 'h2').textContent).toBe('Garden camera');
    expect(q(root, '.status').textContent).toBe('Live');
    expect(q(root, '.snapshot').getAttribute('src')).toStartWith('/api/camera_proxy/camera.garden_hd_stream?token=abc&t=');
    expect(q(root, '.veil').hidden).toBe(true);
    expect([...root.querySelectorAll('.move')].filter(b => !(b as HTMLElement).hidden).length).toBe(4);
    expect([...root.querySelectorAll('select option')].map(o => o.textContent)).toEqual(['Saved position…', 'Gate', 'Shed']);
    expect(q(root, '.segment.selected').textContent).toBe('People');
  });

  test('nothing streams while the card is off screen', () => {
    const { root } = setup({}, false);
    expect(root.querySelector('.snapshot')).toBeNull();
  });

  test('privacy: no stream, a veil, no pan / tilt', () => {
    const { root } = setup({ 'switch.garden_privacy': 'on' });
    expect(root.querySelector('.snapshot')).toBeNull();
    expect(q(root, '.veil').hidden).toBe(false);
    expect(q(root, '.veil-text').textContent).toBe('Privacy mode is on');
    expect(q(root, '.status').textContent).toBe('Privacy mode on');
    expect((q(root, '.move-left') as HTMLButtonElement).disabled).toBe(true);
    expect(q(root, '.privacy').getAttribute('aria-pressed')).toBe('true');
  });

  test('buttons call the right services', async () => {
    const { root, calls } = setup();
    q(root, '.move-left').click();
    await Promise.resolve(); await Promise.resolve();
    q(root, '.privacy').click();
    await Promise.resolve(); await Promise.resolve();
    expect(calls).toEqual([
      ['button', 'press', { entity_id: 'button.garden_move_left' }],
      ['switch', 'turn_on', { entity_id: 'switch.garden_privacy' }],
    ]);
  });

  test('detect: both keeps person\'s sensitivity and turns pets on; off turns every detection off', async () => {
    const { root, calls } = setup();
    const seg = (label: string) => [...root.querySelectorAll<HTMLElement>('.segment')].find(b => b.textContent === label)!;
    seg('Both').click();
    await new Promise(r => setTimeout(r, 0));
    expect(calls).toEqual([['select', 'select_option', { entity_id: 'select.garden_pet_detection', option: 'normal' }]]);
    calls.length = 0;
    seg('Off').click();
    await new Promise(r => setTimeout(r, 0));
    expect(calls).toEqual([
      ['select', 'select_option', { entity_id: 'select.garden_person_detection', option: 'off' }],
      ['select', 'select_option', { entity_id: 'select.garden_motion_detection', option: 'off' }],
    ]);
  });

  test('any other camera: just the live view', () => {
    const card = document.createElement('fw-camera-test') as any;
    card.setConfig({ entity: 'camera.door' });
    document.body.append(card);
    card.visible = true;
    card.hass = { states: { 'camera.door': ent('camera.door', 'idle', { friendly_name: 'Door', access_token: 't' }) }, connection: { connected: true }, callService: async () => {} };
    const root = card.shadowRoot as ShadowRoot;
    expect(q(root, 'h2').textContent).toBe('Door');
    expect(q(root, '.privacy').hidden).toBe(true);
    expect(q(root, '.controls').hidden).toBe(true);
    expect(root.querySelector('.snapshot')).not.toBeNull();
  });
});
