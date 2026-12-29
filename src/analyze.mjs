import { check, same, InputError } from './json.mjs'
import { readModel, decide, boundaries, policyPath, MAX, period, usd } from './model.mjs'

export const rank = { deny: 0, ask: 1, auto: 2 }
export const labels = {
  deny: 'Blocked',
  ask: 'Approval required',
  auto: 'Automatic',
  default: 'Client default',
  unknown: 'Unknown agent',
}
const explicit = (c, state) =>
  c.expect === state ||
  (c.expect === 'available' && ['auto', 'ask'].includes(state)) ||
  (c.expect === 'protected' && ['deny', 'ask'].includes(state))
const union = (...arrays) => [...new Set(arrays.flatMap((a) => Array.from(a ?? [])))].sort()
const keys = (a, b) => union(a.keys(), b.keys())
const checkKey = (a, t) => a + '/' + t
function differences(base, merge) {
  const notes = []
  const note = (level, message, before, after) => notes.push({ level, message, before, after })
  for (const k of keys(base.connections, merge.connections)) {
    const a = base.connections.get(k),
      b = merge.connections.get(k)
    if (same(a?.value, b?.value)) continue
    const server = (b ?? a).server
    if (!a || !b) {
      note(
        b ? 'review' : 'info',
        server +
          (b
            ? ' was registered. Server tools and credentials need verification.'
            : ' was removed from the server map.'),
        a?.ref,
        b?.ref
      )
      continue
    }
    const fields = keys(new Map(Object.entries(a.value)), new Map(Object.entries(b.value))).filter(
      (f) => !same(a.value[f], b.value[f])
    )
    const topic = (k) =>
      ['url', 'server_url', 'connector_id', 'type', 'transport', 'serverUrl'].includes(k)
        ? 'endpoint or transport'
        : ['headers', 'env', 'envFile', 'authorization', 'oauth', 'auth', 'requestInit'].includes(k)
          ? 'authentication or environment'
          : ['args', 'command', 'cwd'].includes(k)
            ? 'launch command or arguments'
            : 'server settings'
    const names = [...new Set(fields.map(topic))].join(', ')
    // No connection value (or arbitrary object key) is interpolated into a report.
    const field = [
      'url',
      'server_url',
      'headers',
      'env',
      'authorization',
      'args',
      'command',
      'type',
      'connector_id',
    ].find((f) => fields.includes(f))
    note(
      'unknown',
      server + ' changed ' + names + '. Values hidden. Verify the server and effective access.',
      field ? a.field(field) : a.ref,
      field ? b.field(field) : b.ref
    )
  }
  for (const k of keys(base.unknown, merge.unknown)) {
    const a = base.unknown.get(k),
      b = merge.unknown.get(k)
    if (!same(a?.value, b?.value)) note('unknown', (b ?? a).why, a?.ref, b?.ref)
  }
  for (const id of keys(base.agents, merge.agents)) {
    const a = base.agents.get(id),
      b = merge.agents.get(id)
    if (a && b && a.kind !== b.kind)
      note('unknown', id + ' switched formats. Confirm the identity mapping.', a.doc.ref(), b.doc.ref())
    if ((a?.partial || b?.partial) && !same(a?.doc.data, b?.doc.data))
      note(
        'unknown',
        'Claude rules outside the supported subset may change these decisions.',
        a?.doc.ref(),
        b?.doc.ref()
      )
    if (a?.kind === 'policy' && b?.kind === 'policy') {
      for (const tool of a.names)
        if (b.names.has(tool)) {
          const old = a.doc.data.tools[tool],
            next = b.doc.data.tools[tool],
            at = '/tools/' + tool
          if (!same([...old.requires].sort(), [...next.requires].sort())) {
            const weaker = old.requires.some((s) => !next.requires.includes(s))
            note(
              weaker ? 'risk' : 'review',
              id +
                ' / ' +
                tool +
                ' changed required scopes from ' +
                (old.requires.join(', ') || 'none') +
                ' to ' +
                (next.requires.join(', ') || 'none') +
                '.',
              a.doc.ref(at + '/requires'),
              b.doc.ref(at + '/requires')
            )
          } else if (
            (!same(old.approval, next.approval) || old.maxCents !== next.maxCents) &&
            [1, ...boundaries(a, tool), ...boundaries(b, tool)].every(
              (n) => decide(a, tool, n).state === decide(b, tool, n).state
            )
          ) {
            note(
              'review',
              id +
                ' / ' +
                tool +
                ' changed a limit or approval rule without changing a current decision.',
              a.doc.ref(at),
              b.doc.ref(at)
            )
          }
        }
    }
    for (const grant of union(a?.grants?.keys(), b?.grants?.keys())) {
      const before = a?.grants?.get(grant),
        after = b?.grants?.get(grant)
      if (!!before !== !!after)
        note(
          after ? (grant === '*' ? 'risk' : 'review') : 'info',
          id + (after ? ' gains ' : ' loses ') + 'the declared scope ' + grant + '.',
          before ?? a?.doc.ref('/scopes'),
          after ?? b?.doc.ref('/scopes')
        )
    }
  }
  const p = base.docs.get(policyPath),
    q = merge.docs.get(policyPath)
  if (!same(p?.data, q?.data))
    note(
      'review',
      'Review checks changed. The base checks still apply. Proposed checks are previewed separately.',
      p?.ref(),
      q?.ref()
    )
  return notes
}

