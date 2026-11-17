import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import {
  analyzeFontLoading,
  headersForPath,
  isImmutableCache,
  loadDistSource,
  loadLiveSource,
  parseFontFaces,
  parseHeadersFile,
  resolveFontDist,
} from '../src/lib/font-loading.mjs';
import { inspectPublicCacheBlock } from '../../headers_deploy/src/lib/audit-lib.mjs';
import { MANAGED_PUBLIC_START } from '../../headers_deploy/src/lib/zenith-baseline.mjs';

const tmpRoots = [];
after(() => {
  for (const dir of tmpRoots) fs.rmSync(dir, { recursive: true, force: true });
});

const GOOD_CSS = `
@font-face{font-family:Fraunces;src:url(/fonts/Fraunces.woff2) format("woff2");font-weight:400 600;font-style:normal;font-display:swap}
@font-face{font-family:"Inter Tight";src:url("/fonts/InterTight.woff2") format("woff2");font-weight:400 700;font-style:normal;font-display:swap}
@font-face{font-family:"Fraunces Fallback";src:local(Georgia);size-adjust:103%;ascent-override:93%;descent-override:24%}
@font-face{font-family:"Inter Tight Fallback";src:local(Arial);size-adjust:94%;ascent-override:104%;descent-override:26%}
:root{--font-display:Fraunces,"Fraunces Fallback",Georgia,serif;--font-sans:"Inter Tight","Inter Tight Fallback",system-ui,sans-serif}
body{font-family:var(--font-sans)}
h1,h2,h3{font-family:var(--font-display)}
`;
const PRELOADS = [
  '<link rel="preload" href="/fonts/Fraunces.woff2" as="font" type="font/woff2" crossorigin>',
  '<link rel="preload" href="/fonts/InterTight.woff2" as="font" type="font/woff2" crossorigin>',
].join('');
const GOOD_HEADERS = `/*\n  X-Content-Type-Options: nosniff\n\n/fonts/*\n  Cache-Control: public, max-age=31536000, immutable\n`;

function page({ head = '', css = GOOD_CSS, preloads = PRELOADS } = {}) {
  return `<!doctype html><html><head><meta charset="utf-8"><link rel="canonical" href="https://fixture.example/">${preloads}${head}<style>${css}</style></head><body><h1>Hi</h1></body></html>`;
}

/** Build a dist/client folder from the passing baseline, with named overrides for each failing fixture. */
function makeSite({ html, headers = GOOD_HEADERS, extra = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'font-loading-'));
  tmpRoots.push(dir);
  fs.writeFileSync(path.join(dir, 'index.html'), html ?? page());
  if (headers !== null) fs.writeFileSync(path.join(dir, '_headers'), headers);
  for (const [name, content] of Object.entries(extra)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), content);
  }
  return dir;
}

const PROFILE = { hosts: { production: ['fixture.example'] } };
const analyze = (dir, profile = PROFILE) => analyzeFontLoading(loadDistSource(dir, { siteOrigin: 'https://fixture.example' }), { profile });
const rulesOf = (result) => [...new Set(result.findings.map((finding) => finding.rule))].sort();

describe('font-loading: passing fixture', () => {
  it('passes a site with preloaded, cached, swap, metric-matched, self-hosted fonts', async () => {
    const result = await analyze(makeSite());
    assert.deepEqual(result.issues, []);
    assert.equal(result.status, 'pass');
    assert.deepEqual(result.summary.webFontFamilies, ['Fraunces', 'Inter Tight']);
  });

  it('treats same-origin font files as self-hosted when there is no profile and no canonical link', async () => {
    const html = page().replace(/<link rel="canonical"[^>]*>/, '');
    const result = await analyzeFontLoading(loadDistSource(makeSite({ html })), { profile: null });
    assert.deepEqual(result.issues, []);
  });

  it('passes with linked stylesheets and a site with no web fonts', async () => {
    const dir = makeSite({
      html: page({ css: '', head: '<link rel="stylesheet" href="/_astro/app.css">' }),
      extra: { '_astro/app.css': GOOD_CSS },
    });
    assert.equal((await analyze(dir)).status, 'pass');
    const plain = makeSite({ html: '<!doctype html><html><head></head><body>x</body></html>', headers: null });
    assert.equal((await analyze(plain)).status, 'pass');
  });
});

