// JSON + line map. Reject ambiguous keys, excessive nesting and invalid numbers.
// Untrusted input is never included in errors, even when JSON.parse fails.
export class InputError extends Error {}
export function check(ok, message) {
  if (!ok) throw new InputError(message)
}
export const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
export const sorted = (v) =>
  Array.isArray(v)
    ? v.map(sorted)
    : object(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, sorted(v[k])])
        )
      : v
export const same = (a, b) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b))
export const pointer = (k) => String(k).replaceAll('~', '~0').replaceAll('/', '~1')

export function parse(path, text) {
  let i = 0,
    line = 1,
    n = 0
  const lines = new Map(),
    relaxed = path === '.vscode/mcp.json'
  const require = (valid) => check(valid, 'Invalid or ambiguous JSON in ' + path + ' at line ' + line)
  function space() {
    while (i < text.length) {
      const c = text[i]
      if (c === '\n') {
        i++
        line++
      } else if (' \r\t'.includes(c)) i++
      else if (relaxed && text.startsWith('//', i)) {
        while (i < text.length && text[i] !== '\n') i++
      } else if (relaxed && text.startsWith('/*', i)) {
        const end = text.indexOf('*/', i + 2)
        require(end >= 0)
        line += text.slice(i, end).split('\n').length - 1
        i = end + 2
      } else break
    }
  }
  function literal() {
    const start = i
    if (text[i] === '"') {
      i++
      while (i < text.length && text[i] !== '"') {
        if (text[i] === '\\') i++
        i++
      }
      require(text[i++] === '"')
    } else while (i < text.length && /[a-z0-9+\-.E]/.test(text[i])) i++
    try {
      const value = JSON.parse(text.slice(start, i))
      require(typeof value !== 'number' || Number.isFinite(value))
      return value
    } catch {
      require(false)
    }
  }
  function value(p, depth) {
    require(depth <= 32 && ++n <= 25000)
    space()
    if (!lines.has(p)) lines.set(p, line)
    const list = text[i] === '['
    if (!list && text[i] !== '{') return literal()
    const end = list ? ']' : '}',
      obj = list ? [] : Object.create(null)
    i++
    space()
    if (text[i] === end) {
      i++
      return obj
    }
    while (i < text.length) {
      let k
      const keyLine = line
      if (list) k = obj.length
      else {
        require(text[i] === '"')
        k = literal()
        require(k.length <= 256 && !Object.hasOwn(obj, k))
        space()
        require(text[i++] === ':')
      }
      const child = p + '/' + pointer(k)
      lines.set(child, keyLine)
      obj[k] = value(child, depth + 1)
      space()
      if (text[i] === end) {
        i++
        return obj
      }
      require(text[i++] === ',')
      space()
      if (relaxed && text[i] === end) {
        i++
        return obj
      }
    }
    require(false)
  }
  const data = value('', 0)
  space()
  require(i === text.length && object(data))
  const ref = (p = '') => {
    while (p && !lines.has(p)) p = p.slice(0, p.lastIndexOf('/'))
    return { path, line: lines.get(p), pointer: p }
  }
  return { path, data, ref }
}
