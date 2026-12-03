// Customise mode: the edit session, saving it to the dashboard, and the edit chrome drawn over the home page.
import { applyEdits, customiseYaml, findCards, type CardPath, type Edit, replaceAt, type Room } from './customise';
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
  add(e: Edit) { this.edits.push(e); this.error = undefined; }
  /** The card config with this session's edits applied, for re-rendering live while editing. */
  preview(base: Record<string, any>): Record<string, any> { return applyEdits(base, this.edits); }
}

/** The dashboard's url_path for a page path: its first segment, or null for the default dashboard (`lovelace`). */
export function dashboardPath(pathname: string): string | null {
  const first = pathname.split('/').filter(Boolean)[0] ?? 'lovelace';
  return first === 'lovelace' ? null : decodeURIComponent(first);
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
    const yaml = customiseYaml(next);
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
  // Overview card editing (Task 6) attaches its chrome here.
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

export type Rect = { left: number; top: number; right: number; bottom: number };

/** A copy of `list` with the item at `from` moved to index `to`. */
export function moveItem<T>(list: T[], from: number, to: number): T[] {
  const out = [...list];
  out.splice(to, 0, ...out.splice(from, 1));
  return out;
}

/**
 * Where a dragged item would land: the nearest other item to the pointer (by distance to its rect, so it works
 * for a row and for a wrapping grid), and whether the drop goes after it (pointer below it, or level with it and
 * past its middle). In a single `row` only x counts: a pointer that drifts above or below the bar is treated
 * as level with it. Null when there's nothing else to drop on.
 */
export function dropTarget(rects: Rect[], from: number, x: number, y: number, row = false): { target: number; after: boolean } | null {
  let target = -1, best = Infinity;
  rects.forEach((r, i) => {
    if (i === from) return;
    const dx = Math.max(r.left - x, 0, x - r.right), dy = Math.max(r.top - y, 0, y - r.bottom);
    if (dx * dx + dy * dy < best) { best = dx * dx + dy * dy; target = i; }
  });
  if (target < 0) return null;
  const r = rects[target];
  if (row) y = Math.min(Math.max(y, r.top), r.bottom);
  return { target, after: y > r.bottom || (y >= r.top && x >= (r.left + r.right) / 2) };
}

/** The dragged item's index in the new order, dropped before or after `target` (indexes in the current order). */
export function dropIndex(from: number, target: number, after: boolean): number {
  const slot = target + (after ? 1 : 0);
  return slot > from ? slot - 1 : slot;
}

const DRAG_THRESHOLD = 6;
const HOLD_MS = 300;
const HOLD_SLOP = 8;
const EDGE_ZONE = 48;
const EDGE_SPEED = 14;

/**
 * What a press has become, `distance` px from where it started. Mouse and pen: a drag once it travels 6 px.
 * Touch: a drag once `held` (pressed 300 ms without moving 8 px); moving 8 px before that is a scroll.
 */
export function pressIntent(pointerType: string, distance: number, held: boolean): 'wait' | 'drag' | 'scroll' {
  if (pointerType !== 'touch') return distance >= DRAG_THRESHOLD ? 'drag' : 'wait';
  return held ? 'drag' : distance >= HOLD_SLOP ? 'scroll' : 'wait';
}

/**
 * Drag to reorder `items` (children of `container`, each with a `data-id`). With a mouse or pen a press moves
 * nothing until the pointer travels 6 px, so a click is still a click. With touch a swipe scrolls as usual and
 * a press-and-hold (300 ms) arms the drag: the item gets `.dragging` (style it to lift) and from then on the
 * page doesn't scroll. While dragging the item follows the pointer, the item it would land
 * beside gets `data-drop="before|after"`, and a horizontally scrolling container scrolls when the pointer is
 * near its edge. On release `onDrop` gets every id in the new order (only if it changed). Presses on
 * `[data-no-drag]` elements, or outside `handle` when given, don't drag. Returns a function that detaches it all.
 */
export function dragReorder(container: HTMLElement, items: HTMLElement[], onDrop: (ids: string[]) => void, { handle }: { handle?: string } = {}): () => void {
  const offs: (() => void)[] = [];
  let cancel: (() => void) | undefined;
  for (const item of items) {
    const grip = handle ? item.querySelector<HTMLElement>(handle) : item;
    if (!grip) continue;
    // Touch pans and scrolls as usual until a hold arms the drag; no text selection or callout from a press.
    grip.style.touchAction = 'pan-x pan-y';
    grip.style.userSelect = grip.style.webkitUserSelect = 'none';
    grip.style.setProperty('-webkit-touch-callout', 'none');
    const down = (e: PointerEvent) => {
      if (e.button !== 0 || !e.isPrimary || cancel) return;
      if (e.composedPath().some(n => n instanceof Element && n.hasAttribute('data-no-drag'))) return;
      cancel = press(item, e);
    };
    grip.addEventListener('pointerdown', down);
    offs.push(() => grip.removeEventListener('pointerdown', down));
  }

  function press(item: HTMLElement, start: PointerEvent) {
    const from = items.indexOf(item);
    const scrollX = container.scrollLeft, scrollY = container.scrollTop;
    const startRects = items.map(i => i.getBoundingClientRect());
    // A single row moves only sideways (so the item isn't clipped by a scrolling bar); a grid moves freely.
    const row = startRects.every(r => Math.abs(r.top - startRects[0].top) < 1);
    let x = start.clientX, y = start.clientY, dragging = false, held = false, raf = 0, to = from;
    let marked: HTMLElement | undefined;
    const touch = start.pointerType === 'touch';

    const place = () => {
      const tx = x - start.clientX + container.scrollLeft - scrollX, ty = row ? 0 : y - start.clientY + container.scrollTop - scrollY;
      item.style.transform = `translate(${tx}px, ${ty}px)`;
      const hit = dropTarget(items.map(i => i.getBoundingClientRect()), from, x, y, row);
      to = hit ? dropIndex(from, hit.target, hit.after) : from;
      const mark = hit && to !== from ? items[hit.target] : undefined;
      if (marked && marked !== mark) delete marked.dataset.drop;
      if (mark && hit) mark.dataset.drop = hit.after ? 'after' : 'before';
      marked = mark;
    };
    const edgeScroll = () => {
      raf = requestAnimationFrame(edgeScroll);
      if (container.scrollWidth <= container.clientWidth) return;
      const r = container.getBoundingClientRect(), zone = Math.min(EDGE_ZONE, r.width / 4);
      const depth = x < r.left + zone ? x - (r.left + zone) : x > r.right - zone ? x - (r.right - zone) : 0;
      if (!depth) return;
      const before = container.scrollLeft;
      container.scrollLeft += Math.sign(depth) * Math.ceil(Math.min(1, Math.abs(depth) / zone) * EDGE_SPEED);
      if (container.scrollLeft !== before) place();
    };
    const begin = () => {
      dragging = true;
      try { item.setPointerCapture(start.pointerId); } catch { /* pointer already gone */ }
      item.classList.add('dragging');
      container.classList.add('drag-active');
      raf = requestAnimationFrame(edgeScroll);
    };
    const intent = () => pressIntent(start.pointerType, Math.hypot(x - start.clientX, y - start.clientY), held);
    // Touch: the hold arms the drag (and lifts the item) before it moves.
    const hold = touch ? setTimeout(() => { held = true; if (intent() === 'drag') { begin(); navigator.vibrate?.(10); } }, HOLD_MS) : 0;
    const move = (e: PointerEvent) => {
      if (e.pointerId !== start.pointerId) return;
      x = e.clientX; y = e.clientY;
      if (!dragging) {
        const next = intent();
        if (next === 'scroll') { finish(false); return; }
        if (next === 'wait') return;
        begin();
      }
      e.preventDefault();
      place();
    };
    // Once a touch drag is armed, the finger moves the item, not the page (pointer events alone can't stop a pan
    // that touch-action allows). Also no long-press menu during a press.
    const noScroll = (e: Event) => { if (dragging) e.preventDefault(); };
    const noMenu = (e: Event) => e.preventDefault();
    if (touch) {
      item.addEventListener('touchmove', noScroll, { passive: false });
      item.addEventListener('contextmenu', noMenu);
    }
    const end = (e: PointerEvent) => { if (e.pointerId === start.pointerId) finish(e.type === 'pointerup'); };
    const finish = (drop: boolean) => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', end);
      removeEventListener('pointercancel', end);
      cancelAnimationFrame(raf);
      clearTimeout(hold);
      item.removeEventListener('touchmove', noScroll);
      // The long-press menu can open just after release on some phones.
      setTimeout(() => item.removeEventListener('contextmenu', noMenu), 300);
      cancel = undefined;
      if (!dragging) return;
      item.classList.remove('dragging');
      container.classList.remove('drag-active');
      item.style.transform = '';
      if (marked) delete marked.dataset.drop;
      // The release isn't a tap (even an armed hold that never moved): swallow the click it may produce.
      const swallow = (e: Event) => { e.preventDefault(); e.stopPropagation(); };
      item.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => item.removeEventListener('click', swallow, { capture: true }), 300);
      if (drop && to !== from) onDrop(moveItem(items.map(i => i.dataset.id ?? ''), from, to));
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', end);
    addEventListener('pointercancel', end);
    return () => finish(false);
  }

  return () => { cancel?.(); for (const off of offs) off(); };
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
  dragReorder(dock, pills, order => view.edit([{ kind: 'roomOrder', order }]));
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
      () => view.edit([{ kind: 'roomOrder', order: moveItem(ids, at, to) }], `.room-sheet .room-move.${again ? cls : cls === 'earlier' ? 'later' : 'earlier'}`));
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
  scrim.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } });
  if (focusName) requestAnimationFrame(() => name.focus());
  return scrim;
}

function textButton(label: string, cls: string, action: () => void) {
  const b = el('button', cls, label);
  b.type = 'button';
  b.addEventListener('click', action);
  return b;
}

function customiseBar({ session, cancel, done }: CustomiseView) {
  const bar = el('div', 'customise-bar');
  bar.setAttribute(CHROME_ATTR, '');
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', 'Customise');
  const status = el('span', 'customise-status', session.error ? `Couldn't save: ${session.error}` : '');
  status.setAttribute('role', 'status');
  status.classList.toggle('error', !!session.error);
  const cancelButton = textButton('Cancel', 'customise-action', cancel);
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
