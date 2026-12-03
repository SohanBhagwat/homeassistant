/**
 * A safety net for a jump seen in the iOS Home Assistant app: near the bottom of the dashboard,
 * 0.4–1.3 s after a tap and right after a Home Assistant update changed the cards, WebKit moved
 * the page up 700–900 px in one scroll event with no script asking for it. When a single scroll
 * event moves a still page that far, shortly after a tap, right after Flatwhite's DOM changed and
 * while nobody is touching it, it is put back where it was, once.
 */
export const JUMP_PX = 400;
/** User input (touch, wheel, key, pointer) this recent means the scroll is the user's. */
export const INPUT_QUIET_MS = 150;
/** Every jump seen came 0.4–1.3 s after a tap; with no tap in this window it isn't this bug. */
export const TAP_WINDOW_MS = 2000;
/** Only a jump this soon after Flatwhite's DOM changed is one of ours to undo. */
export const UPDATE_WINDOW_MS = 1500;
/** The page was still for this long before the jump: a fling or an animated scroll moves every frame. */
export const AT_REST_MS = 150;
/** Flatwhite's own smooth scrolls (room switch, "Happening now") are left alone for this long. */
export const OWN_SCROLL_MS = 1200;

export interface ScrollJump {
  /** Pixels the page moved in this one scroll event. */
  delta: number;
  msSinceInput: number;
  /** Since the last tap (touchend, pointerup or click). */
  msSinceTap: number;
  /** Since a Flatwhite card's DOM last actually changed. */
  msSinceUpdate: number;
  /** Since the scroll event before this one. */
  msSinceScroll: number;
  /** Since the net last put the page back (Infinity if never). */
  msSinceRestore: number;
  /** Flatwhite itself is scrolling. */
  intended: boolean;
  /** A finger or pointer is down. */
  touching: boolean;
  /** A Customise drag is in progress. */
  dragging: boolean;
}

export function shouldRestoreScroll(j: ScrollJump): boolean {
  return Math.abs(j.delta) > JUMP_PX
    && !j.intended && !j.touching && !j.dragging
    && j.msSinceInput > INPUT_QUIET_MS
    && j.msSinceTap > INPUT_QUIET_MS && j.msSinceTap <= TAP_WINDOW_MS
    && j.msSinceUpdate <= UPDATE_WINDOW_MS
    && j.msSinceScroll >= AT_REST_MS
    && j.msSinceRestore > UPDATE_WINDOW_MS;
}

type Scroller = Element;
const INPUT = ['touchstart', 'touchmove', 'wheel', 'keydown', 'pointerdown', 'pointermove'] as const;
const RELEASE = ['touchend', 'touchcancel', 'pointerup', 'pointercancel', 'click'] as const;
const TAPS = new Set(['touchend', 'pointerup', 'click']);
/** Attributes whose change can move layout; others (aria-*, title…) never shift the page. */
const LAYOUT_ATTRS = ['hidden', 'class', 'style'];

/** Watches the page's scrolling while a Flatwhite home card is on it. */
export class ScrollGuard {
  private last = new WeakMap<Scroller, { top: number; at: number }>();
  private lastInput = -Infinity;
  private lastTap = -Infinity;
  private lastUpdate = -Infinity;
  private lastRestore = -Infinity;
  private ownUntil = -Infinity;
  /** Pointers pressed and fingers on the screen. */
  private pointers = new Set<number>();
  private fingers = 0;
  private on = false;
  private frame = 0;
  private roots: Node[] = [];
  private observer?: MutationObserver;
  /** Layout attribute values as last seen, per element. */
  private attrs = new WeakMap<Node, Map<string, string | null>>();

  constructor(private dragging: () => boolean = () => false, private now: () => number = () => performance.now()) {}

