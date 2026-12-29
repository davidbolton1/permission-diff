// Installs an independent action without a published Marketplace release.
// Do not overwrite an existing workflow or follow target directory symlinks.
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
const args = process.argv.slice(2)
const stage = args[0],
  target = args[1]
if (!['action', 'workflow'].includes(stage) || !target || args.length !== 2) {
  console.error('Usage: node scripts/install.mjs action|workflow /path/to/repository')
  process.exit(2)
}
const root = resolve(target)
if (!existsSync(join(root, '.git'))) throw new Error('Choose a local Git repository root.')
const action = '.github/actions/permission-diff/'
const mapping =
  stage === 'action'
    ? [
        'LICENSE',
        'action.yml',
        'action.mjs',
        ...['json', 'model', 'read', 'analyze', 'markdown', 'html', 'comment'].map(
          (k) => 'src/' + k + '.mjs'
        ),
        'src/report.html',
      ].map((f) => [f, action + f])
    : [['scripts/review.yml', '.github/workflows/permission-diff.yml']]
for (const [, dest] of mapping) {
  let dir = root
  for (const part of dest.split('/').slice(0, -1)) {
    dir = join(dir, part)
    if (!existsSync(dir)) mkdirSync(dir)
    if (!lstatSync(dir).isDirectory()) throw new Error('Expected regular directories.')
  }
  if (existsSync(join(root, dest))) throw new Error('Refusing to replace ' + dest)
}
for (const [from, dest] of mapping) {
  writeFileSync(join(root, dest), readFileSync(new URL('../' + from, import.meta.url)), { flag: 'wx' })
}
console.log(
  stage === 'action'
    ? 'Action installed. Land it on the base branch before adding the workflow.'
    : 'Workflow installed. Review the files and commit when ready.'
)
