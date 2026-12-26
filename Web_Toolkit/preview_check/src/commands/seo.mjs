// ./Web_Toolkit/preview_check/src/commands/seo.mjs
/**
 * `preview-check seo`: deterministic on-page SEO audit of a preview or live site.
 *
 * Renders each route (so client-injected tags are seen), extracts title/description/canonical/robots/lang/h1/OG/Twitter (tag lengths and the og:image's size and shape, per opengraph.xyz's limits)/
 * JSON-LD/hreflang/image sizing, checks internal links (HEAD, redirects not followed), and prints one line per CAUSE.
 * An internal link that redirects to another site (a download route, for example) is deliberate: those share one INFO line.
 * Pages and links are checked a few at a time (`--concurrency`); the report order is fixed.
 * Complements discovery-doctor (sitemap/robots/llms/headers) and WCAGate (accessibility); it does not do keyword or
 * content-strategy work, which needs Search Console data.
 * Exit codes: 0 no errors; 2 errors found; 1 failure.
 */

import { imageInfoFromBytes } from '../../../shared/lib/image-info.mjs';
import { routesFromSitemap } from '../../../shared/lib/sitemap.mjs';
import { parseRoutes, resolveBase, withBrowser } from '../lib/browser.mjs';
import { mapPool, resolveConcurrency } from '../lib/pool.mjs';
import { analyzeLinks, analyzePages, renderIssues } from '../lib/seo-rules.mjs';

