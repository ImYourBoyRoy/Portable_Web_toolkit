// ./Web_Toolkit/headers_deploy/src/commands/audit.mjs
/**
 * Audits public and dist `_headers` files against the Zenith security baseline.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  resolveHeadersConfig,
  resolveProfile,
  resolveProjectRoot,
  resolvePublicHeadersPath,
} from '../lib/paths.mjs';
import { auditHeadersContent, auditDistTree, inspectPublicCacheBlock } from '../lib/audit-lib.mjs';

export async function runAudit(flags = {}) {
  const resolved = flags['site-profile'] || flags.profile ? resolveProfile(flags) : null;
  const projectRoot = resolveProjectRoot(flags, resolved);
  const headersConfig = resolveHeadersConfig(resolved?.profile || {});
  const publicPath = resolvePublicHeadersPath(projectRoot);
  const distRoot = path.join(projectRoot, 'dist');

  console.log('\nHeaders deploy: audit');
  console.log(`- Project root: ${projectRoot}`);
  console.log(`- Public file: ${publicPath}`);
  console.log(`- Dist root: ${distRoot}`);

  let exitCode = 0;

  const cacheBlock = inspectPublicCacheBlock(publicPath);
  if (cacheBlock.ok) {
    console.log('[PASS] Public cache baseline present (managed block in public/_headers)');
  } else {
    console.warn(`[WARN] ${cacheBlock.message}`);
    exitCode = 1;
  }
  if (cacheBlock.exists) {
    const publicSecurity = auditHeadersContent(fs.readFileSync(publicPath, 'utf8'));
    if (publicSecurity.present.includes('Content-Security-Policy')) {
      console.log('[INFO] CSP found in public/_headers. Prefer write-deploy to inject CSP at deploy time only.');
    }
  }

  const distResult = auditDistTree(distRoot);

  if (!distResult.filePath) {
    console.warn('[FAIL] dist _headers missing. Run build, then headers-deploy write-deploy.');
    return 1;
  }

  if (distResult.ok) {
    console.log(`[PASS] Deploy headers at ${distResult.filePath}`);
    for (const header of distResult.present) {
      console.log(`       ✓ ${header}`);
    }
  } else {
    console.warn(`[FAIL] Deploy headers incomplete at ${distResult.filePath}`);
    for (const header of distResult.missing) {
      console.warn(`       ✗ ${header}`);
    }
    exitCode = 1;
  }

  if (headersConfig.distSubdir) {
    console.log(`[INFO] distSubdir=${headersConfig.distSubdir}`);
  }

  return exitCode;
}
