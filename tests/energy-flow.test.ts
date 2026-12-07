import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import { GlobalRegistrator } from '@happy-dom/global-registrator';
GlobalRegistrator.register({ url: 'http://localhost/' });
afterAll(() => GlobalRegistrator.unregister());
afterEach(() => document.body.replaceChildren());
const { energyFromPreferences, liveEnergy, energyTotals, energyActivity } = await import('../src/energy-sources');
const { FlatwhiteEnergyCard } = await import('../src/energy');
customElements.define('flatwhite-energy-card', FlatwhiteEnergyCard);
const prefs = {
  energy_sources: [
    { type: 'grid', stat_energy_from: 'sensor.import', stat_energy_to: 'sensor.export', stat_rate: 'sensor.grid_power' },
    { type: 'solar', stat_energy_from: 'sensor.solar_energy' },
    { type: 'battery', stat_energy_from: 'sensor.discharge', stat_energy_to: 'sensor.charge', stat_soc: 'sensor.soc' },
  ], device_consumption: [{ stat_consumption: 'sensor.ev_energy', name: 'EV charger' }],
};
const settings = () => energyFromPreferences(prefs)!;
function fixture() {
  const entity = (id: string, state: string, unit = 'W') => ({ entity_id: id, state, attributes: { unit_of_measurement: unit } });
  const requests: any[] = [];
  const now = new Date(); now.setHours(0, 0, 0, 0); const day = +now - 86400000;
  const values: Record<string, number> = { 'sensor.import': 2, 'sensor.export': 1, 'sensor.solar_energy': 6, 'sensor.discharge': 1, 'sensor.charge': 2, 'sensor.ev_energy': 1 };
  let reject = false;
  const hass: any = {
    states: Object.fromEntries([entity('sensor.grid_power', '-200'), entity('sensor.sun', '1.2', 'kW'), entity('sensor.pack', '-500'), entity('sensor.soc', '64', '%'), entity('sensor.wallbox', '11000')].map(e => [e.entity_id, e])),
    connection: { connected: true }, locale: { language: 'en-IE' }, callService: async () => {},
    callWS: async (req: any) => { requests.push(req); if (reject) throw Error('Statistics offline'); return Object.fromEntries(req.statistic_ids.map((id: string) => [id, Array.from({ length: 24 }, (_, i) => ({ start: day + i * 3600000, change: (values[id] || 0) / 24 }))])); },
  };
  return { hass, requests, day, fail(value: boolean) { reject = value; } };
}
const config = () => ({ ...settings(), flow: { solar: 'sensor.sun', battery: 'sensor.pack', charger: 'sensor.wallbox' } });
const settle = () => new Promise(resolve => setTimeout(resolve, 10));

describe('Energy source discovery and live power', () => {
  test('reads all sources and devices, retaining external statistic IDs', () => {
    const found = settings();
    expect(found.sources.solar).toEqual(['sensor.solar_energy']);
    expect(found.sources.charge).toEqual(['sensor.charge']);
    expect(found.sources.devices).toEqual([{ statistic: 'sensor.ev_energy', name: 'EV charger', power: undefined }]);
    expect(energyFromPreferences({ energy_sources: [{ type: 'grid', flow_from: [{ stat_energy_from: 'external:meter', stat_cost: 'external:cost' }], flow_to: [{ stat_energy_to: 'external:export' }] }] })?.statistic).toBe('external:meter');
  });
  test('converts kW to W, applies signed battery/grid balance and avoids double-counting EV', () => {
    const { hass } = fixture();
    expect(liveEnergy(hass, config())).toEqual({ grid: -200, solar: 1200, battery: -500, home: 500, charger: 11000, level: 64 });
    expect(energyActivity(hass, config()).map(a => a.key)).toEqual(['solar', 'battery', 'export', 'charger']);
  });
  test('inverts raw battery signs without a template and retains unavailable readings', () => {
    const {hass}=fixture(); const cfg={...config(),flow:{...config().flow,battery_invert:true}};
    hass.states['sensor.pack'].state='500';
    expect(liveEnergy(hass,cfg).battery).toBe(-500);
    expect(liveEnergy(hass,cfg).home).toBe(500);
    hass.states['sensor.pack'].state='unavailable';
    expect(liveEnergy(hass,cfg).battery).toBeUndefined();
  });
  test('missing or unavailable source sensors suppress derived home load', () => {
    const { hass } = fixture();
    expect(liveEnergy(hass, settings()).home).toBeUndefined();
    hass.states['sensor.sun'].state = 'unavailable';
    expect(liveEnergy(hass, config()).solar).toBeUndefined();
    expect(liveEnergy(hass, config()).home).toBeUndefined();
    hass.connection.connected = false;
    expect(liveEnergy(hass, config()).level).toBeUndefined();
    expect(energyActivity(hass, config())).toEqual([]);
  });
  test('supports multi-grid and directional battery statistics and power', () => {
    const found = energyFromPreferences({ energy_sources: [
      { type: 'grid', stat_energy_from: 'one' }, { type: 'grid', stat_energy_from: 'two' },
      { type: 'battery', stat_energy_from_grid: 'charge_grid', stat_energy_from_solar: 'charge_solar', stat_energy_to_home: 'to_home', stat_energy_to_grid: 'to_grid', power_config: { stat_rate_to_home: 'sensor.out', stat_rate_from_grid: 'sensor.in' } },
    ] })!;
    expect(found.sources.grid).toEqual(['one', 'two']);
    expect(found.sources.discharge).toEqual(['to_home', 'to_grid']);
    const { hass } = fixture(); hass.states['sensor.out'] = { state: '1000', attributes: { unit_of_measurement: 'W' } }; hass.states['sensor.in'] = { state: '1.5', attributes: { unit_of_measurement: 'kW' } };
    expect(liveEnergy(hass, found).battery).toBe(-500);
  });
});

