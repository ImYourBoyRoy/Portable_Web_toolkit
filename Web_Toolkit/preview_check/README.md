# Preview Check

Pre-deploy checks against a local preview or any URL. PageSpeed Insights only sees public URLs, so this fills the gap
before a deploy and encodes the rules that keep cinematic pages fast and accessible.

| Command | What it proves |
|---------|----------------|
| `lighthouse` | Scores, core metrics and failing audits for each route and strategy (mobile and desktop). Raw reports go to `output/preview-check/`. |
| `layout` | At 375, 768 and 1440 px: no horizontal overflow (for example a `1fr` grid stretched by a `nowrap` code block), no button, link or field partly cut off by an overflow-hidden container, and no two controls covering each other. Names the elements. |
| `contrast` | Every visible text node against its resolved background in dark and light schemes (optionally after `--open-details` and `--click`, such as opening the mobile menu). Lists WCAG AA failures, separating certain ones from backgrounds with images or gradients. WCAGate 2.4+ now measures those axe incompletes from rendered pixels itself, so a normal `wcag-auditor run` catches white text on a pale button; this command remains the quick standalone check (no axe needed) and the one that can click into a state first (for example the mobile menu). |
| `motion` | Reduced motion leaves no scroll-driven or infinite animation and no canvas; no above-the-fold text is gated by opacity (LCP risk); no canvas on a phone viewport; the page has real content with JavaScript off. |

## Usage

```bash
# serve a production build first, for example: npx wrangler dev --config dist/server/wrangler.json --port 8791
node ./Web_Toolkit/preview_check/bin/preview-check.mjs lighthouse --url http://127.0.0.1:8791 --routes /,/about/ --min 100
node ./Web_Toolkit/preview_check/bin/preview-check.mjs layout --url http://127.0.0.1:8791 --routes /,/software/
node ./Web_Toolkit/preview_check/bin/preview-check.mjs layout --url http://127.0.0.1:8791 --routes /tools/ --widths 390 --open-details --click "#mobileMenuBtn"
node ./Web_Toolkit/preview_check/bin/preview-check.mjs motion --url http://127.0.0.1:8791 --routes /
node ./Web_Toolkit/preview_check/bin/preview-check.mjs contrast --url http://127.0.0.1:8791 --routes /,/about/ --schemes dark,light
node ./Web_Toolkit/preview_check/bin/preview-check.mjs contrast --url http://127.0.0.1:8791 --routes / --width 390 --click "#mobileMenuBtn"
```

stdout is compact JSON (`preview-check-<tool>-v1`); exit code `2` means a check failed, `1` means the tool could not run.

`layout`, `contrast`, `motion` and `seo` check 4 pages at once; `--concurrency <1-16>` changes that. The report order does not depend on it. `lighthouse` always runs one page at a time because parallel runs distort its timings.

`--open-details` expands every `<details>`, then each `--click <selector>` runs in the order given (repeat the flag). A selector that is missing on some routes is skipped there; one that matched on no route is a warning on stderr and in `unusedClicks`, because that state was not checked.

## layout: cut-off and overlapping controls

Each failed page lists `issues`:

- `clipped-control`: `selector` loses `hiddenPx` to `clippedBy` (or to the screen edge when `body` hides overflow). The document does not overflow in this case, so the width check alone passes.
- `overlapping-controls`: `selector` and `overlaps` share `overlapPx`.

Deliberate patterns are not reported: content inside a scroller, carousels, marquees and transformed tracks, controls that are completely hidden (closed menus and panels), screen-reader-only elements, ellipsis text, a control inside a larger one (an icon button in a field, a button on a stretched card link), and controls in different layers (sticky bars, dialogs, absolutely positioned panels). That last rule means a real collision with an absolutely positioned group is not reported either.

## Requirements

- `layout` and `motion`: `playwright` and Chromium in the project (`npm install -D playwright && npx playwright install chromium`).
- `lighthouse`: runs through `npx --yes lighthouse` and a local Chrome (set `CHROME_PATH` if needed).
- Do not point it at `astro dev`: the dev toolbar and unminified assets distort every number. Use a production build.

## Notes

- `wrangler dev` serves a stale asset index after a rebuild (404s); restart it after each build.
- Software GL (SwiftShader, llvmpipe) is what headless Chrome and PageSpeed use. Cinematic canvases should skip software
  renderers, so these checks measure the static state, which is also what PageSpeed scores.

## seo: social preview and snippet limits

`preview-check seo` applies the opengraph.xyz limits to every rendered page and groups each cause across pages, with the measured length as the detail: `og:description` over 125 (or under 50), meta description over 160 (or under 70), title outside 30-60, `og:title` over 60, `twitter:title` over 70, `twitter:description` over 200, missing `og:site_name`, a `twitter:card` other than `summary_large_image`, and no image for the card. Each distinct absolute `og:image` is fetched once: over 1 MB warns, over 5 MB errors, not 1200x630 warns (ratio near 1.91:1) or errors (any other ratio). A fetch that fails is one warning (`og-image-unreachable`), not an error, because a preview may point at a production image that is not published yet. `--skip-images` turns the fetch off. Internal links that redirect to another site (download routes) share one `INFO link-external-redirect` line; redirects within the site stay `WARN link-redirect`. The thresholds and rules are in `shared/lib/social-meta-rules.mjs`.

```bash
preview-check seo --url https://example.com --routes / --skip-links
```
