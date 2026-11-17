// ./Web_Toolkit/headers_deploy/src/lib/audit-lib.mjs
/**
 * Shared `_headers` audit helpers for headers-deploy and discovery-doctor.
 */

import fs from 'node:fs';
import { MANAGED_PUBLIC_START, REQUIRED_DIST_HEADERS } from './zenith-baseline.mjs';

export function auditHeadersContent(content = '') {
  const text = String(content || '');
  const missing = REQUIRED_DIST_HEADERS.filter((header) => {
    const pattern = new RegExp(`^\\s*${header}:`, 'im');
    return !pattern.test(text);
  });

  return {
    ok: missing.length === 0,
    missing,
    present: REQUIRED_DIST_HEADERS.filter((header) => !missing.includes(header)),
  };
}

export function auditHeadersFile(filePath) {
  if (!filePath || !fs.existsSync(filePath)) {
    return {
      ok: false,
      filePath,
      missing: REQUIRED_DIST_HEADERS,
      present: [],
      error: 'file missing',
    };
  }

  const content = fs.readFileSync(filePath, 'utf8');
  const result = auditHeadersContent(content);
  return { ...result, filePath, error: null };
}

export function findDistHeadersCandidates(distPath) {
  return [
    distPath,
    `${distPath}/_headers`,
    `${distPath}/client/_headers`,
  ].filter((candidate, index, all) => all.indexOf(candidate) === index);
}

export function auditDistTree(distPath) {
  const candidates = [
    `${distPath}/_headers`,
    `${distPath}/client/_headers`,
  ].filter((filePath) => fs.existsSync(filePath));

  if (candidates.length === 0) {
    return {
      ok: false,
      filePath: null,
      missing: REQUIRED_DIST_HEADERS,
      present: [],
      error: 'no _headers file under dist/ or dist/client/',
    };
  }

  for (const filePath of candidates) {
    const result = auditHeadersFile(filePath);
    if (result.ok) return result;
  }

  return auditHeadersFile(candidates[0]);
}

/**
 * Inspect `public/_headers` for the managed cache block (the one `scaffold-public --apply` writes).
 * Without it Workers serves fonts, images and /_astro assets with `max-age=0, must-revalidate`, so every visit re-asks for them.
 */
export function inspectPublicCacheBlock(publicHeadersPath) {
  const exists = Boolean(publicHeadersPath) && fs.existsSync(publicHeadersPath);
  const content = exists ? fs.readFileSync(publicHeadersPath, 'utf8') : '';
  const hasManagedBlock = content.includes(MANAGED_PUBLIC_START);
  const ownCacheRules = (content.match(/^\s*Cache-Control:/gim) || []).length;
  let message = '';
  if (!exists) {
    message = 'public/_headers does not exist, so no cache rules are deployed: fonts, images and /_astro files are served with max-age=0, must-revalidate and every visit re-asks for them. Run: headers-deploy scaffold-public --apply';
  } else if (!hasManagedBlock) {
    message = ownCacheRules
      ? `public/_headers has ${ownCacheRules} hand-written Cache-Control rule(s) but no managed cache block, so any file type they do not name (fonts, images, /_astro) is served with max-age=0, must-revalidate. Run: headers-deploy scaffold-public --apply (it keeps your rules and adds the block).`
      : 'public/_headers has no managed cache block, so fonts, images and /_astro files are served with max-age=0, must-revalidate and every visit re-asks for them. Run: headers-deploy scaffold-public --apply';
  }
  return { exists, hasManagedBlock, ownCacheRules, ok: exists && hasManagedBlock, message };
}
