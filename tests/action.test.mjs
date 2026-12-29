import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdtempSync,
  writeFileSync,
  readFileSync,
  rmSync,
  cpSync,
  symlinkSync,
  mkdirSync,
  existsSync,
} from 'node:fs'
import { spawnSync, execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { gitTree, directory } from '../src/read.mjs'
import { comment } from '../src/comment.mjs'
import { example } from '../src/examples.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const text = (p) => readFileSync(p, 'utf8')
function sandbox(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'permission-diff-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const env = {
    ...process.env,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'fixture',
    GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
    GIT_COMMITTER_NAME: 'fixture',
    GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
  }
  const git = (...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim()
  git('init', '-q', '-b', 'main')
  const commit = (message) => {
    git('add', '-A')
    git('commit', '-qm', message)
    return git('rev-parse', 'HEAD')
  }
  const node = (f, args = [], overrides = {}) =>
    spawnSync(process.execPath, [join(root, f), ...args], {
      cwd,
      env: { ...env, ...overrides },
      encoding: 'utf8',
    })
  return { cwd, git, commit, node }
}
function mergeFixture(t) {
  const f = sandbox(t),
    { cwd, git, commit } = f
  const copy = (side) => cpSync(join(root, 'examples/refunds/' + side), cwd, { recursive: true })
  copy('main')
  const p = join(cwd, 'billing.agent.json')
  writeFileSync(p, text(p).replace(', "refunds:write"', ''))
  commit('shared baseline')
  git('switch', '-qc', 'feature')
  copy('branch')
  const head = commit('add tool')
  git('switch', '-q', 'main')
  copy('main')
  const base = commit('expand scope')
  git('merge', '--no-ff', '-qm', 'combine', 'feature')
  const sha = git('rev-parse', 'HEAD')
  assert.equal(text(p), text(join(root, 'examples/refunds/merged/billing.agent.json')))
  // Deliberately break the working copy. The Action must read the Git blobs.
  writeFileSync(p, 'broken')
  const event = { pull_request: { base: { sha: base }, head: { sha: head }, number: 12 } }
  const path = join(cwd, 'event.json')
  writeFileSync(path, JSON.stringify(event))
  const env = {
    RUNNER_TEMP: cwd,
    GITHUB_WORKSPACE: cwd,
    GITHUB_SHA: sha,
    GITHUB_EVENT_PATH: path,
    GITHUB_REPOSITORY: 'example/work',
    GITHUB_SERVER_URL: 'https://github.com',
    GITHUB_EVENT_NAME: 'pull_request',
    GITHUB_STEP_SUMMARY: join(cwd, 'summary.md'),
    GITHUB_OUTPUT: join(cwd, 'output'),
  }
  return { ...f, env, sha, head, base }
}
test('real merge, two parents, indifference to checkout, HTML, JSON, summary, links and gate', (t) => {
  const { node, env, sha } = mergeFixture(t)
  const run = node('action.mjs', [], env)
  assert.equal(run.status, 1, run.stdout + run.stderr)
  assert.match(run.stdout, /::error file=billing.agent.json,line=11/)
  const outputs = Object.fromEntries(
    text(env.GITHUB_OUTPUT)
      .trim()
      .split('\n')
      .map((line) => line.split('='))
  )
  assert.equal(outputs['merge-only'], '1')
  assert.equal(outputs['failed-checks'], '1')
  assert.match(text(env.GITHUB_STEP_SUMMARY), /refunds:write/)
  assert.match(text(outputs.markdown), new RegExp(sha + '/billing.agent.json#L11'))
  assert.match(text(outputs.html), /Permission Diff/)
  assert.equal(JSON.parse(text(outputs.json)).repair.verified, true)
  assert.equal(node('action.mjs', [], { ...env, 'INPUT_FAIL-ON': 'never' }).status, 0)
  const cli = node('cli.mjs', ['--pr', 'HEAD', '-f', 'json'])
  assert.equal(cli.status, 0, cli.stderr)
  assert.equal(JSON.parse(cli.stdout).counts.combined, 1)
})
test('refuses mismatched parents and privileged PR events', (t) => {
  const { node, env, head } = mergeFixture(t)
  assert.equal(node('action.mjs', [], { ...env, GITHUB_SHA: head }).status, 2)
  assert.equal(node('action.mjs', [], { ...env, GITHUB_EVENT_NAME: 'pull_request_target' }).status, 2)
})
test('merge groups use a distinct base/result comparison', (t) => {
  const { node, env, base, sha } = mergeFixture(t)
  writeFileSync(
    env.GITHUB_EVENT_PATH,
    JSON.stringify({ merge_group: { base_sha: base, head_sha: sha } })
  )
  const run = node('action.mjs', [], { ...env, GITHUB_EVENT_NAME: 'merge_group' })
  assert.equal(run.status, 1)
  assert.match(text(env.GITHUB_OUTPUT), /merge-only=0/)
})
test('refuses symlinks, oversized config, unsafe names', (t) => {
  const { cwd, commit } = sandbox(t)
  symlinkSync('../outside', join(cwd, '.mcp.json'))
  const id = commit('symbolic link')
  assert.throws(() => gitTree(cwd, id), /regular file/)
  assert.throws(() => directory(cwd), /regular config/)
  rmSync(join(cwd, '.mcp.json'))
  writeFileSync(join(cwd, 'file.agent.json'), ' '.repeat(262145))
  assert.throws(() => directory(cwd), /oversized/)
  rmSync(join(cwd, 'file.agent.json'))
  writeFileSync(join(cwd, 'test,foo.agent.json'), '{}')
  assert.throws(() => directory(cwd), /filename/)
})
test('local CLI exits and machine formats', (t) => {
  const { node, cwd } = sandbox(t)
  for (const format of ['patch', 'test', 'json']) {
    const run = node('cli.mjs', ['demo', '-f', format])
    assert.equal(run.status, 0, run.stderr)
    assert.ok(JSON.parse(run.stdout))
  }
  assert.equal(node('cli.mjs', ['demo', '--fail-on', 'risk']).status, 1)
  assert.equal(node('cli.mjs', ['demo', 'servers', '--format', 'patch']).status, 2)
  assert.equal(node('cli.mjs', [cwd, cwd, '--require-config']).status, 1)
  assert.equal(node('cli.mjs', ['--git', '--help', 'bad', 'refs']).status, 0)
})
test('two-stage installation includes dependencies, duplicate writes rejected', (t) => {
  const { cwd, node } = sandbox(t)
  const install = (part) => node('scripts/install.mjs', [part, cwd])
  assert.equal(install('action').status, 0)
  assert.equal(install('action').status, 1)
  assert.equal(install('workflow').status, 0)
  assert.ok(existsSync(join(cwd, '.github/actions/permission-diff/src/report.html')))
  assert.ok(text(join(cwd, '.github/workflows/permission-diff.yml')).includes('uses: ./trusted/'))
  const run = spawnSync(process.execPath, [join(cwd, '.github/actions/permission-diff/action.mjs')], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, GITHUB_STEP_SUMMARY: '', GITHUB_EVENT_PATH: '' },
  })
  assert.equal(run.status, 2, run.stderr)
})
test('optional PR comment skips forks, suppresses stale pushes, edits only its own marker', async () => {
  const r = example('refunds').report,
    repo = 'test/demo'
  const env = {
    GITHUB_REPOSITORY: repo,
    GITHUB_SERVER_URL: 'https://github.com',
    'INPUT_GITHUB-TOKEN': 'placeholder',
  }
  const pr = { head: { repo: { full_name: 'other/fork' }, sha: 'a' }, base: { sha: 'b' }, number: 11 }
  const calls = []
  let stale = true
  const mock = async (url, opts) => {
    calls.push([opts.method, url])
    return {
      ok: true,
      json: async () =>
        url.includes('?')
          ? [
              { id: 7, body: '<!-- permission-diff:v1 -->\n', user: { login: 'someone' } },
              { id: 9, body: '<!-- permission-diff:v1 -->\n', user: { login: 'github-actions[bot]' } },
            ]
          : stale
            ? { head: { sha: 'c' }, base: pr.base }
            : pr,
    }
  }
  const submit = () => comment({ pull_request: pr }, env, r, mock)
  assert.equal(await submit(), 'skipped')
  assert.equal(calls.length, 0)
  pr.head.repo.full_name = repo
  assert.equal(await submit(), 'superseded')
  stale = false
  assert.equal(await submit(), 'posted')
  assert.deepEqual(calls.at(-1), ['PATCH', 'https://api.github.com/repos/test/demo/issues/comments/9'])
})

