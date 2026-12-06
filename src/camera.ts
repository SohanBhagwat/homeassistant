import { el, icon, connected, emitError, setChildren, setText, moreInfo, type Hass, type Entity } from './types';
import { normalizeCamera, type ResolvedCameraConfig } from './camera-discovery';
import css from './camera.css' with { type: 'text' };
import glass from './glass.css' with { type: 'text' };

/**
 * Camera card: a calm live view, and for Tapo cameras (tapo_control) the privacy switch, a round
 * pad for pan / tilt, saved positions and what to detect. Any other `camera.*` gets the live view.
 *
 * Tapo entities share a prefix (the camera's name): `switch.<prefix>_privacy`,
 * `button.<prefix>_move_left`, `select.<prefix>_move_to_preset`, `select.<prefix>_person_detection` …
 * tapo_control names them in English whatever the UI language, so the prefix is stable.
 *
 * The stream only plays while the card is on screen and the page is visible: a live video
 * decoding behind the fold costs a phone dearly (see #10).
 */
export interface CameraConfig {
  type?: string;
  /** The camera entity to show, e.g. camera.garden_hd_stream. */
  entity?: string;
  /** Independent cameras, shown with tabs by default or simultaneously in a grid. */
  cameras?: CameraConfig[];
  layout?: 'tabs' | 'grid';
  /** Tapo prefix, e.g. "garden" for switch.garden_privacy. Without it only the live view is shown. */
  prefix?: string;
  name?: string;
  /** Home room/HA area ID; `none` keeps this camera on the overview only. */
  room?: string;
  /** Binary sensors (motion, person, pet …) for the "Happening now" capsule and the status line. */
  events?: string[];
}

export type Detect = 'people' | 'pets' | 'both' | 'off';
const DETECT: [Detect, string][] = [['people', 'People'], ['pets', 'Pets'], ['both', 'Both'], ['off', 'Off']];
const MOVES: [string, string, string][] = [['up', 'Tilt up', 'mdi:chevron-up'], ['left', 'Pan left', 'mdi:chevron-left'], ['right', 'Pan right', 'mdi:chevron-right'], ['down', 'Tilt down', 'mdi:chevron-down']];
/** Without a live stream element, a snapshot is refreshed this often while visible. */
const SNAPSHOT_MS = 10000;

/** What the detection selects say, as one choice. */
export function detectState(person?: string, pet?: string): Detect {
  const on = (s?: string) => !!s && s !== 'off' && s !== 'unknown' && s !== 'unavailable';
  return on(person) && on(pet) ? 'both' : on(person) ? 'people' : on(pet) ? 'pets' : 'off';
}
/** The option to use for "on": the current one if it isn't off, else the one used before turning it off, else normal, else any non-off option. */
export function onOption(entity?: Entity, before?: string) {
  const options: string[] = Array.isArray(entity?.attributes.options) ? entity!.attributes.options : [];
  const s = entity?.state;
  if (s && s !== 'off' && options.includes(s)) return s;
  if (before && before !== 'off' && options.includes(before)) return before;
  return options.includes('normal') ? 'normal' : options.find((o) => o !== 'off') ?? 'normal';
}
/** Each detection's sensitivity from before it was turned off (by entity id), so turning it back on restores it. */
const SENSITIVITY_KEY = 'flatwhite-camera-sensitivity';
function sensitivities(): Record<string, string> {
  try { return JSON.parse(localStorage.getItem(SENSITIVITY_KEY) || '{}') || {}; } catch { return {}; }
}
function rememberSensitivity(entity: string, option: string) {
  try { localStorage.setItem(SENSITIVITY_KEY, JSON.stringify({ ...sensitivities(), [entity]: option })); } catch { /* private mode: it falls back to normal */ }
}
/** Which of the camera's event sensors are on, as a short phrase ("Person", "Motion and pet"). */
export function cameraEvents(hass: Hass, config?: CameraConfig) {
  const on = (config?.events ?? []).filter((id) => hass.states[id]?.state === 'on');
  const kind = (id: string) => {
    const e = hass.states[id];
    const text = `${id} ${e?.attributes.device_class ?? ''}`.toLowerCase();
    return /person|people|human/.test(text) ? 'person' : /pet|dog|cat|animal/.test(text) ? 'pet' : /vehicle|car/.test(text) ? 'vehicle' : 'motion';
  };
  const order = ['person', 'pet', 'vehicle', 'motion'];
  let words = [...new Set(on.map(kind))].sort((a, b) => order.indexOf(a) - order.indexOf(b));
  // A person or pet is also motion: name the more specific thing only.
  if (words.length > 1) words = words.filter((w) => w !== 'motion');
  if (!words.length) return '';
  const phrase = words.length === 1 ? words[0] : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
  return phrase.charAt(0).toUpperCase() + phrase.slice(1);
}

