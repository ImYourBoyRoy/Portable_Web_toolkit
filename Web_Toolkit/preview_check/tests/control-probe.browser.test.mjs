/**
 * The control probe against real layouts in Chromium. Playwright belongs to sites, not to the toolkit, so this runs only when
 * PREVIEW_CHECK_PLAYWRIGHT_ROOT names a project that has it installed.
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import { withBrowser } from '../src/lib/browser.mjs';
import { collectControls } from '../src/lib/control-probe.mjs';
import { analyzeControls } from '../src/lib/control-rules.mjs';
import { applyPageState } from '../src/lib/page-state.mjs';

const root = process.env.PREVIEW_CHECK_PLAYWRIGHT_ROOT;
const button = (id, style = '') => `<button id="${id}" style="width:160px;height:44px;flex:none;${style}">${id}</button>`;
const row = (style, content) => `<div style="${style}">${content}</div>`;

const FLAGGED = {
  'overlap and clip in a card': [row('overflow:hidden;width:270px', row('display:flex', button('one') + button('two', 'margin-left:-30px'))), ['clipped-control #two'], ['overlapping-controls #one']],
  'cut off at the screen edge': [`<style>body{overflow-x:hidden}</style>${row('margin-left:280px', button('edge'))}`, ['clipped-control #edge'], []],
  'disabled but on show': [row('overflow:hidden;width:100px', button('off').replace('<button', '<button disabled') + '<style>:disabled{pointer-events:none;opacity:.5}</style>'), ['clipped-control #off'], []]
};
const CLEAN = {
  scroller: row('overflow:hidden;width:300px', row('overflow-x:auto;display:flex', button('a') + button('b') + button('c'))),
  carousel: `<div class="logo-carousel" style="overflow:hidden;width:300px">${row('display:flex', button('a') + button('b'))}</div>`,
  'moved track': row('overflow:hidden;width:300px', row('display:flex;transform:translateX(-40px)', button('a') + button('b'))),
  marquee: `<style>@keyframes m{to{translate:-50% 0}}</style>${row('overflow:hidden;width:300px', row('display:flex;animation:m 9s linear infinite', button('a') + button('b')))}`,
  'closed panel': row('overflow:hidden;height:0', button('a')),
  'collapsed panel': `<button aria-expanded="false" aria-controls="panel">more</button><div id="panel" style="overflow:hidden;height:30px">${button('a')}</div>`,
  'visually hidden': row('position:relative', `<a href="#main" style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0)">skip</a>${button('a')}`),
  'containing block outside the clip': row('position:relative', row('overflow:hidden;width:60px;height:60px', button('a', 'position:absolute;left:0'))),
  'field with icon button': row('position:relative;width:300px', `<input style="width:300px;height:44px;box-sizing:border-box">${button('go', 'position:absolute;right:4px;top:4px;width:36px;height:36px')}`),
  'stretched card link': row('position:relative;width:300px;height:200px', `<a href="/card" style="position:absolute;inset:0"></a>${button('buy', 'position:relative;margin:20px')}`),
  'fixed bar over content': button('a', 'display:block') + row('position:fixed;top:10px;left:20px', button('b')),
  'wrapped inline links': '<p style="width:200px;line-height:1.1">Some words then <a href="/a">a link that wraps over lines</a> and <a href="/b">another link here</a>.</p>',
  'ellipsis link': row('width:80px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap', '<a href="/a">a very long link label that is cut</a>'),
  'closed details': `<details><summary>more</summary>${row('overflow:hidden;width:100px', button('a'))}</details>`
};

test('control probe separates real layout bugs from deliberate patterns', { skip: root ? false : 'set PREVIEW_CHECK_PLAYWRIGHT_ROOT to a project with playwright' }, async (t) => {
  await withBrowser(root, async (browser) => {
    const page = await browser.newPage({ viewport: { width: 390, height: 800 } });
    const check = async (html, state) => {
      await page.setContent(`<!doctype html><html lang="en"><body style="margin:0">${html}</body></html>`);
      if (state) await applyPageState(page, state);
      return analyzeControls(await page.evaluate(collectControls)).map((issue) => `${issue.type} ${issue.selector.slice(issue.selector.lastIndexOf('#'))}`);
    };
    for (const [name, [html, clipped, overlapping]] of Object.entries(FLAGGED)) {
      await t.test(`flags: ${name}`, async () => assert.deepEqual(await check(html), [...clipped, ...overlapping]));
    }
    for (const [name, html] of Object.entries(CLEAN)) await t.test(`allows: ${name}`, async () => assert.deepEqual(await check(html), []));
    await t.test('--open-details exposes a problem inside a closed panel', async () => {
      assert.deepEqual(await check(CLEAN['closed details'], { openDetails: true, clicks: [] }), ['clipped-control #a']);
    });
  });
});
