# Portable Web Toolkit — Agent Instructions (Web_Toolkit)

> **Canonical copy:** see [`../AGENTS.md`](../AGENTS.md) at the repo root.

## Do first

0. [`../docs/TOOLS.md`](../docs/TOOLS.md) (which tool for which task)
1. [`../START_HERE.md`](../START_HERE.md)
2. `README.md`
3. `OPERATIONS.md` (reference — primary path is `site-readiness` JSON)
4. `ARCHITECTURE.md`

When this directory is linked into a client project, the client repository's
applicable instructions govern site work. This file governs toolkit source and
does not override client safety or release policy.

## What matters most

- `site-profiles/*.json` (or `--site-profile` path) drives all tools
- Target project root `.env` for live secrets — not toolkit `.env`
- Generated artifacts in `.runtime/` only
- Dry-run before `--apply` on Cloudflare, DNS, cache, registrar
- Custom discovery generators — **not** `@astrojs/sitemap` / `@astrojs/robots`
- `discovery-doctor` is standards-aware and policy-driven: the default contract requires `llms*`, API, humans, and security resources; explicitly relaxed or runtime-only resources are INFO when absent, while advertised-but-invalid resources are FAIL. Put client-specific requirements under `diagnostics.discovery` in the site profile.
- Live MCP discovery is read-only: probe modern `2026-07-28` `server/discover`/list methods with legacy fallback; never call tools or attach credentials. Local SSR/MCP routes are runtime-only evidence and require a live check.
- `security.txt` is required for production by default; development, preview, and staging policies may omit it because the generator intentionally returns 404 on non-indexable hosts.
- `site-readiness run` before material work when current evidence is absent or stale
- Toolkit Node installs are lockless by project configuration. Keep dependency ranges in `package.json`; run `pnpm install --config.lockfile=false` from `Web_Toolkit/` and do not add package-manager lockfiles.
- Automatic freshness runs at most once per 24 hours. It may fast-forward only a clean public `main` checkout; it never overwrites dirty, feature, exported, or unmanaged state. WCAGate refresh follows the latest published release tag (semver range, never a pinned version).

## Site deploy gate

1. `site-readiness run` → read JSON report
2. `<pm> run check` → `<pm> run build` (`<pm>` = the site's package manager, pnpm by default)
3. `discovery-doctor` on `./dist`
4. Staging → smoke → production → live discovery
5. Sync **client** `MEMORY.md` + Brand Guide if identity changed

Infrastructure: **audit → dry-run → `--apply`**. Full sequence: `OPERATIONS.md`.

## Skills

The versioned source is `../skill-pack.json`. From the repository root,
`node ./scripts/check-agent-skills.mjs --agent <client>` reports status without
changing files. An authorized installation follows
[`../docs/agent-skills/INSTALL_PROTOCOL.md`](../docs/agent-skills/INSTALL_PROTOCOL.md);
the helper is not an installer. The master router is **portable-web-toolkit**.