export class FlatwhiteCameraCard extends HTMLElement {
  private root = this.attachShadow({ mode: 'open' });
  private config: ResolvedCameraConfig = { entity: '' };
  private input: CameraConfig = {};
  private childrenCards: FlatwhiteCameraCard[] = [];
  private tabs: HTMLButtonElement[] = [];
  private selected = 0;
  private enabled = true;
  /** A hidden tab cannot stream, even before its intersection callback arrives. */
  set streamEnabled(value: boolean) { this.enabled = value; this.update(); }
  get activeConfig(): ResolvedCameraConfig { return this.childrenCards[this.selected]?.activeConfig ?? this.config; }
  /** Select a camera from a dashboard activity link. Grid cameras remain visible together. */
  selectEntity(entity: string): boolean {
    if (!this.childrenCards.length) return this.config.entity === entity;
    const index = this.childrenCards.findIndex(child => child.activeConfig.entity === entity);
    if (index < 0) return false;
    this.selectCamera(index); return true;
  }
  private data?: Hass;
  private nodes: Record<string, HTMLElement> = {};
  private detectButtons: { value: Detect; button: HTMLButtonElement }[] = [];
  private moveButtons: HTMLButtonElement[] = [];
  private stream?: HTMLElement & Record<string, any>;
  private snapshot?: HTMLImageElement;
  private snapTimer?: ReturnType<typeof setInterval>;
  private visible = false;
  private io?: IntersectionObserver;
  private busy = '';

  static get observedAttributes() { return ['appearance']; }
  attributeChangedCallback() { this.applyAppearance(); }

  setConfig(config: CameraConfig) {
    if (!config.cameras?.length && !config.prefix && !config.entity?.startsWith('camera.')) throw new Error('Set a camera entity or Tapo prefix.');
    this.input = { ...config };
    this.config = normalizeCamera(this.data, config);
    this.childrenCards = []; this.tabs = []; this.selected = 0;
    this.nodes = {};
    this.detectButtons = [];
    this.moveButtons = [];
    this.dropStream();
    this.build();
    this.update();
  }
  set hass(value: Hass) { this.data = value; this.config = normalizeCamera(value, this.input); this.update(); }
  get hass() { return this.data as Hass; }
  connectedCallback() {
    this.build();
    this.update();
    document.addEventListener('visibilitychange', this.onVisibility);
    if (typeof IntersectionObserver !== 'undefined') {
      this.io ??= new IntersectionObserver((entries) => { this.visible = entries.some((e) => e.isIntersecting); this.update(); });
      this.io.observe(this);
    } else this.visible = true;
  }
  disconnectedCallback() {
    this.visible = false;
    this.io?.disconnect();
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.dropStream();
  }
  getCardSize() { return 6; }
  getGridOptions() { return { columns: 12, rows: 5, min_columns: 6, min_rows: 4 }; }
  static getStubConfig(hass: Hass) {
    const entity = Object.keys(hass.states).find((e) => e.startsWith('camera.')) || 'camera.front_door';
    return { entity };
  }

