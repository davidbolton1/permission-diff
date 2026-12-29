// Browser-only editor. This file is bundled inside a closure with the same
// parser, decision engine and Markdown renderer used by the Action.
const formats = [
  ['responses', 'OpenAI Responses MCP', '*.responses.json'],
  ['manifest', 'Permission Diff manifest', '*.agent.json'],
  ['claude', 'Claude Code', '.claude/settings.json'],
  ['copilot', 'Copilot cloud agent', 'copilot-mcp.json'],
  ['server', 'MCP servers', '.mcp.json'],
  ['cursor', 'Cursor', '.cursor/mcp.json'],
  ['code', 'VS Code', '.vscode/mcp.json'],
]
const sampleCount = data.length
// A shared URL can only select one of the bundled examples. Local comparisons
// never enter the URL, browser storage, or any outgoing request.
const examplesByHash = new Map(data.map((item, i) => ['#' + item.name, i]))
function openSharedExample() {
  if (examplesByHash.has(location.hash)) selectCase(examplesByHash.get(location.hash))
}
openSharedExample()
window.addEventListener('hashchange', openSharedExample)
if (location.protocol === 'https:' || location.protocol === 'http:') {
  const keepExampleLink = () => {
    if (idx >= sampleCount || current.local) return
    try {
      history.replaceState(null, '', '#' + data[idx].name)
    } catch {
      // Restricted preview frames can still use the comparison tools.
    }
  }
  $('cases').addEventListener('change', keepExampleLink)
  window.addEventListener('click', (e) => {
    if (e.target.closest('[data-op^="case:"], [data-op="clearLocal"]')) keepExampleLink()
  })
  const repo = 'https://github.com/davidbolton1/permission-diff'
  const projectLink = (label, path) =>
    '<a class="textlink" target="_blank" rel="noopener noreferrer" href="' +
    repo +
    path +
    '">' +
    label +
    '</a>'
  const badge = $('tools').querySelector('.mini')
  badge.innerHTML = projectLink('View on GitHub ↗', '')
  $('limits').insertAdjacentHTML(
    'beforebegin',
    '<div class="row" style="flex-wrap:wrap;margin:16px 0;gap:6px 14px">' +
      projectLink('See the payout PR ↗', '/pull/1') +
      projectLink('Install the Action ↗', '#install-the-github-action') +
      '<a class="textlink" href="index.html" download="Permission-Diff.html">Save offline copy</a></div>'
  )
}
const editorButton = document.createElement('button')
editorButton.className = 'btn compareButton'
editorButton.innerHTML = icon('branch') + 'Compare<span class="hideSmall"> files</span>'
editorButton.setAttribute('aria-label', 'Compare files')
$('tools').insertBefore(editorButton, $('tools').lastElementChild)
editorButton.onclick = showEditor

