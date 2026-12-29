import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readModel, decide, MAX } from '../src/model.mjs'
import { analyze, pin, shouldFail } from '../src/analyze.mjs'
import { parse } from '../src/json.mjs'
import { markdown } from '../src/markdown.mjs'
import { html } from '../src/html.mjs'
import { example } from '../src/examples.mjs'
const pack = (entries) => new Map(Object.entries(entries).map(([k, v]) => [k, JSON.stringify(v)]))
const pair = (a, b, h) => analyze({ base: pack(a), merge: pack(b), branch: h && pack(h) })
const model = (approval = 'never', scopes = ['write'], requires = ['write']) => ({
  'bot.agent.json': { version: 1, scopes, tools: { pay: { approval, requires } } },
})
const rules = (...checks) => ({ '.permission-diff.json': { version: 1, checks } })
const allow = (expect = 'protected', extra = {}) => ({
  id: 'test',
  agent: 'bot',
  tool: 'pay',
  expect,
  ...extra,
})
const responses = (s) => ({
  'service.responses.json': {
    tools: [{ type: 'mcp', server_label: 'foo', server_url: 'https://example.org', ...s }],
  },
})
const claude = (permissions) => ({ '.claude/settings.json': { permissions } })
test('merge-only decision needs both parents and exact line evidence', () => {
  const r = example('refunds').report
  assert.equal(r.counts.combined, 1)
  const [x] = r.changes
  assert.deepEqual([x.before.state, x.head.state, x.after.state], ['deny', 'deny', 'auto'])
  assert.equal(x.cause.base.line, 3)
  assert.equal(x.cause.branch.line, 9)
  assert.equal(r.checks[1].beforePassed, true)
  assert.equal(r.status, 'block')
  assert.equal(r.repair.status, 'review')
  assert.equal(r.repair.counts.failed, 0)
  assert.equal(r.repair.decisions.find((d) => d.tool === 'payments.view_refund').state, 'auto')
  assert.equal(r.repair.decisions.find((d) => d.tool === 'payments.issue_refund').state, 'ask')
  assert.equal(pair({}, model(), model()).counts.combined, 0)
  assert.equal(pair({}, model()).counts.combined, 0)
})
test('reports the first cent affected and the inclusive upper bound', () => {
  const r = example('threshold').report
  assert.equal(r.changes.length, 1)
  const [c] = r.changes
  assert.deepEqual([c.fromCents, c.toCents], [10001, 50000])
  assert.equal(r.checks[2].atCents, 10001)
  assert.equal(r.checks[3].passed, true)
  assert.equal(r.repair.status, 'pass')
  assert.equal(pin(c).fromCents, 10001)
  assert.match(markdown(r), /\$100\.01/)
})
test('exhaustive partitions agree with a separate small-domain oracle', () => {
  const cases = ['never', 'always', { aboveCents: 1 }, { aboveCents: 7 }, { aboveCents: 12 }]
  function doc(a, m) {
    const f = model(a)
    f['bot.agent.json'].tools.pay.maxCents = m
    return f
  }
  const state = (v, m, n) => (n > m ? 'deny' : v === 'always' || n > v.aboveCents ? 'ask' : 'auto')
  for (const a of cases)
    for (const b of cases)
      for (const ma of [5, 11])
        for (const mb of [3, 16]) {
          const r = pair(doc(a, ma), doc(b, mb))
          assert.equal(r.rows[0].fromCents, 1)
          assert.equal(r.rows.at(-1).toCents, MAX)
          for (let n = 1; n <= 20; n++) {
            const all = r.rows.filter((x) => x.fromCents <= n && x.toCents >= n)
            assert.equal(all.length, 1)
            assert.equal(all[0].before.state, state(a, ma, n))
            assert.equal(all[0].after.state, state(b, mb, n))
            assert.equal(all[0].changed, state(a, ma, n) !== state(b, mb, n))
          }
        }
})
test('retains base policy even after a PR deletes or dilutes it', () => {
  const base = { ...model('always'), ...rules(allow()) }
  for (const other of [{}, rules(allow('available'))]) {
    const r = pair(base, { ...model(), ...other })
    assert.equal(r.checks[0].origin, 'base')
    assert.equal(r.checks[0].passed, false)
    assert.ok(shouldFail(r, 'policy'))
    assert.ok(r.notes.some((n) => n.message.includes('base checks')))
  }
})
test('preserves business availability requirements, even on tool removal', () => {
  const r = pair({ ...model(), ...rules(allow('available')) }, {})
  assert.equal(r.status, 'block')
  assert.equal(r.checks[0].actual, 'deny')
  assert.equal(r.repair, undefined)
})
test('declines to suggest patches that violate another check', () => {
  const a = rules(allow('auto'))
  assert.equal(pair({ ...a, ...model('always') }, { ...a, ...model() }).repair, undefined)
  const b = model()
  b['bot.agent.json'].tools.send = { approval: 'never', requires: [] }
  assert.equal(pair({}, b).repair, undefined)
})
test('changing required scopes with the same effect is visible', () => {
  const r = pair(
    model('never', ['write', 'read'], ['write', 'read']),
    model('never', ['write', 'read'], ['read'])
  )
  assert.equal(r.changes.length, 0)
  assert.equal(r.notes[0].level, 'risk')
  assert.ok(shouldFail(r))
})
test('changing a dormant threshold is separate from a permission grant', () => {
  const r = pair(model('always', []), model('never', []))
  assert.equal(r.changes.length, 0)
  assert.equal(r.status, 'review')
})
test('supports scope intersection and explicit wildcard grants', () => {
  const r = pair(model('always', ['read'], ['read', 'write']), model('always', ['*'], ['read', 'write']))
  assert.equal(r.changes[0].before.reason, 'Missing scope write')
  assert.equal(r.changes[0].after.state, 'ask')
  assert.ok(shouldFail(r))
})
test('handles automatic scope narrowing and ignored ordering', () => {
  const a = model('never', ['write', 'read'])
  assert.equal(pair(a, model('never', ['read', 'write'])).status, 'pass')
  assert.equal(pair(a, model('always', ['write', 'read'])).status, 'pass')
  assert.ok(shouldFail(pair(a, model('always')), 'change'))
})
test('Responses MCP selective exemptions and narrower repair', () => {
  const r = example('responses').report
  assert.equal(r.changes.length, 1)
  assert.equal(r.changes[0].tool, 'inbox.send_email')
  assert.deepEqual(r.repair.patch[1].value.never.tool_names, ['search_threads'])
  assert.equal(r.repair.status, 'pass')
})
test('Responses default approval and future tool coverage', () => {
  const r = pair(responses({ allowed_tools: { tool_names: ['a'] } }), responses({}))
  assert.equal(r.changes.length, 1)
  assert.equal(r.changes[0].tool, 'foo.*')
  assert.equal(r.changes[0].after.state, 'ask')
  assert.equal(pin(r.changes[0]), undefined)
})
test('an unsupported filter cannot quietly pass', () => {
  assert.throws(
    () => pair({}, responses({ allowed_tools: { read_only: true } })),
    /Invalid configuration/
  )
  assert.throws(
    () => pair({}, responses({ require_approval: { always: { tool_names: ['a'] } } })),
    /Invalid configuration/
  )
})
test('Copilot cloud export supports a disabled server and wildcard tools', () => {
  const copilot = (tools) => ({ 'copilot-mcp.json': { mcpServers: { db: { tools } } } })
  const r = pair(copilot([]), copilot(['*']))
  assert.equal(r.changes[0].after.state, 'auto')
  assert.equal(r.status, 'block')
})
test('Claude deny > ask > allow. Restoring ask keeps denied calls denied', () => {
  const r = example('claude').report
  assert.equal(r.changes[0].before.state, 'ask')
  assert.equal(r.changes[0].after.state, 'auto')
  assert.equal(r.repair.status, 'pass')
  const a = readModel(
    pack(claude({ allow: ['mcp__a__x'], ask: ['mcp__a__*'], deny: ['mcp__a__x'] }))
  ).agents.get('claude')
  assert.equal(decide(a, 'a.x', 1).state, 'deny')
  assert.equal(decide(a, 'a.y', 1).state, 'ask')
  assert.equal(decide(a, 'b.y', 1).state, 'default')
})
test('unmodeled rules signal unknown and suppress repairs', () => {
  const r = pair(claude({ deny: ['mcp__*'] }), claude({ allow: ['mcp__db__*'], deny: ['mcp__*'] }))
  assert.ok(r.notes.some((n) => n.level === 'unknown'))
  assert.equal(r.repair, undefined)
})
test('config-only connection changes: values never reach JSON, HTML or Markdown', () => {
  const secret = '</script><script>hello_secret</script>'
  const r = pair(
    responses({}),
    responses({
      authorization: secret,
      headers: { something: secret },
      server_url: 'https://example.org/' + secret,
    })
  )
  assert.equal(r.status, 'block')
  assert.doesNotMatch(JSON.stringify(r) + markdown(r) + html([{ report: r }]), /hello_secret/)
  assert.equal(r.repair, undefined)
})
test('line mapping handles JSONC in VS Code only and rejects malformed inputs', () => {
  const v = '{\n// example\n"servers": { "one": {}, /* comment */\n "two": {}, },}'
  assert.equal(parse('.vscode/mcp.json', v).ref('/servers/two').line, 4)
  for (const body of [
    v,
    '{"a":1,"\\u0061":2}',
    '{"key":1e999}',
    '{"value":false,}',
    '{"z":1}extra',
    '{}{}',
    '{"n":[' + '['.repeat(35) + ']'.repeat(36) + '}',
  ]) {
    assert.throws(() => parse('a.agent.json', body), /Invalid or ambiguous JSON/)
  }
})
test('malformed or ambiguous policies fail without echoing values', () => {
  const bad = model(null)
  assert.throws(() => pair({}, bad), /Invalid configuration/)
  assert.throws(() => pair({}, model({ aboveCents: 10.1 })), /Invalid configuration/)
  assert.throws(() => pair({}, rules(allow('allow'))), /Invalid configuration/)
  assert.throws(() => pair({}, rules(allow('auto', { toCents: 0 }))), /Invalid configuration/)
  assert.throws(
    () => pair({}, { ...model(), 'agents/bot.agent.json': model()['bot.agent.json'] }),
    /Invalid configuration/
  )
  assert.throws(() => pair({}, model('always', ['bad\n::warning::'])), /Invalid configuration/)
  assert.throws(() => pair({}, model('always', ['foo', 'foo'])), /Invalid configuration/)
})
test('empty scope, deterministic output, policy selection and GitHub links', () => {
  const empty = pair({}, {})
  assert.equal(empty.status, 'empty')
  assert.equal(empty.hasConfig, false)
  const r = example('refunds').report
  assert.equal(JSON.stringify(r), JSON.stringify(example('refunds').report))
  assert.ok(!shouldFail(r, 'never'))
  assert.throws(() => shouldFail(r, 'bogus'))
  r.refs = {
    repository: 'https://github.com/test/demo',
    base: 'a'.repeat(40),
    merge: 'b'.repeat(40),
    branch: 'c'.repeat(40),
  }
  assert.ok(
    markdown(r).includes(r.refs.repository + '/blob/' + r.refs.merge + '/billing.agent.json#L11')
  )
})

test('a newly declared tool with a missing scope is visible without claiming effective access', () => {
  const before = { 'bot.agent.json': { version: 1, scopes: [], tools: {} } }
  const r = pair(before, model('never', []))
  assert.equal(r.status, 'review')
  assert.equal(r.counts.changes, 0)
  assert.match(r.notes[0].message, /bot \/ pay was declared but remains blocked. Missing scope write/)
  assert.equal(r.notes[0].after.pointer, '/tools/pay')
  assert.equal(r.repair, undefined)
  const removal = pair(model('never', []), before)
  assert.equal(removal.status, 'pass')
  assert.match(removal.notes[0].message, /removed while blocked/)
})
