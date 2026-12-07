import type { Hass } from './types';

/** Normalized Energy settings, independent of inverter or meter integration. */
export interface EnergySources {
  grid: string[]; export: string[]; solar: string[]; discharge: string[]; charge: string[];
  devices: { statistic: string; name: string; power?: string }[];
  live: { grid: PowerSource[]; solar: PowerSource[]; battery: PowerSource[]; home: PowerSource[]; levels: string[] };
}
export interface PowerSource { entity?: string; terms?: { entity: string; factor: number }[]; }
export interface EnergyFlowConfig {
  solar?: string;
  battery?: string;
  battery_invert?: boolean;
  battery_charge_source?: 'auto' | 'solar' | 'grid';
  battery_level?: string;
  charger?: string;
}
export interface EnergySettings { statistic: string; cost?: string; power?: string; sources: EnergySources; }
const ids = (...v: unknown[]) => [...new Set(v.filter((x): x is string => typeof x === 'string' && !!x))];
const emptySources = (): EnergySources => ({ grid: [], export: [], solar: [], discharge: [], charge: [], devices: [], live: { grid: [], solar: [], battery: [], home: [], levels: [] } });

/** Current HA source shape plus the older grid flow_from / flow_to shape. */
export function energyFromPreferences(prefs: any): EnergySettings | undefined {
  const sources = emptySources();
  let cost: string | undefined, power: string | undefined;
  const powerSource = (s: any): PowerSource => {
    const p = s.power_config;
    const terms = p ? [
      ...ids(p.stat_rate).map(entity => ({ entity, factor: 1 })),
      ...ids(p.stat_rate_inverted).map(entity => ({ entity, factor: -1 })),
      ...ids(p.stat_rate_from, p.stat_rate_to_home, p.stat_rate_to_grid).map(entity => ({ entity, factor: 1 })),
      ...ids(p.stat_rate_to, p.stat_rate_from_grid, p.stat_rate_from_solar).map(entity => ({ entity, factor: -1 })),
    ] : [];
    return { entity: s.stat_rate, terms: terms.length ? terms : undefined };
  };
  for (const s of prefs?.energy_sources || []) {
    if (s.type === 'grid') {
      const from = s.flow_from || [s], to = s.flow_to || [s];
      sources.grid.push(...from.flatMap((f: any) => ids(f.stat_energy_from)));
      sources.export.push(...to.flatMap((f: any) => ids(f.stat_energy_to)));
      cost ??= from.find((f: any) => f.stat_cost)?.stat_cost;
      power ??= s.stat_rate || s.power_config?.stat_rate || from.find((f: any) => f.stat_rate)?.stat_rate;
      sources.live.grid.push(powerSource(s));
    } else if (s.type === 'solar') {
      sources.solar.push(...ids(s.stat_energy_from));
      sources.live.solar.push(powerSource(s));
    } else if (s.type === 'battery') {
      sources.discharge.push(...ids(s.stat_energy_from, s.stat_energy_to_home, s.stat_energy_to_grid));
      sources.charge.push(...ids(s.stat_energy_to, s.stat_energy_from_grid, s.stat_energy_from_solar));
      sources.live.battery.push(powerSource(s));
      sources.live.levels.push(...ids(s.stat_soc));
    } else if (s.type === 'home') sources.live.home.push(powerSource(s));
  }
  for (const k of ['grid', 'export', 'solar', 'discharge', 'charge'] as const) sources[k] = ids(...sources[k]);
  sources.devices = (prefs?.device_consumption || []).filter((d: any) => d.stat_consumption).map((d: any) => ({ statistic: d.stat_consumption, name: d.name || d.stat_consumption, power: d.stat_rate }));
  if (!sources.grid.length) return undefined;
  return { statistic: sources.grid[0], cost, power: sources.live.grid.length === 1 ? power : undefined, sources };
}

