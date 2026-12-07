// Customise mode: the edit session, saving it to the dashboard, and the edit chrome drawn over the home page.
import { APPLIANCE_KEYS, applyEdits, CARD_KEYS, type ApplianceKey, type CardKey, customiseYaml, findCards, type CardPath, type Edit, replaceAt, type Room } from './customise';
import { dragReorder, moveItem } from './drag';
import { button, el, icon, type Hass } from './types';

export type SaveResult =
  | { ok: true }
  | { ok: false; reason: 'yaml-mode' | 'not-found' | 'several' | 'error'; message?: string; yaml?: string };
export type SaveFallback = Extract<SaveResult, { ok: false }>;

/** The edits made since entering Customise, plus what the bar and sheet are showing. */
export class CustomiseSession {
  edits: Edit[] = [];
  saving = false;
  /** Shown in the bar: "Couldn't save: …". */
  error?: string;
  /** Shown as a sheet: why Done can't save here, with the YAML to copy. */
  fallback?: SaveFallback;
  /** The room sheet, while open: the values being edited (kept here so a rebuild of the page keeps it open). */
  roomSheet?: RoomDraft;
  /** The bar is asking "Discard changes?" after Cancel was pressed with edits made. */
  confirmingDiscard = false;
  add(e: Edit) { this.edits.push(e); this.error = undefined; this.confirmingDiscard = false; }
  /** The card config with this session's edits applied, for re-rendering live while editing. */
  preview(base: Record<string, any>): Record<string, any> { return applyEdits(base, this.edits); }
}

/** The dashboard's url_path for a page path: its first segment, or null for the default dashboard (`lovelace`). */
export function dashboardPath(pathname: string): string | null {
  const first = pathname.split('/').filter(Boolean)[0] ?? 'lovelace';
  return first === 'lovelace' ? null : decodeURIComponent(first);
}

/**
 * An open session's edits, kept in sessionStorage so they survive Home Assistant rebuilding the card (it does
 * when the dashboard is saved from anywhere). One key per dashboard: Done can only save where there's one card.
 * Storage can be missing, blocked or full, so every access is guarded and a failure just means nothing is kept.
 */
export const editsKey = (pathname: string) => `flatwhite-customise:${dashboardPath(pathname) ?? 'lovelace'}`;
const EDIT_KINDS = new Set<Edit['kind']>(['roomOrder', 'overviewOrder', 'roomName', 'roomIcon', 'hide', 'place', 'lightsGrouping']);
export function storeEdits(storage: Storage | undefined, key: string, edits: Edit[]) {
  try {
    if (edits.length) storage?.setItem(key, JSON.stringify(edits)); else storage?.removeItem(key);
  } catch { /* not kept */ }
}
export function storedEdits(storage: Storage | undefined, key: string): Edit[] {
  try {
    const v: unknown = JSON.parse(storage?.getItem(key) ?? '[]');
    return Array.isArray(v) && v.every(e => !!e && typeof e === 'object' && EDIT_KINDS.has((e as Edit).kind)) ? v : [];
  } catch { return []; }
}
export function clearStoredEdits(storage: Storage | undefined, key: string) {
  try { storage?.removeItem(key); } catch { /* nothing to clear */ }
}
/** This tab's sessionStorage, or undefined where reaching it throws (blocked site data). */
export function sessionStore(): Storage | undefined {
  try { return sessionStorage; } catch { return undefined; }
}

const at = (node: any, path: CardPath) => path.reduce((n, k) => n?.[k], node);
const messageOf = (e: unknown) => (e as { message?: unknown })?.message ? String((e as { message: unknown }).message) : String(e);
// Home Assistant answers a save to a YAML dashboard with an error; the wording isn't an API, so match loosely.
const YAML_REFUSAL = /yaml|not supported/i;