describe('font-loading: Astro Cloudflare adapter layout (dist/client + dist/server)', () => {
  function makeProject({ clientHeaders = GOOD_HEADERS, distHeaders = null } = {}) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'font-loading-proj-'));
    tmpRoots.push(root);
    const client = path.join(root, 'dist', 'client');
    fs.mkdirSync(path.join(client, 'fonts'), { recursive: true });
    fs.mkdirSync(path.join(root, 'dist', 'server'), { recursive: true });
    fs.writeFileSync(path.join(root, 'dist', 'server', 'entry.mjs'), 'export default {}');
    fs.writeFileSync(path.join(client, 'index.html'), page());
    if (clientHeaders !== null) fs.writeFileSync(path.join(client, '_headers'), clientHeaders);
    if (distHeaders !== null) fs.writeFileSync(path.join(root, 'dist', '_headers'), distHeaders);
    return root;
  }

  it('defaults to dist/client and finds its _headers, so the site passes with no flag', async () => {
    const root = makeProject();
    assert.equal(resolveFontDist(root), path.join(root, 'dist', 'client'));
    const result = await analyzeFontLoading(loadDistSource(resolveFontDist(root)), { profile: null });
    assert.deepEqual(result.issues, []);
    assert.match(result.summary.location, /dist[\\/]client$/);
  });

  it('the CLI with only --project-root scans dist/client and exits 0', async () => {
    const root = makeProject();
    const { spawnSync } = await import('node:child_process');
    const bin = path.resolve(import.meta.dirname, '../bin/site-readiness.mjs');
    const run = spawnSync(process.execPath, [bin, 'fonts', '--project-root', root], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stdout + run.stderr);
    assert.match(run.stdout, /dist[\\/]client/);
  });

  it('pointing --dist at dist still finds dist/client/_headers, and dist/client falls back to dist/_headers', async () => {
    const root = makeProject();
    const flat = await analyzeFontLoading(loadDistSource(path.join(root, 'dist')), { profile: null });
    assert.deepEqual(flat.issues, []);
    assert.ok(flat.summary.pagesChecked >= 1 && flat.summary.fontFaces >= 4, 'the pages under dist/client were really scanned');
    const flatBad = await analyzeFontLoading(loadDistSource(path.join(makeProject({ clientHeaders: null }), 'dist')), { profile: null });
    assert.deepEqual(rulesOf(flatBad), ['font-cache']);
    const fallback = makeProject({ clientHeaders: null, distHeaders: GOOD_HEADERS });
    const result = await analyzeFontLoading(loadDistSource(resolveFontDist(fallback)), { profile: null });
    assert.deepEqual(result.issues, []);
  });

  it('still reports the missing rule in this layout, and uses a flat dist when there is no dist/client/index.html', async () => {
    const bad = makeProject({ clientHeaders: null });
    assert.deepEqual(rulesOf(await analyzeFontLoading(loadDistSource(resolveFontDist(bad)), { profile: null })), ['font-cache']);
    const flat = fs.mkdtempSync(path.join(os.tmpdir(), 'font-loading-flat-'));
    tmpRoots.push(flat);
    fs.mkdirSync(path.join(flat, 'dist'));
    assert.equal(resolveFontDist(flat), path.join(flat, 'dist'));
    assert.equal(resolveFontDist(path.join(flat, 'nothing')), '');
  });
});

