// ./Web_Toolkit/site_readiness/src/lib/font-step.mjs
/**
 * Runs the font-loading analysis against a built site and/or a live URL and shapes the result as a readiness step.
 */

import { analyzeFontLoading, loadDistSource, loadLiveSource } from './font-loading.mjs';

export async function runFontChecks({ distPath = '', liveUrl = '', profile = null, fetchImpl } = {}) {
  const results = [];
  if (distPath) {
    const origin = profile?.hosts?.production?.[0] ? `https://${profile.hosts.production[0]}` : undefined;
    results.push(await analyzeFontLoading(loadDistSource(distPath, origin ? { siteOrigin: origin } : {}), { profile }));
  }
  if (liveUrl) {
    try {
      results.push(await analyzeFontLoading(loadLiveSource(liveUrl, fetchImpl ? { fetchImpl } : {}), { profile }));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      results.push({
        status: 'warn',
        findings: [],
        issues: [`Live font check could not read ${liveUrl}: ${message}`],
        summary: { source: 'live', location: liveUrl, pagesChecked: 0, fontFaces: 0, webFontFamilies: [], hasHeadersFile: true },
      });
    }
  }
  return results;
}

export async function fontLoadingStep({ distPath = '', liveUrl = '', profile = null } = {}) {
  const results = await runFontChecks({ distPath, liveUrl, profile });
  const issues = results.flatMap((result) => result.issues.map((issue) => (results.length > 1 ? `(${result.summary.source}) ${issue}` : issue)));
  const status = results.some((result) => result.status === 'fail') ? 'fail' : issues.length ? 'warn' : 'pass';
  return { id: 'font-loading', status, issues, report: results.map(({ status: _s, issues: _i, ...rest }) => rest) };
}