/**
 * Reads the current dashboard fresh, finds its one Flatwhite home card, applies `edits` to it and saves.
 * Doesn't save when the dashboard is kept in YAML or holds no or several Flatwhite cards: returns the YAML
 * to paste instead (from the dashboard's card when there is exactly one, else from `card`, the card's own config).
 */
export async function saveCustomise(hass: Hass, edits: Edit[], { card = {}, pathname = location.pathname }: { card?: Record<string, any>; pathname?: string } = {}): Promise<SaveResult> {
  if (!hass.callWS) return { ok: false, reason: 'error', message: 'Not connected to Home Assistant' };
  const url_path = dashboardPath(pathname);
  try {
    let yamlMode = false;
    if (url_path !== null) {
      const dashboards: { url_path?: string; mode?: string }[] = await hass.callWS({ type: 'lovelace/dashboards/list' }) ?? [];
      yamlMode = dashboards.find(d => d.url_path === url_path)?.mode === 'yaml';
    }
    const fresh = await hass.callWS({ type: 'lovelace/config', url_path });
    const paths = findCards(fresh);
    const found = paths.length === 1 ? at(fresh, paths[0]) : undefined;
    const next = applyEdits(found ?? card, edits);
    const yaml = customiseYaml(next, edits);
    if (yamlMode) return { ok: false, reason: 'yaml-mode', yaml };
    if (!paths.length) return { ok: false, reason: 'not-found', yaml };
    if (paths.length > 1) return { ok: false, reason: 'several', yaml };
    try {
      await hass.callWS({ type: 'lovelace/config/save', url_path, config: replaceAt(fresh, paths[0], next) });
    } catch (e) {
      const message = messageOf(e);
      return YAML_REFUSAL.test(message) ? { ok: false, reason: 'yaml-mode', yaml } : { ok: false, reason: 'error', message };
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: 'error', message: messageOf(e) };
  }
}

/** Marks edit chrome: taps inside it work while customising; taps anywhere else are swallowed. */
export const CHROME_ATTR = 'data-edit-chrome';

export interface CustomiseView {
  session: CustomiseSession; cancel(): void; done(): void; dismissFallback(): void;
  /** Every room in bar order, hidden ones included, with this session's names and icons applied. */
  rooms: Room[];
  /** The rooms as Home Assistant's areas (or the YAML) define them, before any renaming: what clearing a field restores. */
  areaRooms: Room[];
  hiddenRooms: string[];
  /** Every overview card key in overview order (cards not on the page included). */
  overviewOrder: CardKey[];
  overviewHidden: CardKey[];
  /** Lights and speakers left out. */
  hiddenEntities: string[];
  /** Whether the overview Lights card is grouped by room. */
  lightsGrouping?: 'room';
  /** Which room page shows an appliance: what's chosen now and where Flatwhite found it, as `placementState` gives. */
  placement(card: ApplianceKey): { value: string; found: string };
  hass?: Hass;
  /** Adds the edits to the session and rebuilds the page, then focuses the first match of `focus` (a selector). */
  edit(edits: Edit[], focus?: string): void;
}

/**
 * Turns a freshly built home page into its Customise version. The home card calls this at the end of
 * every build while customising (the page is rebuilt on each change, so nothing here needs updating in place).
 */
export function customiseChrome(page: HTMLElement, main: HTMLElement, view: CustomiseView) {
  page.dataset.customising = '';
  page.querySelector('.rail')?.setAttribute(CHROME_ATTR, '');
  freezeDevices(page);
  blockDeviceTaps(page);
  main.prepend(customiseBar(view));
  editRoomBar(page, view);
  editCards(main, view);
  if (view.session.roomSheet) page.append(roomSheet(page, view, view.session.roomSheet, false));
  if (view.session.fallback) page.append(fallbackSheet(view.session.fallback, view.dismissFallback));
}

