import { appendFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { check, InputError } from './src/json.mjs'
import { gitTree, verifyMerge } from './src/read.mjs'
import { analyze, shouldFail } from './src/analyze.mjs'
import { markdown } from './src/markdown.mjs'
import { html } from './src/html.mjs'
import { comment } from './src/comment.mjs'

const env = process.env
function input(key, fallback) {
  return env['INPUT_' + key.toUpperCase()]?.trim() || fallback
}
function bool(key) {
  const v = input(key, 'false')
  check(['true', 'false'].includes(v), 'Expected a true or false action input.')
  return v === 'true'
}
function output(name, value) {
  check(!/[\r\n]/.test(String(value)), 'Invalid output value.')
  appendFileSync(env.GITHUB_OUTPUT, name + '=' + value + '\n')
}
function annotate(level, s, msg) {
  const safe = String(msg).replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A')
  const at = s ? ' file=' + s.path + ',line=' + s.line + ',' : ' '
  console.log('::' + level + at + 'title=Permission Diff::' + safe)
}
async function run() {
  const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8'))
  const isPR = env.GITHUB_EVENT_NAME === 'pull_request'
  check(
    isPR || env.GITHUB_EVENT_NAME === 'merge_group',
    'Use pull_request or merge_group. Privileged PR targets are unsupported.'
  )
  const refs = {
    base: isPR ? event.pull_request.base.sha : event.merge_group.base_sha,
    merge: env.GITHUB_SHA,
    repository: env.GITHUB_SERVER_URL + '/' + env.GITHUB_REPOSITORY,
  }
  const dir = input('repository-path', '.')
  check(
    /^[a-zA-Z0-9_./-]+$/.test(dir) && !dir.startsWith('/') && !dir.split('/').includes('..'),
    'Invalid checkout path.'
  )
  const cwd = resolve(env.GITHUB_WORKSPACE, dir)
  if (isPR) {
    refs.branch = event.pull_request.head.sha
    verifyMerge(cwd, refs)
  } else check(refs.merge === event.merge_group.head_sha, 'Merge group event and Git SHA differ.')
  const base = gitTree(cwd, refs.base),
    merge = gitTree(cwd, refs.merge)
  const r = analyze({ base, merge, branch: isPR ? gitTree(cwd, refs.branch) : undefined, refs })
  const mode = input('fail-on', 'risk')
  const empty = bool('require-config') && ![...merge.keys()].some((p) => p !== '.permission-diff.json')
  const fail = shouldFail(r, mode) || empty
  const md = markdown(r) + (empty ? '\n**Required configuration is missing.**\n' : '')
  const folder = mkdtempSync(join(env.RUNNER_TEMP, 'permission-diff-'))
  for (const [key, ext, contents] of [
    ['markdown', 'md', md],
    ['json', 'json', JSON.stringify(r)],
    ['html', 'html', html([{ report: r }])],
  ]) {
    const path = join(folder, 'report.' + ext)
    writeFileSync(path, contents, { flag: 'wx', mode: 0o600 })
    output(key, path)
  }
  for (const [key, v] of Object.entries({
    status: r.status,
    changed: r.counts.changes,
    'merge-only': r.counts.combined,
    'merge-only-sets': r.counts.combinedSets,
    'failed-checks': r.counts.failed,
  }))
    output(key, v)
  appendFileSync(
    env.GITHUB_STEP_SUMMARY,
    md + '\nGate `' + mode + '` · ' + (fail ? 'failed' : 'passed') + '\n'
  )
  let slots = 10
  for (const c of r.checks.filter((c) => c.members && !c.passed)) {
    if (slots-- <= 0) break
    const changed = c.members.find((m) => m.before.state !== m.after.state)
    const msg =
      c.actual === 'auto'
        ? ' can run the entire tool set without approval.'
        : ' has an unresolved tool decision.'
    annotate(
      fail ? 'error' : 'warning',
      changed?.after.sources.at(-1) ?? c.evidence[0],
      (c.combined ? 'Merge only. ' : '') + c.id + ' failed. ' + c.agent + msg + ' ' + c.tools.join(' + ')
    )
  }
  for (const c of r.changes) {
    if (slots-- <= 0) break
    annotate(
      fail && ['risk', 'unknown'].includes(c.level)
        ? 'error'
        : c.level === 'info'
          ? 'notice'
          : 'warning',
      c.after.sources[0],
      (c.combined ? 'Merge only. ' : '') +
        c.agent +
        ' / ' +
        c.tool +
        ' changed from ' +
        c.before.state +
        ' to ' +
        c.after.state +
        '. ' +
        c.after.reason
    )
  }
  for (const c of r.notes) {
    if (slots-- <= 0) break
    annotate(c.level === 'info' ? 'notice' : 'warning', c.after, c.message)
  }
  if (bool('comment') && isPR) {
    // A missing comment permission should never mask the actual gate.
    try {
      const result = await comment(event, env, r)
      console.log('PR comment ' + result)
    } catch {
      annotate(
        'warning',
        null,
        'Could not update the optional PR comment. Check the token and pull-requests permission. The full review is in the job summary.'
      )
    }
  }
  if (fail) {
    annotate(
      'error',
      null,
      empty
        ? 'Required configuration missing.'
        : 'Review failed. See the job summary for the decisions and tests.'
    )
    process.exitCode = 1
  }
}
try {
  await run()
} catch (error) {
  const message =
    error instanceof InputError
      ? error.message
      : 'Review could not complete. Check the event, local repository and runner environment.'
  annotate('error', null, message)
  if (env.GITHUB_STEP_SUMMARY)
    appendFileSync(
      env.GITHUB_STEP_SUMMARY,
      '## Permission Diff · Incomplete review\n\n' + message + '\n'
    )
  process.exitCode = 2
}