describe('Energy accounting over matching periods', () => {
  const from = 1000000000, to = from + 7200000;
  const series = (values: Record<string, number>) => Object.fromEntries(Object.entries(values).map(([id, change]) => [id, [{ start: from, change }]]));
  test('solar and battery contribute to home and EV is not added twice', () => {
    const totals = energyTotals(settings().sources, series({ 'sensor.import': 2, 'sensor.export': 1, 'sensor.solar_energy': 6, 'sensor.discharge': 1, 'sensor.charge': 2, 'sensor.ev_energy': 1 }), from, to);
    expect(totals.home).toBe(6); expect(totals.sufficiency).toBeCloseTo(66.6667, 3); expect(totals.devices[0].value).toBe(1);
  });
  test('grid charging a battery does not count as direct household use', () => {
    const totals = energyTotals(settings().sources, series({ 'sensor.import': 5, 'sensor.export': 0, 'sensor.solar_energy': 0, 'sensor.discharge': 0, 'sensor.charge': 3 }), from, to);
    expect(totals.home).toBe(2); expect(totals.sufficiency).toBe(0);
  });
  test('only leading solar gaps can be assumed zero, while ESB grid delays stay unavailable', () => {
    const all=series({'sensor.import':1,'sensor.export':0,'sensor.solar_energy':2,'sensor.discharge':0,'sensor.charge':0});
    for(const rows of Object.values(all))rows.push({...rows[0],start:from+3600000});
    all['sensor.solar_energy'].shift();
    const result=energyTotals(settings().sources,all,from,to);
    expect(result.aligned).toBe(true);expect(result.assumedSolarZero).toBe(true);expect(result.home).toBe(4);
    all['sensor.import'].shift();
    expect(energyTotals(settings().sources,all,from,to).aligned).toBe(false);
    all['sensor.import'].unshift({start:from,change:1});
    all['sensor.solar_energy']=[{start:from,change:2}];
    expect(energyTotals(settings().sources,all,from,to).aligned).toBe(false);
  });
  test('zero is a real reading, missing/delayed readings are not zero', () => {
    const all = series({ 'sensor.import': 0, 'sensor.export': 0, 'sensor.solar_energy': 2, 'sensor.discharge': 0, 'sensor.charge': 0 });
    expect(energyTotals(settings().sources, all, from, to).home).toBe(2);
    all['sensor.solar_energy'][0].start += 3600000;
    const mixed = energyTotals(settings().sources, all, from, to);
    expect(mixed.aligned).toBe(false); expect(mixed.home).toBeUndefined(); expect(mixed.sufficiency).toBeUndefined();
    expect(energyTotals(settings().sources, {}, from, to).grid).toBeUndefined();
  });
});