/**
 * Every element that can act on a device, made `inert`: no mouse, touch, keyboard or focus reaches it,
 * including controls inside sub-card shadow roots (which capturing listeners can't see, e.g. non-composed
 * `change`). Applied per element, not to `main`, so chrome added beside them stays usable: Task 5's room
 * controls go in the dock (the dock itself isn't inert, only its room buttons); Task 6's card controls must be
 * siblings of a card, not inside it (an inert card makes all its descendants inert).
 */
export const DEVICE_CONTENT = 'main > .page-header, main > .activities, main > .service-error, .bento > *, .dock > .nav-item';
function freezeDevices(page: HTMLElement) {
  for (const node of page.querySelectorAll<HTMLElement>(DEVICE_CONTENT)) node.inert = true;
}

/** Backstop for whatever isn't inert (backdrop, gaps in the dock): swallows taps outside edit chrome. */
function blockDeviceTaps(page: HTMLElement) {
  const stop = (e: Event) => {
    if (e.composedPath().some(n => n instanceof Element && n.hasAttribute(CHROME_ATTR))) return;
    e.preventDefault();
    e.stopPropagation();
  };
  for (const type of ['click', 'pointerdown', 'input', 'change']) page.addEventListener(type, stop, true);
}

/**
 * An order edit for `order`, or one that clears the saved order when `order` is the natural one (the rooms as
 * discovered or written in `rooms:`, or the overview's default), so putting things back leaves no `customise` behind.
 */
export function orderEdit<K extends 'roomOrder' | 'overviewOrder'>(kind: K, order: Extract<Edit, { kind: K }>['order'], natural: readonly string[]): Extract<Edit, { kind: K }> {
  const same = order.length === natural.length && order.every((id, i) => id === natural[i]);
  return { kind, order: same ? [] : order } as Extract<Edit, { kind: K }>;
}

/**
 * The full overview order after the cards on the page were reordered: `shown` (the cards on the page, in their
 * new order) fill the slots those cards held in `order`; cards not on the page keep their places.
 */
export function overviewMoveOrder(order: CardKey[], shown: CardKey[]): CardKey[] {
  const on = new Set(shown);
  let next = 0;
  return order.map(k => on.has(k) ? shown[next++] : k);
}

/**
 * What the Show in room menu shows for an appliance: its `placement` entry if set, else where Flatwhite found it.
 * A room with no page (not among `rooms`, or empty) shows as Overview only (`none`), which is what it amounts to.
 */
export function placementState(placed: string | undefined, found: string, rooms: string[]): { value: string; found: string } {
  const page = (id: string) => id !== 'none' && rooms.includes(id) ? id : 'none';
  return { value: page(placed ?? found), found: page(found) };
}

/** The edit for choosing `room` (an id or `none`) in the menu: back to where Flatwhite found it clears the entry. */
export function placementEdit(card: ApplianceKey, room: string, found: string): Edit {
  return room === found ? { kind: 'place', card } : { kind: 'place', card, room };
}

const CARD_NAMES: Record<CardKey, string> = {
  weather: 'Weather', rooms: 'Rooms', media: 'Listening', coffee: 'Coffee', tv: 'TV', lights: 'Lights', climate: 'Climate', dishwasher: 'Dishwasher',
  tesla: 'Car', vacuum: 'Robot vacuum', printer: '3D printer', network: 'Network', energy: 'Energy', camera: 'Camera',
};

/**
 * Edit chrome over the page's cards, drawn in a layer laid over `main` (the cards themselves are inert):
 * on the overview each card gets an outline to drag, Move earlier / later, an eye to hide it from the overview
 * and, for appliances, Show in room. Every light tile and speaker gets an eye to leave it out.
 * Hidden cards and left-out lights and speakers are still on the page (faded), so they can be brought back.
 */
