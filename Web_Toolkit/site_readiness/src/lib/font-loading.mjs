// ./Web_Toolkit/site_readiness/src/lib/font-loading.mjs
/**
 * Font-loading check for a built site (dist/client) and, optionally, a live URL.
 *
 * Rules (each finding says in one sentence what to change):
 *   font-cache         a self-hosted font file is not served with max-age=31536000 + immutable
 *   font-preload       a face used for the body or a heading has no <link rel="preload" as="font" type="font/woff2" crossorigin>
 *   font-display       an @font-face with a font file has no font-display of swap / optional (fallback is accepted)
 *   font-fallback      a web font family has no metric-matched fallback face (size-adjust / ascent-override) in its font stack
 *   font-foreign-host  font files or font stylesheets come from a host other than the site (Google Fonts, Typekit, Bunny, CDNs)
 *
 * The analysis is static: it reads HTML, inline and linked CSS, and the merged `_headers` file (dist) or the response headers
 * (live). It never executes page scripts.
 */

import fs from 'node:fs';
import path from 'node:path';

export const IMMUTABLE_MAX_AGE = 31536000;
export const FONT_RULES = ['font-cache', 'font-preload', 'font-display', 'font-fallback', 'font-foreign-host'];
export const KNOWN_FONT_HOSTS = [
  'fonts.googleapis.com',
  'fonts.gstatic.com',
  'use.typekit.net',
  'p.typekit.net',
  'fonts.bunny.net',
  'fast.fonts.net',
  'cloud.typography.com',
  'use.fontawesome.com',
  'kit.fontawesome.com',
  'cdnjs.cloudflare.com',
  'cdn.jsdelivr.net',
  'unpkg.com',
  'fonts.adobe.com',
];
const ACCEPTED_DISPLAY = new Set(['swap', 'optional', 'fallback']);
const GENERIC_FAMILIES = new Set([
  'serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'ui-serif', 'ui-sans-serif', 'ui-monospace',
  'ui-rounded', 'emoji', 'math', 'fangsong', 'inherit', 'initial', 'unset', 'revert',
]);
const MAX_PAGES = 25;

// ---------------------------------------------------------------- small parsing helpers

