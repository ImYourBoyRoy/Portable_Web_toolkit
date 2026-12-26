# WCAG Auditor (toolkit wrapper)

Site-profile bridge to **[WCAGate](https://github.com/imyourboyroy/WCAGate)** for Portable Web Toolkit website workflows.

This module does **not** contain the evidence engine. Agents and CLIs must call `Web_Toolkit/wcag_auditor` (this wrapper), never `AI/wcag-auditor`. The engine lands in `Web_Toolkit/node_modules/@imyourboyroy/wcagate` and is refreshed from the public `main` head by the toolkit freshness preflight at most once per 24 hours.

**Not a WCAG conformance certificate** — evidence gate only.

If the engine is missing, see [ENGINE.md](./ENGINE.md).

## Run

```bash
node ./Web_Toolkit/wcag_auditor/bin/wcag-auditor.mjs help
node ./Web_Toolkit/wcag_auditor/bin/wcag-auditor.mjs core-path
# → …/Web_Toolkit/node_modules/@imyourboyroy/wcagate

node ./Web_Toolkit/wcag_auditor/bin/wcag-auditor.mjs doctor --site-profile ./site.site-profile.json
node ./Web_Toolkit/wcag_auditor/bin/wcag-auditor.mjs init --site-profile ./site.site-profile.json
node ./Web_Toolkit/wcag_auditor/bin/wcag-auditor.mjs run --site-profile ./site.site-profile.json --base-url https://example.com
```

Peers in the **client** project (Playwright + axe). The wrapper auto-installs missing peers/Chromium unless `--skip-playwright-install`:

```bash
pnpm add -D playwright @axe-core/playwright
pnpm exec playwright install chromium
```

With a site profile and no checked-in config, `run --site-profile …` implies ephemeral `--from-profile`. Checked-in configs may be `wcag-auditor.config.mjs` (toolkit) or `wcagate.config.mjs` (engine).

### Page states: audit interactive pages after interaction

A route is audited as first painted, so a tool, menu or dialog is mostly blank. List the states worth checking in the profile (WCAGate 2.5+):

```json
"diagnostics": {
  "wcagAuditor": {
    "concurrency": 3,
    "states": [
      { "name": "menu open", "path": "/", "steps": [{ "action": "click", "selector": "#mobileMenuBtn" }] },
      {
        "name": "qr result",
        "path": "/tools/qr-code-generator/",
        "steps": [
          { "action": "fill", "selector": "#qr-text", "value": "https://example.com" },
          { "action": "openDetails" },
          { "action": "waitFor", "selector": "#qr-preview svg", "state": "visible" }
        ]
      }
    ]
  }
}
```

| Action | Fields |
|--------|--------|
| `click`, `check`, `uncheck`, `expectVisible` | `selector` |
| `fill`, `selectOption` | `selector`, `value` |
| `press` | `selector`, `key` |
| `openDetails` | `selector` (optional; without it every `<details>` opens) |
| `waitFor` | `selector`, `state` (`visible`, `hidden`, `attached`, `detached`) |
| `waitForURL` / `waitForTimeout` / `setViewport` | `url` / `milliseconds` / `width`, `height` |

- States run in addition to the routes and get the same color-scheme and viewport matrix. Names must be unique: findings carry them.
- `--states <file>` (JSON array, or `{ "states": [...] }`, relative to the project root) replaces the profile's list for one run.
- `--routes` keeps only the states of those pages and says how many it left out. `--skip-states` leaves all of them out and says so.
- `--concurrency <n>` sets how many scenarios run at once.
- An engine older than 2.5 is refused (exit 2) when states or `--concurrency` are requested; they are never skipped silently.

## After every run

1. Tell the user the gate: exit `0` pass, `1` blocking, `2` execution/config/missing engine, `3` unresolved.
2. List blocking and unresolved findings with `file:line` when present.
3. Optional HTML is `results.html` (or `wcag-audit-dashboard.html` alias). Do not open the HTML as a text file. Optional viewer: engine `wcagate serve`.

## Glassmorphism / frost UI

Frosted panels are first-class in WCAGate. Axe `color-contrast` incompletes map to `cantTell` (exit 3 unresolved), not an auto-fail. Do not strip frost UI solely to silence the gate.

See WCAGate `docs/GLASSMORPHISM.md` in the installed package or on GitHub. Toolkit example: `examples/astro/frost-canttell-suppression.example.mjs`.

## Layout

```text
Web_Toolkit/wcag_auditor/          ← wrapper (this repo)
  bin/wcag-auditor.mjs             ← agent-facing CLI
  src/toolkit/                     ← --site-profile, ephemeral Astro configs
Web_Toolkit/node_modules/@imyourboyroy/wcagate
                                   ← engine (git dependency installed by pnpm, or npm without it; not committed)
```

## Apps outside the toolkit

Use WCAGate directly: `pnpm add -D github:imyourboyroy/WCAGate`. That path is out of scope for toolkit-managed sites.
