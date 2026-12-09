import { describe, it, expect } from 'vitest';
import { closeOnBackdrop } from '../public/dialog-close.js';

// A stand-in dialog: Node's EventTarget plus a close() that counts.
function fakeDialog() {
  const d = new EventTarget();
  d.closed = 0;
  d.close = () => { d.closed++; };
  return d;
}
const fire = (d, type, target) => {
  const e = new Event(type);
  Object.defineProperty(e, 'target', { value: target });
  d.dispatchEvent(e);
};
const inside = {}; // anything in the dialog, e.g. a tag suggestion

describe('closing a photo window by clicking around it', () => {
  it('closes when the click starts and ends on the dimmed area', () => {
    const d = fakeDialog();
    closeOnBackdrop(d);
    fire(d, 'pointerdown', d); fire(d, 'click', d);
    expect(d.closed).toBe(1);
  });

  it('stays open when picking a tag suggestion ends up reported on the window itself', () => {
    const d = fakeDialog();
    closeOnBackdrop(d);
    fire(d, 'pointerdown', inside); fire(d, 'click', d);
    expect(d.closed).toBe(0);
  });

  it('stays open for clicks inside the window', () => {
    const d = fakeDialog();
    closeOnBackdrop(d);
    fire(d, 'pointerdown', d); fire(d, 'click', inside);
    fire(d, 'pointerdown', inside); fire(d, 'click', inside);
    expect(d.closed).toBe(0);
  });
});