describe('font-loading: failing fixtures, one per rule', () => {
  it('font-cache: no _headers file at all (the providencejigsaw.com case)', async () => {
    const result = await analyze(makeSite({ headers: null }));
    assert.deepEqual(rulesOf(result), ['font-cache']);
    assert.equal(result.findings.length, 2);
    assert.match(result.findings[0].message, /no _headers file/);
    assert.match(result.findings[0].message, /max-age=31536000, immutable/);
  });

  it('font-cache: a rule that is long but not immutable, or short', async () => {
    const longOnly = await analyze(makeSite({ headers: '/fonts/*\n  Cache-Control: public, max-age=31536000\n' }));
    assert.deepEqual(rulesOf(longOnly), ['font-cache']);
    const short = await analyze(makeSite({ headers: '/*.woff2\n  Cache-Control: public, max-age=3600, immutable\n' }));
    assert.deepEqual(rulesOf(short), ['font-cache']);
  });

  it('font-cache: only the font that is not covered is reported', async () => {
    const result = await analyze(makeSite({ headers: '/fonts/Fraunces.woff2\n  Cache-Control: public, max-age=31536000, immutable\n' }));
    assert.deepEqual(result.findings.map((finding) => finding.subject), ['/fonts/InterTight.woff2']);
  });

  it('font-preload: only the heading font is preloaded', async () => {
    const result = await analyze(makeSite({ html: page({ preloads: PRELOADS.split('><link')[0] + '>' }) }));
    assert.deepEqual(rulesOf(result), ['font-preload']);
    assert.equal(result.findings.length, 1);
    assert.equal(result.findings[0].subject, '/fonts/InterTight.woff2');
    assert.match(result.findings[0].message, /rel="preload" href="\/fonts\/InterTight\.woff2" as="font" type="font\/woff2" crossorigin/);
  });

  it('font-preload: a preload without crossorigin / type / as is flagged', async () => {
    const result = await analyze(makeSite({
      html: page({ preloads: '<link rel="preload" href="/fonts/Fraunces.woff2" as="font"><link rel="preload" href="/fonts/InterTight.woff2" as="font" type="font/woff2" crossorigin>' }),
    }));
    assert.deepEqual(rulesOf(result), ['font-preload']);
    assert.match(result.findings[0].message, /type="font\/woff2", crossorigin/);
  });

  it('font-preload: a preload placed outside <head> does not count; an unused family is not required', async () => {
    const body = page({ preloads: '' }).replace('<body>', `<body>${PRELOADS}`);
    assert.deepEqual(rulesOf(await analyze(makeSite({ html: body }))), ['font-preload']);
    const css = `${GOOD_CSS}@font-face{font-family:Mono;src:url(/fonts/Mono.woff2) format("woff2");font-display:optional}pre{font-family:Mono,monospace}`;
    const result = await analyze(makeSite({ html: page({ css }), extra: {}, headers: '/fonts/*\n  Cache-Control: public, max-age=31536000, immutable\n' }));
    assert.deepEqual(result.findings.filter((finding) => finding.rule === 'font-preload'), []);
  });

  it('font-preload: diagnostics.fonts.preloadExempt skips a family', async () => {
    const result = await analyze(makeSite({ html: page({ preloads: '' }) }), { ...PROFILE, diagnostics: { fonts: { preloadExempt: ['Fraunces', 'Inter Tight'] } } });
    assert.equal(result.status, 'pass');
  });

  it('font-display: missing, block and auto are flagged; swap, optional and fallback are accepted', async () => {
    const css = GOOD_CSS
      .replace('font-weight:400 600;font-style:normal;font-display:swap', 'font-weight:400 600;font-style:normal')
      .replace('font-weight:400 700;font-style:normal;font-display:swap', 'font-weight:400 700;font-style:normal;font-display:block');
    const result = await analyze(makeSite({ html: page({ css }) }));
    assert.deepEqual(rulesOf(result), ['font-display']);
    assert.equal(result.findings.length, 2);
    for (const display of ['optional', 'fallback']) {
      const ok = await analyze(makeSite({ html: page({ css: GOOD_CSS.replace(/font-display:swap/g, `font-display:${display}`) }) }));
      assert.equal(ok.status, 'pass');
    }
  });

  it('font-fallback: a web family with no metric-matched fallback face in its stack', async () => {
    const css = GOOD_CSS.replace('Fraunces,"Fraunces Fallback",Georgia,serif', 'Fraunces,Georgia,serif');
    const result = await analyze(makeSite({ html: page({ css }) }));
    assert.deepEqual(rulesOf(result), ['font-fallback']);
    assert.equal(result.findings[0].subject, 'Fraunces');
  });

  it('font-fallback: a fallback face without size-adjust / ascent-override does not count', async () => {
    const css = GOOD_CSS.replace('src:local(Georgia);size-adjust:103%;ascent-override:93%;descent-override:24%', 'src:local(Georgia)');
    assert.deepEqual(rulesOf(await analyze(makeSite({ html: page({ css }) }))), ['font-fallback']);
  });

  it('font-foreign-host: Google Fonts link, @import and absolute font-face URLs', async () => {
    const google = await analyze(makeSite({
      html: page({ head: '<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter">' }),
    }));
    assert.deepEqual(rulesOf(google), ['font-foreign-host']);
    assert.equal(google.findings[0].subject, 'fonts.googleapis.com');

    const imported = await analyze(makeSite({ html: page({ css: `@import url("https://fonts.bunny.net/css?family=inter");${GOOD_CSS}` }) }));
    assert.deepEqual(imported.findings.map((finding) => finding.subject), ['fonts.bunny.net']);

    const cdnFace = await analyze(makeSite({
      html: page({ css: GOOD_CSS.replace('url(/fonts/Fraunces.woff2)', 'url(https://cdn.other.example/Fraunces.woff2)'), preloads: PRELOADS.split('><link')[1].replace(/^/, '<link') }),
    }));
    assert.ok(cdnFace.findings.some((finding) => finding.rule === 'font-foreign-host' && finding.subject === 'cdn.other.example'));
    assert.equal(cdnFace.findings.some((finding) => finding.rule === 'font-cache' && /Fraunces/.test(finding.subject)), false);

    const typekit = await analyze(makeSite({ html: page({ head: '<script src="https://use.typekit.net/abc1234.js"></script>' }) }));
    assert.deepEqual(rulesOf(typekit), ['font-foreign-host']);
  });

  it('font-foreign-host: allowed by the site profile', async () => {
    const profile = { ...PROFILE, diagnostics: { fonts: { allowedHosts: ['fonts.googleapis.com', 'fonts.gstatic.com'] } } };
    const result = await analyze(makeSite({
      html: page({ head: '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>' }),
    }), profile);
    assert.equal(result.status, 'pass');
  });

  it('every message is one sentence that says what to change', async () => {
    const css = GOOD_CSS.replace(/font-display:swap/g, '').replace('Fraunces,"Fraunces Fallback",Georgia,serif', 'Fraunces,Georgia,serif');
    const result = await analyze(makeSite({ headers: null, html: page({ css, preloads: '', head: '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter">' }) }));
    assert.deepEqual(rulesOf(result), ['font-cache', 'font-display', 'font-fallback', 'font-foreign-host', 'font-preload']);
    for (const finding of result.findings) {
      assert.match(finding.message, /^(Serve|Add|Fix|Self-host)\b/, finding.message);
      assert.equal(finding.message.split(/\.\s+[A-Z]/).length, 1, `one sentence: ${finding.message}`);
    }
  });
});

