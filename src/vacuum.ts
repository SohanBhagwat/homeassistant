import { el, icon, connected, emitError, readable, setChildren, setText, type Hass, type Entity } from './types';
import css from './vacuum.css' with { type: 'text' };
import glass from './glass.css' with { type: 'text' };
import { photo as photoUrl, bindPhoto } from './photos';

/**
 * Robot vacuum card (Dreame / Mova via the dreame_vacuum integration):
 * live map, status and battery, room picking for targeted cleans,
 * start / pause / dock and the cleaning mode.
 * Companion entities are derived from the vacuum's object id.
 */
export interface VacuumConfig {
  type?: string;
  entity: string;
  name?: string;
}

interface Room { id: number; name: string; icon?: string }

const SETTINGS: { key: string; label: string; glyph: string; names: Record<string, string> }[] = [
  { key: 'suction_level', label: 'Suction', glyph: 'mdi:fan', names: { quiet: 'Quiet', standard: 'Standard', strong: 'Strong', turbo: 'Turbo' } },
  { key: 'mop_pad_humidity', label: 'Water', glyph: 'mdi:water-outline', names: { slightly_dry: 'Slightly dry', moist: 'Moist', wet: 'Wet' } },
  { key: 'cleaning_route', label: 'Route', glyph: 'mdi:vector-polyline', names: { quick: 'Quick', standard: 'Standard', intensive: 'Intensive', deep: 'Deep' } },
];
const MODES: { value: string; label: string; glyph: string }[] = [
  { value: 'sweeping', label: 'Vacuum', glyph: 'mdi:broom' },
  { value: 'mopping', label: 'Mop', glyph: 'mdi:water' },
  { value: 'sweeping_and_mopping', label: 'Both', glyph: 'mdi:broom' },
  { value: 'mopping_after_sweeping', label: 'Then mop', glyph: 'mdi:water-plus' },
];

const STATUS: Record<string, string> = {
  docked: 'Docked', cleaning: 'Cleaning', paused: 'Paused', returning: 'Heading home',
  idle: 'Idle', error: 'Needs attention', unavailable: 'Unavailable',
};

