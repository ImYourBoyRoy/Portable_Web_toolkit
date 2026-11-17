# Site Readiness

**Run-all** readiness pass for client Astro sites — collects local state, runs phased toolkit checks, and prints what is missing or what to do next.

Designed for **agents in sandboxed or full-access environments**.

## When to use

| Command | Use when |
|---------|----------|
| `site-readiness run` | Starting a session, after scaffolding, before first deploy |
| `site-readiness fonts` | Font-loading check only (dist and/or live URL), see below |
| `site-doctor run` | Live site triage (preview, browser, production smoke, Cloudflare audits) |
| `toolkit-report generate` | Fast static snapshot only |
| `project-init audit` | Bootstrap file gaps only |

## Usage

```powershell
node ./Web_Toolkit/site_readiness/bin/site-readiness.mjs run --project-root .

# Safe auto-fix missing README/MEMORY/.gitignore/.env.example first
node ./Web_Toolkit/site_readiness/bin/site-readiness.mjs run --project-root . --apply-safe-fixes

# Include build + skip network integration checks
node ./Web_Toolkit/site_readiness/bin/site-readiness.mjs run --project-root . --build --skip-network

# Also check the live site's fonts (response headers + page head)
node ./Web_Toolkit/site_readiness/bin/site-readiness.mjs run --project-root . --url https://example.com

# Font-loading check on its own (writes nothing)
node ./Web_Toolkit/site_readiness/bin/site-readiness.mjs fonts --dist dist/client --url https://example.com
```

From `site-starter` projects: `npm run readiness` (after copying scripts).

## Environment modes

| Mode | Detected when | Behavior |
|------|---------------|----------|
| `sandbox` | No network and/or sandbox env hints | Skips integration doctor; emphasizes local file checks |
| `local` | Network OK, no Cloudflare `.env` | Runs local doctors; skips live CF integration |
| `full` | Network + `CLOUDFLARE_API_TOKEN` + account ID | Includes integration doctor |

## Phases (default `run`)

1. Capability probe
2. Optional **apply-safe-fixes** (`project-init apply-safe`; failures exit non-zero)
3. Toolkit link (`Web_Toolkit` / `web_toolkit`)
4. Project starter files (README, MEMORY, package, wrangler, scripts)
5. Site profile completeness
6. **Skill architecture** — internal `.agents/skills/` symlinks, global router skill, legacy global skill purge warnings
7. Astro env doctor (if `package.json` exists)
8. **Image posture** — Astro Image/`Picture` defaults + `public/` gap-fill hints (`image-pipeline audit`)
9. Stylesheet check (if `src/` exists) — includes `tokens.css` / `global.css` / Layout ownership
10. Discovery doctor (if `dist/` exists)
11. **Cache headers** — `public/_headers` must carry the managed cache block (`headers-deploy scaffold-public --apply`)
12. **Font loading** (if `dist/` exists, or with `--url`) — see below
13. Instagram audit (if `feed.json` exists)
14. Integration doctor (full mode only)
15. Build (only with `--build`; runs the site's package-manager `build` script)

Reports land under **`<project>/output/`** (client diagnostics). Toolkit self-checks stay in `Web_Toolkit/.runtime/`.
## Font-loading check (`font-loading` step, `site-readiness fonts`)

Static check of the built site (default folder: `dist/client` when it has an `index.html`, the Astro Cloudflare adapter layout with `dist/server` beside it, else `dist`; its merged `_headers`, falling back to `dist/_headers`; every HTML page up to 25; `--dist` overrides) and, with
`--url`, of the live page and its font responses. A gap is a warning (exit 2); each finding is one sentence that says what to change.

| Rule | Flags | Fix |
|------|-------|-----|
| `font-cache` | A self-hosted font file (a `url()` in an `@font-face`) not served with `Cache-Control` `max-age=31536000` **and** `immutable`. Built site: the merged `_headers` (all matching rules, duplicates joined as Cloudflare does). Live: the response header. | `headers-deploy scaffold-public --apply` (adds `/*.woff2`), or a `/fonts/*` rule in `public/_headers`; then rebuild / `write-deploy` |
| `font-preload` | A face of a family used for the body or a heading (`html`/`body`/`:root`/`h1`-`h6` and the `--font-display`, `--font-sans`, `--font-body`, ... tokens) with no `<link rel="preload" as="font" type="font/woff2" crossorigin>` **in `<head>`**. Every such face is checked, not one per family; faces whose `unicode-range` excludes basic Latin are skipped. A preload missing `as`, `type` or `crossorigin` is reported as broken. | Add the preload, or list the family in `diagnostics.fonts.preloadExempt` |
| `font-display` | An `@font-face` with a font file and no `font-display` of `swap`, `optional` or `fallback` (`block` and `auto` are flagged). | Add `font-display: swap` |
| `font-fallback` | A web font family whose font stack has no metric-matched fallback face (`@font-face` with only `local()` sources and `size-adjust` or `ascent-override`). | `templates/fonts/sync-fonts.mjs` generates the face and the stack |
| `font-foreign-host` | Font stylesheets, scripts or files from a host that is not the site: Google Fonts, Typekit, Bunny, jsDelivr/cdnjs/unpkg, or any absolute `@font-face` URL, `<link>` or `@import` to another host. The site's own hosts come from the profile `hosts`, `zone`, the canonical link and (live) the URL. | Self-host the files, or allow the host in `diagnostics.fonts.allowedHosts` |

Site profile (optional):

```json
"diagnostics": { "fonts": { "allowedHosts": ["fonts.bunny.net"], "preloadExempt": ["Fraunces Mono"] } }
```

Limits: the check is static (no browser, no script execution) and decides "above the fold" by role (body and heading
stacks), not by layout. `font-cache` on a live URL needs the response to be reachable; a CDN edge can still differ from the
origin, so purge after changing `_headers`. Run `site-readiness fonts --json` for machine-readable findings.

The `cache-headers` step is the early warning behind this: a site whose `public/_headers` is missing, or has no managed
cache block, gets the warning that fonts, images and `/_astro` files are served with `max-age=0, must-revalidate`.

## Auto-fixes

`--apply-safe-fixes` runs **project-init apply-safe** only (never overwrites existing files).

`--install-deps` allows dependency install during apply-safe.

Mutating deploy, DNS, and Cloudflare changes are **never** auto-applied here — use cf-agent with dry-run → `--apply`.
