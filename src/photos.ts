/**
 * Product photos are not shipped with Flatwhite (they belong to their brands).
 * Drop your own into Home Assistant's www folder and the cards pick them up:
 *
 *   config/www/flatwhite-home/photos/  →  served at /local/flatwhite-home/photos/
 *
 * See the README for the file names. Any photo that is missing simply isn't shown,
 * and the card falls back to an icon or a drawn shape.
 */
let base = '/local/flatwhite-home/photos';

/** Override the folder (the `photos:` option of the Flatwhite Home card). */
export function setPhotoBase(path?: string) {
  if (path) base = path.replace(/\/$/, '');
}

export function photo(file: string) {
  return `${base}/${file}`;
}

const probes = new Map<string, Promise<boolean>>();
/** Width / height of each photo that loaded, remembered across visits so its box can be reserved before it loads. */
const RATIOS_KEY = 'flatwhite-photo-ratios';
function knownRatios(): Record<string, number> {
  try { return JSON.parse(localStorage.getItem(RATIOS_KEY) || '{}') || {}; } catch { return {}; }
}
function rememberRatio(url: string, ratio: number) {
  const all = knownRatios();
  if (!Number.isFinite(ratio) || ratio <= 0 || all[url] === ratio) return;
  all[url] = ratio;
  try { localStorage.setItem(RATIOS_KEY, JSON.stringify(all)); } catch { /* the box just isn't reserved next time */ }
}

/** Resolves true if the file exists and is an image. Cached per URL. */
export function hasPhoto(url: string) {
  let probe = probes.get(url);
  if (!probe) {
    probe = new Promise((resolve) => {
      const img = new Image();
      img.onload = () => { if (img.naturalWidth && img.naturalHeight) rememberRatio(url, img.naturalWidth / img.naturalHeight); resolve(true); };
      img.onerror = () => resolve(false);
      img.src = url;
    });
    probes.set(url, probe);
  }
  return probe;
}

/** The width / height of a photo that loaded here before, if any. */
export function knownRatio(url: string): number | undefined {
  const r = knownRatios()[url];
  return r > 0 ? r : undefined;
}

/**
 * Reserves a photo's box before it loads: shown at once with its remembered shape, which its
 * own takes over (inline style removed) once it has loaded.
 */
export function reserveBox(img: HTMLImageElement, ratio: number) {
  img.style.aspectRatio = String(ratio);
  img.addEventListener('load', () => { img.style.removeProperty('aspect-ratio'); if (!img.getAttribute('style')) img.removeAttribute('style'); }, { once: true });
}

/**
 * Point an <img> at a photo; show it only once it loads.
 * `fallback` (optional) is shown instead while the photo is missing.
 * A photo that loaded here before is shown straight away in its remembered box, so its
 * arrival can't change the card's height (the first load ever still can).
 */
export function bindPhoto(img: HTMLImageElement, url: string, fallback?: HTMLElement) {
  if (img.dataset.photo === url) return;
  img.dataset.photo = url;
  const ratio = knownRatio(url);
  img.hidden = !ratio;
  if (fallback) fallback.hidden = !!ratio;
  if (ratio) { reserveBox(img, ratio); img.src = url; }
  void hasPhoto(url).then((ok) => {
    if (img.dataset.photo !== url) return;
    img.hidden = !ok;
    if (fallback) fallback.hidden = ok;
    if (!ok) { img.style.removeProperty('aspect-ratio'); img.removeAttribute('src'); }
    else if (img.getAttribute('src') !== url) img.src = url;
  });
}

/** Like bindPhoto, for the first of several photos that exists (a model's own photo, then a generic one). */
export function bindFirstPhoto(img: HTMLImageElement, urls: string[], fallback?: HTMLElement) {
  const known = urls.find((u) => knownRatio(u));
  bindPhoto(img, known || urls[urls.length - 1], fallback);
  void (async () => { for (const u of urls) { if (await hasPhoto(u)) { if (img.dataset.photo !== u) { delete img.dataset.photo; bindPhoto(img, u, fallback); } return; } } })();
}

/**
 * A device's own photo file, from its maker and model in Home Assistant's device registry:
 * "Signify Netherlands B.V." + "Hue color lamp" → signify-hue-color-lamp.webp. The maker is its first word.
 */
export function devicePhoto(hass: { entities?: Record<string, any>; devices?: Record<string, any> } | undefined, entity: string): string | undefined {
  const reg = hass?.entities?.[entity]; const d = reg?.device_id ? hass?.devices?.[reg.device_id] : undefined;
  const slug = (v: unknown) => String(v || '').toLowerCase().replace(/[™®]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const maker = slug(d?.manufacturer).split('-')[0], model = slug(d?.model);
  return maker && model ? `${maker}-${model}.webp` : undefined;
}
