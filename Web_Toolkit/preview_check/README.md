# Preview Check

Pre-deploy checks against a local preview or any URL. PageSpeed Insights only sees public URLs, so this fills the gap
before a deploy and encodes the rules that keep cinematic pages fast and accessible.

| Command | What it proves |
|---------|----------------|
| `lighthouse` | Scores, core metrics and failing audits for each route and strategy (mobile and desktop). Raw reports go to `output/preview-check/`. |
| `layout` | No horizontal overflow at 375, 768 and 1440 px; names the offending elements (for example a `1fr` grid stretched by a `nowrap` code block). |
| `contrast` | Every visible text node against its resolved background in dark and light schemes (optionally after a click, such as opening the mobile menu). Lists WCAG AA failures, separating certain ones from backgrounds with images or gradients. WCAGate 2.4+ now measures those axe incompletes from rendered pixels itself, so a normal `wcag-auditor run` catches white text on a pale button; this command remains the quick standalone check (no axe needed) and the one that can click into a state first (for example the mobile menu). |
| `motion` | Reduced motion leaves no scroll-driven or infinite animation and no canvas; no above-the-fold text is gated by opacity (LCP risk); no canvas on a phone viewport; the page has real content with JavaScript off. |

## Usage

```bash
# serve a production build first, for example: npx wrangler dev --config dist/server/wrangler.json --port 8791
node ./Web_Toolkit/preview_check/bin/preview-check.mjs lighthouse --url http://127.0.0.1:8791 --routes /,/about/ --min 100
node ./Web_Toolkit/preview_check/bin/preview-check.mjs layout --url http://127.0.0.1:8791 --routes /,/software/
node ./Web_Toolkit/preview_check/bin/preview-check.mjs motion --url http://127.0.0.1:8791 --routes /
node ./Web_Toolkit/preview_check/bin/preview-check.mjs contrast --url http://127.0.0.1:8791 --routes /,/about/ --schemes dark,light
node ./Web_Toolkit/preview_check/bin/preview-check.mjs contrast --url http://127.0.0.1:8791 --routes / --width 390 --click "#mobileMenuBtn"
```

stdout is compact JSON (`preview-check-<tool>-v1`); exit code `2` means a check failed, `1` means the tool could not run.

## Requirements

- `layout` and `motion`: `playwright` and Chromium in the project (`npm install -D playwright && npx playwright install chromium`).
- `lighthouse`: runs through `npx --yes lighthouse` and a local Chrome (set `CHROME_PATH` if needed).
- Do not point it at `astro dev`: the dev toolbar and unminified assets distort every number. Use a production build.

## Notes

- `wrangler dev` serves a stale asset index after a rebuild (404s); restart it after each build.
- Software GL (SwiftShader, llvmpipe) is what headless Chrome and PageSpeed use. Cinematic canvases should skip software
  renderers, so these checks measure the static state, which is also what PageSpeed scores.

## seo: social preview and snippet limits

`preview-check seo` applies the opengraph.xyz limits to every rendered page and groups each cause across pages, with the measured length as the detail: `og:description` over 125 (or under 50), meta description over 160 (or under 70), title outside 30-60, `og:title` over 60, `twitter:title` over 70, `twitter:description` over 200, missing `og:site_name`, a `twitter:card` other than `summary_large_image`, and no image for the card. Each distinct absolute `og:image` is fetched once: over 1 MB warns, over 5 MB errors, not 1200x630 warns (ratio near 1.91:1) or errors (any other ratio). A fetch that fails is one warning (`og-image-unreachable`), not an error, because a preview may point at a production image that is not published yet. `--skip-images` turns the fetch off. The thresholds and rules are in `shared/lib/social-meta-rules.mjs`.

```bash
preview-check seo --url https://example.com --routes / --skip-links
```