function test(c, rows, kind) {
  const within = rows.filter((r) => r.fromCents <= (c.toCents ?? MAX) && r.toCents >= (c.fromCents ?? 1))
  const failure = (side) => within.find((r) => !explicit(c, r[side].state))
  const failed = failure('after')
  return {
    ...c,
    origin: kind,
    passed: !failed,
    beforePassed: !failure('before'),
    ...(failed
      ? {
          actual: failed.after.state,
          atCents: Math.max(c.fromCents ?? 1, failed.fromCents),
          evidence: failed.after.sources,
        }
      : {}),
  }
}

// An agent can carry out the whole set unattended if every tool has at
// least one automatic call. Check the union of intervals for each tool.
// Keep each member's proof so readers can see the other half of the change.
function separation(c, index, origin, threeWay) {
  const members = c.tools.map((tool) => {
    const group = index.get(checkKey(c.agent, tool))
    const proof = (side) => {
      const pick =
        group.find((x) => x[side].state === 'auto') ??
        group.find((x) => x[side].state === 'default') ??
        group.find((x) => x[side].state === 'ask') ??
        group[0]
      return { ...pick[side], fromCents: pick.fromCents }
    }
    return {
      tool,
      before: proof('before'),
      after: proof('after'),
      ...(threeWay ? { head: proof('head') } : {}),
    }
  })
  function outcome(side) {
    const decisions = members.map((m) => m[side].state)
    if (decisions.some((s) => s === 'deny' || s === 'ask')) return 'separate'
    return decisions.every((s) => s === 'auto') ? 'auto' : 'default'
  }
  const actual = outcome('after'),
    beforePassed = outcome('before') === 'separate'
  const combined = threeWay && actual === 'auto' && beforePassed && outcome('head') === 'separate'
  return {
    ...c,
    origin,
    members,
    combined,
    actual,
    passed: actual === 'separate',
    beforePassed,
    evidence: members.flatMap((m) => m.after.sources.slice(0, 2)),
  }
}

