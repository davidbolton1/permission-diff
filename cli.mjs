#!/usr/bin/env node
import { parseArgs } from 'node:util'
import { directory, gitTree, resolveRef, verifyMerge } from './src/read.mjs'
import { check, InputError } from './src/json.mjs'
import { analyze, pin, shouldFail } from './src/analyze.mjs'
import { markdown, plain } from './src/markdown.mjs'
import { html } from './src/html.mjs'
import { example } from './src/examples.mjs'

const usage = `Permission Diff • review the access a merge creates

  node cli.mjs demo [refunds|threshold|responses|claude|servers|payouts]
  node cli.mjs MAIN_DIR MERGED_DIR [--branch BRANCH_DIR]
  node cli.mjs --git BASE_REF MERGE_REF [--branch HEAD_REF]
  node cli.mjs --pr MERGE_REF

  --format text|markdown|json|html|patch|test   (default text)
  --fail-on never|risk|policy|change             (local default never)
  --require-config                              fail if missing on result

--pr derives both parents of a local two-parent merge commit.
patch emits a verified JSON Patch array for the file identified in the review.
test emits a check preserving the first changed decision on the base.
Exit status: 0 completed, 1 blocked by gate, 2 invalid input or unavailable output.
`
function run() {
  let args
  try {
    args = parseArgs({
      allowPositionals: true,
      options: {
        git: { type: 'boolean' },
        pr: { type: 'boolean' },
        branch: { type: 'string' },
        format: { type: 'string', short: 'f', default: 'text' },
        'fail-on': { type: 'string', default: 'never' },
        'require-config': { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
    })
  } catch {
    throw new InputError('Invalid options. Use --help.')
  }
  const { values: o, positionals: p } = args
  if (o.help || process.argv.length === 2) {
    process.stdout.write(usage)
    return
  }
  check(p.length, 'Missing inputs. Use --help for the expected snapshot arguments.')
  let report
  if (p[0] === 'demo' && !o.git && !o.pr) {
    check(p.length <= 2 && !o.branch, 'Choose a demo using --help.')
    report = example(p[1] ?? 'refunds').report
  } else if (o.pr || o.git) {
    check(
      o.pr ? p.length === 1 && !o.git && !o.branch : p.length === 2,
      'Invalid Git arguments. See --help.'
    )
    const cwd = process.cwd(),
      resolve = (v) => resolveRef(cwd, v)
    const merge = resolve(o.pr ? p[0] : p[1])
    const base = resolve(o.pr ? merge + '^1' : p[0])
    const branch = o.pr ? resolve(merge + '^2') : o.branch ? resolve(o.branch) : undefined
    if (o.pr) verifyMerge(cwd, { base, branch, merge })
    report = analyze({
      base: gitTree(cwd, base),
      merge: gitTree(cwd, merge),
      branch: branch && gitTree(cwd, branch),
      refs: { base, branch, merge },
    })
  } else {
    check(p.length === 2, 'Pass the base and merged directories. See --help.')
    report = analyze({
      base: directory(p[0]),
      merge: directory(p[1]),
      branch: o.branch && directory(o.branch),
    })
  }
  const fail = shouldFail(report, o['fail-on'])
  const empty = o['require-config'] && !report.hasConfig
  const json = (v) => JSON.stringify(v, null, 2) + '\n'
  let output
  switch (o.format) {
    case 'text':
      output = plain(report)
      break
    case 'markdown':
      output = markdown(report)
      break
    case 'json':
      output = json(report)
      break
    case 'html':
      output = html([{ report }])
      break
    case 'patch':
      check(report.repair, 'No verified approval patch available.')
      output = json(report.repair.patch)
      break
    case 'test': {
      const entry = pin(report.changes[0])
      check(entry, 'No concrete prior decision available to pin.')
      output = json(entry)
      break
    }
    default:
      throw new InputError('Unknown format. Use --help.')
  }
  process.stdout.write(output)
  if (empty) console.error('Required configuration missing.')
  if (fail || empty) process.exitCode = 1
}
try {
  run()
} catch (e) {
  console.error(
    e instanceof InputError ? e.message : 'Could not read configuration. Verify paths and permissions.'
  )
  process.exitCode = 2
}
