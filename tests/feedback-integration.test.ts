import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import { GlobalRegistrator } from '@happy-dom/global-registrator';

GlobalRegistrator.register({ url: 'http://localhost/lovelace/0' });
afterAll(() => GlobalRegistrator.unregister());
afterEach(() => { document.body.replaceChildren(); sessionStorage.clear(); localStorage.clear(); });

// Register these classes directly: importing index here would cache its side effects
// before another test file creates its own isolated Happy DOM registry.
const { FlatwhiteHomeCard } = await import('../src/home');
const { FlatwhiteCameraCard } = await import('../src/camera');
customElements.define('flatwhite-home-card', FlatwhiteHomeCard);
customElements.define('flatwhite-camera-card', FlatwhiteCameraCard);
if (!customElements.get('ha-camera-stream')) customElements.define('ha-camera-stream', class extends HTMLElement {});
const HOME = 'custom:flatwhite-home-card';
const settle = async () => { for (let i = 0; i < 10; i++) await new Promise(resolve => setTimeout(resolve, 0)); };
const entity = (entity_id: string, state: string, attributes = {}) => ({ entity_id, state, attributes });

function fixture(config: Record<string, unknown> = {}) {
  const calls: unknown[][] = [], ws: Record<string, any>[] = [];
  const states: Record<string, any> = {}, entities: Record<string, any> = {}, devices: Record<string, any> = {};
  for (const prefix of ['garden', 'porch']) {
    devices[prefix] = { id: prefix, name: `${prefix === 'garden' ? 'Garden' : 'Porch'} camera`, area_id: prefix };
    for (const [id, state, attrs] of [
      [`camera.${prefix}_hd_stream`, 'idle', { friendly_name: `${prefix} HD Stream`, access_token: prefix }],
      [`camera.${prefix}_sd_stream`, 'idle', {}],
      [`switch.${prefix}_privacy`, 'off', {}],
      [`button.${prefix}_move_left`, 'unknown', {}],
    ] as const) {
      states[id] = entity(id, state, attrs);
      entities[id] = { entity_id: id, platform: 'tapo_control', device_id: prefix };
    }
  }
  states['light.kitchen'] = entity('light.kitchen', 'on', { brightness: 128, supported_color_modes: ['brightness'] });
  states['light.office'] = entity('light.office', 'off', { supported_color_modes: ['onoff'] });
  let dashboard = { views: [{ cards: [{ type: HOME, ...config }] }] };
  const hass: any = {
    states, entities, devices, areas: { garden: { area_id: 'garden', name: 'Garden' }, porch: { area_id: 'porch', name: 'Porch' } }, floors: {},
    user: { name: 'Tester', is_admin: true }, locale: { language: 'en-IE' }, themes: { darkMode: false }, connection: { connected: true },
    callService: async (...args: unknown[]) => { calls.push(args); },
    callWS: async (message: Record<string, any>) => {
      ws.push(message);
      if (message.type === 'energy/get_prefs') return {};
      if (message.type === 'lovelace/config') return structuredClone(dashboard);
      if (message.type === 'lovelace/config/save') { dashboard = structuredClone(message.config); return null; }
      return [];
    },
  };
  const card = document.createElement('flatwhite-home-card') as any;
  card.setConfig(config);
  document.body.append(card);
  card.hass = hass;
  return { card, root: card.shadowRoot as ShadowRoot, hass, calls, ws };
}
const camera = (root: ShadowRoot): any => root.querySelector('flatwhite-camera-card');
const leaves = (group: any): any[] => [...group.shadowRoot.querySelectorAll('flatwhite-camera-card')];
// Happy DOM has no layout. Explicitly mark leaf cameras visible while retaining production
// tab gating, so this also proves a hidden tab cannot stream even if visibility arrives late.
function showLeaves(group: any, hass: any) {
  for (const child of leaves(group)) { child.visible = true; child.hass = hass; }
}
const streamIds = (group: any) => leaves(group).flatMap(child => [...child.shadowRoot.querySelectorAll('ha-camera-stream')].map((stream: any) => stream.stateObj.entity_id));