export function compare(base, merge, branch) {
  const notes = differences(base, merge)
  const policyChanged = !same(base.docs.get(policyPath)?.data, merge.docs.get(policyPath)?.data)
  const proposed = policyChanged ? merge.checks : []
  const allChecks = [...base.checks, ...proposed]
  const rows = [],
    index = new Map(),
    formats = new Set()
  const ids = union(
    base.agents.keys(),
    merge.agents.keys(),
    branch?.agents.keys(),
    allChecks.map((c) => c.agent)
  )
  for (const agent of ids) {
    const a = base.agents.get(agent),
      b = merge.agents.get(agent),
      h = branch?.agents.get(agent)
    const kind = (b ?? a ?? h)?.kind
    if (kind) formats.add(kind)
    // A declaration may be added before its required scopes. Report this
    // separately from access that is usable in the current snapshot.
    if (a?.kind === 'policy' || b?.kind === 'policy') {
      for (const tool of union(a?.names, b?.names)) {
        const presentA = a?.kind === 'policy' && a.names.has(tool)
        const presentB = b?.kind === 'policy' && b.names.has(tool)
        if (!!presentA === !!presentB) continue
        const agentModel = presentB ? b : a
        const decision = decide(agentModel, tool, 1)
        if (decision.state !== 'deny') continue
        notes.push({
          level: presentB ? 'review' : 'info',
          message:
            agent +
            ' / ' +
            tool +
            (presentB ? ' was declared but remains blocked. ' : ' was removed while blocked. ') +
            decision.reason +
            '.',
          before: a?.doc.ref('/tools/' + tool),
          after: b?.doc.ref('/tools/' + tool),
        })
      }
    }
    const names = union(
      a?.names,
      b?.names,
      h?.names,
      allChecks.filter((c) => c.agent === agent).flatMap((c) => c.tools ?? [c.tool])
    )
    for (const tool of names) {
      const cuts = union([1], ...[a, b, h].map((m) => boundaries(m, tool))).sort((x, y) => x - y)
      const group = []
      for (const [i, fromCents] of cuts.entries()) {
        const toCents = (cuts[i + 1] ?? MAX + 1) - 1
        const before = decide(a, tool, fromCents, kind),
          after = decide(b, tool, fromCents, kind)
        const head = branch ? decide(h, tool, fromCents, kind) : undefined
        const changed = before.state !== after.state
        const combined =
          !!head && rank[after.state] > rank[before.state] && rank[after.state] > rank[head.state]
        const level =
          after.state === 'auto'
            ? 'risk'
            : after.state === 'default'
              ? 'unknown'
              : rank[after.state] < rank[before.state] || after.state === 'deny'
                ? 'info'
                : 'review'
        const row = {
          agent,
          tool,
          kind,
          fromCents,
          toCents,
          before,
          head,
          after,
          changed,
          combined,
          level,
        }
        if (combined && kind === 'policy') {
          const missing = head.reason.startsWith('Missing scope ') ? head.reason.slice(14) : null
          if (missing && a?.grants?.has(missing) && !a.names.has(tool) && h?.names.has(tool)) {
            row.cause = {
              message: 'The base supplies ' + missing + ' and the branch supplies ' + tool + '.',
              base: a.grants.get(missing),
              branch: h.doc.ref('/tools/' + tool),
            }
          }
        }
        rows.push(row)
        group.push(row)
      }
      index.set(checkKey(agent, tool), group)
    }
  }
  check(rows.length <= 6000 && notes.length <= 2500, 'Report too large. Split the configuration.')
  const checks = allChecks.map((c, i) => {
    const origin = i < base.checks.length ? 'base' : 'proposed'
    if (![base, merge, branch].some((m) => m?.agents.has(c.agent))) {
      // A misspelled agent must not make a negative assertion look proven.
      return {
        ...c,
        origin,
        passed: false,
        beforePassed: false,
        actual: 'unknown',
        unresolved: true,
        evidence: [],
      }
    }
    return c.expect === 'separate'
      ? separation(c, index, origin, !!branch)
      : test(c, index.get(checkKey(c.agent, c.tool)), origin)
  })
  const combinedSets = new Set(
    checks.filter((c) => c.combined).map((c) => c.agent + '/' + [...c.tools].sort().join('/'))
  ).size
  const changes = rows.filter((r) => r.changed)
  const order = { risk: 0, unknown: 1, review: 2, info: 3 }
  changes.sort((a, b) => Number(b.combined) - Number(a.combined) || order[a.level] - order[b.level])
  if (base.docs.size === 0 && merge.docs.size === 0)
    notes.push({
      level: 'empty',
      message: 'No supported configurations found. Check the discovery paths.',
    })
  const blocked =
    checks.some((c) => !c.passed) ||
    [...changes, ...notes].some((r) => ['risk', 'unknown'].includes(r.level))
  const status = blocked
    ? 'block'
    : changes.some((r) => r.level === 'review') || notes.some((n) => n.level === 'review')
      ? 'review'
      : notes.some((n) => n.level === 'empty')
        ? 'empty'
        : 'pass'
  const limits = [
    'Static declarations only. Live tokens, service-side policy and server inventories were not checked.',
  ]
  if (formats.has('claude'))
    limits.push(
      'Only project MCP rules are compared. Other settings, trust, modes and hooks may override them.'
    )
  if (base.connections.size + merge.connections.size)
    limits.push(
      'Server registration alone cannot establish tool access. Unlisted or future tools may exist.'
    )
  if (base.unknown.size + merge.unknown.size)
    limits.push('Some configuration is outside the supported subset. Only modeled decisions are shown.')
  return {
    version: 1,
    status,
    hasConfig: [...merge.docs.keys()].some((p) => p !== policyPath),
    threeWay: !!branch,
    counts: {
      before: base.docs.size,
      after: merge.docs.size,
      tools: index.size,
      changes: changes.length,
      combinedSets,
      combined: changes.filter((r) => r.combined).length,
      failed: checks.filter((c) => !c.passed).length,
    },
    changes,
    checks,
    notes,
    limits,
    rows,
  }
}

