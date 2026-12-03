/**
 * A safety net for a jump seen in the iOS Home Assistant app: near the bottom of the dashboard,
 * 0.4–1.3 s after a tap and right after a Home Assistant update, WebKit moved the page up
 * 700–900 px in one scroll event with no script asking for it. When a single scroll event moves
 * the page that far while nobody is touching it, it is put back where it was, once.
 */
export const JUMP_PX = 400;
/** User input (touch, wheel, key, pointer) this recent means the scroll is the user's. */
export const INPUT_QUIET_MS = 150;
/** Only a jump this soon after a Flatwhite update is one of ours to undo. */
export const UPDATE_WINDOW_MS = 1500;
/** The page was still for this long before the jump: a fling or an animated scroll moves every frame. */
export const AT_REST_MS = 150;
/** Flatwhite's own smooth scrolls (room switch, "Happening now") are left alone for this long. */
export const INTENDED_MS = 1200;

export interface ScrollJump {
  /** Pixels the page moved in this one scroll event. */
  delta: number;
  msSinceInput: number;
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
    && j.msSinceUpdate <= UPDATE_WINDOW_MS
    && j.msSinceScroll >= AT_REST_MS
    && j.msSinceRestore > UPDATE_WINDOW_MS;
}

type Scroller = Element;
const INPUT = ['touchstart', 'touchmove', 'wheel', 'keydown', 'pointerdown', 'pointermove'] as const;
const RELEASE = ['touchend', 'touchcancel', 'pointerup', 'pointercancel'] as const;

/** Watches the page's scrolling while a Flatwhite home card is on it. */
export class ScrollGuard {
  private last = new WeakMap<Scroller, { top: number; at: number }>();
  private lastInput = -Infinity;
  private lastUpdate = -Infinity;
  private lastRestore = -Infinity;
  private intendedUntil = -Infinity;
  /** Pointers pressed and fingers on the screen. */
  private pointers = new Set<number>();
  private fingers = 0;
  private on = false;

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
  }
  /** Flatwhite just changed (or may have changed) the DOM. */
  updated() { this.lastUpdate = this.now(); }
  /** Runs one of Flatwhite's own scrolls; the net leaves the page alone while it plays. */
  intend(scroll: () => void) { this.intendedUntil = this.now() + INTENDED_MS; scroll(); }

  private onInput = (e: Event) => {
    this.lastInput = this.now();
    if (e.type === 'pointerdown') { const p = e as PointerEvent; if (p.isPrimary) this.pointers.clear(); this.pointers.add(p.pointerId); }
    else if (e.type === 'touchstart' || e.type === 'touchmove') this.fingers = (e as TouchEvent).touches?.length ?? 1;
  };
  private onRelease = (e: Event) => {
    this.lastInput = this.now();
    if (e.type === 'pointerup' || e.type === 'pointercancel') this.pointers.delete((e as PointerEvent).pointerId);
    else this.fingers = (e as TouchEvent).touches?.length ?? 0;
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
      msSinceUpdate: now - this.lastUpdate,
      msSinceScroll: now - prev.at,
      msSinceRestore: now - this.lastRestore,
      intended: now < this.intendedUntil,
      touching: this.pointers.size > 0 || this.fingers > 0,
      dragging: this.dragging(),
    });
    if (!restore) return;
    this.lastRestore = now;
    // The restore's own scroll event falls inside the "once" window, so it is never acted on.
    requestAnimationFrame(() => { target.scrollTop = prev.top; });
  };
}