  private onVisibility = () => this.update();
  private eid(domain: string, suffix: string) { return this.config.prefix ? `${domain}.${this.config.prefix}_${suffix}` : ''; }
  private e(domain: string, suffix: string): Entity | undefined { const id = this.eid(domain, suffix); return id ? this.data?.states[id] : undefined; }

  private applyAppearance() {
    const card = this.nodes.card;
    for (const child of this.childrenCards) child.setAttribute('appearance', this.getAttribute('appearance') || 'light');
    if (!card) return;
    const dark = this.getAttribute('appearance') === 'dark';
    card.classList.toggle('dark', dark);
    card.classList.toggle('light', !dark);
  }

  private build() {
    if (this.nodes.card) return;
    if (this.config.cameras?.length) { this.buildGroup(); return; }
    if (!this.config.entity) return;
    const style = el('style');
    style.textContent = css + glass;
    const card = el('article', 'camera light');
    this.nodes.card = card;

    const head = el('header');
    const titles = el('div', 'titles');
    this.nodes.name = el('h2');
    this.nodes.status = el('p', 'status');
    titles.append(this.nodes.name, this.nodes.status);
    this.nodes.privacy = el('button', 'privacy');
    (this.nodes.privacy as HTMLButtonElement).type = 'button';
    this.nodes.privacy.append(icon('mdi:eye-off-outline'), el('span', 'privacy-label'));
    this.nodes.privacy.addEventListener('click', () => {
      const on = this.e('switch', 'privacy')?.state === 'on';
      void this.call('privacy', 'switch', on ? 'turn_off' : 'turn_on', { entity_id: this.eid('switch', 'privacy') });
    });
    head.append(titles, this.nodes.privacy);

    const view = el('div', 'view');
    view.addEventListener('click', (ev) => { if (ev.target === view || (ev.target as HTMLElement).classList.contains('snapshot')) moreInfo(this, this.config.entity); });
    this.nodes.view = view;
    this.nodes.screen = el('div', 'screen');
    const veil = el('div', 'veil');
    veil.append(icon('mdi:eye-off-outline'), el('span', 'veil-text'));
    this.nodes.veil = veil;
    this.nodes.veilText = veil.querySelector('.veil-text') as HTMLElement;
    view.append(this.nodes.screen, veil);

    const controls = el('div', 'controls');
    const pad = el('div', 'pad');
    pad.setAttribute('role', 'group');
    pad.setAttribute('aria-label', 'Pan and tilt');
    for (const [dir, label, glyph] of MOVES) {
      const b = el('button', `move move-${dir}`);
      b.type = 'button';
      b.setAttribute('aria-label', label);
      b.title = label;
      b.dataset.dir = dir;
      b.append(icon(glyph));
      b.addEventListener('click', () => void this.call(`move-${dir}`, 'button', 'press', { entity_id: this.eid('button', `move_${dir}`) }));
      this.moveButtons.push(b);
      pad.append(b);
    }
    const hub = el('span', 'hub');
    hub.append(icon('mdi:cctv'));
    pad.append(hub);
    this.nodes.pad = pad;

    const side = el('div', 'side');
    const presetField = el('label', 'field');
    presetField.append(el('span', '', 'Go to'));
    const preset = el('select');
    preset.addEventListener('change', () => {
      const option = preset.value;
      if (!option) return;
      preset.value = '';
      void this.call('preset', 'select', 'select_option', { entity_id: this.eid('select', 'move_to_preset'), option });
    });
    presetField.append(preset);
    this.nodes.presetField = presetField;
    this.nodes.preset = preset;

    const detect = el('div', 'detect');
    detect.append(el('span', 'detect-label', 'Detect'));
    const segs = el('div', 'segmented');
    segs.setAttribute('role', 'radiogroup');
    segs.setAttribute('aria-label', 'Detect');
    for (const [value, label] of DETECT) {
      const b = el('button', 'segment', label);
      b.type = 'button';
      b.setAttribute('role', 'radio');
      b.addEventListener('click', () => void this.setDetect(value));
      this.detectButtons.push({ value, button: b });
      segs.append(b);
    }
    detect.append(segs);
    this.nodes.detect = detect;
    side.append(presetField, detect);
    controls.append(pad, side);
    this.nodes.controls = controls;

    this.nodes.error = el('p', 'error');
    this.nodes.error.setAttribute('role', 'alert');
    this.nodes.error.hidden = true;

    card.append(head, view, controls, this.nodes.error);
    this.root.replaceChildren(style, card);
    this.applyAppearance();
  }