function editCards(main: HTMLElement, view: CustomiseView) {
  const bento = main.querySelector<HTMLElement>('.bento');
  if (!bento) return;
  const layer = el('div', 'edit-layer');
  layer.setAttribute(CHROME_ATTR, '');
  const covers: [HTMLElement, HTMLElement][] = [];

  const cards = [...bento.querySelectorAll<HTMLElement>(':scope > [data-card]')].sort((a, b) => Number(a.style.order) - Number(b.style.order));
  const shown = cards.map(c => c.dataset.card as CardKey);
  const hidden = new Set(view.overviewHidden);
  const reorder = (keys: CardKey[], focus?: string) => view.edit([orderEdit('overviewOrder', overviewMoveOrder(view.overviewOrder, keys), CARD_KEYS)], focus);
  const boxes = cards.map((card, at) => {
    const key = shown[at], name = CARD_NAMES[key], isHidden = hidden.has(key);
    const sel = `.card-edit[data-id="${key}"]`;
    const box = el('div', 'card-edit');
    box.dataset.id = key;
    box.classList.toggle('hidden-card', isHidden);
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', isHidden ? `${name} (hidden from the overview)` : name);
    box.title = 'Drag to reorder';
    const bar = el('div', 'card-edit-bar');
    const grip = el('span', 'card-grip');
    grip.setAttribute('aria-hidden', 'true');
    grip.append(icon('mdi:drag'));
    const move = (to: number, cls: 'earlier' | 'later', glyph: string) => {
      const again = cls === 'earlier' ? to > 0 : to < shown.length - 1;
      const b = button(`Move ${name} ${cls}`, glyph, () => reorder(moveItem(shown, at, to), `${sel} .card-move.${again ? cls : cls === 'earlier' ? 'later' : 'earlier'}`), `card-tool card-move ${cls}`);
      b.disabled = to < 0 || to >= shown.length;
      return b;
    };
    const eye = button(`${isHidden ? 'Show' : 'Hide'} ${name} on the overview`, isHidden ? 'mdi:eye-off-outline' : 'mdi:eye-outline',
      () => view.edit([{ kind: 'hide', list: 'overview', id: key, hidden: !isHidden }], `${sel} .card-eye`), 'card-tool card-eye');
    const tools = el('div', 'card-tools');
    tools.dataset.noDrag = '';
    tools.append(move(at - 1, 'earlier', 'mdi:chevron-left'), move(at + 1, 'later', 'mdi:chevron-right'), eye);
    bar.append(grip, el('span', 'card-edit-name', name), tools);
    box.append(bar);
    if (key === 'lights') box.append(lightsGroupingToggle(view, `${sel} .lights-grouping`));
    if ((APPLIANCE_KEYS as CardKey[]).includes(key)) box.append(roomMenu(key as ApplianceKey, name, view, `${sel} select`));
    covers.push([card, box]);
    return box;
  });
  layer.append(...boxes);
  if (boxes.length > 1) dragReorder(layer, boxes, ids => reorder(ids as CardKey[]));

  const left = new Set(view.hiddenEntities);
  for (const item of bento.querySelectorAll<HTMLElement>('.light-tile[data-entity], .speaker[data-entity]')) {
    const entity = item.dataset.entity!, name = item.dataset.name || entity, out = left.has(entity);
    const cover = el('div', item.classList.contains('light-tile') ? 'entity-edit on-tile' : 'entity-edit');
    const eye = button(`${out ? 'Show' : 'Hide'} ${name}`, out ? 'mdi:eye-off-outline' : 'mdi:eye-outline',
      () => view.edit([{ kind: 'hide', list: 'entities', id: entity, hidden: !out }], `.entity-eye[data-id="${CSS.escape(entity)}"]`), 'card-tool entity-eye');
    eye.dataset.id = entity;
    eye.classList.toggle('left-out', out);
    cover.append(eye);
    layer.append(cover);
    covers.push([item, cover]);
  }
  if (!covers.length) return;
  main.append(layer);
  follow(layer, main, covers);
}

