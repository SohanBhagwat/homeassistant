// Applies the user's `customise` settings (from the in-card Customise mode) to the resolved config. Pure.
export type CardKey = 'weather' | 'rooms' | 'media' | 'coffee' | 'tv' | 'lights' | 'climate' | 'dishwasher' | 'tesla' | 'vacuum' | 'printer' | 'network' | 'energy' | 'camera';
/**
 * The overview's default order: exactly what home.css's `.bento > … { order }` rules give (network shares 6 with
 * the lights, the printer 9 with the vacuum and the camera 10 with electricity; ties go by the order home.ts appends them). With no saved order the
 * CSS lays the overview out; this list only numbers the cards once an order is saved or while customising.
 */
export const CARD_KEYS: CardKey[] = ['weather', 'rooms', 'media', 'coffee', 'tv', 'lights', 'network', 'climate', 'dishwasher', 'tesla', 'vacuum', 'printer', 'camera', 'energy'];
/** The cards `placement:` can put on a room page. */
export type ApplianceKey = Exclude<CardKey, 'weather' | 'rooms' | 'media' | 'lights' | 'climate'>;
export const APPLIANCE_KEYS: ApplianceKey[] = ['coffee', 'tv', 'dishwasher', 'tesla', 'vacuum', 'printer', 'network', 'energy', 'camera'];

export type CustomiseConfig = {
  rooms?: { order?: string[]; hidden?: string[]; names?: Record<string, string>; icons?: Record<string, string> };
  overview?: { order?: CardKey[]; hidden?: CardKey[] };
  hidden_entities?: string[];
};
export type Room = { id: string; name: string; icon: string };

export function customiseRooms(rooms: Room[], c?: CustomiseConfig): { all: Room[]; visible: Room[] } {
  const r = c?.rooms;
  const byId = new Map(rooms.map(room => [room.id, room]));
  const listed = (r?.order ?? []).filter((id, i, a) => byId.has(id) && a.indexOf(id) === i);
  const seen = new Set(listed);
  const ordered = [...listed.map(id => byId.get(id)!), ...rooms.filter(room => !seen.has(room.id))];
  const all = ordered.map(room => ({ ...room, name: r?.names?.[room.id] ?? room.name, icon: r?.icons?.[room.id] ?? room.icon }));
  const hidden = new Set(r?.hidden ?? []);
  return { all, visible: all.filter(room => !hidden.has(room.id)) };
}

export function overviewOrder(c?: CustomiseConfig): Record<CardKey, number> {
  const listed = (c?.overview?.order ?? []).filter((k, i, a) => CARD_KEYS.includes(k) && a.indexOf(k) === i);
  const seq = [...listed, ...CARD_KEYS.filter(k => !listed.includes(k))];
  return Object.fromEntries(seq.map((k, i) => [k, i])) as Record<CardKey, number>;
}

/** True when `c`'s saved overview order (if any) comes out as the default, so the CSS's own layout applies. */
export function isDefaultOverviewOrder(c?: CustomiseConfig): boolean {
  const o = overviewOrder(c);
  return CARD_KEYS.every((k, i) => o[k] === i);
}

export function overviewHidden(c?: CustomiseConfig): Set<CardKey> {
  return new Set((c?.overview?.hidden ?? []).filter(k => CARD_KEYS.includes(k)));
}

export function withoutHidden<T extends { entity: string }>(items: T[], c?: CustomiseConfig): T[] {
  const hidden = new Set(c?.hidden_entities ?? []);
  return hidden.size ? items.filter(i => !hidden.has(i.entity)) : items;
}

export type Edit =
  | { kind: 'roomOrder'; order: string[] }
  | { kind: 'overviewOrder'; order: CardKey[] }
  | { kind: 'roomName'; id: string; name?: string }
  | { kind: 'roomIcon'; id: string; icon?: string }
  | { kind: 'hide'; list: 'rooms' | 'overview' | 'entities'; id: string; hidden: boolean }
  | { kind: 'place'; card: ApplianceKey; room?: string }
  | { kind: 'lightsGrouping'; grouping?: 'room' };

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);

function prune(v: any): any {
  if (Array.isArray(v)) return v;
  if (!isObj(v)) return v;
  const out: Record<string, any> = {};
  for (const [k, x] of Object.entries(v)) {
    const p = prune(x);
    if (!(Array.isArray(p) ? p.length === 0 : isObj(p) && Object.keys(p).length === 0)) out[k] = p;
  }
  return out;
}

function setOrClear(map: Record<string, string> | undefined, id: string, value?: string): Record<string, string> {
  const m = { ...(map ?? {}) };
  if (value) m[id] = value; else delete m[id];
  return m;
}