/** Runs in the page. */
function collectPage() {
  const meta = (selector) => document.querySelector(selector)?.getAttribute('content')?.trim() ?? '';
  const og = {};
  for (const node of document.querySelectorAll('meta[property^="og:"]')) og[node.getAttribute('property')] = node.getAttribute('content')?.trim() ?? '';
  const jsonLd = [...document.querySelectorAll('script[type="application/ld+json"]')].map((node) => {
    try { const data = JSON.parse(node.textContent); return { ok: true, type: Array.isArray(data) ? data[0]?.['@type'] : data['@type'] }; } catch { return { ok: false }; }
  });
  const images = [...document.querySelectorAll('img')];
  return {
    title: document.title.trim(),
    description: meta('meta[name="description"]'),
    canonical: document.querySelector('link[rel="canonical"]')?.getAttribute('href')?.trim() ?? '',
    robots: meta('meta[name="robots"]'),
    lang: document.documentElement.getAttribute('lang') ?? '',
    h1: document.querySelectorAll('h1').length,
    og,
    twitterCard: meta('meta[name="twitter:card"]'),
    twitter: { title: meta('meta[name="twitter:title"]'), description: meta('meta[name="twitter:description"]'), image: meta('meta[name="twitter:image"]') },
    jsonLd,
    hreflang: [...document.querySelectorAll('link[rel="alternate"][hreflang]')].map((node) => node.getAttribute('href') ?? ''),
    images: { total: images.length, unsized: images.filter((img) => !(img.getAttribute('width') && img.getAttribute('height')) && !img.closest('picture, svg')).length },
    links: [...new Set([...document.querySelectorAll('a[href]')].map((a) => a.getAttribute('href')).filter((href) => href && !/^(mailto:|tel:|javascript:|#)/.test(href)))]
  };
}

const IMAGE_FETCH_LIMIT_BYTES = 8 * 1024 * 1024;

/** Byte size and pixel dimensions of one og:image, or { error } when it cannot be read. One fetch per distinct URL. */
async function readOgImage(url) {
  try {
    const response = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(20_000), headers: { 'user-agent': 'portable-preview-check/1.0' } });
    if (!response.ok) return { error: `HTTP ${response.status}` };
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length > IMAGE_FETCH_LIMIT_BYTES) return { bytes: bytes.length };
    return { bytes: bytes.length, ...(imageInfoFromBytes(bytes) ?? {}) };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

export async function runSeo(flags = {}) {
  const projectRoot = flags['project-root'] ? String(flags['project-root']) : process.cwd();
  const base = resolveBase(flags);
  const origin = new URL(base).origin;
  const concurrency = resolveConcurrency(flags);
  let routes = parseRoutes(flags.routes);
  if (flags.sitemap) {
    const found = await routesFromSitemap({ baseUrl: base, source: typeof flags.sitemap === 'string' ? flags.sitemap : undefined, limit: Number(flags['max-routes'] || 60) });
    routes = found.routes;
    process.stderr.write(`sitemap ${found.source}: ${routes.length} route(s)${found.truncated ? ' (truncated; raise --max-routes)' : ''}\n`);
  }

  const pages = await withBrowser(projectRoot, async (browser) => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    return mapPool(routes, concurrency, async (route) => {
      const page = await context.newPage();
      try {
        const response = await page.goto(`${base}${route}`, { waitUntil: 'load' });
        if (response && response.status() >= 400) return { route, status: response.status() };
        await page.waitForTimeout(Number(flags['settle-ms'] || 300));
        return { route, ...await page.evaluate(collectPage) };
      } finally {
        await page.close();
      }
    });
  });

  const linkSources = new Map();
  for (const { route, links } of pages) {
    for (const href of links ?? []) {
      let target;
      try { target = new URL(href, `${base}${route}`); } catch { continue; }
      if (target.origin !== origin) continue;
      const key = `${target.pathname}${target.search}`;
      linkSources.set(key, [...(linkSources.get(key) ?? []), route]);
    }
  }

  const imageProblems = new Map();
  if (flags['skip-images'] !== true) {
    const cache = new Map();
    for (const entry of pages) {
      const url = entry.og?.['og:image'];
      if (entry.status || !url || !/^https?:\/\//.test(url)) continue;
      if (!cache.has(url)) cache.set(url, readOgImage(url));
      const info = await cache.get(url);
      if (info.error) imageProblems.set(entry.route, `${url} (${info.error})`);
      else entry.ogImage = info;
    }
  }

  const unreachable = pages.filter((entry) => entry.status);
  const issues = analyzePages(pages.filter((entry) => !entry.status), { canonicalHost: flags['canonical-host'] ? String(flags['canonical-host']) : undefined, expectIndexable: flags['allow-noindex'] !== true });
  if (imageProblems.size > 0) issues.push({ id: 'og-image-unreachable', severity: 'warn', message: 'og:image could not be fetched to check its size and shape', pages: [...imageProblems].map(([route, detail]) => ({ route, detail })) });
  for (const entry of unreachable) issues.unshift({ id: 'route-status', severity: 'error', message: `route returned HTTP ${entry.status}`, pages: [{ route: entry.route }] });

  if (flags['skip-links'] !== true) {
    const targets = [...linkSources.entries()].slice(0, Number(flags['max-links'] || 300));
    const checkLink = async ([target, from]) => {
      let status = 0;
      let location;
      try {
        const response = await fetch(`${origin}${target}`, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(15_000) });
        status = response.status;
        location = response.headers.get('location') ?? undefined;
        if (status === 405 || status === 501) { const get = await fetch(`${origin}${target}`, { redirect: 'manual', signal: AbortSignal.timeout(15_000) }); status = get.status; location = get.headers.get('location') ?? location; }
      } catch { status = 0; }
      return { target, status, location, from: [...new Set(from)] };
    };
    // Links under one section (/software/app/...) go one after another: the first fills the site's cache for the rest, so
    // download routes that look something up do not all look it up at once.
    const sections = Map.groupBy(targets, ([target]) => target.split('?')[0].split('/').slice(0, 3).join('/'));
    const checkedSections = await mapPool([...sections.values()], concurrency, async (group) => {
      const results = [];
      for (const entry of group) results.push(await checkLink(entry));
      return results;
    });
    const checked = checkedSections.flat();
    // A preview may redirect to its own production host; that is still this site, not an external download.
    const siteHosts = [origin, ...(flags['canonical-host'] ? [`https://${flags['canonical-host']}`] : []), ...pages.map((entry) => entry.canonical)]
      .flatMap((url) => { try { return [new URL(url).host]; } catch { return []; } });
    issues.push(...analyzeLinks(checked, { siteHosts }));
  }

  process.stdout.write(renderIssues(issues, { total: pages.length }));
  return issues.some((issue) => issue.severity === 'error') ? 2 : 0;
}