describe('Electricity source DOM', () => {
  test('live directions, matching source totals and period requests update in place', async () => {
    const { hass, requests } = fixture();
    const card = document.createElement('flatwhite-energy-card') as any;
    card.setConfig(config()); document.body.append(card); card.hass = hass; await settle();
    const root = card.shadowRoot as ShadowRoot;
    expect(root.querySelector('.flow-home .flow-value')?.textContent).toBe('500 W');
    expect(root.querySelector('.flow-battery .flow-direction')?.textContent).toBe('Charging · 64%');
    expect(root.querySelector('.flow-line.battery')?.getAttribute('data-direction')).toBe('reverse');
    expect(root.querySelector('.flow-line.charger')?.getAttribute('marker-end')).toBe('url(#energy-arrow)');
    expect(root.querySelector('.flow-line.solarBattery')?.hasAttribute('hidden')).toBe(false);
    expect(root.querySelector('.flow-totals')?.textContent).toContain('Home consumption6 kWh');
    const count = requests.length, node = root.querySelector('.flow-map');
    card.hass = { ...hass, states: { ...hass.states } }; await settle();
    expect(requests.length).toBe(count); expect(root.querySelector('.flow-map')).toBe(node);
    (root.querySelector('[data-view="week"]') as HTMLElement).click(); await settle();
    expect(requests.length).toBeGreaterThan(count);
    expect(requests.some(r => r.statistic_ids.includes('sensor.solar_energy') && new Date(r.end_time).getTime() - new Date(r.start_time).getTime() > 5 * 86400000)).toBe(true);
  });
  test('solar wholly charging a battery does not animate into a zero-load home', async () => {
    const {hass}=fixture();hass.states['sensor.grid_power'].state='0';hass.states['sensor.sun'].state='0.5';
    const card=document.createElement('flatwhite-energy-card') as any;card.setConfig(config());document.body.append(card);card.hass=hass;await settle();
    const root=card.shadowRoot as ShadowRoot;
    expect(root.querySelector('.flow-home .flow-value')?.textContent).toBe('0 W');
    expect(root.querySelector('.flow-line.solarBattery')?.classList.contains('running')).toBe(true);
    expect(root.querySelector('.flow-line.solar')?.classList.contains('running')).toBe(false);
    expect(root.querySelector('.flow-line.battery')?.classList.contains('running')).toBe(false);
  });
  test('battery charge source routes only the available solar and updates arrows in place', async () => {
    const {hass} = fixture();
    hass.states['sensor.grid_power'].state = '400';
    hass.states['sensor.sun'].state = '0.036';
    hass.states['sensor.pack'].state = '36';
    const card = document.createElement('flatwhite-energy-card') as any;
    const cfg = config();
    const flow = {...cfg.flow, battery_invert: true};
    card.setConfig({...cfg, flow: {...flow, battery_charge_source: 'solar'}});
    document.body.append(card); card.hass = hass; await settle();
    const root = card.shadowRoot as ShadowRoot;
    const isRunning = (key: string) => root.querySelector(`.flow-line.${key}`)?.classList.contains('running');
    const arrow = (key: string, end: 'start' | 'end') => root.querySelector(`.flow-line.${key}`)?.getAttribute(`marker-${end}`);

    expect(isRunning('solarBattery')).toBe(true);
    expect(arrow('solarBattery', 'end')).toBe('url(#energy-arrow)');
    expect(arrow('solar', 'end')).toBe('none');
    expect(arrow('battery', 'start')).toBe('none');
    expect(root.querySelector('.flow-home .flow-value')?.textContent).toBe('400 W');
    expect(root.querySelector('.flow-solar .flow-value')?.textContent).toBe('36 W');

    hass.states['sensor.pack'].state = '60';
    card.hass = {...hass}; await settle();
    expect(isRunning('solarBattery')).toBe(true);
    expect(arrow('battery', 'start')).toBe('url(#energy-arrow)');
    expect(isRunning('solar')).toBe(false);

    hass.states['sensor.sun'].state = '0.080';
    card.hass = {...hass}; await settle();
    expect(isRunning('solarBattery')).toBe(true);
    expect(isRunning('solar')).toBe(true);
    expect(isRunning('battery')).toBe(false);

    hass.states['sensor.sun'].state = 'unavailable';
    card.hass = {...hass}; await settle();
    expect(isRunning('solarBattery')).toBe(false);
    expect(arrow('battery', 'start')).toBe('url(#energy-arrow)');

    hass.states['sensor.sun'].state = '0.080';
    card.setConfig({...cfg, flow: {...flow, battery_charge_source: 'auto'}});
    card.hass = {...hass}; await settle();
    expect(isRunning('solarBattery')).toBe(false);

    hass.states['sensor.grid_power'].state = '0';
    card.hass = {...hass}; await settle();
    expect(isRunning('solarBattery')).toBe(true);
    card.setConfig({...cfg, flow: {...flow, battery_charge_source: 'grid'}});
    card.hass = {...hass}; await settle();
    expect(isRunning('solarBattery')).toBe(false);
    expect(arrow('solar', 'end')).toBe('url(#energy-arrow)');
    expect(arrow('battery', 'start')).toBe('url(#energy-arrow)');
  });
  test('shows history without a live diagram and uses friendly names only for unnamed devices', async () => {
    const {hass} = fixture();
    hass.states['sensor.ev_energy'] = {state:'1', attributes:{friendly_name:'Garage charger'}};
    hass.states['sensor.named'] = {state:'1', attributes:{friendly_name:'Dishwasher'}};
    const cfg = settings();
    cfg.sources.devices = [
      {statistic:'sensor.ev_energy', name:'sensor.ev_energy'},
      {statistic:'sensor.named', name:'Kitchen plug'},
    ];
    delete hass.states['sensor.grid_power'];
    delete hass.states['sensor.soc'];
    const card = document.createElement('flatwhite-energy-card') as any;
    card.setConfig(cfg); document.body.append(card); card.hass = hass; await settle();
    const root = card.shadowRoot as ShadowRoot;
    const diagram = root.querySelector<HTMLElement>('.flow-map')!;
    expect(diagram.hidden).toBe(true);
    expect(root.querySelector('.flow-heading')?.hasAttribute('hidden')).toBe(true);
    expect(root.querySelector('.flow-totals')?.textContent).toContain('Garage charger');
    expect(root.querySelector('.flow-totals')?.textContent).toContain('Kitchen plug');
    expect(root.querySelector('.flow-totals')?.textContent).not.toContain('Dishwasher');
    hass.states['sensor.grid_power'] = {state:'0', attributes:{unit_of_measurement:'W'}};
    card.hass = {...hass}; await settle();
    expect(diagram.hidden).toBe(false);
  });
  test('statistics failure has a retry and does not hide live power', async () => {
    const f = fixture(); f.fail(true);
    const card = document.createElement('flatwhite-energy-card') as any;
    card.setConfig(config()); document.body.append(card); card.hass = f.hass; await settle();
    const root = card.shadowRoot as ShadowRoot;
    expect(root.querySelector('.flow-home .flow-value')?.textContent).toBe('500 W');
    expect(root.querySelector('.flow-note')?.textContent).toContain('Statistics offline');
    f.fail(false); (root.querySelector('.energy-flow .retry') as HTMLElement).click(); await settle();
    expect(root.querySelector('.flow-note')?.textContent).not.toContain('Statistics offline');
  });
});


