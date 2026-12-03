import { el, icon, connected, emitError, moreInfo, setChildren, setText, type Hass, type Entity } from './types';
import css from './printer.css' with { type: 'text' };
import glass from './glass.css' with { type: 'text' };
import { photo as photoUrl, bindPhoto } from './photos';

/**
 * 3D printer card for Bambu Lab printers (ha-bambulab integration):
 * what's printing, progress and time left, nozzle and bed temperatures,
 * the AMS filament slots, the chamber light and the camera.
 * Entities are found from the printer's prefix, e.g. "p1s_01p00a3b0800406".
 */
export interface PrinterConfig {
  type?: string;
  /** Entity prefix: "p1s_xxx" for sensor.p1s_xxx_print_status etc. */
  prefix: string;
  name?: string;
}

const STATUS: Record<string, string> = {
  running: 'Printing', pause: 'Paused', finish: 'Finished', failed: 'Failed', idle: 'Idle',
  prepare: 'Preparing', slicing: 'Slicing', init: 'Starting', offline: 'Offline', unknown: 'Unknown',
};
const ACTIVE = new Set(['running', 'pause', 'prepare', 'slicing', 'init']);
const CONFIRM_MS = 4000;
const CAMERA_REFRESH_MS = 10000;

function words(s: string) { return s.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()); }
/** "#RRGGBBAA" from Bambu → "#RRGGBB"; empty slots are transparent. */
function swatch(c?: string) { return c && /^#[0-9a-f]{6}/i.test(c) && !/^#[0-9a-f]{6}00$/i.test(c) ? c.slice(0, 7) : ''; }

export class FlatwhitePrinterCard extends HTMLElement {
  private root = this.attachShadow({ mode: 'open' });
  private config: PrinterConfig = { prefix: '' };
  private data?: Hass;
  private nodes: Record<string, HTMLElement> = {};
  private busy = false;
  private confirmStop = 0;
  private confirmTimer?: ReturnType<typeof setTimeout>;
  private cameraTimer?: ReturnType<typeof setInterval>;
  /** The stage shows the camera while printing; a tap switches to the model preview and back. */
  private showModel = false;

  static get observedAttributes() { return ['appearance']; }
  attributeChangedCallback() { this.applyAppearance(); }

  setConfig(config: PrinterConfig) {
    if (!config.prefix) throw new Error('Set the printer entity prefix, e.g. "p1s_01p00a3b0800406".');
    this.config = { ...config };
    this.build();
    this.update();
  }
  set hass(value: Hass) { this.data = value; this.update(); }
  get hass() { return this.data as Hass; }
  connectedCallback() { this.build(); this.update(); this.cameraTimer = setInterval(() => this.refreshCamera(), CAMERA_REFRESH_MS); }
  disconnectedCallback() { if (this.confirmTimer) clearTimeout(this.confirmTimer); if (this.cameraTimer) clearInterval(this.cameraTimer); }
  getCardSize() { return 5; }
  getGridOptions() { return { columns: 12, rows: 4, min_columns: 6, min_rows: 3 }; }

  private eid(domain: string, suffix: string) { return `${domain}.${this.config.prefix}_${suffix}`; }
  private e(domain: string, suffix: string): Entity | undefined { return this.data?.states[this.eid(domain, suffix)]; }
  private st(suffix: string) { return this.e('sensor', suffix)?.state; }

  private applyAppearance() {
    const card = this.nodes.card;
    if (!card) return;
    const dark = this.getAttribute('appearance') === 'dark';
    card.classList.toggle('dark', dark);
    card.classList.toggle('light', !dark);
  }

  private build() {
    if (this.nodes.card || !this.config.prefix) return;
    const style = el('style');
    style.textContent = css + glass;
    const card = el('article', 'printer light');
    this.nodes.card = card;

    const head = el('header');
    const titles = el('div', 'titles');
    this.nodes.name = el('h2');
    this.nodes.status = el('p', 'status');
    this.nodes.detail = el('p', 'detail');
    titles.append(this.nodes.name, this.nodes.status, this.nodes.detail);
    this.nodes.chip = el('span', 'chip');

    // The printer's photo sits small in the header, like the vacuum's.
    const product = el('img', 'product');
    (product as HTMLImageElement).alt = '';
    bindPhoto(product as HTMLImageElement, photoUrl('printer.webp'));
    head.append(titles, this.nodes.chip, product);

    // Stage: camera while printing, otherwise the model preview of the last print.
    const stage = el('button', 'stage');
    (stage as HTMLButtonElement).type = 'button';
    stage.addEventListener('click', () => { this.showModel = !this.showModel; this.update(); });
    this.nodes.stage = stage;
    this.nodes.view = el('img', 'view');
    (this.nodes.view as HTMLImageElement).alt = '';
    this.nodes.badge = el('span', 'badge');
    stage.append(this.nodes.view, this.nodes.badge);

    // Progress: a capsule with the percentage and layers.
    const progress = el('div', 'progress');
    const bar = el('div', 'bar');
    this.nodes.fill = el('div', 'fill');
    bar.append(this.nodes.fill);
    const meta = el('div', 'meta');
    this.nodes.pct = el('span', 'pct');
    this.nodes.layers = el('span', 'layers');
    meta.append(this.nodes.pct, this.nodes.layers);
    progress.append(meta, bar);
    this.nodes.progress = progress;

    // Temperatures.
    const temps = el('div', 'temps');
    for (const [key, label, glyph] of [['nozzle', 'Nozzle', 'mdi:printer-3d-nozzle-heat-outline'], ['bed', 'Bed', 'mdi:radiator']] as const) {
      const t = el('div', 'temp');
      const l = el('span', 'temp-label');
      l.append(icon(glyph), el('span', '', label));
      this.nodes[`${key}Value`] = el('span', 'temp-value');
      this.nodes[`${key}Target`] = el('span', 'temp-target');
      const v = el('span', 'temp-reading');
      v.append(this.nodes[`${key}Value`], this.nodes[`${key}Target`]);
      t.append(l, v);
      temps.append(t);
    }

    // AMS slots.
    this.nodes.ams = el('div', 'ams');
    this.nodes.ams.setAttribute('aria-label', 'Filament');

    // Actions: light, camera, pause/resume and stop (when the integration offers them).
    const actions = el('div', 'actions');
    const mk = (cls: string, glyph: string, label: string, fn: () => void) => {
      const b = el('button', `round ${cls}`);
      (b as HTMLButtonElement).type = 'button';
      b.setAttribute('aria-label', label);
      b.title = label;
      b.append(icon(glyph));
      b.addEventListener('click', fn);
      const wrap = el('div', 'action');
      wrap.append(b, el('span', 'action-label', label));
      actions.append(wrap);
      return b;
    };
    this.nodes.light = mk('light-btn', 'mdi:lightbulb-outline', 'Light', () => {
      const on = this.e('light', 'chamber_light')?.state === 'on';
      void this.call('light', on ? 'turn_off' : 'turn_on', { entity_id: this.eid('light', 'chamber_light') });
    });
    this.nodes.camera = mk('camera-btn', 'mdi:cctv', 'Camera', () => moreInfo(this, this.eid('camera', 'camera')));
    this.nodes.pause = mk('pause-btn', 'mdi:pause', 'Pause', () => {
      const paused = this.st('print_status') === 'pause';
      void this.call('button', 'press', { entity_id: this.eid('button', paused ? 'resume_printing' : 'pause_printing') });
    });
    this.nodes.stop = mk('stop-btn', 'mdi:stop', 'Stop', () => void this.stop());

    this.nodes.error = el('p', 'error');
    this.nodes.error.setAttribute('role', 'alert');
    this.nodes.error.hidden = true;

    const body = el('div', 'body');
    const side = el('div', 'side');
    side.append(progress, temps, this.nodes.ams);
    body.append(stage, side);
    card.append(head, body, actions, this.nodes.error);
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
    } catch (err) {
      const message = `The printer didn't respond: ${(err as Error)?.message || 'try again'}`;
      this.setError(message);
      emitError(this, message);
    } finally {
      this.busy = false;
      this.update();
    }
  }

  private stop() {
    if (Date.now() - this.confirmStop > CONFIRM_MS) {
      this.confirmStop = Date.now();
      if (this.confirmTimer) clearTimeout(this.confirmTimer);
      this.confirmTimer = setTimeout(() => { this.confirmStop = 0; this.update(); }, CONFIRM_MS);
      this.update();
      return;
    }
    this.confirmStop = 0;
    return this.call('button', 'press', { entity_id: this.eid('button', 'stop_printing') });
  }

  private setError(message: string) {
    if (!this.nodes.error) return;
    setText(this.nodes.error, message);
    this.nodes.error.hidden = !message;
  }

  /** A fresh camera frame (the proxy URL carries its own access token). */
  private refreshCamera() {
    const img = this.nodes.view as HTMLImageElement | undefined;
    if (!img || img.dataset.kind !== 'camera' || document.hidden) return;
    const pic = this.e('camera', 'camera')?.attributes.entity_picture;
    if (pic) img.src = `${pic}${pic.includes('?') ? '&' : '?'}t=${Date.now()}`;
  }

  private update() {
    if (!this.nodes.card || !this.data) return;
    const n = this.nodes;
    const live = connected(this.data);
    const status = this.st('print_status') ?? 'unavailable';
    const online = this.e('binary_sensor', 'online')?.state !== 'off' && status !== 'offline' && status !== 'unavailable';
    const active = ACTIVE.has(status);
    const stage = this.st('current_stage') ?? 'idle';
    const task = this.st('task_name');
    const hasTask = !!task && !['unknown', 'unavailable', ''].includes(task);
    const progress = Math.max(0, Math.min(100, Number(this.st('print_progress')) || 0));
    const layer = Number(this.st('current_layer'));
    const layers = Number(this.st('total_layer_count'));
    const end = new Date(this.st('end_time') ?? '');
    const hoursLeft = Number(this.st('remaining_time'));
    const locale = this.data.locale?.language || navigator.language;

    n.card.dataset.state = status;
    setText(n.name, this.config.name || this.st('printer_name') || 'Printer');
    const label = STATUS[status] ?? words(status);
    setText(n.status, [online ? label : 'Offline', hasTask && status !== 'idle' ? task : ''].filter(Boolean).join(' · '));

    let detail = '';
    if (active && status !== 'pause') {
      const mins = Number.isFinite(hoursLeft) ? Math.round(hoursLeft * 60) : NaN;
      const at = !Number.isNaN(end.getTime()) ? new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(end) : '';
      if (status === 'running' && Number.isFinite(mins) && mins > 0) detail = `${mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins} min`} left${at ? ` · done at ${at}` : ''}`;
      else if (stage !== 'idle') detail = words(stage);
    } else if (status === 'pause') detail = stage.startsWith('paused_') ? words(stage.replace(/^paused_/, '')) : 'Paused';
    else if (status === 'finish' && !Number.isNaN(end.getTime())) detail = `Finished at ${new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(end)}`;
    else if (status === 'finish') detail = 'Ready for the next print';
    else if (online) detail = 'Ready to print';
    setText(n.detail, detail);
    n.detail.hidden = !detail;

    const hms = this.e('binary_sensor', 'hms_errors')?.state === 'on' || this.e('binary_sensor', 'print_error')?.state === 'on';
    setText(n.chip, hms ? 'Needs attention' : online ? '' : 'Offline');
    n.chip.hidden = !n.chip.textContent;
    n.chip.classList.toggle('warn', hms);

    // Stage: camera while printing (tap for the model), otherwise the last print's model preview.
    const cam = this.e('camera', 'camera');
    const cover = this.e('image', 'cover_image');
    const useCamera = active && !!cam && cam.state !== 'unavailable' && !this.showModel;
    const modelPic = hasTask ? cover?.attributes.entity_picture : undefined;
    const pic = useCamera ? cam?.attributes.entity_picture : modelPic;
    const img = n.view as HTMLImageElement;
    const kind = useCamera ? 'camera' : 'model';
    if (pic) {
      if (img.dataset.kind !== kind || (kind === 'model' && img.dataset.src !== pic)) {
        img.dataset.kind = kind;
        img.dataset.src = pic;
        img.src = kind === 'camera' ? `${pic}${pic.includes('?') ? '&' : '?'}t=${Date.now()}` : pic;
      }
    } else { img.removeAttribute('src'); delete img.dataset.kind; delete img.dataset.src; }
    img.hidden = !pic;
    n.stage.classList.toggle('camera', useCamera);
    n.stage.hidden = !pic;
    setText(n.badge, useCamera ? 'Live' : pic && active ? 'Model' : '');
    n.badge.hidden = !n.badge.textContent;
    n.stage.setAttribute('aria-label', useCamera ? 'Camera. Tap to show the model' : 'Model preview');
    (n.stage as HTMLButtonElement).disabled = !active;

    // Progress.
    const showProgress = active || status === 'finish';
    n.progress.hidden = !showProgress;
    n.fill.style.width = `${status === 'finish' ? 100 : progress}%`;
    setText(n.pct, `${Math.round(status === 'finish' ? 100 : progress)}%`);
    setText(n.layers, Number.isFinite(layer) && Number.isFinite(layers) && layers > 0 ? `Layer ${layer} of ${layers}` : '');

    // Temperatures.
    for (const key of ['nozzle', 'bed'] as const) {
      const now = Number(this.st(`${key}_temperature`));
      const target = Number(this.st(`${key}_target_temperature`));
      setText(n[`${key}Value`], Number.isFinite(now) ? `${Math.round(now)}°` : '–');
      setText(n[`${key}Target`], Number.isFinite(target) && target > 0 ? `→ ${Math.round(target)}°` : '');
      n[`${key}Value`].parentElement!.parentElement!.classList.toggle('heating', Number.isFinite(target) && target > 0);
    }

    // AMS: one swatch per tray, the active one ringed.
    const trays = [1, 2, 3, 4].map((i) => this.e('sensor', `ams_1_tray_${i}`)).filter(Boolean) as Entity[];
    const ext = this.e('sensor', 'externalspool_external_spool');
    const slots = trays.length ? trays : ext ? [ext] : [];
    const sig = slots.map((t) => `${t.state}|${t.attributes.color}|${t.attributes.active}|${t.attributes.remain}`).join(';');
    if (n.ams.dataset.sig !== sig) {
      n.ams.dataset.sig = sig;
      n.ams.replaceChildren(...slots.map((t, i) => {
        const a = t.attributes;
        const empty = a.empty === true || t.state === 'Empty';
        const slot = el('div', `slot${empty ? ' empty' : ''}${a.active ? ' active' : ''}`);
        const dot = el('span', 'swatch');
        const colour = swatch(a.color);
        if (colour) dot.style.setProperty('--c', colour);
        const name = empty ? 'Empty' : String(a.name || t.state).replace(/^Bambu\s+/, '');
        const remain = Number(a.remain);
        slot.append(dot, el('span', 'slot-name', name), el('span', 'slot-meta', empty ? `Slot ${a.slot ?? i + 1}` : remain >= 0 ? `${remain}%` : String(a.type || '')));
        slot.title = empty ? `Slot ${a.slot ?? i + 1}: empty` : `${a.name || t.state}${remain >= 0 ? `, ${remain}% left` : ''}`;
        return slot;
      }));
    }
    n.ams.hidden = !slots.length;

    // Actions.
    const light = this.e('light', 'chamber_light');
    n.light.parentElement!.hidden = !light;
    n.light.classList.toggle('lit', light?.state === 'on');
    n.light.setAttribute('aria-pressed', String(light?.state === 'on'));
    (n.light as HTMLButtonElement).disabled = !live || this.busy || !light || light.state === 'unavailable';
    n.camera.parentElement!.hidden = !cam;
    const canPause = !!this.e('button', 'pause_printing') || !!this.e('button', 'resume_printing');
    n.pause.parentElement!.hidden = !canPause || !active;
    const paused = status === 'pause';
    setChildren(n.pause, String(paused), () => [icon(paused ? 'mdi:play' : 'mdi:pause')]);
    setText(n.pause.parentElement!.querySelector('.action-label')!, paused ? 'Resume' : 'Pause');
    (n.pause as HTMLButtonElement).disabled = !live || this.busy;
    const confirming = Date.now() - this.confirmStop < CONFIRM_MS;
    n.stop.parentElement!.hidden = !this.e('button', 'stop_printing') || !active;
    n.stop.classList.toggle('confirm', confirming);
    setText(n.stop.parentElement!.querySelector('.action-label')!, confirming ? 'Tap again' : 'Stop');
    (n.stop as HTMLButtonElement).disabled = !live || this.busy;
  }
}