  private buildGroup() {
    const style = el('style'); style.textContent = css + glass;
    const group = el('section', `camera-group ${this.config.layout === 'grid' ? 'camera-grid' : 'camera-tabs'}`);
    this.nodes.card = group;
    const tabs = el('div', 'camera-tablist'); tabs.setAttribute('role', 'tablist'); tabs.setAttribute('aria-label', 'Cameras');
    const panels = el('div', 'camera-panels');
    this.config.cameras!.forEach((config, index) => {
      const child = document.createElement(this.localName) as FlatwhiteCameraCard;
      child.streamEnabled = this.config.layout === 'grid' || index === this.selected;
      child.setConfig(config); child.id = `camera-panel-${index}`;
      this.childrenCards.push(child);
      if (this.config.layout !== 'grid') {
        child.setAttribute('role', 'tabpanel'); child.setAttribute('aria-labelledby', `camera-tab-${index}`);
        const tab = el('button', 'camera-tab', config.name || `Camera ${index + 1}`); tab.type = 'button'; tab.id = `camera-tab-${index}`;
        tab.setAttribute('role', 'tab'); tab.setAttribute('aria-controls', child.id);
        tab.addEventListener('click', () => this.selectCamera(index));
        tab.addEventListener('keydown', e => {
          const next = e.key === 'ArrowRight' ? (index + 1) % this.childrenCards.length : e.key === 'ArrowLeft' ? (index - 1 + this.childrenCards.length) % this.childrenCards.length : e.key === 'Home' ? 0 : e.key === 'End' ? this.childrenCards.length - 1 : undefined;
          if (next !== undefined) { e.preventDefault(); this.selectCamera(next); this.tabs[next].focus(); }
        });
        this.tabs.push(tab); tabs.append(tab);
      }
      panels.append(child);
    });
    if (this.config.layout !== 'grid') group.append(tabs);
    group.append(panels); this.root.replaceChildren(style, group);
    let start: { x: number; y: number } | undefined;
    panels.addEventListener('touchstart', e => {
      start = undefined;
      if (this.config.layout === 'grid' || e.touches.length !== 1 || e.composedPath().some(n => n instanceof HTMLElement && n.matches('button,input,select,a'))) return;
      start = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    }, { passive: true });
    panels.addEventListener('touchcancel', () => { start = undefined; }, { passive: true });
    panels.addEventListener('touchmove', e => { if (e.touches.length !== 1) start = undefined; }, { passive: true });
    panels.addEventListener('touchend', e => {
      const before = start; start = undefined; if (!before || e.touches.length || !e.changedTouches.length) return;
      const dx = e.changedTouches[0].clientX - before.x, dy = e.changedTouches[0].clientY - before.y;
      if (Math.abs(dx) >= 50 && Math.abs(dx) > Math.abs(dy) * 1.5) this.selectCamera((this.selected + (dx < 0 ? 1 : -1) + this.childrenCards.length) % this.childrenCards.length);
    }, { passive: true });
    this.selectCamera(0); this.applyAppearance();
  }
  private selectCamera(index: number) {
    this.selected = index;
    // Stop the previous tab before starting its replacement, in either direction.
    if (this.config.layout !== 'grid') this.childrenCards.forEach((child, i) => {
      if (i !== index) child.streamEnabled = false;
    });
    this.childrenCards.forEach((child, i) => {
      const active = this.config.layout === 'grid' || i === index;
      child.streamEnabled = this.enabled && active; child.hidden = !active;
      if (this.tabs[i]) { this.tabs[i].setAttribute('aria-selected', String(active)); this.tabs[i].tabIndex = active ? 0 : -1; }
    });
    this.dispatchEvent(new CustomEvent('flatwhite-camera-selected', { detail: { entity: this.childrenCards[index]?.activeConfig.entity }, bubbles: true, composed: true }));
  }

