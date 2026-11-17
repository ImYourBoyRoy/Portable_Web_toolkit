// ./Web_Toolkit/shared/lib/social-meta-rules.mjs
/**
 * Pure social-preview and search-snippet rules (no browser, no network), shared by `preview-check seo` and
 * `site-quality-smoke`. Thresholds follow the opengraph.xyz validator so the toolkit reports what that tool would:
 * social cards show roughly 125 characters of og:description (less on mobile) and Google cuts a meta description near 160.
 *
 * A finding is `{ id, severity: 'warn' | 'error', message, detail? }`. The message is constant per cause (the length or
 * size goes in `detail`) so callers can group the same cause across pages.
 */

export const SOCIAL_LIMITS = Object.freeze({
  titleMin: 30,
  titleMax: 60,
  descriptionMin: 70,
  descriptionMax: 160,
  ogTitleMax: 60,
  ogDescriptionMin: 50,
  ogDescriptionMax: 125,
  twitterTitleMax: 70,
  twitterDescriptionMax: 200,
  imageWarnBytes: 1024 * 1024,
  imageErrorBytes: 5 * 1024 * 1024,
  imageWidth: 1200,
  imageHeight: 630,
  imageRatio: 1.91,
  imageRatioTolerance: 0.05
});

const length = (value) => [...String(value ?? '').trim()].length;

/**
 * Length and completeness findings for the title, meta description, Open Graph and Twitter tags of one page.
 * Presence of og:title/description/image/url is reported by the callers' own rules; this covers quality.
 * @param {{ title?: string, description?: string, og?: Record<string, string>, twitter?: { card?: string, title?: string, description?: string, image?: string } }} page
 */
export function socialMetaFindings(page = {}) {
  const limits = SOCIAL_LIMITS;
  const findings = [];
  const add = (id, severity, message, detail) => findings.push(detail === undefined ? { id, severity, message } : { id, severity, message, detail: String(detail) });
  const og = page.og ?? {};
  const twitter = page.twitter ?? {};

  const titleLength = length(page.title);
  if (titleLength && titleLength < limits.titleMin) add('title-length', 'warn', `title shorter than ${limits.titleMin} characters (a weak search headline)`, titleLength);
  if (titleLength > limits.titleMax) add('title-length', 'warn', `title longer than ${limits.titleMax} characters (Google truncates it in results)`, titleLength);

  const descriptionLength = length(page.description);
  if (descriptionLength && descriptionLength < limits.descriptionMin) add('description-length', 'warn', `meta description shorter than ${limits.descriptionMin} characters`, descriptionLength);
  if (descriptionLength > limits.descriptionMax) add('description-length', 'warn', `meta description longer than ${limits.descriptionMax} characters (Google truncates it near 150-160 in results)`, descriptionLength);

  const ogTitleLength = length(og['og:title']);
  if (ogTitleLength > limits.ogTitleMax) add('og-title-length', 'warn', `og:title longer than ${limits.ogTitleMax} characters (social cards truncate it)`, ogTitleLength);

  const ogDescriptionLength = length(og['og:description']);
  if (ogDescriptionLength && ogDescriptionLength < limits.ogDescriptionMin) add('og-description-length', 'warn', `og:description shorter than ${limits.ogDescriptionMin} characters`, ogDescriptionLength);
  if (ogDescriptionLength > limits.ogDescriptionMax) add('og-description-length', 'warn', `og:description longer than ${limits.ogDescriptionMax} characters (social previews show about 125, less on mobile)`, ogDescriptionLength);

  if (!og['og:site_name']) add('og-site-name-missing', 'warn', 'missing og:site_name');

  const card = twitter.card ?? '';
  if (card && card !== 'summary_large_image') add('twitter-card-type', 'warn', `twitter:card is not summary_large_image`, card);
  if (length(twitter.title) > limits.twitterTitleMax) add('twitter-title-length', 'warn', `twitter:title longer than ${limits.twitterTitleMax} characters`, length(twitter.title));
  if (length(twitter.description) > limits.twitterDescriptionMax) add('twitter-description-length', 'warn', `twitter:description longer than ${limits.twitterDescriptionMax} characters`, length(twitter.description));
  // X falls back to og:image, so twitter:image is only missing when there is nothing to fall back to.
  if (card && !twitter.image && !og['og:image']) add('twitter-image-missing', 'warn', 'no twitter:image or og:image for the card');

  return findings;
}

/**
 * Size and shape findings for a social preview image.
 * @param {{ bytes?: number, width?: number, height?: number }} image
 */
export function imageFindings(image = {}) {
  const limits = SOCIAL_LIMITS;
  const findings = [];
  const { bytes, width, height } = image;
  if (Number.isFinite(bytes)) {
    const megabytes = (bytes / (1024 * 1024)).toFixed(2);
    if (bytes > limits.imageErrorBytes) findings.push({ id: 'og-image-size', severity: 'error', message: 'og:image is over 5 MB (platforms refuse it)', detail: `${megabytes} MB` });
    else if (bytes > limits.imageWarnBytes) findings.push({ id: 'og-image-size', severity: 'warn', message: 'og:image is over 1 MB (slow to fetch; some crawlers give up)', detail: `${megabytes} MB` });
  }
  if (width > 0 && height > 0 && !(width === limits.imageWidth && height === limits.imageHeight)) {
    const off = Math.abs(width / height - limits.imageRatio);
    const detail = `${width}x${height}`;
    if (off <= limits.imageRatioTolerance) findings.push({ id: 'og-image-dimensions', severity: 'warn', message: `og:image is not ${limits.imageWidth}x${limits.imageHeight} (the ratio is close, so previews still work)`, detail });
    else findings.push({ id: 'og-image-dimensions', severity: 'error', message: `og:image aspect ratio is not 1.91:1 (use ${limits.imageWidth}x${limits.imageHeight}; cards crop it)`, detail });
  }
  return findings;
}

/**
 * WhatsApp ignores an og:image whose attribute value is unquoted. Reads raw HTML, so only the fetched source can show it.
 * @param {string} html
 */
export function unquotedOgImage(html = '') {
  return /<meta\b[^>]*\bproperty\s*=\s*og:image(?=[\s/>])/i.test(html) || /<meta\b[^>]*\bcontent\s*=\s*(?!["'])[^\s"'>]+[^>]*\bproperty\s*=\s*["']og:image["']/i.test(html);
}