test('partial energy YAML merges optional live sensors with discovered Energy settings', async () => {
  const {FlatwhiteHomeCard}=await import('../src/home');
  if(!customElements.get('flatwhite-home-card'))customElements.define('flatwhite-home-card',FlatwhiteHomeCard);
  const { hass, requests } = fixture();
  const stats = hass.callWS;
  hass.callWS = async (request: any) => request.type === 'energy/get_prefs' ? prefs : stats(request);
  hass.entities = {}; hass.devices = {}; hass.areas = {};
  const home = document.createElement('flatwhite-home-card') as any;
  home.setConfig({ energy: { flow: { solar: 'sensor.sun', battery: 'sensor.pack', charger: 'sensor.wallbox' } } });
  document.body.append(home); home.hass = hass; await settle(); await settle();
  const energy = home.shadowRoot.querySelector('flatwhite-energy-card');
  expect(energy).not.toBeNull();
  expect(energy.shadowRoot.querySelector('.flow-home .flow-value').textContent).toBe('500 W');
  expect(home.shadowRoot.querySelector('[data-key="energy-export"]')?.textContent).toContain('Exporting');
});


describe('Battery SOC without power readings', () => {
  for(const mode of ['discovered', 'soc-only YAML'] as const) test(`${mode}: SOC remains visible and watts are not invented`, async () => {
    const {hass}=fixture();
    const cfg=mode==='discovered'?settings():{statistic:'sensor.import',flow:{battery_level:'sensor.soc'}};
    const live=liveEnergy(hass,cfg);
    expect(live.battery).toBeUndefined();expect(live.level).toBe(64);expect(live.home).toBeUndefined();
    const card=document.createElement('flatwhite-energy-card') as any;
    card.setConfig(cfg);document.body.append(card);card.hass=hass;await settle();
    const root=card.shadowRoot as ShadowRoot;
    expect(root.querySelector('.flow-battery .flow-value')?.textContent).toBe('Unavailable');
    expect(root.querySelector('.flow-battery .flow-direction')?.textContent).toBe('64%');
    expect(root.querySelector('.flow-battery')?.textContent).not.toContain('Idle');
  });
});
