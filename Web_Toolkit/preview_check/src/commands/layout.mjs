// ./Web_Toolkit/preview_check/src/commands/layout.mjs
/**
 * `preview-check layout`: find layout breakage at phone, tablet and desktop widths.
 *
 * Purpose: catch the bugs that only show on small screens before they ship:
 *   - horizontal overflow, such as a `1fr` grid stretched by a `white-space: nowrap` code block
 *   - a button, link or field partly cut off by a container with overflow hidden (the document itself does not overflow)
 *   - two controls whose boxes cover each other
 * `--open-details` and `--click` check an expanded state. Routes run a few at a time; the report order is fixed.
 * Exit codes: 0 clean; 2 a problem found; 1 failure.
 */

import path from 'node:path';
import { parseRoutes, resolveBase, withBrowser } from '../lib/browser.mjs';
import { collectControls } from '../lib/control-probe.mjs';
import { analyzeControls } from '../lib/control-rules.mjs';
import { applyPageState, pageStateFrom, reportUnusedClicks } from '../lib/page-state.mjs';
import { mapPool, resolveConcurrency } from '../lib/pool.mjs';

const DEFAULT_WIDTHS = [375, 768, 1440];
const MAX_ISSUES_PER_PAGE = 12;

/** Runs in the page. */
function measureOverflow(viewportWidth) {
  const scrollWidth = document.documentElement.scrollWidth;
  const offenders = [];
  if (scrollWidth > viewportWidth + 1) {
    // Fixed overlays (off-canvas menus, backgrounds) never widen the document, so skip their subtrees.
    const insideFixed = (node) => {
      for (let cursor = node; cursor && cursor !== document.body; cursor = cursor.parentElement) {
        if (getComputedStyle(cursor).position === 'fixed') return true;
      }
      return false;
    };
    for (const el of document.querySelectorAll('body *')) {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.right > viewportWidth + 1 && !insideFixed(el)) {
        offenders.push(`${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? `.${el.className.trim().split(/\s+/).slice(0, 2).join('.')}` : ''} right=${Math.round(rect.right)}`);
        if (offenders.length >= 12) break;
      }
    }
  }
  return { scrollWidth, overflow: scrollWidth > viewportWidth + 1, offenders };
}

function parseWidths(flags) {
  const list = String(flags.widths ?? flags.width ?? DEFAULT_WIDTHS.join(',')).split(',').map((item) => Number(item.trim()));
  if (list.some((width) => !Number.isInteger(width) || width < 1)) throw new Error('--widths needs whole pixel values, for example --widths 390,768');
  return list;
}

export async function runLayoutCheck(flags = {}) {
  const projectRoot = path.resolve(String(flags['project-root'] || process.cwd()));
  const base = resolveBase(flags);
  const routes = parseRoutes(flags.routes);
  const widths = parseWidths(flags);
  const state = pageStateFrom(flags);
  const concurrency = resolveConcurrency(flags);
  const tasks = widths.flatMap((width) => routes.map((route) => ({ width, route })));

  const results = await withBrowser(projectRoot, (browser) => mapPool(tasks, concurrency, async ({ route, width }) => {
    // A plain (non-mobile) viewport keeps innerWidth fixed, so overflow is measurable instead of widening the layout viewport.
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    try {
      const page = await context.newPage();
      await page.goto(`${base}${route}`, { waitUntil: 'load' });
      await page.waitForTimeout(Number(flags['settle-ms'] || 600));
      const clicked = await applyPageState(page, state);
      const overflow = await page.evaluate(measureOverflow, width);
      // Entrance and scroll-driven transforms move boxes; reduced motion shows where controls really rest.
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.waitForTimeout(100);
      const issues = analyzeControls(await page.evaluate(collectControls));
      return { clicked, result: { route, width, ...overflow, issueCount: issues.length, issues: issues.slice(0, MAX_ISSUES_PER_PAGE) } };
    } finally {
      await context.close();
    }
  }));

  const unusedClicks = reportUnusedClicks(state, results.map((entry) => entry.clicked));
  const failed = results.map((entry) => entry.result).filter((result) => result.overflow || result.issueCount > 0);
  console.log(JSON.stringify({ schemaVersion: 'preview-check-layout-v1', base, status: failed.length ? 'fail' : 'pass', checked: results.length, ...(unusedClicks.length ? { unusedClicks } : {}), failed }, null, 2));
  return failed.length ? 2 : 0;
}