describe('camera feedback through the Home card', () => {
  for (const shorthand of [{ prefix: 'garden' }, { entity: 'camera.garden_hd_stream' }]) {
    test(`resolves ${Object.keys(shorthand)[0]}-only configuration into the right title, stream and controls`, async () => {
      const { root, hass, calls } = fixture({ discover: false, camera: shorthand });
      const card = camera(root);
      expect(card).not.toBeNull();
      card.visible = true; card.hass = hass;
      expect(card.shadowRoot.querySelector('h2').textContent).toBe('Garden camera');
      expect(card.shadowRoot.querySelector('ha-camera-stream').stateObj.entity_id).toBe('camera.garden_hd_stream');
      card.shadowRoot.querySelector('.move-left').click();
      await settle();
      expect(calls).toEqual([['button', 'press', { entity_id: 'button.garden_move_left' }]]);
    });
  }

  test('discovers one HD stream per device and switches between two isolated camera tabs', async () => {
    const { card: home, root, hass, calls } = fixture();
    await settle();
    const group = camera(root);
    const children = leaves(group);
    const tabs = [...group.shadowRoot.querySelectorAll('[role=tab]')] as HTMLButtonElement[];
    expect(children).toHaveLength(2);
    expect(tabs.map(tab => tab.textContent)).toEqual(['Garden camera', 'Porch camera']);
    showLeaves(group, hass);
    expect(streamIds(group)).toEqual(['camera.garden_hd_stream']);
    tabs[1].click();
    expect(streamIds(group)).toEqual(['camera.porch_hd_stream']);
    expect(children[0].hidden).toBe(true);
    children[1].shadowRoot.querySelector('.move-left').click();
    await settle();
    expect(calls).toEqual([['button', 'press', { entity_id: 'button.porch_move_left' }]]);
    home.hass = { ...hass, states: { ...hass.states } };
    expect(camera(root).activeConfig.entity).toBe('camera.porch_hd_stream');
  });

  const openRoom = (root: ShadowRoot, name: string) => {
    const nav = [...root.querySelectorAll<HTMLButtonElement>('.nav-item')].find(button => button.querySelector('.nav-name')?.textContent === name);
    expect(nav).toBeDefined();
    nav!.click();
  };

  test('an explicitly selected second camera belongs to its own room instead of the first discovered camera room', async () => {
    const { root } = fixture({ camera: { prefix: 'porch' } });
    await settle();
    expect(camera(root).activeConfig.entity).toBe('camera.porch_hd_stream');
    openRoom(root, 'Garden');
    expect(camera(root)).toBeNull();
    openRoom(root, 'Porch');
    expect(camera(root)?.activeConfig.entity).toBe('camera.porch_hd_stream');
  });

  test('explicit selection does not change discovery placement in another dashboard card', async () => {
    const {hass}=fixture({camera:{prefix:'porch'}});
    const other=document.createElement('flatwhite-home-card') as any;other.setConfig({});document.body.append(other);other.hass=hass;
    await settle();const root=other.shadowRoot as ShadowRoot;
    openRoom(root,'Garden');expect(camera(root)).not.toBeNull();
    openRoom(root,'Porch');expect(camera(root)?.activeConfig.entity).toBe('camera.porch_hd_stream');
  });

  test('an explicit room placement overrides the selected camera device area', async () => {
    const { root } = fixture({ camera: { entity: 'camera.porch_hd_stream' }, placement: { camera: 'garden' } });
    await settle();
    openRoom(root, 'Garden');
    expect(camera(root)?.activeConfig.entity).toBe('camera.porch_hd_stream');
    openRoom(root, 'Porch');
    expect(camera(root)).toBeNull();
  });

  test('overview retains all cameras and its selection while each room shows only its cameras', async () => {
    const {root,card,hass}=fixture({camera:[{prefix:'porch'},{prefix:'garden'}]});await settle();
    camera(root).shadowRoot.querySelectorAll('[role=tab]')[1].click();
    expect(camera(root).activeConfig.entity).toBe('camera.garden_hd_stream');
    openRoom(root,'Porch');expect(camera(root).activeConfig.entity).toBe('camera.porch_hd_stream');
    expect(leaves(camera(root))).toHaveLength(0);
    openRoom(root,'Garden');expect(camera(root).activeConfig.entity).toBe('camera.garden_hd_stream');
    openRoom(root,'Overview');expect(leaves(camera(root))).toHaveLength(2);
    expect(camera(root).activeConfig.entity).toBe('camera.garden_hd_stream');
    const group=camera(root);card.hass={...hass,states:{...hass.states}};expect(camera(root)).toBe(group);
  });

  test('entity area overrides device area and explicit camera room overrides both', async () => {
    const {root,card,hass}=fixture();hass.entities['camera.porch_hd_stream'].area_id='garden';card.hass={...hass};
    openRoom(root,'Garden');expect(leaves(camera(root))).toHaveLength(2);
    openRoom(root,'Porch');expect(camera(root)).toBeNull();
    card.setConfig({camera:[{prefix:'porch',room:'porch'},{prefix:'garden',room:'none'}]});card.hass=hass;
    openRoom(root,'Porch');expect(camera(root).activeConfig.entity).toBe('camera.porch_hd_stream');
    openRoom(root,'Garden');expect(camera(root)).toBeNull();
    openRoom(root,'Overview');expect(leaves(camera(root))).toHaveLength(2);
  });

  test('a live area reassignment removes the camera from the room currently open', async () => {
    const {root,card,hass}=fixture();hass.entities['light.kitchen']={area_id:'porch'};
    card.hass={...hass,entities:{...hass.entities}};await settle();openRoom(root,'Porch');
    expect(camera(root).activeConfig.entity).toBe('camera.porch_hd_stream');
    const entities={...hass.entities,'camera.porch_hd_stream':{...hass.entities['camera.porch_hd_stream'],area_id:'garden'}};
    card.hass={...hass,entities};expect(camera(root)===null).toBe(true);
    openRoom(root,'Garden');expect(leaves(camera(root))).toHaveLength(2);
  });

  test('per-camera room can add an otherwise unused HA area and works without discovery', async () => {
    const {root,card,hass}=fixture();hass.areas.kitchen={area_id:'kitchen',name:'Kitchen'};
    card.setConfig({camera:[{prefix:'porch',room:'kitchen'},{prefix:'garden'}]});card.hass=hass;
    openRoom(root,'Kitchen');expect(camera(root).activeConfig.entity).toBe('camera.porch_hd_stream');
    card.setConfig({discover:false,rooms:[{id:'kitchen',name:'Kitchen',icon:'mdi:home'}],camera:[{prefix:'porch',room:'kitchen'},{prefix:'garden'}]});card.hass=hass;
    openRoom(root,'Kitchen');expect(camera(root).activeConfig.entity).toBe('camera.porch_hd_stream');
  });

  test('an explicit camera array renders both streams in grid layout with individual controls', async () => {
    const { root, hass, calls } = fixture({ discover: false, camera: [{ prefix: 'garden' }, { entity: 'camera.porch_hd_stream' }], camera_layout: 'grid' });
    const group = camera(root);
    expect(group.shadowRoot.querySelector('.camera-grid')).not.toBeNull();
    expect(group.shadowRoot.querySelector('[role=tablist]')).toBeNull();
    showLeaves(group, hass);
    expect(streamIds(group)).toEqual(['camera.garden_hd_stream', 'camera.porch_hd_stream']);
    const children = leaves(group);
    children[1].shadowRoot.querySelector('.privacy').click();
    await settle();
    expect(calls).toEqual([['switch', 'turn_on', { entity_id: 'switch.porch_privacy' }]]);
    children[0].visible = false; children[0].hass = hass;
    expect(streamIds(group)).toEqual(['camera.porch_hd_stream']);
  });
});

