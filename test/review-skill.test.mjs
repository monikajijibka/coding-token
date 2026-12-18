import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { checkFindings, parseLedger } from '../skills/code-review/verify-quotes.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')
const skillPath = join(root, 'skills', 'code-review', 'SKILL.md')
const fixture = join(here, 'fixtures', 'quote-sample.c')

test('code-review skill exists with valid frontmatter and the evidence workflow', () => {
  assert.ok(existsSync(skillPath), 'skills/code-review/SKILL.md must exist')
  const s = readFileSync(skillPath, 'utf8')
  assert.ok(s.startsWith('---'), 'frontmatter opens with ---')
  const fm = s.slice(0, s.indexOf('---', 3))
  assert.match(fm, /name:\s*code-review/)
  assert.match(fm, /description:\s*\S/)
  for (const kw of ['skeptic', 'verify-quotes.mjs', 'ledger', 'NEVER invent', 'cross-module', 'No issue', 'verbatim', 'DISPROVE']) {
    assert.ok(s.includes(kw), 'skill must cover: ' + kw)
  }
  // v7.5 speed guards: conditional delegation, capped fan-out, JSON-only output, no duplicate main reads
  assert.ok(s.includes('do NOT spawn subagents'), 'small/medium audit must stay in main thread')
  assert.ok(s.includes('AT MOST 2-3'), 'fan-out capped at 2-3')
  assert.ok(s.includes('HARD output cap'), 'subagent output must be capped')
  assert.ok(s.includes('no prose/essay'), 'subagents return JSON findings only')
  assert.ok(s.includes('does NOT deep-read HAL'), 'main thread must not duplicate deep reads while waiting')
  assert.ok(s.includes('do not poll children repeatedly'), 'no repeated polling')
  // v7.6: fast default path + targeted hit list; deep mode optional
  assert.ok(s.includes('Default fast workflow'), 'skill defaults to fast single-agent workflow')
  assert.ok(s.includes('high-yield hit list'), 'targeted recall checklist')
  for (const sec of ['Guards & bypasses', 'ISR vs main loop', 'Hardware register semantics', 'Failures & state machines', 'Numeric', 'Contracts']) {
    assert.ok(s.includes(sec), 'hit list must include: ' + sec)
  }
  assert.ok(s.includes('Optional deep mode'), 'deep mode must be optional, not the default')
  assert.ok(s.includes('one agent, ~20-30 steps, ~100k output tokens'), 'default budget must be stated')
  // v7.7: mandatory bypass pass (guards vs all writers; global gate vs single-instance commands)
  assert.ok(s.includes('### 3. Bypass pass'), 'bypass pass must be a numbered step')
  assert.ok(s.includes('EVERY caller/writer of R'), 'must grep all callers/writers of the guarded resource')
  assert.ok(s.includes('single-instance command'), 'must check global gate vs single-instance commands')
  assert.ok(s.includes('guard: <name> -> only guarded writer <path>'), 'must record guard checks in the report')
  assert.ok(s.includes('Do NOT skip it'))
  // v7.8 (pstack encode-lessons-in-structure / interrogate): mechanical triage + cross-model skeptic
  assert.ok(s.includes('triage.mjs'), 'skill must wire the mechanical triage script')
  assert.ok(s.includes('NOT findings'), 'triage output must be framed as hints, not findings')
  assert.ok(s.includes('declared in a header, defined nowhere'), 'contracts triage list')
  assert.ok(s.includes('shared-state / gate candidates'), 'multi-writer globals triage list')
  assert.ok(s.includes('low-level writers/gates'), 'multi-caller functions triage list')
  assert.ok(s.includes('(interrogate)') && s.includes('DIFFERENT model'), 'deep mode should use a different model for the skeptic when available')
  assert.ok(existsSync(join(root, 'skills', 'code-review', 'triage.mjs')), 'triage.mjs must exist next to the skill')
  // v7.9: triage dispositions, same-register evidence for RMW races, accepted design is not a defect
  assert.ok(s.includes('Triage disposition (mandatory, CHEAP)'), 'every triage entry needs a cheap disposition')
  assert.ok(s.includes('HARD BUDGET: <=~40 steps and <=~120k output tokens'), 'hard budget must be stated')
  assert.ok(s.includes('only writer-like C entries'), 'deep-check only writer-like C entries')
  assert.ok(s.includes("'main-loop only' != 'guarded'"), 'counter-example for guarded low-level writers')
  assert.ok(s.includes('explicitly states that specific behaviour is intended'), 'accepted design must be explicit about the specific behaviour')
  assert.ok(s.includes('does not excuse an observable defect'), 'config switch cannot excuse observable defects')
  assert.ok(s.includes('Never re-read the same file/range just to re-derive settled facts'), 'no repeated re-reads')
  assert.ok(s.includes('every A/B/C entry'), 'A/B/C all covered')
  assert.ok(s.includes('WRITES THE SAME REGISTER/field'), 'RMW race needs same-register writer evidence')
  assert.ok(s.includes('BSRR/BRR/ODR vs CRL/CRH'), 'different register is not a race')
  assert.ok(s.includes('Design-accepted behaviour is not a defect'), 'accepted design must not be numbered P1/P2')
  const triageSrc = readFileSync(join(root, 'skills', 'code-review', 'triage.mjs'), 'utf8')
  assert.ok(triageSrc.includes('Give EVERY A/B/C entry a disposition'), 'triage footer must remind dispositions')
  // v7.11: concrete triage path + fallback, preload timing rule, budget never skips mandatory items
  assert.ok(s.includes('node coding-token/skills/code-review/triage.mjs'), 'skill must give the workspace-relative triage command')
  assert.ok(s.includes('never silently skip triage'), 'triage failure must be reported and replaced by manual checks')
  assert.ok(s.includes('do the three checks below by grep manually'), 'manual fallback required')
  assert.ok(s.includes('Preload timing rule'), 'preload timing rule must be explicit')
  assert.ok(s.includes('the OLD compare stays active until the next update event'), 'old compare remains active until UEV')
  assert.ok(s.includes('must NOT be listed as checked-safe'), 'preload ordering must not be cleared as safe')
  assert.ok(s.includes('the budget NEVER skips mandatory items'), 'budget must not skip mandatory checks')
  // v7.12: written triage ledger + coverage summary, per-guard table, real quote-check run, mechanical source-class sweeps, report hygiene
  assert.ok(s.includes('Triage ledger = a written artifact'), 'triage ledger must be a written artifact, not mental notes')
  assert.ok(s.includes('.review-scratch/ledger.json'), 'ledger must have a concrete workspace path')
  assert.ok(s.includes('1 + A + B + C lines'), 'ledger must account for every A/B/C entry')
  assert.ok(s.includes('Triage coverage summary'), 'report must contain a triage coverage summary')
  assert.ok(s.includes("Every guard/gate goes into the report's Guard-bypass table"), 'every guard must be in the report guard table')
  assert.ok(s.includes('Guard-bypass table'), 'report must contain a guard-bypass table')
  assert.ok(s.includes('ACTUALLY RUN the quote check'), 'verify-quotes must actually execute')
  assert.ok(s.includes('node coding-token/skills/code-review/verify-quotes.mjs .review-scratch/ledger.json'), 'quote-check command must be concrete')
  assert.ok(s.includes('verify-quotes: N/N pass'), 'report must state the actual quote-check result')
  assert.ok(s.includes('fix or drop every FAIL'), 'FAIL handling must be specified')
  assert.ok(s.includes('Mandatory source-class sweeps'), 'mechanical source-class sweeps required')
  assert.ok(s.includes('Guarded low-level writer'), 'guarded low-level writer sweep required')
  assert.ok(s.includes('Fatal handlers stop actuators'), 'fatal-handler sweep required')
  assert.ok(s.includes('Mode-switch stale state'), 'mode-switch stale-state sweep required')
  assert.ok(s.includes('Global gate vs single-instance command'), 'global gate vs single-instance command sweep required')
  assert.ok(s.includes('not a project allowlist'), 'sweeps must be generic classes, not a project allowlist')
  assert.ok(s.includes('The report is INCOMPLETE without these parts'), 'final report schema must be mandatory')
  assert.ok(s.includes('Self-refuted checks are never numbered'), 'self-refuted checks must not keep finding numbers')
  assert.ok(s.includes('A self-refuted check never keeps a finding number'), 'draft cleanup must be explicit')
  assert.ok(triageSrc.includes('Guard-bypass clues'), 'triage must emit a guard-bypass clue section')
  assert.ok(triageSrc.includes('wrapper-cand'), 'triage must annotate wrapper-candidate callers')
  assert.ok(triageSrc.includes('through the same guard'), 'triage footer must point clues at the guard check')
  // v7.13: disprove every numbered finding (off-by-one witness), verify-quotes scope, triage A evidence rule, stable ids, guard table in report body, --ledger skeleton tool
  assert.ok(s.includes('--ledger <out.json>'), 'skill must document the --ledger skeleton option')
  assert.ok(s.includes('triage.mjs <src dirs...> --ledger .review-scratch/ledger.json'), 'skill must give the concrete --ledger command')
  assert.ok(s.includes('Windows PowerShell 5.1 writes UTF-16'), 'skill must warn against PowerShell > redirection for JSON')
  assert.ok(s.includes('Every finding gets a stable `id`'), 'findings must carry a stable ledger id')
  assert.ok(s.includes('assigned once in the ledger'), 'finding ids must be assigned once in the ledger')
  assert.ok(s.includes('never renumber findings between ledger and report'), 'ids must stay identical between ledger and report')
  assert.ok(s.includes('assigned once in the ledger'), 'stable id rule')
  assert.ok(s.includes('Off-by-one / truncation / boundary claims need a concrete witness'), 'boundary claims need a concrete witness')
  assert.ok(s.includes('does NOT drop the last stored character'), 'vsnprintf truncation counter-example required')
  assert.ok(s.includes('Re-open EVERY numbered finding once and try to DISPROVE it'), 'every numbered finding must be re-opened to disprove')
  assert.ok(s.includes('does NOT prove the claim is true'), 'verify-quotes only checks quote existence')
  assert.ok(s.includes('A PASS means the quote is real, not that the defect is real'), 'quote pass is not claim truth')
  assert.ok(s.includes('Triage A rule'), 'triage A evidence rule required')
  assert.ok(s.includes('NEVER invent a purpose for an undefined symbol'), 'no invented purpose for undefined declarations')
  assert.ok(s.includes('no definition and no call site in the scanned Src/Inc'), 'A rule must require a grep fact')
  assert.ok(s.includes('PRINT the actual lines in the report body under a `### Guard-bypass table` heading'), 'guard table must be printed in report body')
  assert.ok(s.includes('leaving the table only in the ledger, does NOT satisfy this'), 'ledger-only guard table does not count')
  assert.ok(triageSrc.includes('--ledger <out.json>'), 'triage usage must mention --ledger')
  assert.ok(triageSrc.includes('buildLedgerSkeleton'), 'triage must export ledger skeleton builder')
  // v7.14: tighten trigger lists, mode-switch cleanup clues (section E), prep/budget discipline and stale-scratch hygiene
  assert.ok(s.includes('step 1 loads ONLY the `code-review` skill'), 'step 1 must load only code-review skill')
  assert.ok(s.includes('prep (triage + ledger skeleton + 2-3 large parallel reads) targets <=~10 steps'), 'prep step target must be explicit')
  assert.ok(s.includes('ignore and overwrite it - never read old scratch/ledger artifacts as hints'), 'old scratch/ledger must be ignored')
  assert.ok(s.includes('settle candidates and run the DISPROVE pass BEFORE writing final finding ids'), 'settle findings before final ids')
  assert.ok(s.includes('collect candidates and run the DISPROVE pass first, then assign final ids once'), 'ledger ids assigned once after disproof')
  assert.ok(s.includes('Trigger list = verified entries only'), 'trigger list evidence rule required')
  assert.ok(s.includes('a helper that loops over every instance (or clears every per-instance flag) does NOT share the single-instance bug'), 'sibling all-instance handler counterexample required')
  assert.ok(s.includes('must NOT simultaneously be marked `checked-no-issue` for that same defect'), 'trigger vs triage checked-no-issue contradiction must be ruled out')
  assert.ok(s.includes('Triage section E lists state-reset callees'), 'section E must be referenced by mode-switch sweep')
  assert.ok(s.includes('treat every E line as a worklist item'), 'E lines are a worklist')
  assert.ok(s.includes('Every trigger entry must be one you traced to the bad state'), 'report schema must require traced triggers')
  assert.ok(triageSrc.includes('Mode-switch cleanup clues'), 'triage must emit mode-switch clue section E')
  assert.ok(triageSrc.includes('modeSwitchClues'), 'triage must compute modeSwitchClues')
  assert.ok(triageSrc.includes('isStateResetName'), 'triage must detect state-reset callees')
  assert.ok(triageSrc.includes('sibling command handlers may clear state differently'), 'triage footer must warn about sibling handlers')
})