/** Never coerce unknown, empty or unavailable into zero; only W and kW are power units. */
export function watts(hass: Hass, id?: string): number | undefined {
  if (!id || hass.connection?.connected === false) return undefined;
  const e = hass.states[id];
  if (!e || !e.state.trim()) return undefined;
  const v = Number(e.state), unit = e.attributes.unit_of_measurement;
  return Number.isFinite(v) && (unit === 'W' || unit === 'kW') ? v * (unit === 'kW' ? 1000 : 1) : undefined;
}
function sumPower(hass: Hass, sources: PowerSource[], absent: number | undefined): number | undefined {
  if (!sources.length) return absent;
  let total = 0;
  for (const source of sources) {
    let value = watts(hass, source.entity);
    if (value === undefined && source.terms) {
      const terms = source.terms.map(t => ({ value: watts(hass, t.entity), factor: t.factor }));
      if (terms.every(t => t.value !== undefined)) value = terms.reduce((n, t) => n + t.value! * t.factor, 0);
    }
    if (value === undefined) return undefined;
    total += value;
  }
  return total;
}
export interface FlowInput { power?: string; flow?: EnergyFlowConfig; sources?: EnergySources; }
export function liveEnergy(hass: Hass, config: FlowInput) {
  const s = config.sources, f = config.flow;
  const grid = config.power ? watts(hass, config.power) : sumPower(hass, s?.live.grid || [], undefined);
  const solar = f?.solar ? watts(hass, f.solar) : sumPower(hass, s?.live.solar || [], s?.solar.length ? undefined : 0);
  const rawBattery = f?.battery ? watts(hass, f.battery) : sumPower(hass, s?.live.battery || [], s?.discharge.length || s?.charge.length || s?.live.levels.length || f?.battery_level ? undefined : 0);
  const battery = rawBattery !== undefined && f?.battery_invert ? -rawBattery : rawBattery;
  const measured = sumPower(hass, s?.live.home || [], undefined);
  const balance = grid !== undefined && solar !== undefined && battery !== undefined ? grid + solar + battery : undefined;
  const home = measured ?? (balance !== undefined && balance >= -1 ? Math.max(0, balance) : undefined);
  const levelIds = f?.battery_level ? [f.battery_level] : s?.live.levels || [];
  // One pack's SOC is meaningful; averaging packs without capacities would mislead.
  const e = levelIds.length === 1 && hass.connection?.connected !== false ? hass.states[levelIds[0]] : undefined;
  const level = e && e.state.trim() && e.attributes.unit_of_measurement === '%' ? Number(e.state) : NaN;
  return { grid, solar, battery, home, charger: watts(hass, f?.charger), level: Number.isFinite(level) && level >= 0 && level <= 100 ? level : undefined };
}
export function powerLabel(value: number | undefined, locale = 'en') {
  if (value === undefined) return 'Unavailable';
  const abs = Math.abs(value);
  return abs >= 1000 ? `${(abs / 1000).toLocaleString(locale, { maximumFractionDigits: 1 })} kW` : `${Math.round(abs)} W`;
}
export function energyActivity(hass: Hass, config: FlowInput) {
  const v = liveEnergy(hass, config), locale = hass.locale?.language;
  const list: { key: string; title: string; detail: string; tone: string; icon: string }[] = [];
  if (v.solar !== undefined && v.solar > 10) list.push({ key: 'solar', title: `Solar ${powerLabel(v.solar, locale)}`, detail: 'Generating now', tone: 'amber', icon: 'mdi:solar-power' });
  if (v.battery !== undefined && v.battery < -10) list.push({ key: 'battery', title: 'Battery charging', detail: v.level !== undefined ? `${Math.round(v.level)}% · ${powerLabel(v.battery, locale)}` : powerLabel(v.battery, locale), tone: 'green', icon: 'mdi:battery-charging' });
  if (v.grid !== undefined && v.grid < -10) list.push({ key: 'export', title: 'Exporting to the grid', detail: powerLabel(v.grid, locale), tone: 'green', icon: 'mdi:transmission-tower-export' });
  if (v.charger !== undefined && v.charger > 10) list.push({ key: 'charger', title: `Car charging ${powerLabel(v.charger, locale)}`, detail: 'EV charger', tone: 'green', icon: 'mdi:ev-station' });
  return list;
}

export type EnergySeries = Record<string, { start: number; change: number }[]>;
export function energyStatisticIds(s: EnergySources) { return ids(...s.grid, ...s.export, ...s.solar, ...s.discharge, ...s.charge, ...s.devices.map(d => d.statistic)); }
/** Balance sources in matching hourly buckets. Do not mix delayed grid data with today's sun. */
export function energyTotals(s: EnergySources, series: EnergySeries, from: number, to: number) {
  const maps = new Map(energyStatisticIds(s).map(id => [id, new Map((series[id] || []).filter(p => p.start >= from && p.start < to && Number.isFinite(p.change) && p.change >= 0).map(p => [p.start, p.change]))]));
  const sum = (list: string[]) => !list.length ? 0 : list.every(id => maps.get(id)!.size) ? list.reduce((n, id) => n + [...maps.get(id)!.values()].reduce((a, b) => a + b, 0), 0) : undefined;
  const required = ids(...s.grid, ...s.export, ...s.solar, ...s.discharge, ...s.charge);
  const times = [...(maps.get(required[0])?.keys() || [])];
  // A newly configured solar source may begin partway through the day. Only
  // fill its leading buckets, with an explicit assumption in the UI. Missing
  // grid readings, interior gaps and trailing gaps still prevent a balance.
  let assumedSolarZero = false;
  for (const id of s.solar) {
    const map = maps.get(id)!;
    if (!map.size) continue;
    const first = Math.min(...map.keys());
    const missing = times.filter(t => t < first && !map.has(t));
    for (const t of missing) map.set(t, 0);
    assumedSolarZero ||= missing.length > 0;
  }
  const aligned = times.length > 0 && required.every(id => maps.get(id)!.size === times.length && times.every(t => maps.get(id)!.has(t)));
  let home = 0, usedGrid = 0;
  const at = (list: string[], t: number) => list.reduce((n, id) => n + (maps.get(id)?.get(t) || 0), 0);
  if (aligned) for (const t of times) {
    let grid = at(s.grid, t), solar = at(s.solar, t), discharge = at(s.discharge, t), charge = at(s.charge, t), exported = at(s.export, t);
    const load = Math.max(0, grid + solar + discharge - charge - exported);
    // Account for grid charging first, then solar charging and export, as HA's Energy distribution does.
    const gridCharge = Math.max(0, Math.min(charge, grid - load)); grid -= gridCharge; charge -= gridCharge;
    const solarCharge = Math.min(solar, charge); solar -= solarCharge; charge -= solarCharge;
    const solarExport = Math.min(solar, exported); solar -= solarExport; exported -= solarExport;
    discharge -= Math.min(discharge, exported);
    grid -= Math.min(grid, charge);
    const usedSolar = Math.min(load, solar), usedBattery = Math.min(discharge, load - usedSolar);
    usedGrid += Math.min(grid, Math.max(0, load - usedSolar - usedBattery)); home += load;
  }
  return { grid: sum(s.grid), export: sum(s.export), solar: sum(s.solar), discharge: sum(s.discharge), charge: sum(s.charge), home: aligned ? home : undefined, sufficiency: aligned && home > 0 ? Math.max(0, Math.min(100, 100 * (1 - usedGrid / home))) : undefined, devices: s.devices.map(d => ({ ...d, value: sum([d.statistic]) })), aligned, assumedSolarZero };
}
