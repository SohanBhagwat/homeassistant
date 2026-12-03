// Applies the user's `customise` settings (from the in-card Customise mode) to the resolved config. Pure.
export type CardKey = 'weather' | 'rooms' | 'media' | 'coffee' | 'tv' | 'lights' | 'dishwasher' | 'tesla' | 'vacuum' | 'printer' | 'network' | 'energy';
export const CARD_KEYS: CardKey[] = ['weather', 'rooms', 'media', 'coffee', 'tv', 'lights', 'dishwasher', 'tesla', 'vacuum', 'printer', 'network', 'energy'];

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

export function overviewHidden(c?: CustomiseConfig): Set<CardKey> {
  return new Set((c?.overview?.hidden ?? []).filter(k => CARD_KEYS.includes(k)));
}

export function withoutHidden<T extends { entity: string }>(items: T[], c?: CustomiseConfig): T[] {
  const hidden = new Set(c?.hidden_entities ?? []);
  return hidden.size ? items.filter(i => !hidden.has(i.entity)) : items;
}
