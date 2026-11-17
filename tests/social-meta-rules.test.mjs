import assert from 'node:assert/strict';
import test from 'node:test';
import { imageInfoFromBytes } from '../Web_Toolkit/shared/lib/image-info.mjs';
import { imageFindings, SOCIAL_LIMITS, socialMetaFindings, unquotedOgImage } from '../Web_Toolkit/shared/lib/social-meta-rules.mjs';
import { openGraphFromHtml, openGraphReport, summarizeOpenGraphIssues } from '../Web_Toolkit/site_quality_smoke/src/lib/opengraph.mjs';

const text = (length) => 'a'.repeat(length);
const idsOf = (findings) => findings.map((finding) => finding.id).sort();

const goodPage = () => ({
  title: text(44),
  description: text(120),
  og: { 'og:title': text(40), 'og:description': text(100), 'og:site_name': 'Brand', 'og:image': 'https://example.com/og.png' },
  twitter: { card: 'summary_large_image' }
});

test('a page inside every limit has no findings', () => {
  assert.deepEqual(socialMetaFindings(goodPage()), []);
});

test('boundaries: description 70-160, og:description 50-125, title 30-60, og:title 60', () => {
  const run = (overrides) => idsOf(socialMetaFindings({ ...goodPage(), ...overrides }));
  assert.deepEqual(run({ description: text(160) }), []);
  assert.deepEqual(run({ description: text(161) }), ['description-length']);
  assert.deepEqual(run({ description: text(69) }), ['description-length']);
  assert.deepEqual(run({ description: text(70) }), []);
  assert.deepEqual(run({ og: { ...goodPage().og, 'og:description': text(125) } }), []);
  assert.deepEqual(run({ og: { ...goodPage().og, 'og:description': text(126) } }), ['og-description-length']);
  assert.deepEqual(run({ og: { ...goodPage().og, 'og:description': text(49) } }), ['og-description-length']);
  assert.deepEqual(run({ title: text(61) }), ['title-length']);
  assert.deepEqual(run({ title: text(29) }), ['title-length']);
  assert.deepEqual(run({ og: { ...goodPage().og, 'og:title': text(61) } }), ['og-title-length']);
});

test('the 189-character description on a real site is reported for both the search snippet and the social card', () => {
  const long = text(189);
  const findings = socialMetaFindings({ ...goodPage(), description: long, og: { ...goodPage().og, 'og:description': long } });
  assert.deepEqual(idsOf(findings), ['description-length', 'og-description-length']);
  assert.ok(findings.every((finding) => finding.detail === '189' && finding.severity === 'warn'));
  assert.match(findings.find((finding) => finding.id === 'og-description-length').message, /about 125, less on mobile/);
});

test('twitter, site_name and image-fallback rules', () => {
  const page = goodPage();
  assert.deepEqual(idsOf(socialMetaFindings({ ...page, og: { ...page.og, 'og:site_name': '' } })), ['og-site-name-missing']);
  assert.deepEqual(idsOf(socialMetaFindings({ ...page, twitter: { card: 'summary' } })), ['twitter-card-type']);
  assert.deepEqual(idsOf(socialMetaFindings({ ...page, twitter: { card: 'summary_large_image', title: text(71), description: text(201) } })), ['twitter-description-length', 'twitter-title-length']);
  assert.deepEqual(socialMetaFindings({ ...page, twitter: { card: 'summary_large_image', title: text(70), description: text(200) } }), []);
  assert.deepEqual(idsOf(socialMetaFindings({ ...page, og: { 'og:site_name': 'Brand' } })), ['twitter-image-missing']);
  assert.deepEqual(socialMetaFindings({ ...page, og: { 'og:site_name': 'Brand' }, twitter: { card: 'summary_large_image', image: 'https://example.com/t.png' } }), []);
});

test('lengths count characters, not UTF-16 units, and empty values are not length findings', () => {
  const emoji = '🧩'.repeat(125);
  assert.deepEqual(socialMetaFindings({ ...goodPage(), og: { ...goodPage().og, 'og:description': emoji } }), []);
  assert.deepEqual(socialMetaFindings({ ...goodPage(), description: '' }), []);
});