function toggle<T>(list: T[] | undefined, id: T, on: boolean): T[] {
  const l = list ?? [];
  return on ? (l.includes(id) ? l : [...l, id]) : l.filter(x => x !== id);
}

// Returns a new card config with the edits applied. Never mutates `card` or unrelated settings.
export function applyEdits(card: Record<string, any>, edits: Edit[]): Record<string, any> {
  const c: CustomiseConfig = structuredClone(card.customise ?? {});
  const placement: Record<string, string> = { ...(card.placement ?? {}) };
  const out: Record<string, any> = { ...card };
  for (const e of edits) {
    if (e.kind === 'roomOrder') c.rooms = { ...c.rooms, order: [...e.order] };
    else if (e.kind === 'overviewOrder') c.overview = { ...c.overview, order: [...e.order] };
    else if (e.kind === 'roomName') c.rooms = { ...c.rooms, names: setOrClear(c.rooms?.names, e.id, e.name) };
    else if (e.kind === 'roomIcon') c.rooms = { ...c.rooms, icons: setOrClear(c.rooms?.icons, e.id, e.icon) };
    else if (e.kind === 'hide') {
      if (e.list === 'rooms') c.rooms = { ...c.rooms, hidden: toggle(c.rooms?.hidden, e.id, e.hidden) };
      else if (e.list === 'overview') c.overview = { ...c.overview, hidden: toggle(c.overview?.hidden, e.id as CardKey, e.hidden) };
      else c.hidden_entities = toggle(c.hidden_entities, e.id, e.hidden);
    } else if (e.kind === 'lightsGrouping') {
      if (e.grouping === 'room') out.lights_grouping = 'room';
      else delete out.lights_grouping;
    } else if (e.room) placement[e.card] = e.room;
    else delete placement[e.card];
  }
  out.customise = prune(c);
  out.placement = prune(placement);
  if (!Object.keys(out.customise).length) delete out.customise;
  if (!Object.keys(out.placement).length) delete out.placement;
  return out;
}

export type CardPath = (string | number)[];

export function findCards(dashboard: any, type = 'custom:flatwhite-home-card'): CardPath[] {
  const found: CardPath[] = [];
  const walk = (node: any, path: CardPath) => {
    if (Array.isArray(node)) return node.forEach((n, i) => walk(n, [...path, i]));
    if (!isObj(node)) return;
    if (node.type === type) return void found.push(path);
    // Every key, not just views / sections / cards / card: wrappers keep cards anywhere (state-switch `states`,
    // tabbed-card `tabs[].card`, popups' `content`), and a card missed here would let Done save into the wrong one.
    for (const [key, value] of Object.entries(node)) walk(value, [...path, key]);
  };
  walk(dashboard, []);
  return found;
}

export function replaceAt(dashboard: any, path: CardPath, card: any): any {
  if (!path.length) return card;
  const [head, ...rest] = path;
  const copy: any = Array.isArray(dashboard) ? [...dashboard] : { ...dashboard };
  copy[head] = replaceAt(dashboard[head], rest, card);
  return copy;
}

const YAML_RESERVED = /^(true|false|yes|no|on|off|null|~|y|n)$/i;
function yamlScalar(s: string): string {
  const plain = s !== '' && !YAML_RESERVED.test(s) && !/^[\s\-?:,\[\]{}#&*!|>'"%@`]/.test(s) && !/(: |:$| #)/.test(s) && !/\s$/.test(s) && !/^[-+]?(\d|\.\d)/.test(s);
  return plain ? s : JSON.stringify(s);
}

function yamlLines(v: any, indent: string): string[] {
  if (Array.isArray(v)) return v.map(x => `${indent}- ${yamlScalar(String(x))}`);
  return Object.entries(v).flatMap(([k, x]) =>
    isObj(x) || Array.isArray(x) ? [`${indent}${k}:`, ...yamlLines(x, indent + '  ')] : [`${indent}${k}: ${yamlScalar(String(x))}`]);
}

// The edited settings as YAML text, for pasting into the card's YAML.
export function customiseYaml(card: Record<string, any>, edits: Edit[] = []): string {
  const lines: string[] = [];
  if (card.lights_grouping !== undefined) lines.push(`lights_grouping: ${yamlScalar(String(card.lights_grouping))}`);
  else if (edits.some(e => e.kind === 'lightsGrouping')) lines.push('lights_grouping: null');
  for (const key of ['customise', 'placement']) if (card[key] !== undefined) lines.push(`${key}:`, ...yamlLines(card[key], '  '));
  return lines.join('\n') + (lines.length ? '\n' : '');
}