/** A native checkbox keeps this available to touch, keyboard and assistive technology. */
function lightsGroupingToggle(view: CustomiseView, focus: string) {
  const field = el('label', 'card-room card-grouping');
  field.dataset.noDrag = '';
  const input = el('input', 'lights-grouping');
  input.type = 'checkbox';
  input.checked = view.lightsGrouping === 'room';
  input.addEventListener('change', () => view.edit([{ kind: 'lightsGrouping', ...(input.checked ? { grouping: 'room' as const } : {}) }], focus));
  field.append(input, el('span', '', 'Group lights by room'));
  return field;
}

/** Show in room: every room in bar order (hidden ones marked), then Overview only. */
function roomMenu(card: ApplianceKey, name: string, view: CustomiseView, focus: string) {
  const { value, found } = view.placement(card);
  const hidden = new Set(view.hiddenRooms);
  const field = el('label', 'card-room');
  field.dataset.noDrag = '';
  const select = el('select');
  select.setAttribute('aria-label', `Show ${name} in room`);
  for (const r of view.rooms) select.append(new Option(hidden.has(r.id) ? `${r.name} (hidden)` : r.name, r.id));
  select.append(new Option('Overview only', 'none'));
  select.value = value;
  select.addEventListener('change', () => view.edit([placementEdit(card, select.value, found)], focus));
  field.append(el('span', '', 'Show in room'), select);
  return field;
}

/**
 * Keeps each cover laid exactly over its target; stops once the layer is gone. Targets move when anything in
 * `main` changes size (the bar's status, the header, "Happening now" re-rendering as states change, the bento
 * itself, the window), so every child of `main` is watched, the layer included (it spans `main`), plus each target.
 */
function follow(layer: HTMLElement, main: HTMLElement, covers: [HTMLElement, HTMLElement][]) {
  const place = () => {
    if (!layer.isConnected) { observer.disconnect(); return; }
    const o = layer.getBoundingClientRect();
    for (const [target, cover] of covers) {
      const r = target.getBoundingClientRect();
      cover.style.display = r.width && r.height ? '' : 'none';
      Object.assign(cover.style, { left: `${r.left - o.left}px`, top: `${r.top - o.top}px`, width: `${r.width}px`, height: `${r.height}px` });
    }
  };
  const observer = new ResizeObserver(place);
  for (const child of main.children) observer.observe(child);
  for (const [target] of covers) observer.observe(target);
}

/** What the room sheet is editing: the room's name, icon and whether it's hidden. */
export type RoomDraft = { id: string; name: string; icon: string; hidden: boolean };

/**
 * The edits for a room sheet's Done: only what changed. A name or icon that is cleared, or set back to the
 * area's own, removes the override so the area's name or icon shows (and follows it if it's renamed later).
 */
export function roomSheetEdits(current: RoomDraft, area: Room | undefined, draft: RoomDraft): Edit[] {
  const edits: Edit[] = [];
  const name = draft.name.trim(), glyph = draft.icon.trim();
  if (name !== current.name) edits.push(!name || name === area?.name ? { kind: 'roomName', id: current.id } : { kind: 'roomName', id: current.id, name });
  if (glyph !== current.icon) edits.push(!glyph || glyph === area?.icon ? { kind: 'roomIcon', id: current.id } : { kind: 'roomIcon', id: current.id, icon: glyph });
  if (draft.hidden !== current.hidden) edits.push({ kind: 'hide', list: 'rooms', id: current.id, hidden: draft.hidden });
  return edits;
}

const roomSelector = (id: string) => `.room-edit[data-id="${CSS.escape(id)}"]`;

/**
 * The room bar while customising: Overview (fixed first) then every room, hidden ones faded. Each room pill
 * is its icon, name and an eye: a tap opens its sheet (which also has Move earlier / later, for the keyboard),
 * a drag reorders (a press-and-hold on touch, so a swipe still scrolls the bar).
 * Replaces the dock's room buttons, which are inert while customising.
 */
