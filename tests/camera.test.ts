import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import { GlobalRegistrator } from '@happy-dom/global-registrator';

GlobalRegistrator.register({ url: 'http://localhost/' });
afterAll(() => GlobalRegistrator.unregister());
afterEach(() => document.body.replaceChildren());

const { normalizeCamera, discoverCameras } = await import('../src/camera-discovery');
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

describe('Camera discovery leaves out cameras other cards show', () => {
  test('a robot vacuum\'s map and a 3D printer\'s camera are not "the camera"', () => {
    const states: Record<string, any> = {
      'vacuum.mova': ent('vacuum.mova', 'docked'), 'camera.mova_map': ent('camera.mova_map', 'idle'),
      'sensor.p1s_print_status': ent('sensor.p1s_print_status', 'finish'), 'camera.p1s_camera': ent('camera.p1s_camera', 'idle'),
    };
    const reg = (id: string, device_id: string, platform: string) => ({ entity_id: id, device_id, platform });
    const hass: any = {
      states, devices: { vac: { id: 'vac' }, prn: { id: 'prn' } }, areas: {}, floors: {},
      entities: { 'vacuum.mova': reg('vacuum.mova', 'vac', 'dreame_vacuum'), 'camera.mova_map': reg('camera.mova_map', 'vac', 'dreame_vacuum'), 'sensor.p1s_print_status': reg('sensor.p1s_print_status', 'prn', 'bambu_lab'), 'camera.p1s_camera': reg('camera.p1s_camera', 'prn', 'bambu_lab') },
    };
    expect(discover(hass).camera).toBeUndefined();
    // The printer's chamber light, in a room, is still a light.
    states['light.p1s_chamber'] = ent('light.p1s_chamber', 'off'); hass.entities['light.p1s_chamber'] = { ...reg('light.p1s_chamber', 'prn', 'bambu_lab'), area_id: 'studio' };
    hass.areas = { studio: { area_id: 'studio', name: 'Studio' } }; hass.entities = { ...hass.entities };
    expect(discover(hass).lights?.map(l => l.entity)).toEqual(['light.p1s_chamber']);
    states['camera.porch'] = ent('camera.porch', 'idle'); hass.entities['camera.porch'] = reg('camera.porch', 'porch', 'onvif');
    hass.entities = { ...hass.entities };
    expect(discover(hass).camera?.entity).toBe('camera.porch');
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
  test('turning a detection back on restores the sensitivity it had before it was turned off', () => {
    expect(onOption(ent('select.x', 'off', detectOpts) as any, 'high')).toBe('high');
    expect(onOption(ent('select.x', 'low', detectOpts) as any, 'high')).toBe('low');
    expect(onOption(ent('select.x', 'off', detectOpts) as any, 'bogus')).toBe('normal');
  });
  test('what is happening, in words', () => {
    const { hass } = tapoHass({ 'binary_sensor.garden_person_detection': 'on', 'binary_sensor.garden_motion': 'on' });
    expect(cameraEvents(hass, discover(hass).camera)).toBe('Person');
    const motionOnly = tapoHass({ 'binary_sensor.garden_motion': 'on' }).hass;
    expect(cameraEvents(motionOnly, discover(motionOnly).camera)).toBe('Motion');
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

  test('detect: after off, people turns motion back on too, with the sensitivities from before', async () => {
    localStorage.clear();
    const first = setup({ 'select.garden_motion_detection': 'low' });
    [...first.root.querySelectorAll<HTMLElement>('.segment')].find(b => b.textContent === 'Off')!.click();
    await new Promise(r => setTimeout(r, 0));
    document.body.replaceChildren();
    const { root, calls } = setup({ 'select.garden_motion_detection': 'off', 'select.garden_person_detection': 'off' });
    [...root.querySelectorAll<HTMLElement>('.segment')].find(b => b.textContent === 'People')!.click();
    await new Promise(r => setTimeout(r, 0));
    expect(calls).toEqual([
      ['select', 'select_option', { entity_id: 'select.garden_person_detection', option: 'high' }],
      ['select', 'select_option', { entity_id: 'select.garden_motion_detection', option: 'low' }],
    ]);
  });

  test('an offline camera\'s privacy button is disabled', () => {
    const { root } = setup({ 'camera.garden_hd_stream': 'unavailable' });
    expect((q(root, '.privacy') as HTMLButtonElement).disabled).toBe(true);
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


function twoCameras() {
  const { hass, calls } = tapoHass();
  const second = tapoHass().hass;
  for (const [id, state] of Object.entries<any>(second.states)) {
    if (!id.includes('garden_') || id === 'light.garden_lamp') continue;
    const next = id.replace('garden_', 'drive_');
    hass.states[next] = { ...state, entity_id: next, attributes: { ...state.attributes, friendly_name: 'Drive HD Stream' } };
    hass.entities[next] = { ...second.entities[id], entity_id: next, device_id: 'drive' };
  }
  hass.devices.drive = { id: 'drive', name: 'Drive camera' };
  return { hass, calls };
}

describe('Camera shorthand and multiple cameras', () => {
  test('prefix-only selects HD, with SD fallback when HD is absent', () => {
    const { hass } = tapoHass();
    expect(normalizeCamera(hass, { prefix: 'garden' }).entity).toBe('camera.garden_hd_stream');
    delete hass.states['camera.garden_hd_stream'];
    expect(normalizeCamera(hass, { prefix: 'garden' }).entity).toBe('camera.garden_sd_stream');
  });
  test('entity-only uses its device name, controls and event sensors', () => {
    const { hass } = twoCameras();
    const config = normalizeCamera(hass, { entity: 'camera.drive_hd_stream' });
    expect(config.name).toBe('Drive camera');
    expect(config.prefix).toBe('drive');
    expect(config.events).toContain('binary_sensor.drive_person_detection');
    expect(config.events).not.toContain('binary_sensor.garden_person_detection');
    expect(normalizeCamera(hass, { entity: 'camera.drive_hd_stream', name: 'My drive' }).name).toBe('My drive');
  });
  test('discovery deduplicates HD/SD on each device and respects exclusions', () => {
    const { hass } = twoCameras();
    expect(discoverCameras(hass).map(c => c.entity)).toEqual(['camera.garden_hd_stream', 'camera.drive_hd_stream']);
    expect(discoverCameras(hass, ['camera.drive_hd_stream', 'camera.drive_sd_stream'])).toHaveLength(1);
  });
  test('a standalone prefix-only card resolves after hass arrives', () => {
    const { hass } = tapoHass();
    const card = document.createElement('fw-camera-test') as any;
    card.setConfig({ prefix: 'garden' }); document.body.append(card); card.visible = true; card.hass = hass;
    expect(card.shadowRoot.querySelector('h2').textContent).toBe('Garden camera');
    expect(card.shadowRoot.querySelector('.snapshot').src).toContain('camera.garden_hd_stream');
  });
  test('tabs isolate controls and immediately stop inactive streams, even with stale visible intersections', async () => {
    const { hass, calls } = twoCameras();
    const group = document.createElement('fw-camera-test') as any;
    group.setConfig({ cameras: [{ entity: 'camera.garden_hd_stream' }, { entity: 'camera.drive_hd_stream' }] });
    document.body.append(group); group.hass = hass;
    const children = [...group.shadowRoot.querySelectorAll('fw-camera-test')] as any[];
    children.forEach(c => { c.visible = true; c.hass = hass; });
    expect(children[0].shadowRoot.querySelector('.snapshot')).not.toBeNull();
    expect(children[1].shadowRoot.querySelector('.snapshot')).toBeNull();
    const tabs = group.shadowRoot.querySelectorAll('[role=tab]');
    expect(group.selectEntity('camera.missing')).toBe(false);
    expect(group.selectEntity('camera.drive_hd_stream')).toBe(true);
    expect(children[1].dataset.cameraEntity).toBe('camera.drive_hd_stream');
    expect(children[0].shadowRoot.querySelector('.snapshot')).toBeNull();
    expect(children[1].shadowRoot.querySelector('.snapshot')).not.toBeNull();
    children[0].hass = hass;
    expect(children[0].shadowRoot.querySelector('.snapshot')).toBeNull();
    children[1].shadowRoot.querySelector('.move-left').click();
    await new Promise(r => setTimeout(r, 0));
    expect(calls).toEqual([['button', 'press', { entity_id: 'button.drive_move_left' }]]);
    expect(tabs[1].getAttribute('aria-selected')).toBe('true');
    tabs[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    expect(children[1].shadowRoot.querySelector('.snapshot')).toBeNull();
    expect(tabs[0].getAttribute('aria-selected')).toBe('true');
  });
  test('a horizontal swipe changes camera, vertical scrolling and control gestures do not', () => {
    const { hass } = twoCameras();
    const group = document.createElement('fw-camera-test') as any;
    group.setConfig({ cameras: discoverCameras(hass) }); document.body.append(group); group.hass = hass;
    const panel = group.shadowRoot.querySelector('.camera-panels');
    const gesture = (target: EventTarget, dx: number, dy: number) => {
      const start = new Event('touchstart', { bubbles: true, composed: true }); Object.assign(start, { touches: [{clientX: 200, clientY: 100}] }); target.dispatchEvent(start);
      const end = new Event('touchend', { bubbles: true, composed: true }); Object.assign(end, { touches: [], changedTouches: [{clientX: 200 + dx, clientY: 100 + dy}] }); target.dispatchEvent(end);
    };
    gesture(panel, -100, 0); expect(group.activeConfig.entity).toBe('camera.drive_hd_stream');
    gesture(panel, 10, 100); expect(group.activeConfig.entity).toBe('camera.drive_hd_stream');
    const child = group.shadowRoot.querySelectorAll('fw-camera-test')[1];
    gesture(child.shadowRoot.querySelector('.move-left'), 100, 0); expect(group.activeConfig.entity).toBe('camera.drive_hd_stream');
    gesture(panel, 100, 0); expect(group.activeConfig.entity).toBe('camera.garden_hd_stream');
  });
  test('grid displays both cameras but offscreen cameras stop streaming', () => {
    const { hass } = twoCameras();
    const group = document.createElement('fw-camera-test') as any;
    group.setConfig({ cameras: discoverCameras(hass), layout: 'grid' }); document.body.append(group); group.hass = hass;
    const children = [...group.shadowRoot.querySelectorAll('fw-camera-test')] as any[];
    children.forEach(c => { c.visible = true; c.hass = hass; });
    expect(children.every(c => !c.hidden && c.shadowRoot.querySelector('.snapshot'))).toBe(true);
    children[1].visible = false; children[1].hass = hass;
    expect(children[1].shadowRoot.querySelector('.snapshot')).toBeNull();
    expect(children[0].shadowRoot.querySelector('.snapshot')).not.toBeNull();
    group.remove();
    expect(children[0].shadowRoot.querySelector('.snapshot')).toBeNull();
  });
});


describe('Camera stream element ownership', () => {
  test('the native HA stream is removed from the previous tab before another begins', () => {
    let live = 0, maximumLive = 0;
    if (!customElements.get('ha-camera-stream')) customElements.define('ha-camera-stream', class extends HTMLElement {
      connectedCallback() { live++; maximumLive = Math.max(maximumLive, live); }
      disconnectedCallback() { live--; }
    });
    const { hass } = twoCameras();
    const group = document.createElement('fw-camera-test') as any;
    group.setConfig({ cameras: discoverCameras(hass) }); document.body.append(group); group.hass = hass;
    const children = [...group.shadowRoot.querySelectorAll('fw-camera-test')] as any[];
    children.forEach(c => { c.visible = true; c.hass = hass; });
    const first = children[0].shadowRoot.querySelector('ha-camera-stream');
    expect(first.stateObj.entity_id).toBe('camera.garden_hd_stream');
    expect(children[1].shadowRoot.querySelector('ha-camera-stream')).toBeNull();
    group.shadowRoot.querySelectorAll('[role=tab]')[1].click();
    expect(first.isConnected).toBe(false);
    expect(children[0].shadowRoot.querySelector('ha-camera-stream')).toBeNull();
    expect(children[1].shadowRoot.querySelector('ha-camera-stream').stateObj.entity_id).toBe('camera.drive_hd_stream');
    group.shadowRoot.querySelectorAll('[role=tab]')[0].click();
    expect(children[1].shadowRoot.querySelector('ha-camera-stream')).toBeNull();
    expect(children[0].shadowRoot.querySelector('ha-camera-stream').stateObj.entity_id).toBe('camera.garden_hd_stream');
    expect(maximumLive).toBe(1);
    expect(live).toBe(1);
    const tab = group.shadowRoot.querySelector('[role=tab]');
    const label = tab.firstChild;
    group.hass = { ...hass };
    expect(tab.firstChild).toBe(label);
    group.remove(); expect(live).toBe(0);
  });
});