test('coding preset wires the bundle skills dir into skill-filesystem', () => {
  const patch = readFileSync(join(root, 'cordis.patch.yml'), 'utf8')
  assert.match(patch, /customSkillDirs/)
  assert.ok(patch.includes("resolve('dsh-coding-token/package.json')"), 'bundle skills dir must be a customSkillDir')
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  assert.ok(pkg.files.includes('skills'), 'package.json files must ship skills/')
})

test('quote check: ledger with UTF-8 BOM and extra triage/guards keys parses', () => {
  const obj = parseLedger('\uFEFF{"findings":[{"file":"x","line":1,"quote":"q"}],"triage":["A=0 B=0 C=0"],"guards":[]}')
  assert.equal(obj.findings.length, 1)
  assert.deepEqual(obj.triage, ['A=0 B=0 C=0'])
})

test('quote check: real quote passes, fabricated quote fails', () => {
  const { results, pass, fail } = checkFindings([
    { file: fixture, line: 3, quote: 'int calibrated_flag = 1;', claim: 'real' },
    { file: fixture, line: 3, quote: 'int calibrated_flag = 99;', claim: 'fake' },
  ])
  assert.equal(pass, 1); assert.equal(fail, 1)
  assert.equal(results[0].ok, true)
  assert.equal(results[1].ok, false)
  assert.match(results[1].reason, /NOT found verbatim/)
})

test('quote check: quote present but at the wrong line is rejected (tight window)', () => {
  const { results } = checkFindings([{ file: fixture, line: 1, quote: 'int calibrated_flag = 1;' }], { window: 0 })
  assert.equal(results[0].ok, false)
  assert.match(results[0].reason, /NOT near line/)
})

test('quote check: all-real ledger passes; missing file/quote rejected', () => {
  const good = checkFindings([{ file: fixture, line: 3, quote: 'int calibrated_flag = 1;' }])
  assert.equal(good.fail, 0)
  const bad = checkFindings([{ file: join(here, 'fixtures', 'nope.c'), line: 1, quote: 'x' }, { file: fixture, line: 3, quote: '' }])
  assert.equal(bad.fail, 2)
  assert.match(bad.results[0].reason, /cannot read file/)
  assert.match(bad.results[1].reason, /missing file\/line\/quote/)
})