test('GitHub Action detects a native cross-server separation conflict in an actual test merge', (t) => {
  const { cwd, node, git, commit } = sandbox(t)
  const copy = (side) => cpSync(join(root, 'examples/payouts/' + side), cwd, { recursive: true })
  copy('main')
  const file = join(cwd, 'treasury.responses.json')
  const doc = JSON.parse(text(file))
  doc.tools[0].require_approval = { never: { tool_names: ['view_payout'] } }
  writeFileSync(file, JSON.stringify(doc, null, 2) + '\n')
  commit('require approval to create payouts and allow status lookups')
  git('switch', '-qc', 'finance')
  copy('branch')
  const head = commit('release tool')
  git('switch', '-q', 'main')
  copy('main')
  const base = commit('creation tool')
  git('merge', '--no-ff', '-qm', 'proposed merge', 'finance')
  assert.equal(text(file), text(join(root, 'examples/payouts/merged/treasury.responses.json')))
  const path = join(cwd, 'event.json')
  writeFileSync(
    path,
    JSON.stringify({ pull_request: { base: { sha: base }, head: { sha: head }, number: 34 } })
  )
  const env = {
    RUNNER_TEMP: cwd,
    GITHUB_WORKSPACE: cwd,
    GITHUB_SHA: git('rev-parse', 'HEAD'),
    GITHUB_EVENT_PATH: path,
    GITHUB_REPOSITORY: 'example/work',
    GITHUB_SERVER_URL: 'https://github.com',
    GITHUB_EVENT_NAME: 'pull_request',
    GITHUB_STEP_SUMMARY: join(cwd, 'summary.md'),
    GITHUB_OUTPUT: join(cwd, 'output'),
    'INPUT_FAIL-ON': 'policy',
  }
  const run = node('action.mjs', [], env)
  assert.equal(run.status, 1, run.stdout + run.stderr)
  assert.match(text(env.GITHUB_OUTPUT), /merge-only=0\nmerge-only-sets=1/)
  assert.match(text(env.GITHUB_STEP_SUMMARY), /Only the merge lets/)
  assert.match(run.stdout, /Merge only. two-person-control failed/)
})

test('missing CLI arguments cannot produce a passing gate', (t) => {
  const { node } = sandbox(t)
  assert.equal(node('cli.mjs', ['--git', '--fail-on', 'risk']).status, 2)
  assert.equal(node('cli.mjs', ['--pr']).status, 2)
  assert.equal(node('cli.mjs', ['--help']).status, 0)
})

test('a missing optional comment token keeps the original gate result and full summary', (t) => {
  const { node, env } = mergeFixture(t)
  const raw = JSON.parse(text(env.GITHUB_EVENT_PATH))
  raw.pull_request.head.repo = { full_name: env.GITHUB_REPOSITORY }
  writeFileSync(env.GITHUB_EVENT_PATH, JSON.stringify(raw))
  const run = node('action.mjs', [], { ...env, INPUT_COMMENT: 'true', 'INPUT_GITHUB-TOKEN': '' })
  assert.equal(run.status, 1)
  assert.match(run.stdout, /optional PR comment/)
  assert.match(text(env.GITHUB_STEP_SUMMARY), /Verified alternative/)
  assert.doesNotMatch(text(env.GITHUB_STEP_SUMMARY), /Incomplete review/)
})
