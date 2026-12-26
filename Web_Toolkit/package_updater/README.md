# Package Updater

Checks npm registry versions and optionally rewrites `package.json` dependency pins while preserving range operators (`^`, `~`, `>=`, …).

For **Astro** projects, also runs the official upgrade tool:

```bash
npx --yes @astrojs/upgrade [--dry-run]
```

That keeps Astro core and official `@astrojs/*` integrations coordinated — pin bumps alone are not enough.

## Usage

```bash
# Dry-run: @astrojs/upgrade --dry-run + registry pin report
node ./Web_Toolkit/package_updater/bin/package-updater.mjs run --project-root .

# Apply: real @astrojs/upgrade + write pin updates
node ./Web_Toolkit/package_updater/bin/package-updater.mjs run --project-root . --apply

# Pins only
node ./Web_Toolkit/package_updater/bin/package-updater.mjs run --project-root . --skip-astro-upgrade --apply

# Take one new major after reading its migration notes
node ./Web_Toolkit/package_updater/bin/package-updater.mjs run --project-root . --apply --allow-major @astrojs/cloudflare

# Optional Astro dist-tag
node ./Web_Toolkit/package_updater/bin/package-updater.mjs run --project-root . --apply --astro-tag latest
```

## Behavior

1. **Astro detect** — `astro` in dependencies/devDependencies, or an `astro.config.*` file.
2. **`@astrojs/upgrade`** — dry-run unless `--apply`; skip with `--skip-astro-upgrade`.
3. **Registry pins** — latest stable for each remaining dependency; preserves operators.
4. **Majors are a decision** — a new major that peers would allow (for example `@astrojs/cloudflare` 14 -> 15) is held on the current major and listed last as `major`. `--allow-major @astrojs/cloudflare` opts in one package, `--allow-major` all of them. A range that already admits it (`>=14`) and a package in `acceptPeerConflicts` count as opted in. While an `astro` or `@astrojs/*` major is pending, `@astrojs/upgrade` is skipped because it would take it; the resolver still applies the minor updates.
5. **TypeScript cap** — stays on latest 6.x while `@astrojs/check` peers only allow `^5 || ^6`.
6. Skips `file:` and `workspace:` references.
7. **Exits non-zero** when registry fetch fails or `@astrojs/upgrade` fails.

After `--apply`, run `npm install` in the project if the lockfile still needs a refresh.

## Exit codes

| Code | Meaning |
|------|---------|
| `0` | Astro upgrade (if any) and registry lookups succeeded. |
| `1` | Missing/invalid `package.json`, write failure, registry fetch failure, or `@astrojs/upgrade` failure. |
