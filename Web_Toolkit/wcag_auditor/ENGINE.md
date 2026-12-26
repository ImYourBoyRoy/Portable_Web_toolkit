# ENGINE.md — WCAGate, not a local copy

This folder is a **site-profile wrapper** for Portable Web Toolkit sites.

The accessibility engine is **[WCAGate](https://github.com/imyourboyroy/WCAGate)** (`@imyourboyroy/wcagate`). It is installed into `Web_Toolkit/node_modules` from GitHub as the latest release tag (semver range `github:imyourboyroy/WCAGate#semver:*`, never a pinned version). It is **not** vendored here and **not** a git submodule.

## If the engine is missing

Auto-ensure runs on `wcag-auditor doctor`, `run`, and `core-path` unless you pass `--skip-engine-install`. The toolkit also checks the public WCAGate `main` head at most once per 24 hours and refreshes the installed Git dependency when that head changes.

Manual:

```bash
cd Web_Toolkit
pnpm install --config.lockfile=false  # npm install --package-lock=false when pnpm is absent
```

The engine installs with pnpm when it is installed and with npm otherwise (`PORTABLE_TOOLKIT_PM=npm|pnpm` overrides). npm 12+ defaults `allow-git=none`; this toolkit ships [`Web_Toolkit/.npmrc`](../.npmrc) with `allow-git=all` so that known GitHub dependency can install.

Confirm:

```bash
node ./Web_Toolkit/wcag_auditor/bin/wcag-auditor.mjs core-path
# → …/Web_Toolkit/node_modules/@imyourboyroy/wcagate
```

Do **not**:

- `git clone` into `AI/wcag-auditor` and point this wrapper at it
- add a git submodule under `wcag_auditor/`
- treat a missing engine as a pass (exit `2`)

## Manual refresh without a toolkit version bump

```bash
cd Web_Toolkit
pnpm run wcagate:update
# runs the freshness check now and installs the latest WCAGate release if newer
# or:
node ./wcag_auditor/bin/wcag-auditor.mjs doctor --update-engine
```

Optional pin for one machine only: `WCAGATE_REF=<tag-or-branch>` (git ref, not a filesystem path). Leave it unset to always get the latest release.

## Testing the wrapper against an unpublished engine

Toolkit sites always use the published engine. To check wrapper changes against a WCAGate version that is not tagged yet, copy that package to a temporary folder and name it explicitly:

```bash
rsync -a --exclude .git --exclude node_modules <wcagate-source>/ /tmp/wcagate-next/
WCAGATE_ROOT=/tmp/wcagate-next node ./Web_Toolkit/wcag_auditor/bin/wcag-auditor.mjs run --site-profile <profile>
```

Every command announces the override on stderr. A path inside `AI/wcag-auditor` is still refused: a copy keeps a half-edited checkout out of an audit. Unset the variable afterwards, and never report a site's gate from such a run.