function stripComments(css) {
  return String(css || '').replace(/\/\*[\s\S]*?\*\//g, '');
}

/** Split on a separator that is not inside quotes or parentheses. */
function splitTop(text, separator) {
  const parts = [];
  let depth = 0;
  let quote = '';
  let current = '';
  for (const char of String(text || '')) {
    if (quote) {
      if (char === quote) quote = '';
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === '(') {
      depth += 1;
    } else if (char === ')') {
      depth = Math.max(0, depth - 1);
    } else if (char === separator && depth === 0) {
      parts.push(current);
      current = '';
      continue;
    }
    current += char;
  }
  if (current.trim()) parts.push(current);
  return parts;
}

function parseDeclarations(body) {
  const declarations = {};
  for (const part of splitTop(body, ';')) {
    const index = part.indexOf(':');
    if (index < 0) continue;
    const name = part.slice(0, index).trim().toLowerCase();
    const value = part.slice(index + 1).replace(/!important/i, '').trim();
    if (name) declarations[name] = value;
  }
  return declarations;
}

function unquote(value) {
  return String(value || '').trim().replace(/^(['"])(.*)\1$/, '$2').trim();
}

function attr(tag, name) {
  const match = new RegExp(`\\s${name}(?:\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+)))?(?=[\\s/>])`, 'i').exec(`${tag} `);
  if (!match) return null;
  return match[2] ?? match[3] ?? match[4] ?? '';
}

function tagsOf(html, name) {
  return [...String(html || '').matchAll(new RegExp(`<${name}\\b[^>]*>`, 'gi'))].map((match) => match[0]);
}

function safeUrl(value, base) {
  try {
    return new URL(value, base);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- CSS model

export function parseFontFaces(css, baseUrl) {
  const faces = [];
  for (const match of stripComments(css).matchAll(/@font-face\s*\{([^}]*)\}/gi)) {
    const decl = parseDeclarations(match[1]);
    const family = unquote(decl['font-family']);
    if (!family) continue;
    const sources = splitTop(decl.src || '', ',').map((entry) => {
      const url = /url\(\s*(['"]?)(.*?)\1\s*\)/i.exec(entry);
      const format = /format\(\s*(['"]?)(.*?)\1\s*\)/i.exec(entry);
      if (!url) return { kind: 'local' };
      const value = url[2].trim();
      if (/^data:/i.test(value)) return { kind: 'data' };
      const resolved = safeUrl(value, baseUrl);
      return { kind: 'url', raw: value, url: resolved, format: (format?.[2] || '').toLowerCase() };
    });
    faces.push({
      family,
      weight: decl['font-weight'] || '',
      style: decl['font-style'] || 'normal',
      display: (decl['font-display'] || '').toLowerCase(),
      unicodeRange: decl['unicode-range'] || '',
      sizeAdjust: Boolean(decl['size-adjust']),
      ascentOverride: Boolean(decl['ascent-override']),
      sources,
    });
  }
  return faces;
}

/** Style rules and custom properties, with @font-face blocks removed. */
function parseStyleRules(css) {
  const text = stripComments(css).replace(/@font-face\s*\{[^}]*\}/gi, '');
  const rules = [];
  for (const match of text.matchAll(/([^{}@][^{}]*)\{([^{}]*)\}/g)) {
    rules.push({ selector: match[1].trim(), declarations: parseDeclarations(match[2]) });
  }
  return rules;
}

function resolveVars(value, vars, depth = 0) {
  if (depth > 6) return value;
  return String(value).replace(/var\(\s*(--[\w-]+)\s*(?:,\s*([^)]*))?\)/g, (_all, name, fallback) => {
    if (vars[name] !== undefined) return resolveVars(vars[name], vars, depth + 1);
    return fallback ? resolveVars(fallback, vars, depth + 1) : '';
  });
}

function stackNames(value) {
  return splitTop(value, ',')
    .map(unquote)
    .filter((name) => name && !GENERIC_FAMILIES.has(name.toLowerCase()));
}

const TOKEN_ROLE = /^--(?:font|ff)-(?:display|sans|serif|body|heading|headings|text|primary|base|title)$/;

function buildStacks(rules) {
  const vars = {};
  for (const rule of rules) {
    for (const [name, value] of Object.entries(rule.declarations)) {
      if (name.startsWith('--')) vars[name] = value;
    }
  }
  const all = new Map();
  const roles = new Map();
  const add = (map, raw) => {
    const names = stackNames(resolveVars(raw, vars));
    if (names.length) map.set(names.join('\u0000'), names);
  };
  for (const rule of rules) {
    const selectors = splitTop(rule.selector, ',').map((item) => item.trim());
    const isBody = selectors.some((item) => /^(html|body|:root|\*)$/i.test(item));
    const isHeading = selectors.some((item) => /(^|[\s>+~])h[1-6](?![\w-])/i.test(item));
    for (const [name, value] of Object.entries(rule.declarations)) {
      if (name === 'font-family') {
        add(all, value);
        if (isBody || isHeading) add(roles, value);
      } else if (/^--(?:font|ff)\b/.test(name)) {
        add(all, value);
        if (TOKEN_ROLE.test(name)) add(roles, value);
      }
    }
  }
  return { all: [...all.values()], roles: [...roles.values()] };
}

// ---------------------------------------------------------------- _headers

export function parseHeadersFile(text) {
  const rules = [];
  let current = null;
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    if (!rawLine.trim() || rawLine.trim().startsWith('#')) continue;
    if (/^\s/.test(rawLine)) {
      if (!current) continue;
      const line = rawLine.trim();
      if (line.startsWith('!')) {
        current.detach.push(line.slice(1).trim().toLowerCase());
        continue;
      }
      const index = line.indexOf(':');
      if (index > 0) current.headers.push([line.slice(0, index).trim().toLowerCase(), line.slice(index + 1).trim()]);
    } else {
      current = { pattern: rawLine.trim(), headers: [], detach: [] };
      rules.push(current);
    }
  }
  return rules;
}

function patternToRegExp(pattern) {
  let value = pattern.replace(/^https?:\/\/[^/]+/i, '');
  if (!value.startsWith('/')) value = `/${value}`;
  const source = value
    .split(/(\*|:[A-Za-z]\w*)/)
    .map((piece) => {
      if (piece === '*') return '.*';
      if (/^:[A-Za-z]/.test(piece)) return '[^/]+';
      return piece.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
    })
    .join('');
  return new RegExp(`^${source}$`);
}

/** Header values from every matching rule (Cloudflare joins duplicates with ", "; `! Name` removes earlier values). */
export function headersForPath(rules, urlPath) {
  const merged = {};
  for (const rule of rules) {
    if (!patternToRegExp(rule.pattern).test(urlPath)) continue;
    for (const name of rule.detach) delete merged[name];
    for (const [name, value] of rule.headers) {
      merged[name] = merged[name] ? `${merged[name]}, ${value}` : value;
    }
  }
  return merged;
}

export function isImmutableCache(value) {
  const text = String(value || '');
  const ages = [...text.matchAll(/max-age\s*=\s*(\d+)/gi)].map((match) => Number(match[1]));
  return ages.length > 0 && Math.min(...ages) >= IMMUTABLE_MAX_AGE && /\bimmutable\b/i.test(text);
}

// ---------------------------------------------------------------- sources (built dist or live URL)

function listHtmlFiles(root) {
  const found = [];
  const walk = (dir, depth) => {
    if (depth > 5 || found.length >= 400) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full, depth + 1);
      else if (entry.name.endsWith('.html')) found.push(full);
    }
  };
  walk(root, 0);
  return found;
}

function pagePathFor(root, file) {
  const rel = path.relative(root, file).split(path.sep).join('/');
  if (rel === 'index.html') return '/';
  if (rel.endsWith('/index.html')) return `/${rel.slice(0, -'index.html'.length)}`;
  return `/${rel}`;
}

/** The built-site folder to scan: dist/client (Astro Cloudflare adapter, dist/server beside it) when it has an index.html, else dist. */
export function resolveFontDist(projectRoot) {
  const client = path.join(projectRoot, 'dist', 'client');
  if (fs.existsSync(path.join(client, 'index.html'))) return client;
  const flat = path.join(projectRoot, 'dist');
  return fs.existsSync(flat) ? flat : '';
}

/** `_headers` for a scanned folder: its own, else (for dist/client) dist/_headers, else (for dist) dist/client/_headers. */
function resolveHeadersPath(root) {
  const candidates = [path.join(root, '_headers')];
  if (path.basename(root) === 'client') candidates.push(path.join(path.dirname(root), '_headers'));
  else if (fs.existsSync(path.join(root, 'client', 'index.html'))) candidates.push(path.join(root, 'client', '_headers'));
  return candidates.find((candidate) => fs.existsSync(candidate)) || '';
}

export function loadDistSource(distRoot, { siteOrigin = 'https://site.invalid' } = {}) {
  const root = path.resolve(distRoot);
  const headersPath = resolveHeadersPath(root);
  const rules = headersPath ? parseHeadersFile(fs.readFileSync(headersPath, 'utf8')) : null;
  const files = listHtmlFiles(root)
    .map((file) => ({ file, pagePath: pagePathFor(root, file) }))
    .filter((page) => !/^\/(404|500)\.html$/.test(page.pagePath))
    .sort((a, b) => a.pagePath.length - b.pagePath.length)
    .slice(0, MAX_PAGES);
  return {
    kind: 'dist',
    label: root,
    origin: siteOrigin,
    hasHeadersFile: rules !== null,
    async pages() {
      return files.map((page) => ({ url: new URL(page.pagePath, siteOrigin).href, html: fs.readFileSync(page.file, 'utf8') }));
    },
    async readText(url) {
      const target = path.join(root, decodeURIComponent(url.pathname));
      return target.startsWith(root) && fs.existsSync(target) && fs.statSync(target).isFile() ? fs.readFileSync(target, 'utf8') : null;
    },
    async cacheControl(url) {
      if (!rules) return { value: '', note: 'dist has no _headers file' };
      return { value: headersForPath(rules, url.pathname)['cache-control'] || '', note: '' };
    },
  };
}

export function loadLiveSource(liveUrl, { fetchImpl = globalThis.fetch, timeoutMs = 15000 } = {}) {
  const start = new URL(liveUrl);
  const get = async (url, init = {}) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetchImpl(url, { redirect: 'follow', ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  };
  return {
    kind: 'live',
    label: start.href,
    origin: start.origin,
    hasHeadersFile: true,
    async pages() {
      const response = await get(start.href, { headers: { accept: 'text/html' } });
      if (!response.ok) throw new Error(`GET ${start.href} answered ${response.status}`);
      return [{ url: response.url || start.href, html: await response.text() }];
    },
    async readText(url) {
      if (url.origin !== start.origin) return null;
      try {
        const response = await get(url.href);
        return response.ok ? await response.text() : null;
      } catch {
        return null;
      }
    },
    async cacheControl(url) {
      try {
        let response = await get(url.href, { method: 'HEAD' });
        if (response.status === 405 || response.status === 501) response = await get(url.href);
        if (!response.ok) return { value: '', note: `answered ${response.status}` };
        return { value: response.headers.get('cache-control') || '', note: '' };
      } catch (error) {
        return { value: '', note: error instanceof Error ? error.message : String(error) };
      }
    },
  };
}

// ---------------------------------------------------------------- analysis

function hostMatches(host, entries) {
  return entries.some((entry) => host === entry || host.endsWith(`.${entry}`));
}

function ownHostsFor(source, profile, canonicalHosts) {
  const hosts = new Set(canonicalHosts);
  hosts.add(new URL(source.origin).hostname.toLowerCase());
  for (const list of Object.values(profile?.hosts || {})) {
    for (const host of Array.isArray(list) ? list : []) hosts.add(String(host).toLowerCase());
  }
  if (profile?.zone) hosts.add(String(profile.zone).toLowerCase());
  return hosts;
}

function lcFirstFamily(face) {
  return face.family.toLowerCase();
}

function coversBasicLatin(range) {
  if (!range) return true;
  return String(range).split(',').some((item) => {
    const match = /U\+([0-9a-f?]+)(?:-([0-9a-f]+))?/i.exec(item.trim());
    if (!match) return false;
    if (match[1].includes('?')) {
      const lo = parseInt(match[1].replace(/\?/g, '0'), 16);
      const hi = parseInt(match[1].replace(/\?/g, 'f'), 16);
      return lo <= 0x41 && hi >= 0x41;
    }
    const lo = parseInt(match[1], 16);
    const hi = match[2] ? parseInt(match[2], 16) : lo;
    return lo <= 0x41 && hi >= 0x41;
  });
}

function describeFace(face) {
  const bits = [face.weight && `weight ${face.weight}`, face.style !== 'normal' && face.style].filter(Boolean);
  return `"${face.family}"${bits.length ? ` (${bits.join(', ')})` : ''}`;
}

function preloadFinding(face, fileUrl, links, role) {
  const match = links.find((link) => {
    const rels = String(link.rel || '').toLowerCase().split(/\s+/);
    if (!rels.includes('preload') || link.href == null) return false;
    const target = safeUrl(link.href, link.base);
    return target && target.origin === fileUrl.origin && target.pathname === fileUrl.pathname;
  });
  const tag = `<link rel="preload" href="${fileUrl.pathname}" as="font" type="font/woff2" crossorigin>`;
  if (!match) {
    return `Add ${tag} to the page head: ${describeFace(face)} is used for ${role} and is not preloaded, so text first shows in the fallback font and then swaps.`;
  }
  const problems = [];
  if (String(match.as || '').toLowerCase() !== 'font') problems.push('as="font"');
  if (String(match.type || '').toLowerCase() !== 'font/woff2') problems.push('type="font/woff2"');
  if (match.crossorigin == null) problems.push('crossorigin');
  if (!problems.length) return null;
  return `Fix the preload for ${fileUrl.pathname}: add ${problems.join(', ')} (fonts are always fetched in CORS mode, so without them the file downloads twice or the preload is ignored).`;
}

/**
 * @param {object} source loadDistSource(...) or loadLiveSource(...)
 * @param {object} [options]
 * @param {object} [options.profile] site profile (hosts, diagnostics.fonts.{allowedHosts,preloadExempt})
 * @returns {Promise<{status:string, findings:object[], issues:string[], summary:object}>}
 */
export async function analyzeFontLoading(source, { profile = null } = {}) {
  const config = profile?.diagnostics?.fonts || {};
  const allowedHosts = (config.allowedHosts || []).map((host) => String(host).toLowerCase());
  const preloadExempt = new Set((config.preloadExempt || []).map((name) => String(name).toLowerCase()));
  const findings = new Map();
  const note = (rule, key, message, page) => {
    const id = `${rule}|${key}`;
    if (!findings.has(id)) findings.set(id, { rule, subject: key, message, pages: [] });
    const entry = findings.get(id);
    if (page && !entry.pages.includes(page) && entry.pages.length < 5) entry.pages.push(page);
  };

  const pages = await source.pages();
  const cssCache = new Map();
  const cacheSeen = new Map();
  let faceTotal = 0;
  const families = new Set();

  for (const page of pages) {
    const pageUrl = safeUrl(page.url, source.origin);
    const pagePath = pageUrl ? pageUrl.pathname : page.url;
    const head = (/<head\b[\s\S]*?<\/head>/i.exec(page.html) || [page.html])[0];
    const headLinks = tagsOf(head, 'link').map((tag) => ({
      rel: attr(tag, 'rel'), href: attr(tag, 'href'), as: attr(tag, 'as'), type: attr(tag, 'type'),
      crossorigin: attr(tag, 'crossorigin'), base: pageUrl,
    }));
    const allLinks = tagsOf(page.html, 'link').map((tag) => ({ rel: attr(tag, 'rel'), href: attr(tag, 'href') }));
    const canonical = allLinks.find((link) => /canonical/i.test(link.rel || ''));
    const canonicalHost = canonical?.href ? safeUrl(canonical.href, pageUrl)?.hostname.toLowerCase() : '';
    const own = ownHostsFor(source, profile, canonicalHost ? [canonicalHost] : []);

    // Gather CSS chunks: inline <style> (base = page) and linked stylesheets (base = sheet).
    const chunks = [...page.html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((match) => ({ css: match[1], base: pageUrl }));
    for (const link of allLinks) {
      if (!/stylesheet/i.test(link.rel || '') || !link.href) continue;
      const sheetUrl = safeUrl(link.href, pageUrl);
      if (!sheetUrl) continue;
      if (sheetUrl.origin !== (pageUrl?.origin || '') && !own.has(sheetUrl.hostname.toLowerCase())) continue;
      const key = sheetUrl.href;
      if (!cssCache.has(key)) cssCache.set(key, await source.readText(sheetUrl));
      const css = cssCache.get(key);
      if (css) chunks.push({ css, base: sheetUrl });
    }

    // Foreign hosts: <link>, <script>, and CSS @import / url().
    const foreign = new Map();
    const foreignHost = (rawUrl, base, fontByType) => {
      const url = safeUrl(rawUrl, base);
      if (!url || !/^https?:$/.test(url.protocol)) return;
      const host = url.hostname.toLowerCase();
      if (own.has(host) || hostMatches(host, allowedHosts)) return;
      if (fontByType || hostMatches(host, KNOWN_FONT_HOSTS)) foreign.set(host, url.href);
    };
    for (const link of allLinks) if (link.href && /stylesheet|preload|preconnect|dns-prefetch|prefetch/i.test(link.rel || '')) foreignHost(link.href, pageUrl, false);
    for (const tag of tagsOf(page.html, 'script')) { const src = attr(tag, 'src'); if (src) foreignHost(src, pageUrl, false); }

    const faces = [];
    const rules = [];
    for (const chunk of chunks) {
      const text = stripComments(chunk.css);
      for (const match of text.matchAll(/@import\s+(?:url\(\s*)?(['"]?)([^'")\s;]+)\1/gi)) foreignHost(match[2], chunk.base, false);
      for (const face of parseFontFaces(text, chunk.base)) {
        faces.push(face);
        for (const src of face.sources) if (src.kind === 'url' && src.url) foreignHost(src.url.href, chunk.base, true);
      }
      rules.push(...parseStyleRules(text));
    }
    for (const [host, sample] of foreign) {
      note('font-foreign-host', host,
        `Self-host the font files served from ${host} (templates/fonts/sync-fonts.mjs does this from @fontsource) or list "${host}" in diagnostics.fonts.allowedHosts in the site profile (first seen: ${sample}).`, pagePath);
    }

    faceTotal += faces.length;
    const fileFaces = faces.filter((face) => face.sources.some((src) => src.kind === 'url'));
    const webFamilies = new Set(fileFaces.map(lcFirstFamily));
    for (const face of fileFaces) families.add(face.family);

    // Self-hosted font files and their cache policy.
    for (const face of fileFaces) {
      for (const src of face.sources) {
        if (src.kind !== 'url' || !src.url) continue;
        const host = src.url.hostname.toLowerCase();
        if (src.url.origin !== (pageUrl?.origin || '') && !own.has(host)) continue;
        const key = src.url.pathname;
        if (!cacheSeen.has(key)) cacheSeen.set(key, await source.cacheControl(src.url));
        const { value, note: why } = cacheSeen.get(key);
        if (isImmutableCache(value)) continue;
        const where = source.kind === 'live' ? 'the live response' : 'the built _headers';
        const current = value ? `${where} has "${value}"` : (why ? `${source.kind === 'live' ? 'the live request' : 'the build'}: ${why}` : `${where} has no Cache-Control rule`);
        const fix = source.kind === 'live'
          ? 'add the rule to public/_headers, run headers-deploy write-deploy --apply, and redeploy'
          : 'add it to public/_headers (headers-deploy scaffold-public --apply adds a /*.woff2 rule) and rebuild';
        const folder = key.replace(/[^/]*$/, '');
        note('font-cache', key,
          `Serve ${key} with "Cache-Control: public, max-age=31536000, immutable" (${current}): ${fix}${folder.length > 1 ? `, e.g. a "${folder}*" rule` : ''}.`, pagePath);
      }
    }

    // font-display on every face that loads a file.
    for (const face of fileFaces) {
      if (ACCEPTED_DISPLAY.has(face.display)) continue;
      const have = face.display ? `font-display: ${face.display}` : 'no font-display';
      note('font-display', `${face.family}|${face.weight}|${face.style}`,
        `Add "font-display: swap" (or optional) to the @font-face for ${describeFace(face)}: it has ${have}, so text can stay invisible while the font loads.`, pagePath);
    }

    // Metric-matched fallback faces and the font stacks that use each web family.
    const fallbackFamilies = new Set(
      faces
        .filter((face) => face.sources.length && face.sources.every((src) => src.kind === 'local') && (face.sizeAdjust || face.ascentOverride))
        .map(lcFirstFamily),
    );
    const stacks = buildStacks(rules);
    for (const family of new Set(fileFaces.map((face) => face.family))) {
      const relevant = stacks.all.filter((stack) => stack.some((name) => name.toLowerCase() === family.toLowerCase()));
      if (!relevant.length) continue;
      if (relevant.every((stack) => stack.some((name) => fallbackFamilies.has(name.toLowerCase())))) continue;
      note('font-fallback', family,
        `Add a metric-matched fallback face for "${family}" (@font-face { font-family: "${family} Fallback"; src: local(Arial); size-adjust; ascent-override; descent-override }) and list it right after "${family}" in the font stack (templates/fonts/sync-fonts.mjs generates one).`, pagePath);
    }

    // Preload for every face of the body / heading families (or every family when no roles can be read).
    const usedStacks = stacks.roles.length ? stacks.roles : stacks.all;
    const roleOf = (family) => {
      const lower = family.toLowerCase();
      const hit = usedStacks.find((stack) => stack.some((name) => name.toLowerCase() === lower));
      return hit ? (stacks.roles.length ? 'the body or headings' : 'text') : null;
    };
    for (const face of fileFaces) {
      if (preloadExempt.has(face.family.toLowerCase()) || !coversBasicLatin(face.unicodeRange)) continue;
      const role = roleOf(face.family);
      if (!role || !webFamilies.has(lcFirstFamily(face))) continue;
      const woff2 = face.sources.find((src) => src.kind === 'url' && src.url && (src.format === 'woff2' || /\.woff2$/i.test(src.url.pathname)));
      if (!woff2) continue;
      if (woff2.url.origin !== (pageUrl?.origin || '') && !own.has(woff2.url.hostname.toLowerCase())) continue;
      const message = preloadFinding(face, woff2.url, headLinks, role);
      if (message) note('font-preload', woff2.url.pathname, message, pagePath);
    }
  }

  const list = [...findings.values()].sort((a, b) => FONT_RULES.indexOf(a.rule) - FONT_RULES.indexOf(b.rule));
  return {
    status: list.length ? 'warn' : 'pass',
    findings: list,
    issues: list.map((finding) => `[${finding.rule}] ${finding.message}`),
    summary: {
      source: source.kind,
      location: source.label,
      pagesChecked: pages.length,
      fontFaces: faceTotal,
      webFontFamilies: [...families].sort(),
      hasHeadersFile: source.hasHeadersFile,
    },
  };
}