describe('font-loading: parsing helpers', () => {
  it('merges matching _headers rules and honours detach', () => {
    const rules = parseHeadersFile('/*\n  Cache-Control: public, max-age=0\n  X-A: 1\n\n/fonts/*\n  ! Cache-Control\n  Cache-Control: public, max-age=31536000, immutable\n');
    assert.equal(headersForPath(rules, '/fonts/a.woff2')['cache-control'], 'public, max-age=31536000, immutable');
    assert.equal(headersForPath(rules, '/x.html')['cache-control'], 'public, max-age=0');
    assert.equal(headersForPath(parseHeadersFile('/*.woff2\n  Cache-Control: public, max-age=31536000, immutable\n'), '/a/b.woff2')['cache-control'], 'public, max-age=31536000, immutable');
  });

  it('treats a joined short + long Cache-Control as not immutable', () => {
    assert.equal(isImmutableCache('public, max-age=0, must-revalidate, public, max-age=31536000, immutable'), false);
    assert.equal(isImmutableCache('public, max-age=31536000, immutable'), true);
    assert.equal(isImmutableCache(''), false);
  });

  it('parses faces with data URIs, local sources and unicode ranges', () => {
    const faces = parseFontFaces('@font-face{font-family:A;src:url(data:font/woff2;base64,AAAA) format("woff2");font-display:swap}@font-face{font-family:B;src:local(Arial);unicode-range:U+0400-04FF}', 'https://x.example/');
    assert.equal(faces.length, 2);
    assert.equal(faces[0].sources[0].kind, 'data');
    assert.equal(faces[1].sources[0].kind, 'local');
  });

  it('skips a face whose unicode-range excludes basic Latin when checking preload', async () => {
    const css = `${GOOD_CSS}@font-face{font-family:Fraunces;src:url(/fonts/Fraunces-cyr.woff2) format("woff2");font-display:swap;unicode-range:U+0400-04FF}`;
    const result = await analyze(makeSite({ html: page({ css }), extra: {} }));
    assert.deepEqual(result.findings.filter((finding) => finding.rule === 'font-preload'), []);
  });
});

