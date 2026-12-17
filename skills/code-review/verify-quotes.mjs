#!/usr/bin/env node
// Mechanical quote check for code-review findings.
// CLI: node verify-quotes.mjs <ledger.json> [windowLines]
// ledger: JSON array (or {findings:[...]}) of {file, line, quote, claim}.
// Verifies each quote occurs verbatim (modulo CRLF) within +/- window of file:line.
// Exports checkFindings() for tests; CLI prints pass/fail and exits 1 on any fail, 2 on usage/IO error.
import { readFileSync } from 'node:fs';
import { resolve, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';

const norm = (s) => String(s).replace(/\r\n/g, '\n');
// Ledgers written from Windows PowerShell 5.1 `Set-Content -Encoding utf8` carry a UTF-8 BOM.
export function parseLedger(text) {
  return JSON.parse(String(text).replace(/^\uFEFF/, ''));
}

export function checkFindings(findings, { cwd = process.cwd(), window = 6 } = {}) {
  const results = [];
  for (const f of findings) {
    const file = f.file, line = Number(f.line), quote = f.quote;
    const r = { file, line, claim: f.claim ?? '', ok: false, reason: '' };
    if (!file || !Number.isFinite(line) || typeof quote !== 'string' || quote.length === 0) { r.reason = 'missing file/line/quote'; results.push(r); continue; }
    const p = isAbsolute(file) ? file : resolve(cwd, file);
    let text;
    try { text = norm(readFileSync(p, 'utf8')); } catch (e) { r.reason = 'cannot read file: ' + e.code; results.push(r); continue; }
    const lines = text.split('\n');
    const lo = Math.max(0, line - 1 - window), hi = Math.min(lines.length, line + window);
    const windowText = lines.slice(lo, hi).join('\n');
    const q = norm(quote);
    if (windowText.includes(q)) { r.ok = true; r.reason = 'quote found near line ' + line; }
    else if (text.includes(q)) { r.reason = 'quote exists in file but NOT near line ' + line + ' (wrong line?)'; }
    else { r.reason = 'quote NOT found verbatim in file (fabricated or mis-copied)'; }
    results.push(r);
  }
  const pass = results.filter(r => r.ok).length;
  return { results, pass, fail: results.length - pass };
}

function main() {
  const ledgerPath = process.argv[2];
  const window = Math.max(0, parseInt(process.argv[3] ?? '6', 10) || 6);
  if (!ledgerPath) { console.error('usage: node verify-quotes.mjs <ledger.json> [windowLines]'); process.exit(2); }
  let data;
  try { data = parseLedger(readFileSync(ledgerPath, 'utf8')); }
  catch (e) { console.error('cannot read ledger: ' + e.message); process.exit(2); }
  const findings = Array.isArray(data) ? data : (data.findings ?? []);
  if (!Array.isArray(findings)) { console.error('ledger must be an array or {findings:[...]}'); process.exit(2); }
  const { results, pass, fail } = checkFindings(findings, { window });
  for (const r of results) console.log((r.ok ? 'PASS' : 'FAIL') + ' ' + r.file + ':' + r.line + ' - ' + r.reason + (r.claim ? ' | ' + r.claim : ''));
  console.log('summary: ' + pass + ' pass, ' + fail + ' fail, ' + results.length + ' total');
  process.exit(fail > 0 ? 1 : 0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
