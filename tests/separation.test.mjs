import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext, Script } from 'node:vm'
import { analyze, shouldFail } from '../src/analyze.mjs'
import { example, examples } from '../src/examples.mjs'
import { markdown, plain } from '../src/markdown.mjs'
import { html } from '../src/html.mjs'

const duty = {
  id: 'approve-separately',
  agent: 'cash',
  tools: ['create', 'release'],
  expect: 'separate',
}
const roots = (create, release, check = duty) =>
  new Map([
    [
      'cash.agent.json',
      JSON.stringify({
        version: 1,
        scopes: [],
        tools: {
          create: { requires: [], approval: create },
          release: { requires: [], approval: release },
        },
      }),
    ],
    ['.permission-diff.json', JSON.stringify({ version: 1, checks: [check] })],
  ])
test('separation catches a merge-only tool set even when no single decision is merge-only', () => {
  const r = example('payouts').report
  assert.equal(r.counts.combined, 0)
  assert.equal(r.counts.combinedSets, 1)
  assert.equal(r.checks[0].members.length, 2)
  assert.equal(r.checks[0].actual, 'auto')
  assert.equal(r.checks[0].combined, true)
  assert.ok(shouldFail(r, 'policy'))
  assert.equal(r.repair.status, 'review')
  assert.equal(r.repair.counts.failed, 0)
  assert.equal(r.repair.checks.length, 3)
  assert.deepEqual(r.repair.patch[1].value, { never: { tool_names: ['get_payout_status'] } })
  assert.equal(r.repair.patch[1].path, '/tools/1/require_approval')
  assert.equal(r.repair.decisions.find((x) => x.tool === 'ledger.create_payout').state, 'auto')
  assert.equal(r.repair.decisions.find((x) => x.tool === 'bank.release_payout').state, 'ask')
  assert.match(markdown(r), /Only the merge lets/)
  assert.match(plain(r), /MERGE ONLY.*separate duties/)
  assert.doesNotMatch(markdown(r) + plain(r), /undefined/)
})
test('two snapshots can show a conflict without attributing it to a merge', () => {
  const r = analyze({ base: roots('never', 'always'), merge: roots('never', 'never') })
  assert.equal(r.status, 'block')
  assert.equal(r.checks[0].combined, false)
  assert.equal(r.counts.combinedSets, 0)
  assert.equal(r.checks[0].beforePassed, true)
  assert.equal(r.repair.checks[0].passed, true)
  assert.doesNotMatch(markdown(r), /Only the merge/)
})
test('base duty survives deletion, weakening and duplicate proposed definitions', () => {
  for (const mode of ['delete', 'duplicate', 'weaken']) {
    const base = roots('never', 'always'),
      branch = roots('always', 'never'),
      merge = roots('never', 'never')
    if (mode === 'delete') merge.delete('.permission-diff.json')
    if (mode === 'duplicate')
      merge.set(
        '.permission-diff.json',
        JSON.stringify({ version: 1, checks: [{ ...duty, id: 'renamed' }] })
      )
    if (mode === 'weaken') merge.set('.permission-diff.json', JSON.stringify({ version: 1, checks: [] }))
    const r = analyze({ base, branch, merge })
    assert.equal(r.counts.combinedSets, 1)
    assert.equal(r.checks[0].origin, 'base')
    assert.equal(r.checks[0].passed, false)
    assert.ok(shouldFail(r, 'policy'))
  }
})
test('existing violations are visible and never advertised as newly combined', () => {
  const base = roots('never', 'never')
  const r = analyze({ base, merge: base, branch: base })
  assert.equal(r.counts.changes, 0)
  assert.equal(r.counts.combinedSets, 0)
  assert.equal(r.checks[0].beforePassed, false)
  assert.equal(r.repair, undefined)
  assert.ok(shouldFail(r, 'policy'))
})
test('any automatic amount counts, even if higher amounts require approval', () => {
  const r = analyze({
    base: roots('never', 'always'),
    branch: roots('always', 'never'),
    merge: roots({ aboveCents: 2 }, { aboveCents: 1 }),
  })
  assert.equal(r.counts.combinedSets, 1)
  assert.equal(r.checks[0].passed, false)
  assert.equal(r.repair.status, 'pass')
})
test('unresolved client defaults cannot prove separation or a merge-only conflict', () => {
  const doc = (allow) =>
    new Map([
      ['.claude/settings.json', JSON.stringify({ permissions: { allow } })],
      [
        '.permission-diff.json',
        JSON.stringify({
          version: 1,
          checks: [{ ...duty, agent: 'claude', tools: ['pay.create', 'pay.release'] }],
        }),
      ],
    ])
  const a = doc(['mcp__pay__create']),
    b = doc(['mcp__pay__release'])
  const first = analyze({ base: a, merge: b })
  assert.equal(first.checks[0].actual, 'default')
  assert.ok(shouldFail(first, 'policy'))
  const next = analyze({ base: a, branch: b, merge: doc(['mcp__pay__*']) })
  assert.equal(next.counts.combinedSets, 0)
})
test('rejects ill-defined separation checks', () => {
  for (const invalid of [
    { tools: ['create'] },
    { tools: ['create', 'create'] },
    { tools: ['*', 'create'] },
    { tools: Array.from({ length: 9 }, (_, i) => 'a' + i) },
    { tool: 'single' },
    { fromCents: 5 },
    { agent: null },
  ]) {
    assert.throws(
      () => analyze({ base: new Map(), merge: roots('never', 'never', { ...duty, ...invalid }) }),
      /Invalid configuration/
    )
  }
})
test('a wildcard suggestion cannot disrupt previously automatic access', () => {
  const c = (allow) => new Map([['.claude/settings.json', JSON.stringify({ permissions: { allow } })]])
  const r = analyze({ base: c(['mcp__ledger__view']), merge: c(['mcp__ledger__*']) })
  assert.equal(r.status, 'block')
  assert.equal(r.repair, undefined)
})
test('oversized suggested rule list cannot invalidate an otherwise readable report', () => {
  const ask = Array.from({ length: 256 }, (_, i) => 'mcp__ledger__view' + i)
  const c = (allow) =>
    new Map([['.claude/settings.json', JSON.stringify({ permissions: { allow, ask } })]])
  const r = analyze({ base: c([]), merge: c(['mcp__ledger__new']) })
  assert.equal(r.status, 'block')
  assert.equal(r.repair, undefined)
})
test('offline demo contains the same engine and matches CLI decisions and summaries', () => {
  const source = readFileSync(new URL('../docs/index.html', import.meta.url), 'utf8')
  const scripts = [...source.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1])
  assert.equal(scripts.length, 2)
  for (const s of scripts) new Script(s)
  const start = scripts[1].indexOf('// Browser-only editor.')
  assert.ok(start > 0)
  const api = runInNewContext(
    scripts[1].slice(0, start) + '\nreturn {analyze,markdown}\n})()',
    { structuredClone },
    { timeout: 3000 }
  )
  for (const key of Object.keys(examples)) {
    const x = example(key)
    const report = api.analyze(
      Object.fromEntries(Object.entries(x.files).map(([s, v]) => [s, new Map(Object.entries(v))]))
    )
    assert.equal(JSON.stringify(report), JSON.stringify(x.report))
    assert.equal(api.markdown(report), markdown(x.report))
    const production = html([{ report }])
    assert.doesNotMatch(
      production,
      /Compare files locally|https:\/\/bank\.example|https:\/\/inbox\.example/
    )
  }
})

test('a missing profile cannot pass a negative test or a group test', () => {
  for (const testCase of [duty, { id: 'protected', tool: 'pay', expect: 'protected' }]) {
    const root = roots('always', 'always', { ...testCase, agent: 'typo' })
    const r = analyze({ base: root, merge: root })
    assert.ok(shouldFail(r, 'policy'))
    assert.equal(r.checks[0].actual, 'unknown')
    assert.match(markdown(r), /Unknown agent/)
    assert.match(plain(r), /Unknown agent/)
    assert.doesNotMatch(markdown(r), /undefined/)
  }
})
