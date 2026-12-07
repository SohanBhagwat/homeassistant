import { el, icon, moreInfo, setAttr, setText, type Hass } from './types';
import { energyStatisticIds, energyTotals, liveEnergy, powerLabel, type EnergySources, type EnergySeries, type FlowInput } from './energy-sources';

/** An in-place live diagram and matching-period source totals inside Electricity. */
export class EnergyFlow {
  readonly element = el('section', 'energy-flow');
  private nodes: Record<string, HTMLElement> = {};
  private paths: Record<string, SVGPathElement> = {};
  private config: FlowInput = {};
  private hass?: Hass;
  private from = 0;
  private to = 0;
  private signature = '';
  private observer?: IntersectionObserver;
  private visible = false;
  private listening = false;
  private visibility = () => this.element.classList.toggle('flow-visible', this.visible && !document.hidden);
  private generation = 0;
  private cache = new Map<string, { series?: EnergySeries; error?: string; at: number; pending?: boolean }>();
  constructor() {
    this.element.setAttribute('aria-label', 'Energy sources');
    const head = el('div', 'flow-heading'); head.append(el('h3', '', 'Power now'));
    this.nodes.status = el('span', 'flow-status'); head.append(this.nodes.status);
    const map = el('div', 'flow-map');
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 360 300'); svg.setAttribute('preserveAspectRatio', 'none'); svg.setAttribute('aria-hidden', 'true');
    const defs=document.createElementNS(svg.namespaceURI,'defs');
    const marker=document.createElementNS(svg.namespaceURI,'marker');
    for(const [name,value] of Object.entries({id:'energy-arrow',viewBox:'0 0 6 6',refX:'5',refY:'3',markerWidth:'5',markerHeight:'5',orient:'auto-start-reverse'}))marker.setAttribute(name,value);
    const arrow=document.createElementNS(svg.namespaceURI,'path');arrow.setAttribute('d','M0 0 L6 3 L0 6');arrow.setAttribute('fill','context-stroke');marker.append(arrow);defs.append(marker);svg.append(defs);
    for (const [key, d] of [['solar', 'M180 66 C180 78 180 85 180 96'], ['grid', 'M96 150 C112 150 113 150 126 150'], ['battery', 'M264 150 C248 150 247 150 234 150'], ['charger', 'M180 204 C180 215 180 222 180 234'], ['solarBattery', 'M206 46 C264 46 294 64 294 114']]) {
      const p = document.createElementNS(svg.namespaceURI, 'path') as SVGPathElement; p.setAttribute('d', d); p.setAttribute('class', `flow-line ${key}`); svg.append(p); this.paths[key] = p;
    }
    map.append(svg);
    for (const [key, name, glyph] of [['solar', 'Solar', 'mdi:solar-power'], ['grid', 'Grid', 'mdi:transmission-tower'], ['home', 'Home', 'mdi:home-outline'], ['battery', 'Battery', 'mdi:battery-high'], ['charger', 'EV charger', 'mdi:ev-station']]) {
      const node = el('button', `flow-node flow-${key}`); node.type = 'button'; node.append(icon(glyph), el('span', 'flow-name', name), el('strong', 'flow-value'), el('span', 'flow-direction'));
      node.addEventListener('click', () => { const f = this.config.flow; const id = key === 'grid' ? this.config.power : key === 'solar' ? f?.solar : key === 'battery' ? f?.battery : key === 'charger' ? f?.charger : undefined; if (id) moreInfo(node, id); });
      map.append(node); this.nodes[key] = node;
    }
    this.nodes.period = el('p', 'flow-period');
    this.nodes.totals = el('dl', 'flow-totals');
    this.nodes.note = el('p', 'flow-note');
    this.nodes.note.setAttribute('aria-live', 'polite');
    this.nodes.retry = el('button', 'retry', 'Try again'); (this.nodes.retry as HTMLButtonElement).type = 'button'; this.nodes.retry.hidden = true;
    this.nodes.retry.addEventListener('click', () => { this.cache.delete(`${this.from}-${this.to}`); this.renderTotals(); });
    this.nodes.head = head; this.nodes.map = map;
    this.element.append(head, map, this.nodes.period, this.nodes.totals, this.nodes.note, this.nodes.retry);
  }
  destroy() { this.generation++; this.cache.clear(); this.observer?.disconnect();this.observer=undefined;document.removeEventListener('visibilitychange',this.visibility);this.listening=false; }
  update(hass: Hass, config: FlowInput, from: number, to: number) {
    if(!this.listening){document.addEventListener('visibilitychange',this.visibility);this.listening=true;if(typeof IntersectionObserver!=='undefined'){this.observer=new IntersectionObserver(entries=>{this.visible=entries.some(e=>e.isIntersecting);this.visibility();});this.observer.observe(this.element);}else{this.visible=true;this.visibility();}}
    this.hass = hass; this.config = config; this.from = from; this.to = to;
    const sig = JSON.stringify(config.sources);
    if (sig !== this.signature) { this.signature = sig; this.generation++; this.cache.clear(); }
    const live = liveEnergy(hass, config), s = config.sources, f = config.flow;
    // No live power sensor at all: the diagram would only say "Unavailable", so show just the period totals.
    const anyLive = (['solar', 'grid', 'home', 'battery', 'charger'] as const).some(k => live[k] !== undefined);
    this.nodes.head.hidden = this.nodes.map.hidden = !anyLive;
    setText(this.nodes.status, hass.connection?.connected === false ? 'Offline' : 'Live readings');
    for (const key of ['solar', 'grid', 'home', 'battery', 'charger'] as const) {
      const show = key === 'home' || key === 'grid' || key === 'solar' && !!(s?.solar.length || f?.solar) || key === 'battery' && !!(s?.charge.length || s?.discharge.length || f?.battery || f?.battery_level) || key === 'charger' && !!f?.charger;
      const node = this.nodes[key]; node.hidden = !show;
      const value = live[key];
      setText(node.querySelector('.flow-value')!, powerLabel(value, hass.locale?.language));
      let direction = '';
      if(key==='battery'){const state=value===undefined?'':value < -10?'Charging':value > 10?'Discharging':'Idle';direction=[state,live.level!==undefined?`${Math.round(live.level)}%`:''].filter(Boolean).join(' · ');}
      else if(key==='grid'&&value!==undefined)direction=value < -10?'Exporting':value > 10?'Importing':'Idle';
      setText(node.querySelector('.flow-direction')!, direction);
      if (key !== 'home') {
        const path = this.paths[key]; path.toggleAttribute('hidden', !show);
        path.classList.toggle('running', value !== undefined && Math.abs(value) > 10);
        const reverse=value !== undefined && value < 0;
        setAttr(path, 'data-direction', reverse ? 'reverse' : 'forward');
        setAttr(path, 'marker-start', reverse && Math.abs(value!)>10 ? 'url(#energy-arrow)' : 'none');
        setAttr(path, 'marker-end', !reverse && value !== undefined && Math.abs(value)>10 ? 'url(#energy-arrow)' : 'none');
      }
      const entity = key === 'grid' ? config.power : key === 'home' ? undefined : key === 'battery' ? f?.battery : f?.[key];
      (node as HTMLButtonElement).disabled = !entity;
    }
    // With no grid import, simultaneous solar generation and battery charging
    // can be shown directly. With mixed supplies the routing is ambiguous.
    const direct = live.grid !== undefined && live.grid <= 0 && live.solar !== undefined && live.solar > 10 && live.battery !== undefined && live.battery < -10;
    this.paths.solarBattery.toggleAttribute('hidden', !direct);
    this.paths.solarBattery.classList.toggle('running', direct);
    this.paths.solarBattery.setAttribute('data-direction', 'forward');
    this.paths.solarBattery.setAttribute('marker-end','url(#energy-arrow)');
    if (direct && live.solar! <= -live.battery!) {this.paths.solar.classList.remove('running');this.paths.solar.setAttribute('marker-end','none');}
    if (direct && live.solar! >= -live.battery!) {this.paths.battery.classList.remove('running');this.paths.battery.setAttribute('marker-start','none');}
    this.renderTotals();
  }
  private renderTotals() {
    const hass = this.hass, sources = this.config.sources;
    if (!hass) return;
    const n = this.nodes;
    n.period.hidden = n.totals.hidden = !sources;
    n.retry.hidden = true;
    if (!sources) { setText(n.note, 'Add sources in Home Assistant’s Energy settings for period totals.'); return; }
    const date = new Intl.DateTimeFormat(hass.locale?.language, { day: 'numeric', month: 'short' });
    const first=date.format(this.from),last=date.format(this.to-1);
    setText(n.period, `${first===last?first:`${first} – ${last}`} · energy totals`);
    const key = `${this.from}-${this.to}`;
    let entry = this.cache.get(key);
    if (!entry || !entry.pending && Date.now() - entry.at > 30 * 60000) {
      entry = { ...entry, at: Date.now(), pending: true, error: undefined }; this.cache.set(key, entry);
      void this.fetch(sources, key, this.from, this.to, this.generation);
    }
    const result = entry.series ? energyTotals(sources, entry.series, this.from, this.to) : undefined;
    const rows: [string, string][] = [];
    const energy = (value: number | undefined) => value === undefined ? 'No reading' : `${value.toLocaleString(hass.locale?.language, { maximumFractionDigits: 1 })} kWh`;
    if (result) {
      rows.push(['Home consumption', energy(result.home)], ['Grid imported', energy(result.grid)]);
      if (sources.solar.length) rows.push(['Solar generated', energy(result.solar)]);
      if (sources.export.length) rows.push(['Grid exported', energy(result.export)]);
      if (sources.discharge.length) rows.push(['Battery discharged', energy(result.discharge)]);
      if (sources.charge.length) rows.push(['Battery charged', energy(result.charge)]);
      rows.push(['Self-sufficiency (estimated)', result.sufficiency === undefined ? 'Not available' : `${Math.round(result.sufficiency)}%`]);
      // Energy settings without a device name list the statistic id; the entity's own name reads better.
      const named = (n: string) => String(hass.states[n]?.attributes.friendly_name || n);
      rows.push(...result.devices.map(d => [named(d.name), energy(d.value)] as [string, string]));
    }
    // Keep the definition rows and values stable while unrelated HA states churn.
    const names = rows.map(r => r[0]).join('\u0000');
    if (n.totals.dataset.rows !== names) { n.totals.dataset.rows = names; n.totals.replaceChildren(...rows.flatMap(([label]) => [el('dt', '', label), el('dd')])); }
    rows.forEach(([, value], i) => setText(n.totals.children[i * 2 + 1], value));
    setText(n.note, entry.error ? `Couldn’t read the source totals: ${entry.error}` : entry.pending ? 'Reading energy sources…' : result && !result.aligned ? 'Waiting for matching source readings before calculating home consumption.' : result?.assumedSolarZero ? 'Solar before its first reading is treated as zero for this estimate.' : sources.devices.length ? 'Device readings are part of home consumption, not added to it.' : 'Self-sufficiency estimates the share supplied without direct grid import.');
    n.retry.hidden = !entry.error;
  }
  private async fetch(sources: EnergySources, key: string, from: number, to: number, generation: number) {
    const entry = this.cache.get(key)!;
    try {
      if (!this.hass?.callWS) throw Error('Home Assistant statistics are unavailable.');
      const res = await this.hass.callWS({ type: 'recorder/statistics_during_period', start_time: new Date(from).toISOString(), end_time: new Date(Math.min(to, Date.now())).toISOString(), statistic_ids: energyStatisticIds(sources), period: 'hour', types: ['change'], units: { energy: 'kWh' } });
      entry.series = Object.fromEntries(energyStatisticIds(sources).map(id => [id, (res?.[id] || []).map((p: any) => ({ start: typeof p.start === 'number' ? p.start : Date.parse(p.start), change: p.change === null || p.change === undefined ? NaN : Number(p.change) }))]));
    } catch (e: any) { entry.error = e?.message || 'Try again'; }
    entry.pending = false;
    if (generation === this.generation && key === `${this.from}-${this.to}`) this.renderTotals();
  }
}