  private async setDetect(value: Detect) {
    const person = this.e('select', 'person_detection');
    const pet = this.e('select', 'pet_detection');
    const motion = this.e('select', 'motion_detection');
    const before = sensitivities();
    const want = (entity: Entity | undefined, on: boolean) => entity ? [{ entity_id: entity.entity_id, option: on ? onOption(entity, before[entity.entity_id]) : 'off', state: entity.state }] : [];
    // People / pets / both choose the AI detections and keep motion on; off turns every detection off, motion included.
    const changes = [...want(person, value === 'people' || value === 'both'), ...want(pet, value === 'pets' || value === 'both'), ...want(motion, value !== 'off')]
      .filter((c) => c.option !== c.state);
    if (!changes.length) return;
    for (const c of changes) if (c.option === 'off' && c.state && c.state !== 'off' && c.state !== 'unknown' && c.state !== 'unavailable') rememberSensitivity(c.entity_id, c.state);
    await this.call('detect', '', '', {}, () => Promise.all(changes.map((c) => this.data!.callService('select', 'select_option', { entity_id: c.entity_id, option: c.option }))));
  }

  private async call(id: string, domain: string, service: string, data: Record<string, unknown>, run?: () => Promise<unknown>) {
    if (this.busy || !this.data) return;
    this.busy = id;
    this.setError('');
    this.update();
    try {
      await (run ? run() : this.data.callService(domain, service, data));
    } catch (err) {
      const message = `The camera didn't respond: ${(err as Error)?.message || 'try again'}`;
      this.setError(message);
      emitError(this, message);
    } finally {
      this.busy = '';
      this.update();
    }
  }

  private setError(message: string) {
    if (!this.nodes.error) return;
    setText(this.nodes.error, message);
    this.nodes.error.hidden = !message;
  }

  /** The live view: HA's own stream element when there is one (WebRTC / HLS), else a refreshed snapshot. */
  private showStream(cam: Entity) {
    const Stream = customElements.get('ha-camera-stream');
    if (Stream) {
      this.dropSnapshot();
      if (!this.stream) {
        this.stream = document.createElement('ha-camera-stream') as HTMLElement & Record<string, any>;
        this.stream.className = 'stream';
        this.stream.muted = true;
        this.stream.controls = false;
        this.stream.allowExoPlayer = false;
        this.nodes.screen.replaceChildren(this.stream);
      }
      if (this.stream.hass !== this.data) this.stream.hass = this.data;
      if (this.stream.stateObj !== cam) this.stream.stateObj = cam;
      return;
    }
    if (!this.snapshot) {
      this.snapshot = el('img', 'snapshot');
      this.snapshot.alt = this.config.name || 'Camera';
      this.nodes.screen.replaceChildren(this.snapshot);
      this.snapTimer = setInterval(() => this.refreshSnapshot(true), SNAPSHOT_MS);
    }
    this.refreshSnapshot(false);
  }
  private refreshSnapshot(force: boolean) {
    const cam = this.data?.states[this.config.entity];
    if (!this.snapshot || !cam) return;
    const token = cam.attributes.access_token;
    const base = `/api/camera_proxy/${cam.entity_id}?token=${encodeURIComponent(token ?? '')}`;
    if (!force && this.snapshot.dataset.base === base) return;
    this.snapshot.dataset.base = base;
    this.snapshot.src = `${base}&t=${Date.now()}`;
  }
  private dropSnapshot() {
    if (this.snapTimer) clearInterval(this.snapTimer);
    this.snapTimer = undefined;
    this.snapshot?.remove();
    this.snapshot = undefined;
  }
  private dropStream() {
    this.dropSnapshot();
    this.stream?.remove();
    this.stream = undefined;
  }

