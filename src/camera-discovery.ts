import type { Hass } from './types';
import type { CameraConfig } from './camera';

export type ResolvedCameraConfig = CameraConfig & { entity: string };
/** Resolve shorthand using registry device relationships, never another camera's controls. */
export function normalizeCamera(hass: Hass | undefined, input: CameraConfig): ResolvedCameraConfig {
  const states = hass?.states ?? {}, reg = hass?.entities ?? {};
  const entity = input.entity || (input.prefix ? [`camera.${input.prefix}_hd_stream`, `camera.${input.prefix}_sd_stream`].find(id => !!states[id]) || `camera.${input.prefix}_hd_stream` : '');
  const device = reg[entity]?.device_id;
  const same = device ? Object.keys(states).filter(id => reg[id]?.device_id === device) : [];
  const deviceInfo = device ? hass?.devices?.[device] : undefined;
  const match = /^camera\.(.+)_(?:hd|sd)_stream$/.exec(entity);
  const candidates = same.filter(id => id.startsWith('switch.') && id.endsWith('_privacy'));
  let prefix = input.prefix;
  if (!prefix && candidates.length === 1) prefix = candidates[0].slice(7, -8);
  // Without registry data, infer Tapo only if the matching privacy entity actually exists.
  if (!prefix && match && states[`switch.${match[1]}_privacy`] && (!device || reg[`switch.${match[1]}_privacy`]?.device_id === device)) prefix = match[1];
  const events = input.events ?? same.filter(id => id.startsWith('binary_sensor.') && /motion|person|people|human|pet|animal|vehicle/.test(`${id} ${states[id]?.attributes.device_class ?? ''}`));
  return { ...input, entity, prefix, name: input.name || deviceInfo?.name_by_user || deviceInfo?.name || undefined, events: events.length ? events : undefined };
}

/** Per-camera override, legacy whole-card placement, entity area, then device area. */
export function cameraRoom(hass: Hass | undefined, camera: CameraConfig, placement?: string): string {
  const entry=camera.entity ? hass?.entities?.[camera.entity] : undefined;
  return camera.room ?? placement ?? entry?.area_id ?? hass?.devices?.[entry?.device_id]?.area_id ?? '';
}

/** One preferred stream per device; cameras belonging to vacuum/printer cards stay there. */
export function discoverCameras(hass: Hass, exclude: Iterable<string> = []): ResolvedCameraConfig[] {
  const reg = hass.entities ?? {}, ids = Object.keys(hass.states);
  const blocked = new Set(ids.filter(id => id.startsWith('vacuum.') || (id.endsWith('_print_status') && reg[id]?.platform === 'bambu_lab')).map(id => reg[id]?.device_id).filter(Boolean));
  const excluded = new Set(exclude);
  const visible = (id: string) => !excluded.has(id) && !reg[id]?.hidden_by && !reg[id]?.disabled_by && !reg[id]?.hidden && !reg[id]?.entity_category;
  const cameras = ids.filter(id => id.startsWith('camera.') && visible(id) && !blocked.has(reg[id]?.device_id));
  cameras.sort((a, b) => Number(reg[b]?.platform === 'tapo_control') - Number(reg[a]?.platform === 'tapo_control') || Number(/_hd_stream$/.test(b)) - Number(/_hd_stream$/.test(a)));
  const seen = new Set<string>();
  return cameras.filter(id => { const key = reg[id]?.device_id || id; if (seen.has(key)) return false; seen.add(key); return true; }).map(entity => normalizeCamera(hass, { entity }));
}
