import { describe, expect, test } from 'bun:test';
import { applyEdits, customiseYaml, findCards, replaceAt, type Edit } from '../src/customise';
import { CustomiseSession, dashboardPath, saveCustomise } from '../src/customise-mode';
import type { Hass } from '../src/types';

const HOME = 'custom:flatwhite-home-card';
const card = { type: HOME, discover: true, customise: { rooms: { hidden: ['garage'] } } };
const dashboard = (...cards: any[]) => ({ title: 'Home', views: [{ title: 'Main', cards: [{ type: 'markdown', content: 'hi' }, ...cards] }, { title: 'Other', cards: [] }] });
const edits: Edit[] = [{ kind: 'roomOrder', order: ['kitchen', 'living'] }, { kind: 'hide', list: 'overview', id: 'tv', hidden: true }];

type Call = Record<string, unknown>;
function fakeHass(opts: { config: any; dashboards?: any[]; save?: (msg: Call) => Promise<any> }) {
  const calls: Call[] = [];
  const hass = {
    states: {}, callService: async () => undefined,
    callWS: async (msg: Call) => {
      calls.push(msg);
      if (msg.type === 'lovelace/dashboards/list') return opts.dashboards ?? [];
      if (msg.type === 'lovelace/config') return structuredClone(opts.config);
      if (msg.type === 'lovelace/config/save') return opts.save ? opts.save(msg) : null;
      throw new Error('unexpected ' + msg.type);
    },
  } as unknown as Hass;
  return { hass, calls };
}

describe('dashboardPath', () => {
  test('first path segment; lovelace is the default dashboard', () => {
    expect(dashboardPath('/lovelace/0')).toBeNull();
    expect(dashboardPath('/lovelace')).toBeNull();
    expect(dashboardPath('/dashboard-home/overview')).toBe('dashboard-home');
  });
});

describe('CustomiseSession', () => {
  test('collects edits and previews them on a base config without mutating it', () => {
    const s = new CustomiseSession();
    for (const e of edits) s.add(e);
    expect(s.edits).toEqual(edits);
    const base = structuredClone(card);
    expect(s.preview(base)).toEqual(applyEdits(card, edits));
    expect(base).toEqual(card);
  });
});

describe('saveCustomise', () => {
  test('ok: saves the fresh dashboard with only this card replaced by the edited card', async () => {
    const fresh = dashboard(card);
    const { hass, calls } = fakeHass({ config: fresh, dashboards: [{ url_path: 'home-dash', mode: 'storage' }] });
    const result = await saveCustomise(hass, edits, { pathname: '/home-dash/main' });
    expect(result).toEqual({ ok: true });
    const save = calls.find(c => c.type === 'lovelace/config/save')!;
    const [path] = findCards(fresh);
    expect(save.url_path).toBe('home-dash');
    expect(save.config).toEqual(replaceAt(fresh, path, applyEdits(card, edits)));
    expect(calls.map(c => c.type).slice(-2)).toEqual(['lovelace/config', 'lovelace/config/save']);
    expect(calls.find(c => c.type === 'lovelace/config')!.url_path).toBe('home-dash');
  });

  test('ok on the default dashboard uses url_path null', async () => {
    const { hass, calls } = fakeHass({ config: dashboard(card) });
    expect(await saveCustomise(hass, edits, { pathname: '/lovelace/0' })).toEqual({ ok: true });
    expect(calls.find(c => c.type === 'lovelace/config/save')!.url_path).toBeNull();
  });

  test('yaml-mode dashboard: does not save, returns the YAML for the found card', async () => {
    const { hass, calls } = fakeHass({ config: dashboard(card), dashboards: [{ url_path: 'home-dash', mode: 'yaml' }] });
    const result = await saveCustomise(hass, edits, { pathname: '/home-dash/main' });
    expect(result).toEqual({ ok: false, reason: 'yaml-mode', yaml: customiseYaml(applyEdits(card, edits)) });
    expect(calls.some(c => c.type === 'lovelace/config/save')).toBe(false);
  });

  test('default dashboard in YAML mode: a save error saying so becomes yaml-mode', async () => {
    const { hass } = fakeHass({ config: dashboard(card), save: async () => { throw { code: 'error', message: 'Dashboard is in YAML mode' }; } });
    const result = await saveCustomise(hass, edits, { pathname: '/lovelace/0' });
    expect(result).toEqual({ ok: false, reason: 'yaml-mode', yaml: customiseYaml(applyEdits(card, edits)) });
  });

  test('not-found: no Flatwhite card in the dashboard; YAML comes from the given card', async () => {
    const { hass, calls } = fakeHass({ config: dashboard(), dashboards: [{ url_path: 'home-dash', mode: 'storage' }] });
    const result = await saveCustomise(hass, edits, { pathname: '/home-dash', card });
    expect(result).toEqual({ ok: false, reason: 'not-found', yaml: customiseYaml(applyEdits(card, edits)) });
    expect(calls.some(c => c.type === 'lovelace/config/save')).toBe(false);
  });

  test('several: two Flatwhite cards', async () => {
    const { hass, calls } = fakeHass({ config: dashboard(card, { type: 'vertical-stack', cards: [card] }), dashboards: [{ url_path: 'home-dash', mode: 'storage' }] });
    const result = await saveCustomise(hass, edits, { pathname: '/home-dash', card });
    expect(result).toEqual({ ok: false, reason: 'several', yaml: customiseYaml(applyEdits(card, edits)) });
    expect(calls.some(c => c.type === 'lovelace/config/save')).toBe(false);
  });

  test('error: callWS rejects', async () => {
    const { hass } = fakeHass({ config: dashboard(card), save: async () => { throw { code: 'unauthorized', message: 'Unauthorized' }; } });
    expect(await saveCustomise(hass, edits, { pathname: '/lovelace' })).toEqual({ ok: false, reason: 'error', message: 'Unauthorized' });
    const broken = { states: {}, callService: async () => undefined, callWS: async () => { throw new Error('Connection lost'); } } as unknown as Hass;
    expect(await saveCustomise(broken, edits, { pathname: '/home-dash' })).toEqual({ ok: false, reason: 'error', message: 'Connection lost' });
  });
});
