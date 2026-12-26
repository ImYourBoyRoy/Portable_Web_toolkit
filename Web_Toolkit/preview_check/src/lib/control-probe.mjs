// ./Web_Toolkit/preview_check/src/lib/control-probe.mjs
/**
 * Runs in the page: describes every visible interactive control so control-rules.mjs can judge clipping and overlap.
 *
 * Self-contained on purpose (Playwright serializes it). It only gathers facts:
 *   rects    one box per line for inline links (a wrapped link's bounding box covers text that is not the link)
 *   clips    ancestors that hide overflow and really clip this element (containing blocks are respected), each flagged
 *            `intentional` for carousels, marquees, ellipsis text and collapsed panels
 *   layer    nearest fixed/sticky/absolute ancestor; controls in different layers overlap by design (sticky bars, menus)
 *   parents  indexes of controls that contain this one
 */
export function collectControls() {
  const CONTROLS = 'a[href],button,input:not([type="hidden"]),select,textarea,summary,[role="button"],[role="link"],[role="tab"],[role="switch"],[role="checkbox"],[role="radio"],[role="menuitem"],[role="combobox"]';
  const MOVING = /carousel|marquee|ticker|slider|swiper|splide|slick|embla/i;
  const root = document.documentElement;
  const styles = new Map();
  const styleOf = (el) => {
    if (!styles.has(el)) styles.set(el, getComputedStyle(el));
    return styles.get(el);
  };
  const box = (rect) => ({ left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom });
  const classesOf = (el) => (typeof el.className === 'string' ? el.className.trim().split(/\s+/).filter(Boolean) : []);
  const nameOf = (el) => (el.id ? `${el.tagName.toLowerCase()}#${el.id}` : `${el.tagName.toLowerCase()}${classesOf(el).slice(0, 2).map((name) => `.${name}`).join('')}`);
  const selectorOf = (el) => {
    if (el.id) return nameOf(el);
    const anchor = el.parentElement?.closest('[id]') ?? el.parentElement;
    return anchor && anchor !== document.body && anchor !== root ? `${nameOf(anchor)} ${nameOf(el)}` : nameOf(el);
  };

  const animated = new Set();
  for (const animation of document.getAnimations()) {
    const kind = animation.timeline?.constructor?.name ?? '';
    if (kind === 'ScrollTimeline' || kind === 'ViewTimeline' || animation.effect?.getComputedTiming?.().iterations === Infinity) animated.add(animation.effect?.target);
  }
  const collapsed = new Set();
  for (const toggle of document.querySelectorAll('[aria-expanded="false"][aria-controls]')) {
    for (const id of toggle.getAttribute('aria-controls').split(/\s+/)) collapsed.add(document.getElementById(id));
  }

  const establishes = (style, position) => {
    const transformed = style.transform !== 'none' || style.translate !== 'none' || style.scale !== 'none' || style.rotate !== 'none' || style.perspective !== 'none'
      || style.filter !== 'none' || (style.backdropFilter ?? 'none') !== 'none' || /paint|layout|strict|content/.test(style.contain) || /transform|filter|perspective/.test(style.willChange);
    return transformed || (position === 'absolute' && style.position !== 'static');
  };
  const movesContent = (el) => {
    const style = styleOf(el);
    if (animated.has(el) || MOVING.test(classesOf(el).join(' ')) || MOVING.test(el.getAttribute('aria-roledescription') ?? '')) return true;
    if (style.scrollSnapType !== 'none') return true;
    const matrix = style.transform === 'none' ? null : new DOMMatrixReadOnly(style.transform);
    return Boolean(matrix && (Math.abs(matrix.e) > 1 || Math.abs(matrix.f) > 1));
  };

  const clipsFor = (el) => {
    const clips = [];
    let position = styleOf(el).position;
    let intentional = movesContent(el);
    let scrollX = false;
    let scrollY = false;
    for (let node = el.parentElement; node && node !== document.body && node !== root; node = node.parentElement) {
      const style = styleOf(node);
      intentional = intentional || movesContent(node) || collapsed.has(node) || style.textOverflow === 'ellipsis' || (style.webkitLineClamp ?? 'none') !== 'none';
      if ((position === 'absolute' || position === 'fixed') && !establishes(style, position)) continue;
      position = style.position;
      const hides = (value) => value === 'hidden' || value === 'clip';
      const scrolls = (value) => value === 'auto' || value === 'scroll';
      if (style.overflowX === 'visible' && style.overflowY === 'visible') continue;
      const outer = node.getBoundingClientRect();
      const left = outer.left + node.clientLeft;
      const top = outer.top + node.clientTop;
      clips.push({
        selector: selectorOf(node),
        rect: { left, top, right: left + node.clientWidth, bottom: top + node.clientHeight },
        limitsX: style.overflowX !== 'visible',
        limitsY: style.overflowY !== 'visible',
        // Past a scroller the content is reachable by scrolling, so nothing further out hides it.
        hidesX: hides(style.overflowX) && !scrollX,
        hidesY: hides(style.overflowY) && !scrollY,
        intentional
      });
      scrollX = scrollX || scrolls(style.overflowX);
      scrollY = scrollY || scrolls(style.overflowY);
    }
    // overflow-x hidden on html/body hides content at the screen edge without widening the document.
    const pageHides = [root, document.body].find((node) => ['hidden', 'clip'].includes(styleOf(node).overflowX));
    if (pageHides && position !== 'fixed') {
      clips.push({ selector: nameOf(pageHides), rect: { left: 0, top: -1e9, right: root.clientWidth, bottom: 1e9 }, limitsX: true, limitsY: false, hidesX: !scrollX, hidesY: false, intentional });
    }
    return clips;
  };

  const layers = new Map();
  const layerOf = (el) => {
    for (let node = el; node && node !== document.body && node !== root; node = node.parentElement) {
      const { position } = styleOf(node);
      if (position === 'fixed' || position === 'sticky' || (position === 'absolute' && node !== el) || node.matches('dialog,[popover],[role="dialog"],[role="menu"],[role="listbox"]')) {
        if (!layers.has(node)) layers.set(node, layers.size + 1);
        return layers.get(node);
      }
    }
    return 0;
  };

  const visible = (el) => {
    if (!el.checkVisibility({ visibilityProperty: true, opacityProperty: true, contentVisibilityAuto: false })) return false;
    if (el.closest('[aria-hidden="true"],[inert]')) return false;
    // pointer-events none marks a decorative or inactive layer, except on a disabled control, which is still on show.
    if (styleOf(el).pointerEvents === 'none' && !el.matches(':disabled,[aria-disabled="true"]')) return false;
    let opacity = 1;
    for (let node = el; node; node = node.parentElement) {
      const style = styleOf(node);
      opacity *= Number(style.opacity);
      // Visually hidden text: clip: rect(0 0 0 0), clip-path: inset(50%), or a 1px box.
      if (/^rect\(0(px)?,? 0(px)?,? 0(px)?,? 0(px)?\)$/.test(style.clip) || /^inset\((50|100)%/.test(style.clipPath)) return false;
    }
    if (opacity < 0.05) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 2 && rect.height > 2 && rect.right > 0 && rect.bottom + scrollY > 0;
  };

  const elements = [...document.querySelectorAll(CONTROLS)].filter(visible);
  const indexOf = new Map(elements.map((el, index) => [el, index]));
  return elements.map((el) => {
    const parents = [];
    for (let node = el.parentElement; node; node = node.parentElement) if (indexOf.has(node)) parents.push(indexOf.get(node));
    const inline = styleOf(el).display === 'inline';
    const rects = (inline ? [...el.getClientRects()] : [el.getBoundingClientRect()]).map(box).filter((rect) => rect.right - rect.left > 1 && rect.bottom - rect.top > 1);
    return {
      selector: selectorOf(el),
      text: (el.innerText || el.getAttribute('aria-label') || el.getAttribute('name') || '').replace(/\s+/g, ' ').trim().slice(0, 40),
      kind: el.tagName === 'INPUT' ? `input:${el.type}` : el.tagName.toLowerCase(),
      href: el.tagName === 'A' ? el.href : null,
      moving: animated.has(el),
      layer: layerOf(el),
      parents,
      rects,
      clips: clipsFor(el)
    };
  });
}