export function shouldFail(report, mode = 'risk') {
  check(
    ['risk', 'policy', 'change', 'never'].includes(mode),
    'fail-on must be risk, policy, change or never.'
  )
  if (mode === 'never') return false
  if (mode === 'policy') return report.counts.failed > 0
  if (mode === 'change')
    return (
      report.changes.length > 0 ||
      report.notes.some((n) => n.level !== 'empty') ||
      report.counts.failed > 0
    )
  return report.status === 'block'
}

// Return a small, reviewable edit only when re-analysis discharges all default
// blockers without disabling a tool or lowering unrelated access.
function* edits(m, base, row) {
  const { agent, kind, tool } = row
  const a = m.agents.get(agent),
    { data, path } = a.doc
  if (kind === 'policy') {
    const old = data.tools[tool].approval
    const prior = base.agents.get(agent)?.doc.data.tools?.[tool]?.approval
    const choices = [...(prior !== undefined ? [prior] : []), 'always']
    for (const choice of choices) {
      if (same(choice, old) || choice === 'never') continue
      yield { path, at: '/tools/' + tool + '/approval', old, value: choice }
    }
  }
  if (kind === 'responses') {
    const label = tool.split('.')[0],
      server = a.servers.get(label)
    const entries = [...a.names].filter((t) => t.startsWith(label + '.') && !t.endsWith('.*'))
    const keep = entries
      .filter(
        (t) => decide(a, t, 1).state === 'auto' && decide(base.agents.get(agent), t, 1).state === 'auto'
      )
      .map((t) => t.slice(label.length + 1))
      .sort()
    yield {
      path,
      at: server.p + '/require_approval',
      old: server.approval,
      value: keep.length ? { never: { tool_names: keep } } : 'always',
    }
  }
  if (kind === 'claude' && !a.partial) {
    const old = data.permissions.ask
    const name = 'mcp__' + tool.replace('.', '__')
    yield { path, at: '/permissions/ask', old, value: [...(old ?? []), name] }
  }
}
function repair(files, models, report) {
  const { base, merge, branch } = models
  if (
    report.status !== 'block' ||
    report.notes.some((n) => ['unknown', 'risk'].includes(n.level)) ||
    report.rows.length > 1500
  )
    return
  const focus = report.changes.find((r) => r.after.state === 'auto')
  if (!focus) return
  for (const edit of edits(merge, base, focus)) {
    const { path, at, old, value } = edit
    const doc = structuredClone(merge.docs.get(path).data)
    const parts = at.slice(1).split('/'),
      field = parts.pop()
    const parent = parts.reduce((o, k) => o[k], doc)
    if (!same(parent[field], old)) continue
    parent[field] = value
    const candidate = new Map(files)
    candidate.set(path, JSON.stringify(doc, null, 2))
    let updated, next
    try {
      updated = readModel(candidate)
      next = compare(base, updated, branch)
    } catch (e) {
      // A generated edit can itself exceed a format limit. Preserve the
      // original review and withhold this suggestion.
      if (e instanceof InputError) continue
      throw e
    }
    if (shouldFail(next) || !monotone(base, merge, updated, report.rows, next.rows)) continue
    const patch =
      old === undefined
        ? [{ op: 'add', path: at, value }]
        : [
            { op: 'test', path: at, value: old },
            { op: 'replace', path: at, value },
          ]
    return {
      path,
      patch,
      verified: true,
      source: merge.docs.get(path).ref(at),
      status: next.status,
      counts: next.counts,
      checks: next.checks.map(({ id, passed }) => ({ id, passed })),
      transitions: next.changes.map((r) => ({
        agent: r.agent,
        tool: r.tool,
        fromCents: r.fromCents,
        toCents: r.toCents,
        state: r.after.state,
      })),
      decisions: next.rows.map((r) => ({
        agent: r.agent,
        tool: r.tool,
        fromCents: r.fromCents,
        toCents: r.toCents,
        state: r.after.state,
      })),
    }
  }
}
function monotone(base, before, after, rows, other) {
  for (const r of [...rows, ...other]) {
    const prev = decide(before.agents.get(r.agent), r.tool, r.fromCents, r.kind).state
    const next = decide(after.agents.get(r.agent), r.tool, r.fromCents, r.kind).state
    if (prev === next) continue
    if (prev !== 'auto' || next !== 'ask') return false
    // Do not turn a previously automatic call into a prompt as a side effect.
    if (decide(base.agents.get(r.agent), r.tool, r.fromCents, r.kind).state === 'auto') return false
  }
  return true
}

