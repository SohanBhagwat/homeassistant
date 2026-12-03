import { afterAll, describe, expect, test } from 'bun:test';
import { GlobalRegistrator } from '@happy-dom/global-registrator';

// A minimal DOM for this file only; src modules are imported after it exists.
GlobalRegistrator.register({ url: 'http://localhost/' });
afterAll(() => GlobalRegistrator.unregister());
const { setAttr, setChildren, setStyleProp, setText } = await import('../src/types');

/** The node additions, removals and text changes `act` causes under `root`. */
function domChanges(root: Node, act: () => void) {
  const mo = new MutationObserver(() => {});
  mo.observe(root, { childList: true, subtree: true, characterData: true });
  act();
  const records = mo.takeRecords();
  mo.disconnect();
  return records.length;
}

describe('setText', () => {
  test('writes when the text differs', () => {
    const p = document.createElement('p');
    setText(p, 'a');
    expect(p.textContent).toBe('a');
    setText(p, 'b');
    expect(p.textContent).toBe('b');
  });
  test('leaves the DOM untouched when the text is the same', () => {
    const p = document.createElement('p');
    p.textContent = 'same';
    const node = p.firstChild;
    expect(domChanges(p, () => setText(p, 'same'))).toBe(0);
    expect(p.firstChild).toBe(node);
  });
});

describe('setChildren', () => {
  test('builds on first use and again only when the key changes', () => {
    const ul = document.createElement('ul');
    let builds = 0;
    const build = (n: number) => () => { builds++; return Array.from({ length: n }, () => document.createElement('li')); };
    setChildren(ul, '2', build(2));
    expect(ul.children.length).toBe(2);
    const first = ul.firstChild;
    expect(domChanges(ul, () => setChildren(ul, '2', build(2)))).toBe(0);
    expect(ul.firstChild).toBe(first);
    expect(builds).toBe(1);
    setChildren(ul, '3', build(3));
    expect(ul.children.length).toBe(3);
    expect(builds).toBe(2);
  });
  test('keys are per parent', () => {
    const a = document.createElement('div'), b = document.createElement('div');
    setChildren(a, 'k', () => [document.createElement('i')]);
    setChildren(b, 'k', () => [document.createElement('b')]);
    expect(b.firstElementChild?.tagName).toBe('B');
  });
  test('accepts strings', () => {
    const d = document.createElement('div');
    setChildren(d, 'x', () => ['hello ', document.createElement('b')]);
    expect(d.textContent).toBe('hello ');
    expect(d.childNodes.length).toBe(2);
  });
  test('setText on the same parent forgets the key, so the next setChildren rebuilds', () => {
    const d = document.createElement('div');
    setChildren(d, 'k', () => [document.createElement('b')]);
    setText(d, 'plain');
    setChildren(d, 'k', () => [document.createElement('b')]);
    expect(d.firstElementChild?.tagName).toBe('B');
  });
});

describe('setAttr / setStyleProp', () => {
  test('write only when different', () => {
    const d = document.createElement('div');
    const mo = new MutationObserver(() => {});
    mo.observe(d, { attributes: true });
    setAttr(d, 'aria-label', 'x');
    setAttr(d, 'aria-label', 'x');
    setStyleProp(d, '--h', '10%');
    setStyleProp(d, '--h', '10%');
    expect(mo.takeRecords().length).toBe(2);
    mo.disconnect();
    expect(d.getAttribute('aria-label')).toBe('x');
    expect(d.style.getPropertyValue('--h')).toBe('10%');
  });
});
