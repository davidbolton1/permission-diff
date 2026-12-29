import { spawnSync } from 'node:child_process'
import { lstatSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { check, InputError } from './json.mjs'

export const special = [
  '.permission-diff.json',
  '.claude/settings.json',
  '.mcp.json',
  '.cursor/mcp.json',
  '.vscode/mcp.json',
  'copilot-mcp.json',
]
const extension = /\.(agent|responses)\.json$/i
function match(path) {
  if (special.includes(path)) return true
  if (!extension.test(path) || (path.includes('/') && !path.startsWith('agents/'))) return false
  check(
    /^(?:agents\/(?:[a-zA-Z0-9_-]+\/)*)?[a-zA-Z0-9_-]{1,60}\.(agent|responses)\.json$/.test(path) &&
      path.length <= 190,
    'Unsupported agent filename. Use letters, digits, underscores or hyphens.'
  )
  return true
}
function reader() {
  const files = new Map()
  let total = 0
  return {
    files,
    add(path, size, read) {
      check(
        Number.isSafeInteger(size) &&
          size >= 0 &&
          size <= 262144 &&
          (total += size) <= 2097152 &&
          files.size < 100,
        'Too many or oversized configuration files.'
      )
      const bytes = read()
      check(bytes.length === size, 'Input changed while reading.')
      try {
        files.set(path, new TextDecoder('utf-8', { fatal: true }).decode(bytes))
      } catch {
        throw new InputError('Expected UTF-8 in ' + path)
      }
    },
  }
}
export function directory(root) {
  const r = reader()
  function walk(dir) {
    const rootDir = join(root, dir)
    for (const entry of readdirSync(rootDir, { withFileTypes: true })) {
      const p = dir ? dir + '/' + entry.name : entry.name
      if (match(p)) {
        check(entry.isFile(), 'Expected a regular config file at ' + p)
        const name = join(root, p)
        r.add(p, lstatSync(name).size, () => readFileSync(name))
      } else if (
        p === 'agents' ||
        p.startsWith('agents/') ||
        special.some((key) => key.startsWith(p + '/'))
      ) {
        check(!entry.isSymbolicLink(), 'Symlink in a configuration directory.')
        if (entry.isDirectory()) {
          check(p.length <= 190, 'Configuration path too long.')
          walk(p)
        }
      }
    }
  }
  walk('')
  return r.files
}

const sha = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/
function git(cwd, args, limit = 32 * 1024 * 1024) {
  const out = spawnSync('git', ['--no-replace-objects', ...args], {
    cwd,
    maxBuffer: limit,
    timeout: 15000,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '' },
  })
  check(
    out.status === 0,
    'Could not read local Git objects. Check refs, repository root and fetch-depth: 0.'
  )
  return out.stdout
}
export function resolveRef(cwd, ref) {
  check(typeof ref === 'string' && ref.length > 0 && ref.length < 256, 'Missing Git ref.')
  const id = git(cwd, ['rev-parse', '--verify', '--end-of-options', ref + '^{commit}'])
    .toString()
    .trim()
  check(sha.test(id), 'Invalid Git commit.')
  return id
}
export function verifyMerge(cwd, ids) {
  check(
    ['base', 'branch', 'merge'].every((k) => sha.test(ids[k])),
    'Incomplete PR commit IDs.'
  )
  const parents = git(cwd, ['rev-list', '--parents', '-n', '1', ids.merge]).toString().trim()
  check(
    parents === [ids.merge, ids.base, ids.branch].join(' '),
    'The merge parents do not match the event. Use fetch-depth: 0 on the pull_request merge ref.'
  )
}
export function gitTree(cwd, id) {
  check(sha.test(id), 'A full Git commit ID is required.')
  const r = reader()
  const listing = git(cwd, ['ls-tree', '--full-tree', '-r', '-z', '-l', id]).toString('utf8')
  for (const record of listing.split('\0')) {
    if (!record) continue
    const tab = record.indexOf('\t')
    const path = record.slice(tab + 1)
    const [mode, type, hash, size] = record.slice(0, tab).trim().split(/ +/)
    if (mode === '120000' || type === 'commit') {
      check(
        !special.some((p) => p.startsWith(path + '/')) &&
          path !== 'agents' &&
          !path.startsWith('agents/'),
        'Symlink or submodule in a configuration directory.'
      )
    }
    if (!match(path)) continue
    check(
      type === 'blob' && /^100(644|755)$/.test(mode) && sha.test(hash),
      'Expected a regular file at ' + path
    )
    r.add(path, Number(size), () => git(cwd, ['cat-file', 'blob', hash], 262144))
  }
  return r.files
}
