import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { GlobalRegistrator } from '@happy-dom/global-registrator';

GlobalRegistrator.register({ url: 'http://localhost/', width: 400, height: 800 });
afterAll(() => GlobalRegistrator.unregister());

/** Pretend to be a phone (no hover) or a Mac (hover + fine pointer). */
function device(hover: boolean) {
  window.matchMedia = ((q: string) => ({ matches: hover && /hover: hover/.test(q), media: q, addEventListener() {}, removeEventListener() {} })) as any;
}
/** Run queued animation frames now; returns how many ran. */
let frames = new Map<number, FrameRequestCallback>(), nextId = 0;
function fakeFrames() {
  frames = new Map();
  window.requestAnimationFrame = ((f: FrameRequestCallback) => { frames.set(++nextId, f); return nextId; }) as any;
  window.cancelAnimationFrame = ((id: number) => { frames.delete(id); }) as any;
}
function flush() { const run = [...frames.values()]; frames = new Map(); run.forEach(f => f(performance.now())); return run.length; }

const { Lighting, SETTLE_MS } = await import('../src/light');

describe('Lighting on a touch screen', () => {
  let host: HTMLElement, panel: HTMLElement, light: InstanceType<typeof Lighting>;
  beforeEach(() => {
    fakeFrames();
    device(false);
    host = document.createElement('div');
    panel = document.createElement('div');
    host.append(panel);
    document.body.append(host);
    light = new Lighting(host);
    light.setPanels([panel]);
    while (flush()) { /* settle the first paint */ }
  });
  afterEach(() => { light.destroy(); document.body.replaceChildren(); });

  const tap = (type: string, x = 100, y = 300) => {
    const e = new MouseEvent('click', { bubbles: true, clientX: x, clientY: y });
    Object.defineProperty(e, 'pointerType', { value: type });
    panel.dispatchEvent(e);
  };

  test('a scroll writes nothing until it settles, then re-measures once', async () => {
    panel.style.setProperty('--py', 'before');
    for (let i = 0; i < 5; i++) document.dispatchEvent(new Event('scroll'));
    expect(flush()).toBe(0);
    expect(panel.style.getPropertyValue('--py')).toBe('before');
    await new Promise(r => setTimeout(r, SETTLE_MS + 30));
    expect(flush()).toBe(1);
    expect(panel.style.getPropertyValue('--py')).not.toBe('before');
  });

  test('scrollend settles at once', () => {
    document.dispatchEvent(new Event('scroll'));
    document.dispatchEvent(new Event('scrollend'));
    expect(flush()).toBe(1);
  });

  test('the touch that starts a scroll does not light the lamp; a tap does', () => {
    panel.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch', clientX: 100, clientY: 300 } as any));
    expect(flush()).toBe(0);
    tap('touch');
    expect(flush()).toBe(1);
  });

  test('a scroll stops the lamp drifting', () => {
    tap('touch');
    expect(flush()).toBe(1);
    document.dispatchEvent(new Event('scroll'));
    expect(flush()).toBe(0);
  });

  test('mouse and keyboard clicks are not fingertips', () => {
    tap('mouse');
    tap('touch', 0, 0);
    expect(flush()).toBe(0);
  });
});

describe('Lighting with a mouse', () => {
  test('keeps up with the page while it scrolls', () => {
    fakeFrames();
    device(true);
    const host = document.createElement('div');
    document.body.append(host);
    const light = new Lighting(host);
    light.setPanels([host]);
    while (flush()) { /* first paint */ }
    document.dispatchEvent(new Event('scroll'));
    expect(flush()).toBe(1);
    light.destroy();
  });
});