function field(id, title, hint) {
  return (
    '<div class="entryBox"><div class="split"><label for="' +
    id +
    '">' +
    title +
    '</label><label class="loadFile">' +
    icon('file') +
    'Choose file<input type="file" data-for="' +
    id +
    '" accept=".json,.jsonc,application/json,text/plain"></label></div>' +
    '<textarea spellcheck="false" autocomplete="off" autocapitalize="off" autocorrect="off" id="' +
    id +
    '" aria-label="' +
    title +
    '" placeholder="' +
    hint +
    '"></textarea></div>'
  )
}
function showEditor() {
  const source = current.files ? current : data[0]
  const body =
    '<div id="editor"><p>Compare two versions of one configuration. The analyzer runs in this tab. Remove credentials before pasting.</p>' +
    '<div class="formats"><label>Configuration<select id="format">' +
    formats.map(([id, label]) => '<option value="' + id + '">' + label + '</option>').join('') +
    '</select></label>' +
    '<label id="stem">Agent name<input id="agent" type="text" value="assistant" autocomplete="off" maxlength="60"></label></div>' +
    '<div class="split quick"><span id="filename" class="mono"></span>' +
    btn('loadSample', 'Load ' + esc(source.label) + ' example', 'textlink', 'copy') +
    '</div>' +
    '<div class="inputPair">' +
    field('leftDoc', 'Main', 'Paste the base JSON') +
    field('rightDoc', 'After merge', 'Paste the proposed JSON') +
    '</div>' +
    '<details id="advanced"><summary>PR branch and permission tests <span>Optional</span></summary>' +
    '<p>Add the branch before merging to detect access that only exists after the merge. The same permission tests run against every version.</p>' +
    '<div class="inputPair">' +
    field('headDoc', 'PR branch', 'Optional branch JSON') +
    field('rulesDoc', 'Permission tests', '.permission-diff.json') +
    '</div></details>' +
    '<div role="alert" id="problem"></div><div class="split quick"><span class="mini">256 KiB per file · No uploads</span>' +
    btn('compareNow', 'Run comparison', 'btn primary', 'arrow') +
    '</div>' +
    '<p class="privacy">The report keeps tool names, scope IDs and decisions. Source text is cleared when you close this editor.</p></div>'
  modal('Compare files locally', body)
  $('modal').classList.add('editing')
  const dropdown = $('format'),
    agent = $('agent'),
    problem = $('problem')
  let busy = 0
  const format = () => formats.find((f) => f[0] === dropdown.value)
  const path = () => format()[2].replace('*', agent.value.trim())
  function sync() {
    $('stem').hidden = !format()[2].startsWith('*')
    $('filename').textContent = path()
  }
  const file = Object.keys(source.files.base).find((k) => k !== policyPath)
  const f = formats.find((v) => (v[2].startsWith('*') ? file.endsWith(v[2].slice(1)) : v[2] === file))
  const init = () => {
    dropdown.value = f[0]
    agent.value = file.split('.')[0] || 'assistant'
    sync()
  }
  init()
  dropdown.onchange = sync
  agent.oninput = sync
  $('editor').querySelector('[data-op="loadSample"]').onclick = () => {
    init()
    $('leftDoc').value = source.files.base[file]
    $('rightDoc').value = source.files.merge[file]
    $('headDoc').value = source.files.branch?.[file] || ''
    $('rulesDoc').value = source.files.base[policyPath] || ''
    $('advanced').open = !!($('headDoc').value || $('rulesDoc').value)
    problem.textContent = ''
  }
  $('editor')
    .querySelectorAll('input[type=file]')
    .forEach((el) => {
      el.onchange = async () => {
        const file = el.files[0],
          field = $(el.dataset.for)
        if (!file) return
        busy++
        field.value = ''
        try {
          if (file.size > 262144) throw Error()
          const raw = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
          if (!el.isConnected) return
          field.value = raw
          problem.textContent = ''
        } catch {
          problem.textContent = 'Choose a UTF-8 JSON file up to 256 KiB.'
        } finally {
          busy--
          el.value = ''
        }
      }
    })
  $('editor').querySelector('[data-op="compareNow"]').onclick = () => {
    try {
      check(!busy, 'Wait for the selected file to finish reading.')
      check(
        !format()[2].startsWith('*') || /^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,59}$/.test(agent.value.trim()),
        'Use letters, digits, underscores or hyphens for the agent name.'
      )
      const raw = (id) => $(id).value
      check(
        raw('leftDoc').trim() && raw('rightDoc').trim(),
        'Add both Main and After merge JSON to begin.'
      )
      const rule = raw('rulesDoc')
      const sizeOk = (s) => new TextEncoder().encode(s).length <= 262144
      check(sizeOk(rule), 'Permission tests exceed 256 KiB.')
      const snapshot = (id, label) => {
        const value = raw(id)
        check(sizeOk(value), label + ' exceeds 256 KiB.')
        const files = new Map([[path(), value]])
        if (rule.trim()) files.set(policyPath, rule)
        try {
          readModel(files)
        } catch (e) {
          if (e instanceof InputError) throw new InputError(label + ' · ' + e.message)
          throw e
        }
        return files
      }
      const result = analyze({
        base: snapshot('leftDoc', 'Main'),
        merge: snapshot('rightDoc', 'After merge'),
        branch: raw('headDoc').trim() ? snapshot('headDoc', 'PR branch') : undefined,
      })
      const descriptions = result.rows.map((x) => ({
        action: readable(x.tool),
        sentence: explain(x),
        range: period(x.fromCents, x.toCents),
        test: pin(x),
      }))
      data[sampleCount] = {
        local: true,
        report: result,
        descriptions,
        summary: markdown(result),
        links: {},
      }
      if (!$('customCase')) {
        $('nav').insertAdjacentHTML(
          'beforeend',
          btn('case:' + sampleCount, 'Your review', '', 'file').replace(
            '<button',
            '<button id="customCase"'
          )
        )
        $('cases').add(new Option('Your review', sampleCount))
      }
      discardEditor()
      $('modal').close()
      selectCase(sampleCount)
      $('customCase').scrollIntoView({ block: 'nearest', inline: 'nearest' })
      window.scrollTo(0, 0)
      $('announce').textContent =
        'Local comparison complete. ' + result.counts.changes + ' decisions changed.'
    } catch (e) {
      problem.textContent =
        e instanceof InputError
          ? e.message
          : 'Could not read the configuration. Check the selected format.'
      problem.scrollIntoView({ block: 'nearest' })
    }
  }
}
function discardEditor() {
  $('modal').classList.remove('editing')
  const editor = $('editor')
  if (editor) {
    for (const el of editor.querySelectorAll('input,textarea')) el.value = ''
    $('dialogBody').replaceChildren()
  }
}
$('modal').addEventListener('close', () => {
  // The browser queues the close event. A new editor can already be open.
  if (!$('modal').open) discardEditor()
})
document.addEventListener('click', (event) => {
  if (!event.target.closest('[data-op="clearLocal"]')) return
  data.length = sampleCount
  $('customCase')?.remove()
  $('cases').remove(sampleCount)
  copyText = ''
  $('dialogBody').replaceChildren()
  selectCase(0)
})