export function analyze({ base, merge, branch, refs = {} }) {
  const models = { base: readModel(base), merge: readModel(merge), branch: branch && readModel(branch) }
  const report = compare(models.base, models.merge, models.branch)
  report.refs = refs
  report.repair = repair(merge, models, report)
  return report
}
export function pin(r) {
  if (!r || r.tool.endsWith('.*') || r.before.state === 'default') return
  return {
    id: 'preserve-decision',
    agent: r.agent,
    tool: r.tool,
    expect: r.before.state,
    ...(r.fromCents > 1 ? { fromCents: r.fromCents } : {}),
    ...(r.toCents < MAX ? { toCents: r.toCents } : {}),
  }
}
export function readable(t) {
  if (t.endsWith('.*')) return 'use other tools on ' + t.slice(0, -2)
  const name = t
    .split('.')
    .pop()
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
  return /^(get|view|read|list|lookup|look up|create|issue|send|export|search|update|modify|write|publish|delete|deploy|refund|approve|cancel|transfer|release|post|open|close|merge|run|edit|archive|pay) /.test(
    name
  )
    ? name
        .replace('merge pull request', 'merge a pull request')
        .replace(
          /^(issue|create|send|view|read|delete|release) (payout|refund|invoice|message|payment|report|email|ticket|record)$/,
          (_, v, n) => v + ' ' + (/^[aeiou]/.test(n) ? 'an ' : 'a ') + n
        )
    : 'call ' + t
}
export function explain(r) {
  const ability = {
    deny: 'cannot',
    ask: 'needs approval to',
    auto: 'can independently',
    default: 'uses the client default to',
  }
  const what = readable(r.tool),
    interval = period(r.fromCents, r.toCents)
  const who = 'The ' + r.agent + ' agent'
  if (r.after.state === 'default') return who + ' has no matching project rule for ' + r.tool + '.'
  return who + ' ' + ability[r.after.state] + ' ' + what + (interval ? ' (' + interval + ')' : '') + '.'
}
export function sample(r) {
  return {
    agent: r.agent,
    tool: r.tool,
    ...(r.kind === 'policy' && (r.fromCents > 1 || r.toCents < MAX) ? { amountCents: r.fromCents } : {}),
  }
}