describe('lights grouping through Home Customise', () => {
  test('previews grouping, saves it, and restores the default without a saved override', async () => {
    const config = {
      discover: false, name: 'My home',
      rooms: [{ id: 'kitchen', name: 'Kitchen', icon: 'mdi:home' }, { id: 'office', name: 'Office', icon: 'mdi:home' }],
      lights: [{ entity: 'light.kitchen', name: 'Kitchen', room: 'kitchen' }, { entity: 'light.office', name: 'Office', room: 'office' }],
    };
    const { card, root, ws, hass } = fixture(config);
    expect(root.querySelectorAll('.light-group')).toHaveLength(0);
    root.querySelector<HTMLButtonElement>('.customise-button')!.click();
    let input = root.querySelector<HTMLInputElement>('.lights-grouping')!;
    expect(input.checked).toBe(false);
    input.click();
    input = root.querySelector<HTMLInputElement>('.lights-grouping')!;
    expect(input.checked).toBe(true);
    expect([...root.querySelectorAll('.light-group h3')].map(node => node.textContent)).toEqual(['Kitchen', 'Office']);
    expect(root.activeElement).toBe(input);
    root.querySelector<HTMLButtonElement>('.customise-action.primary')!.click();
    await settle();
    expect(card.customising).toBe(false);
    expect(root.querySelectorAll('.light-group')).toHaveLength(2);
    const firstSave = ws.find(message => message.type === 'lovelace/config/save')!;
    expect(firstSave.config.views[0].cards[0]).toEqual({ type: HOME, ...config, lights_grouping: 'room' });
    // HA subsequently pushes the saved card config back to Home.
    card.setConfig(firstSave.config.views[0].cards[0]); card.hass = hass;
    root.querySelector<HTMLButtonElement>('.customise-button')!.click();
    expect(root.querySelector<HTMLInputElement>('.lights-grouping')!.checked).toBe(true);
    root.querySelector<HTMLInputElement>('.lights-grouping')!.click();
    expect(root.querySelectorAll('.light-group')).toHaveLength(0);
    root.querySelector<HTMLButtonElement>('.customise-action.primary')!.click();
    await settle();
    const saves = ws.filter(message => message.type === 'lovelace/config/save');
    expect(saves).toHaveLength(2);
    expect(saves[1].config.views[0].cards[0]).toEqual({ type: HOME, ...config });
    expect(sessionStorage.length).toBe(0);
  });
});
