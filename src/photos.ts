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

/**
 * Point an <img> at a photo; show it only once it loads.
 * `fallback` (optional) is shown instead while the photo is missing.
 * `reserve`: once the photo's shape is known (from an earlier load), the fallback takes the photo's
 * box while it loads, so the card doesn't change height when the photo appears.
 */
export function bindPhoto(img: HTMLImageElement, url: string, fallback?: HTMLElement, { reserve = false } = {}) {
  if (img.dataset.photo === url) return;
  img.dataset.photo = url;
  img.hidden = true;
  if (fallback) fallback.hidden = false;
  const ratio = knownRatios()[url];
  if (reserve && fallback && ratio) { fallback.style.height = 'auto'; fallback.style.aspectRatio = String(ratio); }
  void hasPhoto(url).then((ok) => {
    if (img.dataset.photo !== url) return;
    img.hidden = !ok;
    if (fallback) fallback.hidden = ok;
    if (!ok && fallback) { fallback.style.height = ''; fallback.style.aspectRatio = ''; }
    if (ok) img.src = url;
  });
}
