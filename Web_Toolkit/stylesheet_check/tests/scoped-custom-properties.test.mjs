// ./Web_Toolkit/stylesheet_check/tests/scoped-custom-properties.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { scanStylesheets } from '../src/lib/scanner.mjs';

describe('scoped custom properties', () => {
  it('keeps component variables out of global token placement and duplicate checks', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'styles-scoped-vars-'));
    fs.mkdirSync(path.join(root, 'src', 'styles'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src', 'styles', 'tokens.css'), ':root { --color-bg: #000; }\n');
    fs.writeFileSync(path.join(root, 'src', 'styles', 'global.css'), '@import "./tokens.css";\n.button { --button-color: red; }\n');
    fs.writeFileSync(path.join(root, 'src', 'styles', 'panel.css'), '.panel { --button-color: blue; }\n');
    fs.writeFileSync(path.join(root, 'src', 'styles', 'motion.css'), '/* --comment-only: nope; */\n.card { --motion-time: 300ms; }\n');
    fs.mkdirSync(path.join(root, 'src', 'kit', 'css'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src', 'kit', 'css', 'motion.css'), ':root { --mk-accent: cyan; }\n');

    const report = scanStylesheets(root);
    assert.equal(report.findings.filter((finding) => finding.category === 'token-placement').length, 0);
    assert.equal(report.findings.filter((finding) => finding.category === 'duplicate-token').length, 0);
  });

  it('still requires global custom properties to live in tokens.css', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'styles-global-vars-'));
    fs.mkdirSync(path.join(root, 'src', 'styles'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src', 'styles', 'tokens.css'), ':root { --color-bg: #000; }\n');
    fs.writeFileSync(path.join(root, 'src', 'styles', 'global.css'), '@import "./tokens.css";\n:root { --stray-token: red; }\n');

    const report = scanStylesheets(root);
    assert.ok(report.findings.some((finding) => finding.category === 'token-placement' && /stray-token/.test(finding.excerpt)));
  });
});
