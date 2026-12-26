// ./Web_Toolkit/preview_check/src/lib/control-rules.mjs
/**
 * Pure rules over the controls described by control-probe.mjs: which are cut off by a container, which cover each other.
 *
 * Tuned for very few false positives. A control that is entirely hidden is treated as closed or off-canvas; one that sits
 * inside another (an icon button in a search field, a button on a stretched card link) is treated as deliberate.
 */

const MIN_PX = 4;
const CLIP_SHARE_X = 0.05;
const CLIP_SHARE_Y = 0.15; // an inline link's box is a little taller than its line, so vertical loss needs more
const OVERLAP_SHARE = 0.1;
const CONTAINED_SHARE = 0.95;

const width = (rect) => Math.max(0, rect.right - rect.left);
const height = (rect) => Math.max(0, rect.bottom - rect.top);
const area = (rect) => width(rect) * height(rect);
const intersect = (a, b) => ({ left: Math.max(a.left, b.left), top: Math.max(a.top, b.top), right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom) });
const round = (value) => Math.round(value);

function limit(rect, clip) {
  return {
    left: clip.limitsX ? Math.max(rect.left, clip.rect.left) : rect.left,
    right: clip.limitsX ? Math.min(rect.right, clip.rect.right) : rect.right,
    top: clip.limitsY ? Math.max(rect.top, clip.rect.top) : rect.top,
    bottom: clip.limitsY ? Math.min(rect.bottom, clip.rect.bottom) : rect.bottom
  };
}

/** The parts of a control that can be seen after every ancestor has clipped it. */
export function visibleRects(control) {
  return control.rects.map((rect) => control.clips.reduce(limit, rect)).filter((rect) => width(rect) > 0 && height(rect) > 0);
}

/** @returns {Array<{ type: 'clipped-control', selector: string, text: string, clippedBy: string, hiddenPx: { x: number, y: number } }>} */
export function findClippedControls(controls) {
  const found = [];
  for (const control of controls) {
    if (control.moving || visibleRects(control).length === 0) continue;
    let worst = null;
    for (const clip of control.clips) {
      if (clip.intentional) continue;
      for (const rect of control.rects) {
        const inside = intersect(rect, clip.rect);
        if ((clip.limitsX && width(inside) === 0) || (clip.limitsY && height(inside) === 0)) continue;
        const x = clip.hidesX ? width(rect) - width(inside) : 0;
        const y = clip.hidesY ? height(rect) - height(inside) : 0;
        const lostX = x >= MIN_PX && x >= width(rect) * CLIP_SHARE_X ? x : 0;
        const lostY = y >= MIN_PX && y >= height(rect) * CLIP_SHARE_Y ? y : 0;
        if (lostX + lostY > (worst ? worst.x + worst.y : 0)) worst = { x: lostX, y: lostY, by: clip.selector };
      }
    }
    if (worst) found.push({ type: 'clipped-control', selector: control.selector, text: control.text, clippedBy: worst.by, hiddenPx: { x: round(worst.x), y: round(worst.y) } });
  }
  return found;
}

function overlapOf(a, b) {
  let best = null;
  for (const first of a) {
    for (const second of b) {
      const shared = intersect(first, second);
      const w = width(shared);
      const h = height(shared);
      if (w < MIN_PX || h < MIN_PX) continue;
      const smaller = Math.min(area(first), area(second));
      const larger = Math.max(area(first), area(second));
      const share = (w * h) / smaller;
      if (share < OVERLAP_SHARE || h < Math.min(height(first), height(second)) * 0.25) continue;
      // One inside a clearly larger one is a composed control, not a collision.
      if (share >= CONTAINED_SHARE && larger >= smaller * 1.5) return null;
      if (!best || share > best.share) best = { w, h, share };
    }
  }
  return best;
}

/** @returns {Array<{ type: 'overlapping-controls', selector: string, text: string, overlaps: string, overlapsText: string, overlapPx: { width: number, height: number } }>} */
export function findOverlappingControls(controls) {
  const seen = controls.map(visibleRects);
  const found = [];
  for (let i = 0; i < controls.length; i += 1) {
    for (let j = i + 1; j < controls.length; j += 1) {
      const a = controls[i];
      const b = controls[j];
      if (a.layer !== b.layer || a.moving || b.moving || a.parents.includes(j) || b.parents.includes(i)) continue;
      if (a.href && a.href === b.href) continue; // image link and title link to the same page
      if (a.kind === 'input:range' && b.kind === 'input:range') continue; // two-thumb range
      const overlap = overlapOf(seen[i], seen[j]);
      if (overlap) found.push({ type: 'overlapping-controls', selector: a.selector, text: a.text, overlaps: b.selector, overlapsText: b.text, overlapPx: { width: round(overlap.w), height: round(overlap.h) } });
    }
  }
  return found;
}

export function analyzeControls(controls) {
  return [...findClippedControls(controls), ...findOverlappingControls(controls)];
}