  start() {
    if (this.on) return;
    this.on = true;
    const opts = { capture: true, passive: true };
    document.addEventListener('scroll', this.onScroll, opts);
    for (const t of INPUT) document.addEventListener(t, this.onInput, opts);
    for (const t of RELEASE) document.addEventListener(t, this.onRelease, opts);
    const page = document.scrollingElement;
    if (page) this.last.set(page, { top: page.scrollTop, at: -Infinity });
    this.observe();
  }
  stop() {
    if (!this.on) return;
    this.on = false;
    const opts = { capture: true };
    document.removeEventListener('scroll', this.onScroll, opts);
    for (const t of INPUT) document.removeEventListener(t, this.onInput, opts);
    for (const t of RELEASE) document.removeEventListener(t, this.onRelease, opts);
    this.pointers.clear();
    this.fingers = 0;
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.observer?.disconnect();
  }
  /**
   * The shadow roots of the cards on the page. Only a real change inside one of them counts as
   * a Flatwhite update; a Home Assistant push that changes nothing doesn't arm the net.
   */
  watch(roots: (Node | null | undefined)[]) {
    const list = roots.filter((r): r is Node => !!r);
    if (list.length === this.roots.length && list.every((r, i) => r === this.roots[i])) return;
    this.roots = list;
    if (this.on) this.observe();
  }
  /** Runs one of Flatwhite's own scrolls; the net leaves the page alone while it plays. */
  ownScroll(scroll: () => void) { this.ownUntil = this.now() + OWN_SCROLL_MS; scroll(); }

  private observe() {
    this.observer ??= new MutationObserver(records => { if (this.changed(records)) this.lastUpdate = this.now(); });
    this.observer.disconnect();
    for (const r of this.roots) this.observer.observe(r, { childList: true, subtree: true, characterData: true, attributes: true, attributeOldValue: true, attributeFilter: LAYOUT_ATTRS });
  }
  /**
   * True if any record really changed something: nodes added or removed, text changed, or a
   * layout attribute given a different value. Writing the same value still queues a record
   * (`el.hidden = true` when already hidden), so attribute values are compared with the last
   * value seen (or the record's old value the first time).
   */
  private changed(records: MutationRecord[]) {
    let changed = false;
    for (const r of records) {
      if (r.type !== 'attributes') { changed = true; continue; }
      const name = r.attributeName!, now = (r.target as Element).getAttribute(name);
      let seen = this.attrs.get(r.target);
      if (!seen) this.attrs.set(r.target, seen = new Map());
      const before = seen.has(name) ? seen.get(name) : r.oldValue;
      seen.set(name, now);
      if (before !== now) changed = true;
    }
    return changed;
  }
  private onInput = (e: Event) => {
    this.lastInput = this.now();
    if (e.type === 'pointerdown') { const p = e as PointerEvent; if (p.isPrimary) this.pointers.clear(); this.pointers.add(p.pointerId); }
    else if (e.type === 'touchstart' || e.type === 'touchmove') this.fingers = (e as TouchEvent).touches?.length ?? 1;
  };
  private onRelease = (e: Event) => {
    this.lastInput = this.now();
    if (TAPS.has(e.type)) this.lastTap = this.lastInput;
    if (e.type === 'pointerup' || e.type === 'pointercancel') this.pointers.delete((e as PointerEvent).pointerId);
    else if (e.type !== 'click') this.fingers = (e as TouchEvent).touches?.length ?? 0;
  };
  private onScroll = (e: Event) => {
    const target = e.target === document || e.target === document.documentElement || e.target === document.body ? document.scrollingElement : e.target as Element;
    if (!target || typeof (target as Element).scrollTop !== 'number') return;
    const now = this.now(), top = target.scrollTop;
    const prev = this.last.get(target);
    this.last.set(target, { top, at: now });
    if (!prev) return;
    const restore = shouldRestoreScroll({
      delta: top - prev.top,
      msSinceInput: now - this.lastInput,
      msSinceTap: now - this.lastTap,
      msSinceUpdate: now - this.lastUpdate,
      msSinceScroll: now - prev.at,
      msSinceRestore: now - this.lastRestore,
      intended: now < this.ownUntil,
      touching: this.pointers.size > 0 || this.fingers > 0,
      dragging: this.dragging(),
    });
    if (!restore) return;
    this.lastRestore = now;
    // The restore's own scroll event falls inside the "once" window, so it is never acted on.
    this.frame = requestAnimationFrame(() => { this.frame = 0; target.scrollTop = prev.top; });
  };
}