  private update() {
    if (!this.nodes.card || !this.data) return;
    if (this.childrenCards.length) {
      this.childrenCards.forEach((child, i) => { child.streamEnabled = this.enabled && (this.config.layout === 'grid' || i === this.selected); child.hass = this.data!; if (this.tabs[i]) setText(this.tabs[i], child.activeConfig.name || this.data!.states[child.activeConfig.entity]?.attributes.friendly_name || `Camera ${i + 1}`); });
      return;
    }
    this.dataset.cameraEntity = this.config.entity;
    const n = this.nodes;
    const cam = this.data.states[this.config.entity];
    const online = connected(this.data) && !!cam && cam.state !== 'unavailable';
    const privacyEntity = this.e('switch', 'privacy');
    const privacy = privacyEntity?.state === 'on';
    const events = cameraEvents(this.data, this.config);

    setText(n.name, this.config.name || String(cam?.attributes.friendly_name || 'Camera'));
    setText(n.status, !cam ? 'Camera not found' : !online ? 'Offline' : privacy ? 'Privacy mode on' : events ? `${events} detected` : 'Live');
    n.card.classList.toggle('alert', !!events && !privacy);

    // The privacy switch, only for cameras that have one. It names its state; a tap does the opposite.
    n.privacy.hidden = !privacyEntity;
    n.privacy.classList.toggle('on', privacy);
    setText(n.privacy.querySelector('.privacy-label')!, privacy ? 'Private' : 'Privacy');
    n.privacy.setAttribute('aria-pressed', String(privacy));
    n.privacy.setAttribute('aria-label', privacy ? 'Privacy mode is on. Turn it off' : 'Turn privacy mode on');
    // An offline camera can't change its privacy mode.
    (n.privacy as HTMLButtonElement).disabled = !connected(this.data) || !cam || cam.state === 'unavailable' || (!!this.busy && this.busy !== 'privacy');

    // Only stream while someone can see it.
    const play = online && !privacy && this.enabled && this.isConnected && this.visible && document.visibilityState !== 'hidden';
    if (play && cam) this.showStream(cam);
    else this.dropStream();
    n.veil.hidden = play || (online && !privacy && !this.visible);
    setText(n.veilText, !cam ? 'Camera not found' : !online ? 'The camera is offline' : privacy ? 'Privacy mode is on' : '');
    const veilGlyph = privacy ? 'mdi:eye-off-outline' : 'mdi:cctv-off';
    setChildren(n.veil, veilGlyph, () => [icon(veilGlyph), n.veilText]);

    // Pan / tilt: only the directions the camera has; none while private (the camera ignores them).
    let moves = 0;
    for (const b of this.moveButtons) {
      const has = !!this.e('button', `move_${b.dataset.dir}`);
      b.hidden = !has;
      if (has) moves++;
      b.disabled = !online || privacy || (!!this.busy && this.busy !== `move-${b.dataset.dir}`);
      b.classList.toggle('busy', this.busy === `move-${b.dataset.dir}`);
    }
    n.pad.hidden = !moves;

    const preset = this.e('select', 'move_to_preset');
    const presets: string[] = Array.isArray(preset?.attributes.options) ? preset!.attributes.options : [];
    n.presetField.hidden = !presets.length;
    setChildren(n.preset, presets.join('\u0000'), () => {
      const blank = el('option', '', 'Saved position…');
      blank.value = '';
      return [blank, ...presets.map((p) => { const o = el('option', '', p); o.value = p; return o; })];
    });
    (n.preset as HTMLSelectElement).disabled = !online || privacy || !!this.busy;

    const person = this.e('select', 'person_detection');
    const pet = this.e('select', 'pet_detection');
    n.detect.hidden = !person || !pet;
    const current = detectState(person?.state, pet?.state);
    for (const { value, button: b } of this.detectButtons) {
      b.classList.toggle('selected', value === current);
      b.setAttribute('aria-checked', String(value === current));
      b.disabled = !online || (!!this.busy && this.busy !== 'detect');
    }
    n.controls.hidden = n.pad.hidden && n.presetField.hidden && n.detect.hidden;
  }
}