describe('font-loading: live URL', () => {
  function serve(dir, { cache }) {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://x');
      const file = path.join(dir, url.pathname === '/' ? 'index.html' : url.pathname);
      if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
        res.writeHead(404).end();
        return;
      }
      const headers = { 'content-type': file.endsWith('.html') ? 'text/html' : file.endsWith('.css') ? 'text/css' : 'font/woff2' };
      if (file.endsWith('.woff2') && cache) headers['cache-control'] = cache;
      res.writeHead(200, headers);
      if (req.method !== 'HEAD') res.end(fs.readFileSync(file));
      else res.end();
    });
    return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${server.address().port}/` })));
  }

  const fontFiles = { 'fonts/Fraunces.woff2': 'x', 'fonts/InterTight.woff2': 'x' };

  it('passes when the response header is long and immutable', async () => {
    const dir = makeSite({ extra: fontFiles });
    const { server, url } = await serve(dir, { cache: 'public, max-age=31536000, immutable' });
    try {
      const result = await analyzeFontLoading(loadLiveSource(url), { profile: null });
      assert.deepEqual(result.issues, []);
      assert.equal(result.summary.source, 'live');
    } finally {
      server.close();
    }
  });

  it('flags a live font served with max-age=0, must-revalidate', async () => {
    const dir = makeSite({ extra: fontFiles });
    const { server, url } = await serve(dir, { cache: 'public, max-age=0, must-revalidate' });
    try {
      const result = await analyzeFontLoading(loadLiveSource(url), { profile: null });
      assert.deepEqual(rulesOf(result), ['font-cache']);
      assert.match(result.findings[0].message, /the live response has "public, max-age=0, must-revalidate"/);
    } finally {
      server.close();
    }
  });
});

describe('headers-deploy audit: managed cache block', () => {
  it('says plainly when public/_headers is missing or has no managed block', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cache-block-'));
    tmpRoots.push(dir);
    const file = path.join(dir, '_headers');
    const missing = inspectPublicCacheBlock(file);
    assert.equal(missing.ok, false);
    assert.match(missing.message, /public\/_headers does not exist/);
    assert.match(missing.message, /max-age=0, must-revalidate/);
    fs.writeFileSync(file, '/fonts/*\n  Cache-Control: public, max-age=31536000, immutable\n');
    const handWritten = inspectPublicCacheBlock(file);
    assert.equal(handWritten.ok, false);
    assert.match(handWritten.message, /1 hand-written Cache-Control rule\(s\) but no managed cache block/);
    fs.writeFileSync(file, `${MANAGED_PUBLIC_START}\n/*.woff2\n  Cache-Control: public, max-age=31536000, immutable\n`);
    assert.equal(inspectPublicCacheBlock(file).ok, true);
  });
});
