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
const demo = html(cases).replace('</body>', () => '<script>\n' + bundle + '\n</script>\n</body>')
writeFileSync(new URL('../docs/Permission-Diff.html', import.meta.url), demo)
writeFileSync(new URL('../docs/sample-review.md', import.meta.url), markdown(cases[0].report))
writeFileSync(
  new URL('../docs/payout-review.md', import.meta.url),
  markdown(cases.find((c) => c.name === 'payouts').report)
)
