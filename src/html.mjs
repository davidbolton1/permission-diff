import { readFileSync } from 'node:fs'
import { explain, pin, readable } from './analyze.mjs'
import { markdown, title, url } from './markdown.mjs'
import { period } from './model.mjs'

const escape = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
export function html(cases) {
  const template = readFileSync(new URL('./report.html', import.meta.url), 'utf8')
  const data = cases.map((item) => {
    const r = item.report
    const descriptions = r.rows.map((x) => ({
      action: readable(x.tool),
      sentence: explain(x),
      range: period(x.fromCents, x.toCents),
      test: pin(x),
    }))
    return {
      ...item,
      descriptions,
      summary: markdown(r),
      links: Object.fromEntries(
        ['base', 'branch', 'merge'].map((side) => [
          side,
          url(r.refs, side, { path: 'file', line: 1 }).split('/file#L1')[0],
        ])
      ),
    }
  })
  // Production reports contain review data only, never file contents. Example
  // files are supplied by the offline demo builder for line-by-line exploration.
  return template
    .replace('%%FALLBACK%%', () => escape(title[cases[0].report.status] + '\n\n' + data[0].summary))
    .replace('%%DATA%%', () =>
      JSON.stringify(data)
        .replaceAll('<', '\\u003c')
        .replaceAll('>', '\\u003e')
        .replaceAll('&', '\\u0026')
    )
}
