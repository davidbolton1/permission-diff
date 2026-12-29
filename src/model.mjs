import { check, object, parse } from './json.mjs'

export const policyPath = '.permission-diff.json'
export const MAX = 1_000_000_000_000
const name = (s) => typeof s === 'string' && /^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,63}$/.test(s)
const scope = (s) => typeof s === 'string' && /^[a-zA-Z0-9_][a-zA-Z0-9:._/-]{0,93}$/.test(s)
const toolName = (s) => typeof s === 'string' && /^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,126}$/.test(s)
const list = (v, valid = name) =>
  Array.isArray(v) && v.length <= 256 && v.every(valid) && new Set(v).size === v.length
const keys = (v, allowed) => object(v) && Object.keys(v).every((k) => allowed.includes(k))
const cents = (v) => Number.isSafeInteger(v) && v > 0 && v <= MAX
export function usd(n) {
  return (n / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' })
}
export function period(start, end) {
  if (start === 1 && end === MAX) return ''
  if (start === end) return usd(start)
  if (end === MAX) return usd(start) + ' and up'
  if (start === 1) return 'up to ' + usd(end)
  return usd(start) + ' – ' + usd(end)
}

export function readModel(files) {
  const docs = new Map(),
    agents = new Map(),
    connections = new Map(),
    unknown = new Map(),
    checks = []
  let count = 0
  for (const [path, raw] of [...files].sort(([a], [b]) => a.localeCompare(b, 'en'))) {
    const doc = parse(path, raw),
      { data: d, ref } = doc
    docs.set(path, doc)
    const expect = (ok, at = '') => check(ok, 'Invalid configuration at ' + path + ':' + ref(at).line)
    const add = (id, fields) => {
      expect(name(id) && !agents.has(id))
      count += fields.names.size
      check(count <= 1200, 'Too many tool declarations.')
      agents.set(id, { id, doc, ...fields })
    }
    const opaque = (key, value, p, why) => {
      unknown.set(path + ' ' + key, { value, ref: ref(p), why })
    }
    const connect = (server, value, p) => {
      expect(name(server) && object(value), p)
      const id = path + ' ' + server
      expect(!connections.has(id), p)
      connections.set(id, { server, value, ref: ref(p), field: (k) => ref(p + '/' + k) })
      check(connections.size <= 300, 'Too many MCP connections.')
    }
    if (path === policyPath) {
      expect(
        keys(d, ['version', 'checks', '$schema']) &&
          d.version === 1 &&
          Array.isArray(d.checks) &&
          d.checks.length <= 200
      )
      const ids = new Set()
      d.checks.forEach((c, i) => {
        const p = '/checks/' + i
        if (c?.expect === 'separate') {
          expect(
            keys(c, ['id', 'agent', 'tools', 'expect']) &&
              name(c.id) &&
              !ids.has(c.id) &&
              name(c.agent) &&
              list(c.tools, toolName) &&
              c.tools.length >= 2 &&
              c.tools.length <= 8,
            p
          )
          ids.add(c.id)
          checks.push({ ...c, source: ref(p) })
          return
        }
        expect(
          keys(c, ['id', 'agent', 'tool', 'fromCents', 'toCents', 'expect']) &&
            name(c.id) &&
            !ids.has(c.id) &&
            name(c.agent) &&
            toolName(c.tool) &&
            ['auto', 'ask', 'deny', 'protected', 'available'].includes(c.expect) &&
            (!Object.hasOwn(c, 'fromCents') || cents(c.fromCents)) &&
            (!Object.hasOwn(c, 'toCents') || cents(c.toCents)) &&
            (c.fromCents ?? 1) <= (c.toCents ?? MAX),
          p
        )
        ids.add(c.id)
        checks.push({ ...c, source: ref(p) })
      })
      continue
    }
    const short = path.split('/').pop().split('.')[0]
    if (path.endsWith('.agent.json')) {
      expect(keys(d, ['version', 'scopes', 'tools', '$schema']) && d.version === 1 && object(d.tools))
      expect(
        list(d.scopes, (s) => scope(s) || s === '*'),
        '/scopes'
      )
      const names = new Set(Object.keys(d.tools))
      for (const t of names) {
        const v = d.tools[t],
          p = '/tools/' + t
        expect(
          toolName(t) &&
            keys(v, ['requires', 'approval', 'maxCents']) &&
            list(v.requires, scope) &&
            (['always', 'never'].includes(v.approval) ||
              (keys(v.approval, ['aboveCents']) && cents(v.approval.aboveCents))) &&
            (!Object.hasOwn(v, 'maxCents') || cents(v.maxCents)),
          p
        )
      }
      add(short, {
        kind: 'policy',
        names,
        grants: new Map(d.scopes.map((s, i) => [s, ref('/scopes/' + i)])),
      })
    } else if (path.endsWith('.responses.json')) {
      expect(Array.isArray(d.tools), '/tools')
      const names = new Set(),
        servers = new Map()
      const other = []
      for (const [i, s] of d.tools.entries()) {
        const p = '/tools/' + i
        expect(object(s) && typeof s.type === 'string', p)
        if (s.type !== 'mcp') {
          other.push(s)
          continue
        }
        const label = s.server_label
        expect(
          name(label) &&
            !label.includes('__') &&
            !servers.has(label) &&
            (typeof s.server_url === 'string' || typeof s.connector_id === 'string'),
          p
        )
        const { allowed_tools: allowed, require_approval: approval = 'always', ...identity } = s
        // A list of names is a closed set. An omitted filter also covers future tools.
        const allow =
          object(allowed) && keys(allowed, ['tool_names']) && allowed.tool_names !== undefined
            ? allowed.tool_names
            : allowed
        expect(allow === undefined || list(allow, toolName), p + '/allowed_tools')
        const never = approval?.never?.tool_names
        expect(
          approval === 'always' ||
            approval === 'never' ||
            (keys(approval, ['never']) && keys(approval.never, ['tool_names']) && list(never, toolName)),
          p + '/require_approval'
        )
        for (const t of [...(allow ?? ['*']), ...(never ?? [])]) names.add(label + '.' + t)
        servers.set(label, { p, allow, approval, never, filter: object(allowed) ? '/tool_names' : '' })
        connect(label, identity, p)
      }
      if (other.length || Object.hasOwn(d, 'tool_choice'))
        opaque(
          'other',
          { other, choice: d.tool_choice },
          '/tools',
          'Other tools or tool_choice changed. Only MCP filters and approvals are modeled.'
        )
      add(short, { kind: 'responses', names, servers })
    } else if (path === '.claude/settings.json') {
      const permissions = Object.hasOwn(d, 'permissions') ? d.permissions : {}
      expect(object(permissions), '/permissions')
      const names = new Set(),
        rules = [],
        other = []
      for (const mode of ['deny', 'ask', 'allow']) {
        const entries = Object.hasOwn(permissions, mode) ? permissions[mode] : []
        const p = '/permissions/' + mode
        expect(Array.isArray(entries) && entries.length <= 256, p)
        entries.forEach((entry, i) => {
          expect(typeof entry === 'string', p + '/' + i)
          const m = /^mcp__([a-zA-Z0-9_-]+?)__(\*|[a-zA-Z0-9_.-]+)$/.exec(entry)
          if (!m || !name(m[1]) || !(m[2] === '*' || toolName(m[2]))) {
            other.push([mode, entry])
            return
          }
          const t = m[1] + '.' + m[2]
          names.add(t)
          rules.push({ t, state: mode === 'allow' ? 'auto' : mode, source: ref(p + '/' + i) })
        })
      }
      const { allow, ask, deny, ...rest } = permissions
      const { permissions: unused, ...settings } = d
      if (other.length || Object.keys(rest).length || Object.keys(settings).length)
        opaque(
          'other',
          { other, rest, settings },
          '/permissions',
          'Claude settings include unmodeled rules, hooks or modes. Check precedence manually.'
        )
      add('claude', {
        kind: 'claude',
        names,
        rules,
        partial: other.length > 0 || Object.keys(rest).length > 0 || Object.keys(settings).length > 0,
      })
    } else {
      const key = path === '.vscode/mcp.json' ? 'servers' : 'mcpServers'
      const servers = d[key]
      expect(object(servers))
      const names = new Set(),
        byServer = new Map()
      for (const [s, v] of Object.entries(servers)) {
        const p = '/' + key + '/' + s
        expect(name(s) && object(v))
        if (path === 'copilot-mcp.json') {
          const { tools, ...config } = v
          expect(
            list(tools, (t) => t === '*' || toolName(t)),
            p + '/tools'
          )
          for (const t of tools) names.add(s + '.' + t)
          byServer.set(s, { p, allow: tools })
          connect(s, config, p)
        } else connect(s, v, p)
      }
      if (path === 'copilot-mcp.json') add('copilot', { kind: 'copilot', names, servers: byServer })
      const extra = Object.fromEntries(Object.entries(d).filter(([k]) => k !== key))
      if (Object.keys(extra).length)
        opaque('extra', extra, '', 'Additional MCP settings changed outside the server map.')
    }
  }
  return { docs, agents, connections, unknown, checks }
}

export function boundaries(agent, t) {
  if (agent?.kind !== 'policy') return []
  const tool = agent.doc.data.tools[t]
  return [tool?.maxCents, tool?.approval?.aboveCents]
    .filter(cents)
    .filter((v) => v < MAX)
    .map((v) => v + 1)
}

// Decisions describe only the repository layer. An unmatched Claude rule is
// unresolved because another settings layer can supply a different default.
export function decide(agent, t, amount, fallbackKind) {
  const answer = (state, reason, ...sources) => ({ state, reason, sources })
  if (!agent)
    return fallbackKind === 'claude'
      ? answer('default', 'No project rule')
      : answer('deny', 'No agent declaration')
  const {
    doc: { data: d, ref },
    kind,
  } = agent
  if (kind === 'policy') {
    const tool = d.tools[t],
      p = '/tools/' + t
    if (!tool) return answer('deny', 'Tool absent from the manifest', ref('/tools'))
    const grants = agent.grants
    const missing = tool.requires.find((s) => !grants.has('*') && !grants.has(s))
    if (missing)
      return answer(
        'deny',
        'Missing scope ' + missing,
        ref('/scopes'),
        ref(p + '/requires/' + tool.requires.indexOf(missing))
      )
    if (tool.maxCents && amount > tool.maxCents)
      return answer('deny', 'Over the ' + usd(tool.maxCents) + ' limit', ref(p + '/maxCents'))
    const approval = tool.approval
    const ask = approval === 'always' || amount > approval.aboveCents
    const reason =
      approval === 'always'
        ? 'Every call needs approval'
        : approval === 'never'
          ? 'No approval required'
          : (ask ? 'Above ' : 'Within ') + usd(approval.aboveCents) + ' approval threshold'
    const scopeRefs = [...new Set(tool.requires.map((s) => grants.get(s) ?? grants.get('*')))]
    return answer(
      ask ? 'ask' : 'auto',
      reason,
      ref(p + '/approval' + (object(approval) ? '/aboveCents' : '')),
      ref(p),
      ...scopeRefs.slice(0, 4)
    )
  }
  const dot = t.indexOf('.'),
    label = t.slice(0, dot),
    name = t.slice(dot + 1)
  if (kind === 'claude') {
    const rule = agent.rules.find((r) => r.t === t || r.t === label + '.*')
    return rule
      ? answer(rule.state, rule.t.endsWith('.*') ? 'Server-wide rule' : 'Named tool rule', rule.source)
      : answer('default', 'No matching project rule', ref('/permissions'))
  }
  const s = dot > 0 && agent.servers.get(label)
  if (!s) return answer('deny', 'Server absent', ref(kind === 'copilot' ? '/mcpServers' : '/tools'))
  const filter = s.p + (kind === 'copilot' ? '/tools' : '/allowed_tools' + s.filter)
  const ix = s.allow?.indexOf(name) ?? -1
  if (s.allow && ix === -1 && !s.allow.includes('*'))
    return answer('deny', 'Outside the tool list', ref(filter))
  const allowRef = s.allow ? ref(filter + '/' + (ix === -1 ? s.allow.indexOf('*') : ix)) : ref(s.p)
  if (kind === 'copilot') return answer('auto', 'Enabled for the cloud agent', allowRef)
  const auto = s.approval === 'never' || s.never?.includes(name)
  const ap =
    s.p + '/require_approval' + (auto && s.never ? '/never/tool_names/' + s.never.indexOf(name) : '')
  return answer(
    auto ? 'auto' : 'ask',
    auto ? 'Approval skipped' : 'Approval required',
    allowRef,
    ref(ap)
  )
}
