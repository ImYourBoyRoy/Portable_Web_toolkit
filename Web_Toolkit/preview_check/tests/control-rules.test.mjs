import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeControls, findClippedControls, findOverlappingControls } from '../src/lib/control-rules.mjs';

const rect = (left, top, width, height) => ({ left, top, right: left + width, bottom: top + height });
const control = (selector, box, extra = {}) => ({ selector, text: selector, kind: 'button', href: null, moving: false, layer: 0, parents: [], rects: [].concat(box), clips: [], ...extra });
const card = (box, extra = {}) => ({ selector: '.card', rect: box, limitsX: true, limitsY: true, hidesX: true, hidesY: true, intentional: false, ...extra });

test('the phone-width bug: two buttons overlap and the second is cut off by its card', () => {
  const clips = [card(rect(33, 777, 324, 1030))];
  const issues = analyzeControls([control('#download', rect(57, 1735, 184, 48), { clips }), control('#copy', rect(213, 1735, 160, 48), { clips })]);
  assert.deepEqual(issues, [
    { type: 'clipped-control', selector: '#copy', text: '#copy', clippedBy: '.card', hiddenPx: { x: 16, y: 0 } },
    { type: 'overlapping-controls', selector: '#download', text: '#download', overlaps: '#copy', overlapsText: '#copy', overlapPx: { width: 28, height: 48 } }
  ]);
});

test('clipping ignores rounding, fully hidden controls, carousels and scrollers', () => {
  const box = rect(0, 0, 100, 100);
  const clipped = (controlBox, extra) => findClippedControls([control('#x', controlBox, { clips: [card(box, extra)] })]).length;
  assert.equal(clipped(rect(20, 10, 100, 40)), 1);
  assert.equal(clipped(rect(3, 10, 100, 40)), 0, 'a few pixels');
  assert.equal(clipped(rect(150, 10, 100, 40)), 0, 'a closed or off-canvas control');
  assert.equal(clipped(rect(20, 10, 100, 40), { intentional: true }), 0);
  assert.equal(clipped(rect(20, 10, 100, 40), { hidesX: false }), 0, 'reachable by scrolling');
});

test('overlap ignores composed controls, other layers, same targets, wrapped links and dual ranges', () => {
  const overlaps = (a, b) => findOverlappingControls([a, b]).length;
  const button = rect(0, 0, 100, 40);
  assert.equal(overlaps(control('#a', button), control('#b', rect(80, 0, 100, 40))), 1);
  assert.equal(overlaps(control('#a', button), control('#b', button)), 1, 'one button exactly on top of another');
  assert.equal(overlaps(control('#a', button), control('#b', rect(98, 0, 100, 40))), 0, 'touching');
  assert.equal(overlaps(control('#a', button), control('#icon', rect(70, 8, 24, 24))), 0, 'icon inside a field');
  assert.equal(overlaps(control('#a', button), control('#b', rect(80, 0, 100, 40), { layer: 1 })), 0, 'sticky bar over the page');
  assert.equal(overlaps(control('#a', button), control('#b', rect(50, 0, 100, 40), { parents: [0] })), 0, 'nested');
  assert.equal(overlaps(control('#a', button, { href: '/x' }), control('#b', rect(50, 0, 100, 40), { href: '/x' })), 0);
  const range = { kind: 'input:range' };
  assert.equal(overlaps(control('#min', button, range), control('#max', button, range)), 0);
  const wrapped = control('#wrapped', [rect(200, 0, 100, 20), rect(0, 20, 80, 20)]);
  assert.equal(overlaps(wrapped, control('#inline', rect(90, 20, 60, 20))), 0, 'line boxes, not the bounding box');
});

test('overlap is judged on what is visible after clipping', () => {
  const clips = [card(rect(0, 0, 90, 100))];
  assert.equal(findOverlappingControls([control('#a', rect(0, 0, 100, 40), { clips }), control('#b', rect(92, 0, 100, 40))]).length, 0);
});
