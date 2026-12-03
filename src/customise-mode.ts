// Customise mode: the edit session, saving it to the dashboard, and the edit chrome drawn over the home page.
import { applyEdits, customiseYaml, findCards, type CardPath, type Edit, replaceAt } from './customise';
import { el, type Hass } from './types';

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

export interface CustomiseView { session: CustomiseSession; cancel(): void; done(): void; dismissFallback(): void; }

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
  // Room editing (Task 5) and overview card editing (Task 6) attach their chrome here.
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
