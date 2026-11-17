// ./Web_Toolkit/site_readiness/src/commands/fonts.mjs
/**
 * Standalone font-loading check: `site-readiness fonts --dist <dir> [--url <live-url>] [--json]`.
 */

import fs from 'node:fs';
import path from 'node:path';
import { loadSiteProfileContext } from '../../../shared/lib/context.mjs';
import { PORTABLE_ROOT } from '../lib/exec.mjs';
import { resolveFontDist } from '../lib/font-loading.mjs';
import { runFontChecks } from '../lib/font-step.mjs';

export async function runFonts(flags = {}) {
  let profile = null;
  let projectRoot = path.resolve(String(flags['project-root'] || process.cwd()));
  if (flags['site-profile']) {
    const context = loadSiteProfileContext({ portableRoot: PORTABLE_ROOT, flags, requireProfile: true, validateProfile: false });
    profile = context.profile;
    projectRoot = flags['project-root'] ? projectRoot : context.projectRoot;
  }
  const distPath = flags.dist
    ? path.resolve(String(flags.dist))
    : resolveFontDist(projectRoot);
  const liveUrl = flags.url ? String(flags.url) : '';

  if (!liveUrl && (!distPath || !fs.existsSync(distPath))) {
    console.error('[site-readiness fonts] No built site found. Build first, or pass --dist <dir> or --url <live-url>.');
    return 1;
  }

  const results = await runFontChecks({ distPath: liveUrl && !flags.dist ? '' : distPath, liveUrl, profile });
  if (flags.json) {
    console.log(JSON.stringify(results, null, 2));
  } else {
    console.log('\nSite readiness: font loading');
    for (const result of results) {
      const summary = result.summary;
      console.log(`- ${summary.source}: ${summary.location} (${summary.pagesChecked} page(s), ${summary.fontFaces} @font-face rule(s))`);
      if (!result.findings.length) console.log('  [PASS] fonts are preloaded, cached, swap-safe, metric-matched and self-hosted');
      for (const finding of result.findings) console.warn(`  [WARN] [${finding.rule}] ${finding.message}`);
    }
  }
  const failed = results.some((result) => result.status === 'fail');
  if (failed) return 1;
  return results.some((result) => result.status === 'warn') ? 2 : 0;
}
