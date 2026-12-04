// Drag to reorder: the pointer handling (mouse, pen, touch hold) and the pure geometry behind it.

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
