// ./Web_Toolkit/preview_check/src/lib/page-state.mjs
/**
 * Puts a loaded page into the state to be measured: `--open-details` expands every <details>, then each `--click`
 * selector is clicked in the order given. Shared by `layout` and `contrast`.
 */

const CLICK_TIMEOUT_MS = 3000;
const SETTLE_MS = 500;

export function pageStateFrom(flags = {}) {
  const raw = flags.click === undefined ? [] : [].concat(flags.click);
  if (raw.some((selector) => selector === true || String(selector).trim() === '')) throw new Error('--click needs a selector');
  const open = flags['open-details'];
  return { openDetails: open === true || ['1', 'true', 'yes', 'on'].includes(String(open ?? '').toLowerCase()), clicks: raw.map(String) };
}

/** @returns {Promise<boolean[]>} for each click selector, whether it was clicked on this page. */
export async function applyPageState(page, state) {
  if (state.openDetails) {
    await page.evaluate(() => {
      for (const details of document.querySelectorAll('details')) {
        // Details sharing a name close each other; drop it so every panel is measured.
        details.removeAttribute('name');
        details.open = true;
      }
    });
  }
  const clicked = [];
  for (const selector of state.clicks) {
    const target = page.locator(selector).first();
    // A selector may exist on only some routes, so a missing one is skipped here and reported when no route had it.
    const present = (await target.count()) > 0;
    clicked.push(present && await target.click({ timeout: CLICK_TIMEOUT_MS }).then(() => true, () => false));
  }
  if (state.openDetails || clicked.includes(true)) await page.waitForTimeout(SETTLE_MS);
  return clicked;
}

/** Selectors that were clicked on no page at all: that state was never checked, so say so. */
export function reportUnusedClicks(state, perPage) {
  const unused = state.clicks.filter((_, index) => !perPage.some((clicked) => clicked[index]));
  for (const selector of unused) process.stderr.write(`[preview-check] warning: --click "${selector}" matched no clickable element on any route; that state was not checked\n`);
  return unused;
}
