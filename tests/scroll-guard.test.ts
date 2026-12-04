import { describe, expect, test } from 'bun:test';
import { shouldRestoreScroll, type ScrollJump } from '../src/scroll-guard';

/** The iPhone case: at rest near the bottom, a tap 0.6 s ago, a DOM change from a Home Assistant update 0.2 s ago, then 860 px up. */
const jump: ScrollJump = { delta: -860, msSinceInput: 600, msSinceTap: 600, msSinceUpdate: 200, msSinceScroll: 5000, msSinceRestore: Infinity, intended: false, touching: false, dragging: false };

describe('shouldRestoreScroll', () => {
  test('restores the jump seen on the iPhone', () => {
    expect(shouldRestoreScroll(jump)).toBe(true);
    expect(shouldRestoreScroll({ ...jump, delta: 860 })).toBe(true);
  });
  test('only jumps of more than 400 px', () => {
    expect(shouldRestoreScroll({ ...jump, delta: -400 })).toBe(false);
    expect(shouldRestoreScroll({ ...jump, delta: -401 })).toBe(true);
    expect(shouldRestoreScroll({ ...jump, delta: 0 })).toBe(false);
  });
  test('never with user input in the last 150 ms', () => {
    expect(shouldRestoreScroll({ ...jump, msSinceInput: 0 })).toBe(false);
    expect(shouldRestoreScroll({ ...jump, msSinceInput: 150 })).toBe(false);
    expect(shouldRestoreScroll({ ...jump, msSinceInput: 151 })).toBe(true);
  });
  test('never while a finger is on the screen, however long ago it landed', () => {
    expect(shouldRestoreScroll({ ...jump, touching: true, msSinceInput: 5000 })).toBe(false);
  });
  test('only 150–2000 ms after a tap (every jump seen came 0.4–1.3 s after one)', () => {
    expect(shouldRestoreScroll({ ...jump, msSinceTap: 150 })).toBe(false);
    expect(shouldRestoreScroll({ ...jump, msSinceTap: 151 })).toBe(true);
    expect(shouldRestoreScroll({ ...jump, msSinceTap: 2000 })).toBe(true);
    expect(shouldRestoreScroll({ ...jump, msSinceTap: 2001 })).toBe(false);
    // VoiceOver, find-in-page, scroll restoration: no tap at all.
    expect(shouldRestoreScroll({ ...jump, msSinceTap: Infinity })).toBe(false);
  });
  test('only within 1500 ms of a Flatwhite update', () => {
    expect(shouldRestoreScroll({ ...jump, msSinceUpdate: 1500 })).toBe(true);
    expect(shouldRestoreScroll({ ...jump, msSinceUpdate: 1501 })).toBe(false);
    expect(shouldRestoreScroll({ ...jump, msSinceUpdate: Infinity })).toBe(false);
  });
  test("never for Flatwhite's own scrolls or during a Customise drag", () => {
    expect(shouldRestoreScroll({ ...jump, intended: true })).toBe(false);
    expect(shouldRestoreScroll({ ...jump, dragging: true })).toBe(false);
  });
  test('only from a page at rest, so a fast fling or an animated scroll-to-top is left alone', () => {
    expect(shouldRestoreScroll({ ...jump, msSinceScroll: 16 })).toBe(false);
    expect(shouldRestoreScroll({ ...jump, msSinceScroll: 150 })).toBe(true);
  });
  test('once: not again within 1500 ms of a restore (nor for the restore itself)', () => {
    expect(shouldRestoreScroll({ ...jump, msSinceRestore: 16 })).toBe(false);
    expect(shouldRestoreScroll({ ...jump, msSinceRestore: 1500 })).toBe(false);
    expect(shouldRestoreScroll({ ...jump, msSinceRestore: 1501 })).toBe(true);
  });
});
