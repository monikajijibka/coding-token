#!/usr/bin/env node
// Mechanical structural check for a code-review ledger.
// CLI: node check-ledger.mjs <ledger.json>
// Exits 0 only when findings/triage/guards are structurally complete; prints `ledger: OK (...)`.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const HEADER_RE = /^A=(\d+) B=(\d+) C=(\d+)$/
const DISPOSITION_RE = /^(checked-no-issue|finding:([A-Z][0-9]*-[0-9]+))$/
const FINDING_ID_RE = /^[A-Z][0-9]*-[0-9]+$/

export function parseLedger(text) {
  return JSON.parse(String(text).replace(/^\uFEFF/, ''))
}

export function checkLedger(data) {
  const errors = []
  const err = (m) => errors.push(m)
  const obj = data && typeof data === 'object' && !Array.isArray(data) ? data : null
  if (!obj) return { ok: false, errors: ['ledger must be a JSON object with findings, triage and guards arrays'], counts: { findings: 0, triage: 0, guards: 0 } }
  const findings = Array.isArray(obj.findings) ? obj.findings : null
  const triage = Array.isArray(obj.triage) ? obj.triage : null
  const guards = Array.isArray(obj.guards) ? obj.guards : null
  if (!findings) err('findings must be an array')
  if (!triage) err('triage must be an array')
  if (!guards) err('guards must be an array')
  const ids = new Set()
  if (findings) {
    findings.forEach((f, i) => {
      const p = `findings[${i}]`
      if (!f || typeof f !== 'object' || Array.isArray(f)) { err(`${p} must be an object`); return }
      if (typeof f.id !== 'string' || !FINDING_ID_RE.test(f.id)) err(`${p}.id must match e.g. P2-1`)
      else if (ids.has(f.id)) err(`${p}.id duplicate: ${f.id}`)
      else ids.add(f.id)
      if (typeof f.file !== 'string' || !f.file.trim()) err(`${p}.file is required`)
      if (!Number.isInteger(f.line) || f.line < 1) err(`${p}.line must be a positive integer`)
      if (typeof f.quote !== 'string' || !f.quote.trim()) err(`${p}.quote is required (verbatim)`)
      if (typeof f.claim !== 'string' || !f.claim.trim()) err(`${p}.claim is required`)
      if (typeof f.severity !== 'string' || !/^P[0-9]+$/.test(f.severity)) err(`${p}.severity must be P0/P1/P2...`)
    })
  }
  let entryCount = 0
  if (triage) {
    if (!triage.length || typeof triage[0] !== 'string') err('triage[0] must be the header line A=<n> B=<n> C=<n>')
    else {
      const hm = triage[0].trim().match(HEADER_RE)
      if (!hm) err('triage[0] must look like A=<n> B=<n> C=<n>')
      else {
        const expect = { A: Number(hm[1]), B: Number(hm[2]), C: Number(hm[3]) }
        const seen = { A: 0, B: 0, C: 0 }
        for (let i = 1; i < triage.length; i++) {
          const line = triage[i]
          const p = `triage[${i}]`
          if (typeof line !== 'string') { err(`${p} must be a string`); continue }
          const m = line.match(/^([ABC])\|([^|]+)\|([^|]*)\|(.*)$/)
          if (!m) { err(`${p} malformed; expected group|name|disposition|reason`); continue }
          seen[m[1]] += 1
          entryCount += 1
          const disp = m[3].trim()
          const reason = m[4].trim()
          if (!disp) err(`${p} (${m[1]}|${m[2]}) has an EMPTY disposition - fill checked-no-issue or finding:<id>`)
          else {
            const dm = disp.match(DISPOSITION_RE)
            if (!dm) err(`${p} (${m[1]}|${m[2]}) invalid disposition '${disp}' (allowed: checked-no-issue or finding:<id>)`)
            else if (dm[2] && !ids.has(dm[2])) err(`${p} (${m[1]}|${m[2]}) references missing finding:${dm[2]}`)
          }
          if (!reason) err(`${p} (${m[1]}|${m[2]}) has an EMPTY reason`)
        }
        for (const g of ['A', 'B', 'C']) {
          if (seen[g] !== expect[g]) err(`triage counts mismatch for ${g}: header says ${expect[g]} but found ${seen[g]} entries`)
        }
        if (triage.length !== 1 + expect.A + expect.B + expect.C) err(`triage line count is ${triage.length}, expected 1 + A + B + C = ${1 + expect.A + expect.B + expect.C}`)
      }
    }
  }
  if (guards) {
    guards.forEach((g, i) => {
      if (typeof g !== 'string' || !g.trim()) { err(`guards[${i}] must be a non-empty string`); return }
      for (const m of g.matchAll(/finding[:\s]+([A-Z][0-9]*-[0-9]+)/g)) {
        if (!ids.has(m[1])) err(`guards[${i}] references missing finding:${m[1]}`)
      }
    })
  }
  return { ok: errors.length === 0, errors, counts: { findings: findings ? findings.length : 0, triage: entryCount, guards: guards ? guards.length : 0 } }
}

function main(argv) {
  const file = argv[0]
  if (!file || file === '-h' || file === '--help') {
    console.log('usage: node check-ledger.mjs <ledger.json>')
    process.exit(file ? 0 : 2)
  }
  let data
  try { data = parseLedger(readFileSync(file, 'utf8')) }
  catch (e) { console.error('ledger: FAIL (cannot read/parse ' + file + ': ' + e.message + ')'); process.exit(1) }
  const r = checkLedger(data)
  if (r.ok) {
    console.log(`ledger: OK (findings ${r.counts.findings}, triage ${r.counts.triage}, guards ${r.counts.guards})`)
    process.exit(0)
  }
  console.error(`ledger: FAIL (${r.errors.length} error${r.errors.length === 1 ? '' : 's'})`)
  for (const e of r.errors) console.error('  - ' + e)
  process.exit(1)
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main(process.argv.slice(2))