function editRoomBar(page: HTMLElement, view: CustomiseView) {
  const dock = page.querySelector<HTMLElement>('.dock');
  if (!dock) return;
  dock.setAttribute(CHROME_ATTR, '');
  dock.classList.add('editing');
  const hidden = new Set(view.hiddenRooms);
  const overview = el('span', 'room-edit fixed', 'Overview');
  overview.title = 'Overview always comes first';
  dock.append(overview);
  const pills = view.rooms.map(room => {
    const isHidden = hidden.has(room.id);
    const pill = el('div', 'room-edit');
    pill.dataset.id = room.id;
    pill.classList.toggle('hidden-room', isHidden);
    pill.setAttribute('role', 'group');
    pill.setAttribute('aria-label', room.name);
    const open = el('button', 'room-edit-open');
    open.type = 'button';
    open.setAttribute('aria-label', `Edit ${room.name}${isHidden ? ' (hidden)' : ''}`);
    open.title = 'Edit, or hold and drag to reorder';
    if (room.icon) open.append(icon(room.icon));
    open.append(el('span', '', room.name));
    open.addEventListener('click', () => {
      const draft = { id: room.id, name: room.name, icon: room.icon, hidden: isHidden };
      view.session.roomSheet = draft;
      page.append(roomSheet(page, view, draft, true));
    });
    const eye = button(`${isHidden ? 'Show' : 'Hide'} ${room.name}`, isHidden ? 'mdi:eye-off-outline' : 'mdi:eye-outline',
      () => view.edit([{ kind: 'hide', list: 'rooms', id: room.id, hidden: !isHidden }], `${roomSelector(room.id)} .room-eye`), 'room-eye');
    eye.dataset.noDrag = '';
    pill.append(open, eye);
    return pill;
  });
  dock.append(...pills);
  dragReorder(dock, pills, order => view.edit([orderEdit('roomOrder', order, view.areaRooms.map(r => r.id))]));
}

/**
 * A room's sheet: name, icon, shown or hidden, and Move earlier / later. Done turns the name, icon and
 * shown/hidden changes into edits; Cancel drops them. A move applies straight away (the bar behind reorders
 * and the sheet stays open), so it's the keyboard's way to reorder. `focusName` when the sheet first opens.
 */