/** The integration exposes rooms as a Python-repr string; turn it into data without eval. */
export function parseRooms(value: unknown): Room[] {
  let data: any = value;
  if (typeof value === 'string') {
    try {
      data = JSON.parse(value.replace(/'/g, '"').replace(/\bTrue\b/g, 'true').replace(/\bFalse\b/g, 'false').replace(/\bNone\b/g, 'null'));
    } catch { return []; }
  }
  if (!data || typeof data !== 'object') return [];
  const list = Array.isArray(data) ? data : (Object.values(data)[0] as unknown[] | undefined) ?? [];
  return (list as any[])
    .filter((r) => r && typeof r.id === 'number' && typeof r.name === 'string')
    .map((r) => ({ id: r.id, name: r.name, icon: r.icon }));
}

export class FlatwhiteVacuumCard extends HTMLElement {
  private root = this.attachShadow({ mode: 'open' });
  private config: VacuumConfig = { entity: '' };
  private data?: Hass;
  private nodes: Record<string, HTMLElement> = {};
  private roomChips = new Map<number, HTMLButtonElement>();
  private modeButtons = new Map<string, HTMLButtonElement>();
  private selected = new Set<number>();
  private busy = false;
  private mapSrc = '';

  static get observedAttributes() { return ['appearance']; }
  attributeChangedCallback() { this.applyAppearance(); }

  setConfig(config: VacuumConfig) {
    if (!config.entity?.startsWith('vacuum.')) throw new Error('Select a vacuum entity.');
    this.config = { ...config };
    this.build();
    this.update();
  }
  set hass(value: Hass) { this.data = value; this.update(); }
  get hass() { return this.data as Hass; }
  connectedCallback() { this.build(); this.update(); }
  getCardSize() { return 6; }
  getGridOptions() { return { columns: 12, rows: 5, min_columns: 6, min_rows: 4 }; }
  static getStubConfig(hass: Hass) {
    return { entity: Object.keys(hass.states).find((id) => id.startsWith('vacuum.')) || 'vacuum.robot' };
  }

  private get object() { return this.config.entity.split('.')[1] ?? ''; }
  private e(domain: string, suffix = ''): Entity | undefined {
    return this.data?.states[suffix ? `${domain}.${this.object}_${suffix}` : this.config.entity];
  }

  private applyAppearance() {
    const card = this.nodes.card;
    if (!card) return;
    const dark = this.getAttribute('appearance') === 'dark';
    card.classList.toggle('dark', dark);
    card.classList.toggle('light', !dark);
  }

  private build() {
    if (this.nodes.card || !this.config.entity) return;
    const style = el('style');
    style.textContent = css + glass;
    const card = el('article', 'vacuum light');
    this.nodes.card = card;

    const head = el('header');
    const titles = el('div', 'titles');
    this.nodes.name = el('h2');
    this.nodes.status = el('p', 'status');
    this.nodes.issue = el('span', 'issue'); this.nodes.issue.setAttribute('role', 'status'); this.nodes.issue.hidden = true;
    titles.append(this.nodes.name, this.nodes.status, this.nodes.issue);
    this.nodes.battery = el('span', 'chip');
    const product = el('img', 'product');
    product.alt = '';
    bindPhoto(product, photoUrl('vacuum.webp'));
    head.append(titles, this.nodes.battery, product);

    const map = el('div', 'map');
    const img = el('img');
    img.alt = 'Cleaning map';
    img.decoding = 'async';
    this.nodes.map = img;
    this.nodes.mapEmpty = el('div', 'map-empty');
    this.nodes.mapEmpty.append(icon('mdi:map-outline'), el('span', '', 'Map not available yet'));
    this.nodes.progress = el('div', 'progress');
    // Tap targets sit over the map, one per room, positioned from the integration's calibration.
    this.nodes.rooms = el('div', 'pins');
    this.nodes.rooms.setAttribute('role', 'group');
    this.nodes.rooms.setAttribute('aria-label', 'Rooms to clean');
    map.append(img, this.nodes.rooms, this.nodes.mapEmpty, this.nodes.progress);
    this.nodes.mapBox = map;
    img.addEventListener('load', () => this.layoutMap());
    map.addEventListener('click', (e) => { if ((e.target as HTMLElement).closest('.pin')) return; this.pickAt(e); });
    this.resize = new ResizeObserver(() => this.layoutMap());
    this.resize.observe(map);

    const roomsHead = el('div', 'rooms-head');
    this.nodes.roomsHint = el('span', 'hint');
    this.nodes.clear = el('button', 'clear', 'Clear');
    (this.nodes.clear as HTMLButtonElement).type = 'button';
    this.nodes.clear.addEventListener('click', () => { this.selected.clear(); this.update(); });
    roomsHead.append(this.nodes.roomsHint, this.nodes.clear);

    const modes = el('div', 'modes');
    modes.setAttribute('role', 'radiogroup');
    modes.setAttribute('aria-label', 'Cleaning mode');
    for (const m of MODES) {
      const b = el('button', 'mode');
      b.type = 'button';
      b.setAttribute('role', 'radio');
      b.append(icon(m.glyph), el('span', '', m.label));
      b.addEventListener('click', () => void this.setMode(m.value));
      modes.append(b);
      this.modeButtons.set(m.value, b);
    }
    this.nodes.modes = modes;

    // Intensity: suction, mop wetness and route. Each shows its level as bars; a tap steps it up and wraps.
    const settings = el('div', 'settings');
    for (const st of SETTINGS) {
      const b = el('button', 'setting');
      b.type = 'button';
      const top = el('span', 'setting-top');
      top.append(icon(st.glyph), el('span', 'setting-label', st.label));
      const bars = el('span', 'bars');
      bars.setAttribute('aria-hidden', 'true');
      b.append(top, el('span', 'setting-value'), bars);
      b.addEventListener('click', () => void this.stepSetting(st.key));
      settings.append(b);
      this.settingButtons.set(st.key, b);
    }
    this.nodes.settings = settings;

    const actions = el('div', 'actions');
    this.nodes.primary = el('button', 'primary');
    (this.nodes.primary as HTMLButtonElement).type = 'button';
    this.nodes.primary.addEventListener('click', () => void this.primary());
    this.nodes.dock = el('button', 'secondary');
    (this.nodes.dock as HTMLButtonElement).type = 'button';
    this.nodes.dock.append(icon('mdi:home-import-outline'), el('span', '', 'Dock'));
    this.nodes.dock.addEventListener('click', () => void this.call('vacuum', 'return_to_base', { entity_id: this.config.entity }));
    actions.append(this.nodes.primary, this.nodes.dock);

    this.nodes.error = el('p', 'error');
    this.nodes.error.setAttribute('role', 'alert');
    this.nodes.error.hidden = true;

    card.append(head, map, roomsHead, modes, settings, actions, this.nodes.error);
    this.root.replaceChildren(style, card);
    this.applyAppearance();
  }

  private async call(domain: string, service: string, data: Record<string, unknown>) {
    if (this.busy || !this.data) return;
    this.busy = true;
    this.setError('');
    this.update();
    try {
      await this.data.callService(domain, service, data);
      if (domain === 'dreame_vacuum') this.selected.clear();
    } catch (err) {
      const message = `The vacuum didn't respond: ${(err as Error)?.message || 'try again'}`;
      this.setError(message);
      emitError(this, message);
    } finally {
      this.busy = false;
      this.update();
    }
  }

  private primary() {
    const state = this.e('vacuum')?.state;
    if (state === 'cleaning') return this.call('vacuum', 'pause', { entity_id: this.config.entity });
    if (state === 'paused') return this.call('vacuum', 'start', { entity_id: this.config.entity });
    if (this.selected.size) {
      return this.call('dreame_vacuum', 'vacuum_clean_segment', { entity_id: this.config.entity, segments: [...this.selected] });
    }
    return this.call('vacuum', 'start', { entity_id: this.config.entity });
  }

  private settingButtons = new Map<string, HTMLButtonElement>();

  private stepSetting(key: string) {
    const ent = this.e('select', key);
    const opts: string[] = (ent?.attributes.options ?? []).filter((o: string) => o !== 'unavailable');
    if (!ent || !opts.length) return;
    const next = opts[(opts.indexOf(ent.state) + 1) % opts.length];
    return this.call('select', 'select_option', { entity_id: `select.${this.object}_${key}`, option: next });
  }

  private setMode(value: string) {
    return this.call('select', 'select_option', { entity_id: `select.${this.object}_cleaning_mode`, option: value });
  }

  private setError(message: string) {
    if (!this.nodes.error) return;
    setText(this.nodes.error, message);
    this.nodes.error.hidden = !message;
  }

  private resize?: ResizeObserver;
  private mapRooms: MapRoom[] = [];
  private calib?: Calibration;

  /** Rooms from the map camera (bounds and centre in vacuum coordinates), joined with names from the vacuum. */
  private readMapRooms(rooms: Room[]) {
    const cam = this.data?.states[`camera.${this.object}_map`];
    const raw = cam?.attributes.rooms as Record<string, { room_id: number; name?: string; icon?: string; x: number; y: number; x0: number; y0: number; x1: number; y1: number }> | undefined;
    this.calib = calibration(cam?.attributes.calibration_points);
    const names = new Map(rooms.map((r) => [r.id, r]));
    this.mapRooms = raw ? Object.values(raw).filter((r) => Number.isFinite(r.x)).map((r) => ({
      id: r.room_id, name: names.get(r.room_id)?.name ?? r.name ?? `Room ${r.room_id}`, icon: names.get(r.room_id)?.icon ?? r.icon ?? 'mdi:floor-plan',
      x: r.x, y: r.y, x0: Math.min(r.x0, r.x1), x1: Math.max(r.x0, r.x1), y0: Math.min(r.y0, r.y1), y1: Math.max(r.y0, r.y1),
    })) : [];
  }

  /** Zoom the map image to the flat's footprint and place the room targets on it. */
  private layoutMap() {
    const box = this.nodes.mapBox;
    const img = this.nodes.map as HTMLImageElement;
    if (!box || !img.naturalWidth) return;
    const cw = box.clientWidth, ch = box.clientHeight;
    let bx = 0, by = 0, bw = img.naturalWidth, bh = img.naturalHeight;
    if (this.calib && this.mapRooms.length) {
      const pts = this.mapRooms.flatMap((r) => [this.calib!.toImage(r.x0, r.y0), this.calib!.toImage(r.x1, r.y1)]);
      const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
      const pad = 18;
      bx = Math.max(0, Math.min(...xs) - pad); by = Math.max(0, Math.min(...ys) - pad);
      bw = Math.min(img.naturalWidth, Math.max(...xs) + pad) - bx; bh = Math.min(img.naturalHeight, Math.max(...ys) + pad) - by;
    }
    const k = Math.min(cw / bw, ch / bh);
    const ox = (cw - bw * k) / 2 - bx * k, oy = (ch - bh * k) / 2 - by * k;
    Object.assign(img.style, { width: `${img.naturalWidth * k}px`, height: `${img.naturalHeight * k}px`, left: `${ox}px`, top: `${oy}px` });
    this.mapScale = { k, ox, oy };
    for (const r of this.mapRooms) {
      const pin = this.roomChips.get(r.id);
      if (!pin || !this.calib) continue;
      const p = this.calib.toImage(r.x, r.y);
      pin.style.left = `${ox + p.x * k}px`;
      pin.style.top = `${oy + p.y * k}px`;
    }
  }
  private mapScale?: { k: number; ox: number; oy: number };

  /** A tap on the map picks the smallest room whose bounds contain it. */
  private pickAt(e: MouseEvent) {
    if (!this.calib || !this.mapScale || this.nodes.card.classList.contains('locked')) return;
    const rect = this.nodes.mapBox.getBoundingClientRect();
    const ix = (e.clientX - rect.left - this.mapScale.ox) / this.mapScale.k;
    const iy = (e.clientY - rect.top - this.mapScale.oy) / this.mapScale.k;
    const v = this.calib.toVacuum(ix, iy);
    const hit = this.mapRooms.filter((r) => v.x >= r.x0 && v.x <= r.x1 && v.y >= r.y0 && v.y <= r.y1)
      .sort((a, b) => (a.x1 - a.x0) * (a.y1 - a.y0) - (b.x1 - b.x0) * (b.y1 - b.y0))[0];
    if (!hit) return;
    this.toggleRoom(hit.id);
  }

  private toggleRoom(id: number) {
    if (this.selected.has(id)) this.selected.delete(id); else this.selected.add(id);
    this.update();
  }

  private renderRooms(rooms: Room[], current: string, locked: boolean) {
    this.readMapRooms(rooms);
    const list = this.mapRooms.length && this.calib ? this.mapRooms : [];
    const ids = new Set(list.map((r) => r.id));
    for (const [id, pin] of this.roomChips) if (!ids.has(id)) { pin.remove(); this.roomChips.delete(id); }
    for (const id of [...this.selected]) if (!rooms.some((r) => r.id === id)) this.selected.delete(id);
    for (const room of list) {
      let pin = this.roomChips.get(room.id);
      if (!pin) {
        pin = el('button', 'pin');
        pin.type = 'button';
        const dot = el('span', 'pin-dot');
        // Inline SVG rather than ha-icon: the icon element's inline box sat off-centre in the 16px dot.
        dot.innerHTML = '<svg viewBox="3 3 18 18" aria-hidden="true"><path d="M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z" fill="currentColor"/></svg>';
        pin.append(dot, el('span', 'pin-label', room.name));
        pin.addEventListener('click', () => this.toggleRoom(room.id));
        this.nodes.rooms.append(pin);
        this.roomChips.set(room.id, pin);
      }
      const on = this.selected.has(room.id);
      pin.classList.toggle('selected', on);
      pin.classList.toggle('here', !!current && current === room.name);
      pin.setAttribute('aria-pressed', String(on));
      pin.setAttribute('aria-label', `${room.name}${on ? ', selected' : ''}`);
      pin.disabled = locked;
    }
    this.nodes.card.classList.toggle('locked', locked);
    this.layoutMap();
  }

  private update() {
    if (!this.nodes.card || !this.data) return;
    const n = this.nodes;
    const vac = this.e('vacuum');
    const state = vac?.state ?? 'unavailable';
    const battery = Number.parseFloat(this.e('sensor', 'battery_level')?.state ?? vac?.attributes.battery_level ?? '');
    const charging = this.e('binary_sensor', 'charging_state')?.state === 'on';
    const current = this.e('sensor', 'current_room')?.state ?? '';
    const running = state === 'cleaning' || state === 'returning';
    const paused = state === 'paused';

    setText(n.name, this.config.name || 'Robot vacuum');
    const where = state === 'cleaning' && current && current !== 'unknown' ? ` · ${current}` : '';
    setText(n.status, (STATUS[state] ?? readable(state)) + where);
    setText(n.battery, Number.isFinite(battery) ? `${Math.round(battery)}%${charging ? ' ⚡' : ''}` : '');
    n.battery.hidden = !Number.isFinite(battery);

    // Map: the camera's signed URL changes with every new frame; only reload when it does.
    const cam = this.data.states[`camera.${this.object}_map`];
    const pic: string = cam?.attributes.entity_picture ?? '';
    const src = !pic ? '' : pic.startsWith('data:') ? pic : `${pic}${pic.includes('?') ? '&' : '?'}t=${encodeURIComponent(cam!.state)}`;
    if (src !== this.mapSrc) { this.mapSrc = src; (n.map as HTMLImageElement).src = src || ''; }
    n.map.hidden = !src;
    n.mapEmpty.hidden = !!src;

    const area = this.e('sensor', 'cleaned_area')?.state;
    const time = this.e('sensor', 'cleaning_time')?.state;
    const bits = running || paused ? [area && area !== 'unknown' ? `${area} m²` : '', time && time !== 'unknown' ? `${time} min` : ''].filter(Boolean) : [];
    setText(n.progress, bits.join(' · '));
    n.progress.hidden = !bits.length;

    const rooms = parseRooms(vac?.attributes.rooms);
    this.renderRooms(rooms, current, running || this.busy);
    const picked = rooms.filter((r) => this.selected.has(r.id)).map((r) => r.name);
    setText(n.roomsHint, picked.length ? picked.join(', ') : this.mapRooms.length ? 'Tap rooms on the map to clean just those' : '');
    n.clear.hidden = !picked.length;

    const mode = this.e('select', 'cleaning_mode')?.state ?? '';
    const options: string[] = this.e('select', 'cleaning_mode')?.attributes.options ?? MODES.map((m) => m.value);
    for (const [value, b] of this.modeButtons) {
      b.hidden = !options.includes(value);
      b.classList.toggle('selected', mode === value);
      b.setAttribute('aria-checked', String(mode === value));
      b.disabled = running || this.busy || !connected(this.data);
    }

    const sweeps = mode !== 'mopping';
    const mops = mode !== 'sweeping';
    for (const st of SETTINGS) {
      const b = this.settingButtons.get(st.key)!;
      const ent = this.e('select', st.key);
      const opts: string[] = (ent?.attributes.options ?? []).filter((o: string) => o !== 'unavailable');
      const i = opts.indexOf(ent?.state ?? '');
      const relevant = st.key === 'suction_level' ? sweeps : st.key === 'mop_pad_humidity' ? mops : true;
      b.hidden = !ent || !opts.length || !relevant;
      const value = i >= 0 ? (st.names[opts[i]] ?? opts[i].replace(/_/g, ' ')) : '–';
      setText(b.querySelector('.setting-value')!, value);
      const bars = b.querySelector('.bars') as HTMLElement;
      if (bars.childElementCount !== opts.length) bars.replaceChildren(...opts.map(() => el('i')));
      [...bars.children].forEach((bar, k) => bar.classList.toggle('on', k <= i));
      const next = opts.length ? opts[(i + 1) % opts.length] : '';
      b.setAttribute('aria-label', `${st.label}: ${value}. Change to ${st.names[next] ?? next.replace(/_/g, ' ')}`);
      b.disabled = this.busy || !connected(this.data) || ent?.state === 'unavailable';
    }
    n.settings.hidden = [...this.settingButtons.values()].every((b) => b.hidden);

    const primary = n.primary as HTMLButtonElement;
    const label = state === 'cleaning' ? 'Pause' : paused ? 'Resume' : this.selected.size
      ? `Clean ${this.selected.size} room${this.selected.size > 1 ? 's' : ''}` : 'Clean all';
    const glyph = state === 'cleaning' ? 'mdi:pause' : 'mdi:play';
    setChildren(primary, `${glyph} ${label}`, () => [icon(glyph), el('span', '', label)]);
    primary.disabled = this.busy || !connected(this.data) || state === 'unavailable' || state === 'returning';
    (n.dock as HTMLButtonElement).disabled = this.busy || !connected(this.data) || state === 'docked' || state === 'returning';

    // What the robot itself reports (water tank dry, bin full …): a chip with an icon under the status, not an error line.
    const report = this.e('sensor', 'error')?.state.trim();
    const issue = report && !/^(?:no[ _-]?errors?|none|ok|0|unknown|unavailable)$/i.test(report)
      ? readable(report)
      : '';
    setChildren(n.issue, issue, () => issue ? [icon(issueIcon(issue)), el('span', '', issue)] : []);
    n.issue.hidden = !issue;
  }
}

interface MapRoom { id: number; name: string; icon: string; x: number; y: number; x0: number; x1: number; y0: number; y1: number; }
interface Calibration { toImage(x: number, y: number): { x: number; y: number }; toVacuum(x: number, y: number): { x: number; y: number }; }

/** Affine transform from the integration's three calibration points (vacuum mm ↔ map image pixels). */
function calibration(points: unknown): Calibration | undefined {
  if (!Array.isArray(points) || points.length < 3) return undefined;
  const [p0, p1, p2] = points as { vacuum: { x: number; y: number }; map: { x: number; y: number } }[];
  const dx1 = p1.vacuum.x - p0.vacuum.x, dy2 = p2.vacuum.y - p0.vacuum.y;
  if (!dx1 || !dy2) return undefined;
  const a = (p1.map.x - p0.map.x) / dx1, c = (p1.map.y - p0.map.y) / dx1;
  const b = (p2.map.x - p0.map.x) / dy2, d = (p2.map.y - p0.map.y) / dy2;
  const det = a * d - b * c;
  return {
    toImage: (x, y) => ({ x: p0.map.x + a * (x - p0.vacuum.x) + b * (y - p0.vacuum.y), y: p0.map.y + c * (x - p0.vacuum.x) + d * (y - p0.vacuum.y) }),
    toVacuum: (mx, my) => {
      const u = mx - p0.map.x, w = my - p0.map.y;
      return { x: p0.vacuum.x + (d * u - b * w) / det, y: p0.vacuum.y + (-c * u + a * w) / det };
    },
  };
}

const ISSUE_ICONS: [RegExp, string][] = [
  [/\b(?:water|tank)\b/, 'mdi:water-off-outline'],
  [/\b(?:dust|dustbin|bin|bag)\b/, 'mdi:delete-empty-outline'],
  [/\b(?:mop|pad)\b/, 'mdi:spray-bottle'],
  [/\bbrush\b/, 'mdi:broom'],
  [/\bfilter\b/, 'mdi:air-filter'],
  [/\b(?:stuck|wheel|trapped|lifted)\b/, 'mdi:robot-vacuum-alert'],
  [/\b(?:charg(?:e|er|ing)|battery|dock|docking|station)\b/, 'mdi:battery-alert-variant-outline'],
];

/** Pick an icon from the robot report. */
export function issueIcon(text: string) {
  const words = text.toLowerCase().replace(/_/g, ' ');
  return ISSUE_ICONS.find(([pattern]) => pattern.test(words))?.[1] ?? 'mdi:alert-circle-outline';
}