test('image size and shape: 1200x630 exact is clean, a near ratio warns, a wrong ratio errors', () => {
  const MB = 1024 * 1024;
  assert.deepEqual(imageFindings({ bytes: 159 * 1024, width: 1200, height: 630 }), []);
  assert.deepEqual(imageFindings({}), []);
  assert.equal(imageFindings({ bytes: 1.5 * MB })[0].severity, 'warn');
  assert.equal(imageFindings({ bytes: 5.5 * MB })[0].severity, 'error');
  assert.equal(imageFindings({ bytes: MB })[0], undefined, 'exactly 1 MB is not over');
  const near = imageFindings({ width: 1910, height: 1000 });
  assert.deepEqual([near[0].severity, near[0].detail], ['warn', '1910x1000']);
  const square = imageFindings({ width: 1000, height: 1000 });
  assert.deepEqual([square[0].id, square[0].severity], ['og-image-dimensions', 'error']);
  assert.equal(SOCIAL_LIMITS.ogDescriptionMax, 125);
});

test('unquoted og:image attributes are detected in either attribute order', () => {
  assert.equal(unquotedOgImage('<meta property=og:image content="https://a.test/x.png">'), true);
  assert.equal(unquotedOgImage('<meta content=https://a.test/x.png property="og:image">'), true);
  assert.equal(unquotedOgImage('<meta property="og:image" content="https://a.test/x.png">'), false);
});

test('image headers: PNG, JPEG (progressive, after an APP segment), GIF, WebP lossy/lossless/extended', () => {
  const png = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png);
  png.writeUInt32BE(1200, 16);
  png.writeUInt32BE(630, 20);
  assert.deepEqual(imageInfoFromBytes(png), { format: 'png', width: 1200, height: 630 });

  const jpeg = Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), Buffer.alloc(14),
    Buffer.from([0xff, 0xc2, 0x00, 0x11, 0x08, 0x02, 0x76, 0x04, 0xb0]), Buffer.alloc(12)
  ]);
  assert.deepEqual(imageInfoFromBytes(jpeg), { format: 'jpeg', width: 1200, height: 630 });

  const gif = Buffer.alloc(16);
  gif.write('GIF89a');
  gif.writeUInt16LE(300, 6);
  gif.writeUInt16LE(200, 8);
  assert.deepEqual(imageInfoFromBytes(gif), { format: 'gif', width: 300, height: 200 });

  const riff = (chunk, size) => { const buffer = Buffer.alloc(size); buffer.write('RIFF'); buffer.write('WEBP', 8); buffer.write(chunk, 12); return buffer; };
  const lossy = riff('VP8 ', 40);
  lossy.writeUInt16LE(1200, 26);
  lossy.writeUInt16LE(630, 28);
  assert.deepEqual(imageInfoFromBytes(lossy), { format: 'webp', width: 1200, height: 630 });
  const lossless = riff('VP8L', 40);
  lossless.writeUInt32LE((1200 - 1) | ((630 - 1) << 14), 21);
  assert.deepEqual(imageInfoFromBytes(lossless), { format: 'webp', width: 1200, height: 630 });
  const extended = riff('VP8X', 40);
  extended.writeUIntLE(1199, 24, 3);
  extended.writeUIntLE(629, 27, 3);
  assert.deepEqual(imageInfoFromBytes(extended), { format: 'webp', width: 1200, height: 630 });

  assert.equal(imageInfoFromBytes(Buffer.from('not an image at all')), null);
  assert.equal(imageInfoFromBytes(Buffer.alloc(4)), null);
});

test('smoke: tags parse in any attribute order with apostrophes and entities; the report carries findings', async () => {
  const description = `Don't miss this &amp; that: ${text(160)}`;
  const html = `<title>${text(44)}</title><meta name="description" content="${description}">
    <meta content="${description}" property="og:description"><meta property="og:title" content="Title"><meta property="og:image" content="https://example.com/og.png">
    <meta name="twitter:card" content="summary_large_image">`;
  const tags = openGraphFromHtml(html);
  assert.ok(tags.description.startsWith("Don't miss this & that:"), 'apostrophes and entities survive');
  assert.equal(tags.description.length, 24 + 160, 'a decoded length, not the raw markup length');

  const png = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png);
  png.writeUInt32BE(1200, 16);
  png.writeUInt32BE(630, 20);
  const requestUrl = async (url, options = {}) => ({ url, status: 200, headers: { 'content-type': 'image/png' }, body: '', buffer: options.method === 'HEAD' ? Buffer.alloc(0) : png, durationMs: 1 });
  const report = await openGraphReport(html, { origin: 'https://example.com', host: 'example.com', requestUrl });
  assert.deepEqual(report.image, { bytes: 33, format: 'png', width: 1200, height: 630 });
  assert.deepEqual(idsOf(report.findings), ['description-length', 'og-description-length', 'og-site-name-missing']);
  const issues = summarizeOpenGraphIssues(report);
  assert.ok(issues.some((issue) => /og:description longer than 125 characters .*\(\d+\)\./.test(issue)), issues.join('\n'));
});