function roomSheet(page: HTMLElement, view: CustomiseView, draft: RoomDraft, focusName: boolean) {
  const room = view.rooms.find(r => r.id === draft.id);
  const area = view.areaRooms.find(r => r.id === draft.id);
  const current: RoomDraft = { id: draft.id, name: room?.name ?? draft.name, icon: room?.icon ?? '', hidden: view.hiddenRooms.includes(draft.id) };
  const scrim = el('div', 'customise-scrim');
  scrim.setAttribute(CHROME_ATTR, '');
  const sheet = el('form', 'customise-sheet room-sheet');
  sheet.setAttribute('role', 'dialog');
  sheet.setAttribute('aria-modal', 'true');
  sheet.setAttribute('aria-labelledby', 'room-sheet-title');
  sheet.noValidate = true;
  const heading = el('h2', '', current.name);
  heading.id = 'room-sheet-title';

  const nameField = el('label', 'customise-field');
  const name = el('input');
  name.type = 'text';
  name.value = draft.name;
  name.placeholder = area?.name ?? '';
  name.autocomplete = 'off';
  name.addEventListener('input', () => { draft.name = name.value; });
  nameField.append(el('span', '', 'Name'), name);
  if (area?.name) nameField.append(el('small', '', `Leave empty to use “${area.name}”.`));

  const iconField = el('label', 'customise-field');
  let iconInput: HTMLInputElement | undefined;
  if (customElements.get('ha-icon-picker')) {
    const picker = document.createElement('ha-icon-picker') as HTMLElement & { hass?: Hass; value?: string; label?: string; placeholder?: string };
    picker.hass = view.hass;
    picker.value = draft.icon;
    picker.placeholder = area?.icon ?? '';
    picker.addEventListener('value-changed', e => { draft.icon = String((e as CustomEvent).detail?.value ?? ''); });
    iconField.append(el('span', '', 'Icon'), picker);
  } else {
    iconInput = el('input');
    iconInput.type = 'text';
    iconInput.value = draft.icon;
    iconInput.placeholder = area?.icon || 'mdi:sofa';
    iconInput.pattern = '[a-z0-9\\-]+:[a-z0-9\\-]+';
    iconInput.autocomplete = 'off';
    iconInput.spellcheck = false;
    iconInput.addEventListener('input', () => { draft.icon = iconInput!.value; iconInput!.setCustomValidity(''); });
    iconField.append(el('span', '', 'Icon'), iconInput, el('small', '', 'A Material Design icon, like mdi:sofa. Leave empty for the area’s icon.'));
  }

  const showField = el('label', 'customise-check');
  const show = el('input');
  show.type = 'checkbox';
  show.checked = !draft.hidden;
  show.addEventListener('change', () => { draft.hidden = !show.checked; });
  showField.append(show, el('span', '', 'Show in the room bar'));

  const ids = view.rooms.map(r => r.id);
  const at = ids.indexOf(draft.id);
  const position = el('div', 'customise-field room-position');
  position.setAttribute('role', 'group');
  position.setAttribute('aria-label', 'Position in the room bar');
  const move = (to: number, cls: 'earlier' | 'later') => {
    // Keep focus on the same button for the next press, or on the other one once the room reaches the end.
    const again = cls === 'earlier' ? to > 0 : to < ids.length - 1;
    const b = textButton(`Move ${cls}`, `customise-action room-move ${cls}`,
      () => view.edit([orderEdit('roomOrder', moveItem(ids, at, to), view.areaRooms.map(r => r.id))], `.room-sheet .room-move.${again ? cls : cls === 'earlier' ? 'later' : 'earlier'}`));
    b.disabled = at < 0 || to < 0 || to >= ids.length;
    return b;
  };
  const moves = el('div', 'room-position-actions');
  moves.append(move(at - 1, 'earlier'), move(at + 1, 'later'));
  position.append(el('span', '', `Position: ${at + 1} of ${ids.length}`), moves);

  const focusPill = () => page.querySelector<HTMLElement>(`${roomSelector(draft.id)} .room-edit-open`)?.focus();
  const close = () => { view.session.roomSheet = undefined; scrim.remove(); focusPill(); };
  const done = () => {
    if (iconInput && !iconInput.checkValidity()) { iconInput.setCustomValidity('Use an icon name like mdi:sofa'); iconInput.reportValidity(); return; }
    const edits = roomSheetEdits(current, area, draft);
    view.session.roomSheet = undefined;
    if (!edits.length) { close(); return; }
    view.edit(edits, `${roomSelector(draft.id)} .room-edit-open`);
  };
  const doneButton = textButton('Done', 'customise-action primary', () => {});
  doneButton.type = 'submit';
  const actions = el('div', 'customise-sheet-actions');
  actions.append(textButton('Cancel', 'customise-action', close), doneButton);
  sheet.append(heading, nameField, iconField, showField, position, actions);
  sheet.addEventListener('submit', e => { e.preventDefault(); done(); });
  scrim.append(sheet);
  scrim.addEventListener('click', e => { if (e.target === scrim) close(); });
  // Escape that closes the icon picker's dropdown (or that something else already handled) leaves the sheet open.
  scrim.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || e.defaultPrevented || e.composedPath().some(n => n instanceof Element && n.localName === 'ha-icon-picker')) return;
    e.stopPropagation();
    close();
  });
  if (focusName) requestAnimationFrame(() => name.focus());
  return scrim;
}

function textButton(label: string, cls: string, action: () => void) {
  const b = el('button', cls, label);
  b.type = 'button';
  b.addEventListener('click', action);
  return b;
}

