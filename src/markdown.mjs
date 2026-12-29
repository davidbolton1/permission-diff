import { labels, explain, pin, sample } from './analyze.mjs'
import { period, usd, MAX } from './model.mjs'

export const title = {
  block: 'Changes requested',
  review: 'Review needed',
  pass: 'Checks passed',
  empty: 'No supported configuration',
}
const code = (s) => '`' + s + '`'
export function url(refs, side, source) {
  const base = refs.repository,
    sha = refs[side]
  if (
    !source ||
    !/^https:\/\/[a-zA-Z0-9._:-]+\/[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(base) ||
    !/^[a-f0-9]{40,64}$/.test(sha)
  )
    return ''
  return base + '/blob/' + sha + '/' + source.path + '#L' + source.line
}
export function markdown(report, limit = 160000) {
  const r = report,
    { counts: n } = r
  const src = (side, s) => {
    if (!s) return ''
    const target = url(r.refs, side, s),
      label = code(s.path + ':' + s.line)
    return target ? '[' + label + '](' + target + ')' : label
  }
  const reason = (side, x) =>
    labels[x.state] +
    (x.reason === labels[x.state] ? '' : ' · ' + x.reason) +
    ' ' +
    x.sources.map((s) => src(side, s)).join(' ')
  const summary = [
    n.changes + ' changed ' + (n.changes === 1 ? 'decision' : 'decisions'),
    r.threeWay && n.combined
      ? n.combined + ' merge-only ' + (n.combined === 1 ? 'decision' : 'decisions')
      : null,
    n.combinedSets
      ? n.combinedSets + ' merge-only tool ' + (n.combinedSets === 1 ? 'set' : 'sets')
      : null,
    n.failed + ' failed ' + (n.failed === 1 ? 'check' : 'checks'),
    n.tools + ' tool ' + (n.tools === 1 ? 'pattern' : 'patterns'),
  ]
    .filter(Boolean)
    .join(' · ')
  const header = ['## Permission Diff · ' + title[r.status], summary]
  const chunks = []
  const conflict = r.checks.find((c) => c.combined)
  if (conflict)
    header.push(
      '**Only the merge lets ' +
        code(conflict.agent) +
        ' run all of these tools without approval.** ' +
        conflict.tools.map(code).join(' + ')
    )
  if (r.changes.length && !conflict) {
    const first = r.changes[0]
    header.push(
      '**' +
        explain(first) +
        '**' +
        (first.combined ? ' Neither parent grants that level of access alone.' : '')
    )
  } else if (!r.changes.length && r.status !== 'empty') {
    header.push(
      'No modeled tool decisions changed.' +
        (r.notes.length ? ' Review the configuration notes below.' : '')
    )
  }
  if (r.refs.merge)
    header.push(
      ['base', 'branch', 'merge']
        .filter((k) => r.refs[k])
        .map((k) => k + ' ' + code(r.refs[k].slice(0, 10)))
        .join(' → ')
    )
  if (r.checks.length) {
    chunks.push('### Permission tests')
    for (const c of [...r.checks].sort((a, b) => Number(a.passed) - Number(b.passed))) {
      if (c.unresolved) {
        chunks.push(
          '- **Fail** ' +
            code(c.id) +
            ' · Unknown agent ' +
            code(c.agent) +
            '. Check the file stem or native profile. ' +
            src(c.origin === 'base' ? 'base' : 'merge', c.source)
        )
        continue
      }
      if (c.expect === 'separate') {
        const message = c.passed
          ? 'The tools cannot all run automatically.'
          : c.actual === 'auto'
            ? c.combined
              ? 'Only the merge allows the full set to run automatically.'
              : 'All tools can run without approval.'
            : 'A client default is unresolved.'
        const lines = [
          '**' +
            (c.passed ? 'Pass' : 'Fail') +
            '** ' +
            code(c.id) +
            ' · ' +
            code(c.agent) +
            ' · ' +
            message +
            ' ' +
            (c.origin === 'base' ? 'Base' : 'Proposed') +
            ' check ' +
            src(c.origin === 'base' ? 'base' : 'merge', c.source),
        ]
        const columns = r.threeWay ? ['Base', 'Branch', 'Merged'] : ['Base', 'Merged']
        lines.push(
          '',
          '| Tool | ' + columns.join(' | ') + ' |',
          '| --- | ' + columns.map(() => '---').join(' | ') + ' |'
        )
        for (const member of c.members) {
          const cell = (v, side) => {
            const source = v.sources.at(-1),
              target = url(r.refs, side, source)
            const link = target ? '[L' + source.line + '](' + target + ')' : src(side, source)
            return labels[v.state] + (link ? ' ' + link : '')
          }
          lines.push(
            '| ' +
              code(member.tool) +
              ' | ' +
              [
                cell(member.before, 'base'),
                ...(member.head ? [cell(member.head, 'branch')] : []),
                cell(member.after, 'merge'),
              ].join(' | ') +
              ' |'
          )
        }
        chunks.push(lines.join('\n') + '\n')
        continue
      }
      const p = period(c.fromCents ?? 1, c.toCents ?? MAX)
      const fail = !c.passed
        ? ' · got ' +
          labels[c.actual] +
          (c.fromCents || c.toCents || c.atCents > 1 ? ' at ' + usd(c.atCents) : '') +
          (c.beforePassed ? ' · regression' : ' · also failed on base')
        : ''
      chunks.push(
        '- **' +
          (c.passed ? 'Pass' : 'Fail') +
          '** ' +
          code(c.id) +
          ' · ' +
          code(c.agent + ' / ' + c.tool) +
          ' · expected ' +
          c.expect +
          (p ? ' (' + p + ')' : '') +
          fail +
          ' · ' +
          c.origin +
          ' ' +
          src(c.origin === 'base' ? 'base' : 'merge', c.source) +
          (c.evidence?.length ? ' → ' + src('merge', c.evidence[0]) : '')
      )
    }
  }
  if (r.notes.length) {
    chunks.push('### Configuration notes')
    for (const c of r.notes)
      chunks.push(
        '- **' +
          c.level +
          '** · ' +
          c.message +
          ' ' +
          [src('base', c.before), src('merge', c.after)].filter(Boolean).join(' → ')
      )
  }
  for (const x of r.changes) {
    const out = [
      '### ' + (x.combined ? 'Merge only · ' : '') + code(x.agent + ' / ' + x.tool),
      explain(x),
      '- **Base** · ' + reason('base', x.before),
    ]
    if (x.cause)
      out.splice(
        2,
        0,
        x.cause.message + ' ' + src('base', x.cause.base) + ' + ' + src('branch', x.cause.branch),
        ''
      )
    if (x.head) out.push('- **Branch** · ' + reason('branch', x.head))
    out.push('- **Merged** · ' + reason('merge', x.after))
    if (x.tool.endsWith('.*'))
      out.push(
        '\nThis covers other matching tools, including possible future tools. Availability is unknown.'
      )
    else out.push('\nExample request · ' + code(JSON.stringify(sample(x))))
    chunks.push(out.join('\n'))
  }
  if (r.repair) {
    const v = r.repair
    chunks.push(
      '### Verified alternative\n\nRequire approval in ' +
        src('merge', v.source) +
        '. ' +
        'Re-analysis returned **' +
        title[v.status] +
        '** with ' +
        v.checks.length +
        ' passing tests. No modeled tool was disabled.' +
        '\n\n```json\n' +
        JSON.stringify(v.patch, null, 2) +
        '\n```'
    )
  }
  const saved = pin(r.changes[0])
  if (saved)
    chunks.push(
      '<details><summary>Keep the base decision as a regression test</summary>\n\n' +
        'Add this entry to the checks array in `.permission-diff.json` if the previous behavior must stay in place. Choose a unique id.' +
        '\n\n```json\n' +
        JSON.stringify(saved, null, 2) +
        '\n```\n\n</details>'
    )
  const footer = '\n\n---\n\n' + r.limits.join(' ') + '\n'
  let content = header.join('\n\n')
  for (const piece of chunks) {
    if (content.length + piece.length + footer.length > limit - 200) {
      content += '\n\n**Summary shortened.** Use the JSON report for all decisions.'
      break
    }
    content += (piece.startsWith('- ') ? '\n' : '\n\n') + piece
  }
  return content + footer
}
export function plain(r) {
  const out = [
    'Permission Diff  /  ' + title[r.status],
    r.counts.tools +
      ' tool patterns · ' +
      r.changes.length +
      (r.changes.length === 1 ? ' changed decision' : ' changed decisions') +
      (r.counts.combined
        ? ' · ' +
          r.counts.combined +
          ' merge-only ' +
          (r.counts.combined === 1 ? 'decision' : 'decisions')
        : '') +
      (r.counts.combinedSets
        ? ' · ' +
          r.counts.combinedSets +
          ' merge-only tool ' +
          (r.counts.combinedSets === 1 ? 'set' : 'sets')
        : ''),
  ]
  for (const x of r.changes) {
    out.push('', '  ' + (x.combined ? 'MERGE ONLY  ' : '') + explain(x) + '  [' + x.tool + ']')
    if (x.cause) out.push('    ' + x.cause.message)
    for (const [k, v] of [
      ['Base', x.before],
      ['Branch', x.head],
      ['Merge', x.after],
    ])
      if (v)
        out.push(
          '    ' +
            k.padEnd(8) +
            labels[v.state].padEnd(20) +
            (v.reason === labels[v.state] ? '' : v.reason + '  ') +
            v.sources.map((s) => s.path + ':' + s.line).join(', ')
        )
  }
  for (const c of r.notes) out.push('  ' + c.level.toUpperCase() + '  ' + c.message)
  for (const c of r.checks) {
    if (c.unresolved) {
      out.push('  FAIL  ' + c.id + ' · Unknown agent ' + c.agent)
      continue
    }
    if (c.members) {
      out.push(
        '  ' +
          (c.passed ? 'PASS' : 'FAIL') +
          '  ' +
          c.id +
          ' · ' +
          (c.combined ? 'MERGE ONLY · ' : '') +
          'separate duties [' +
          c.origin +
          ']'
      )
      for (const m of c.members)
        out.push(
          '    ' +
            m.tool +
            ' · base ' +
            m.before.state +
            (m.head ? ' · branch ' + m.head.state : '') +
            ' · merged ' +
            m.after.state
        )
      continue
    }
    out.push(
      '  ' +
        (c.passed ? 'PASS' : 'FAIL') +
        '  ' +
        c.id +
        ' · ' +
        c.expect +
        (c.passed ? '' : ' → ' + c.actual) +
        ' [' +
        c.origin +
        ']'
    )
  }
  if (r.repair)
    out.push(
      '',
      '  Verified alternative in ' + r.repair.path + '  →  ' + title[r.repair.status],
      JSON.stringify(r.repair.patch, null, 2)
    )
  return [...out, '', ...r.limits, ''].join('\n')
}
