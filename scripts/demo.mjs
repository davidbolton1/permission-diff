import { readFileSync, writeFileSync } from 'node:fs'
import { Script } from 'node:vm'
import { html } from '../src/html.mjs'
import { example, examples } from '../src/examples.mjs'
import { markdown } from '../src/markdown.mjs'

const cases = Object.keys(examples).map(example)
const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8')
// Only the demo bundles the portable engine. These four modules use named
// imports and exports only. Fail the build if a new module needs a real loader.
const sources = ['json', 'model', 'analyze', 'markdown'].map((name) => {
  const source = read('../src/' + name + '.mjs')
  const exports = [...source.matchAll(/^export (?:function|const|class) (\w+)/gm)]
    .map((m) => m[1])
    .join(',')
  const body = source
    .replace(/^import \{[^}]+\} from '\.\/(?:json|model|analyze)\.mjs'\r?\n/gm, '')
    .replace(/^export (?=function |const |class )/gm, '')
  return 'const {' + exports + '}=(()=>{\n' + body + '\nreturn {' + exports + '}\n})()'
})
const bundle = '(()=>{\n"use strict"\n' + sources.join('\n') + '\n' + read('playground.js') + '\n})()'
new Script(bundle)
if (/<\/script/i.test(bundle)) throw new Error('Inline script contains an end tag')
const demo = html(cases)
  .replace('<title>Permission Diff · Review</title>', () =>
    [
      '<title>Permission Diff · Review agent permissions before merging</title>',
      '<meta name="description" content="Try six interactive pull requests. Review agent access, find tools that bypass approval together, and preview a narrower fix.">',
      '<meta name="referrer" content="no-referrer">',
      '<link rel="icon" href="data:image/svg+xml,' +
        encodeURIComponent(
          '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36"><rect width="36" height="36" rx="10" fill="#593de7"/><path d="M10 10v16m16-16c0 10-16 6-16 16" stroke="white" fill="none" stroke-width="3"/><g fill="white"><circle cx="10" cy="10" r="3"/><circle cx="26" cy="10" r="3"/><circle cx="10" cy="26" r="3"/></g></svg>'
        ) +
        '">',
    ].join('\n')
  )
  .replace('</body>', () => '<script>\n' + bundle + '\n</script>\n</body>')
writeFileSync(new URL('../docs/index.html', import.meta.url), demo)
writeFileSync(new URL('../docs/sample-review.md', import.meta.url), markdown(cases[0].report))
writeFileSync(
  new URL('../docs/payout-review.md', import.meta.url),
  markdown(cases.find((c) => c.name === 'payouts').report)
)
