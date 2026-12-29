import { fileURLToPath } from 'node:url'
import { directory } from './read.mjs'
import { check } from './json.mjs'
import { analyze } from './analyze.mjs'

export const examples = {
  refunds: 'Refund access',
  threshold: 'Approval limit',
  responses: 'Email approval',
  claude: 'GitHub tools',
  servers: 'Server change',
  payouts: 'Payout control',
}
export function example(name) {
  check(Object.hasOwn(examples, name), 'Unknown demo. Use --help.')
  const read = (side) =>
    directory(fileURLToPath(new URL('../examples/' + name + '/' + side + '/', import.meta.url)))
  const input = {
    base: read('main'),
    merge: read('merged'),
    branch: ['refunds', 'payouts'].includes(name) ? read('branch') : undefined,
  }
  return {
    name,
    label: examples[name],
    report: analyze(input),
    // Only built-in fixtures are used for the optional source explorer.
    files: Object.fromEntries(
      Object.entries(input)
        .filter(([, f]) => f)
        .map(([s, f]) => [s, Object.fromEntries(f)])
    ),
  }
}