/**
 * The bar: Customising, status, Cancel and Done. Cancel with edits made asks first, in the bar itself
 * ("Discard changes?" with Keep editing / Discard), so one stray tap can't lose the session.
 */
function customiseBar(view: CustomiseView): HTMLElement {
  const { session, cancel, done } = view;
  const bar = el('div', 'customise-bar');
  bar.setAttribute(CHROME_ATTR, '');
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', 'Customise');
  const redraw = (focus: string) => {
    const next = customiseBar(view);
    bar.replaceWith(next);
    next.querySelector<HTMLElement>(focus)?.focus();
  };
  if (session.confirmingDiscard) {
    const status = el('span', 'customise-status confirm', 'Discard changes?');
    status.setAttribute('role', 'status');
    const keep = textButton('Keep editing', 'customise-action keep', () => { session.confirmingDiscard = false; redraw('.customise-action.cancel'); });
    const discard = textButton('Discard', 'customise-action danger', () => { session.confirmingDiscard = false; cancel(); });
    bar.append(el('span', 'customise-title', 'Customising'), status, keep, discard);
    return bar;
  }
  const status = el('span', 'customise-status', session.error ? `Couldn't save: ${session.error}` : '');
  status.setAttribute('role', 'status');
  status.classList.toggle('error', !!session.error);
  const cancelButton = textButton('Cancel', 'customise-action cancel', () => {
    if (!session.edits.length) { cancel(); return; }
    session.confirmingDiscard = true;
    redraw('.customise-action.keep');
  });
  const doneButton = textButton(session.saving ? 'Saving…' : 'Done', 'customise-action primary', done);
  cancelButton.disabled = doneButton.disabled = session.saving;
  bar.append(el('span', 'customise-title', 'Customising'), status, cancelButton, doneButton);
  return bar;
}

const FALLBACK_TEXT: Record<Exclude<SaveFallback['reason'], 'error'>, [string, string]> = {
  'yaml-mode': ['This dashboard is kept in YAML', "Home Assistant can't save it from here. Paste this into the Flatwhite card's YAML instead."],
  'not-found': ["Couldn't find this card", "The dashboard's saved config has no Flatwhite home card to change. Paste this into the card's YAML instead."],
  'several': ['More than one Flatwhite card', "This dashboard has several Flatwhite home cards, so it isn't clear which to change. Paste this into the right card's YAML."],
};

function fallbackSheet(fallback: SaveFallback, close: () => void) {
  const [title, body] = FALLBACK_TEXT[fallback.reason as keyof typeof FALLBACK_TEXT] ?? FALLBACK_TEXT['not-found'];
  const scrim = el('div', 'customise-scrim');
  scrim.setAttribute(CHROME_ATTR, '');
  const sheet = el('div', 'customise-sheet');
  sheet.setAttribute('role', 'dialog');
  sheet.setAttribute('aria-modal', 'true');
  sheet.setAttribute('aria-labelledby', 'customise-sheet-title');
  const heading = el('h2', '', title);
  heading.id = 'customise-sheet-title';
  const code = el('pre', 'customise-yaml');
  code.textContent = fallback.yaml ?? '';
  const copy = textButton('Copy', 'customise-action primary', () => {
    const manual = () => { selectText(code); copy.textContent = 'Selected: copy it'; };
    const copied = navigator.clipboard?.writeText(code.textContent ?? '');
    if (copied) copied.then(() => { copy.textContent = 'Copied'; }, manual); else manual();
  });
  const actions = el('div', 'customise-sheet-actions');
  actions.append(textButton('Close', 'customise-action', close), copy);
  sheet.append(heading, el('p', '', body), code, actions);
  scrim.append(sheet);
  scrim.addEventListener('click', e => { if (e.target === scrim) close(); });
  scrim.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
  requestAnimationFrame(() => copy.focus());
  return scrim;
}

function selectText(node: HTMLElement) {
  const range = document.createRange();
  range.selectNodeContents(node);
  const selection = getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}
