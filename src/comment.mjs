// Optional GitHub.com integration. No access token is needed for the scanner.
import { check } from './json.mjs'
import { markdown } from './markdown.mjs'
const marker = '<!-- permission-diff:v1 -->'
export async function comment(event, env, report, request = fetch) {
  const pr = event.pull_request
  if (!pr || pr.head.repo?.full_name !== env.GITHUB_REPOSITORY || pr.user?.login === 'dependabot[bot]')
    return 'skipped'
  const repo = env.GITHUB_REPOSITORY,
    token = env['INPUT_GITHUB-TOKEN']
  check(
    token &&
      env.GITHUB_SERVER_URL === 'https://github.com' &&
      /^[\w.-]+\/[\w.-]+$/.test(repo) &&
      Number.isSafeInteger(pr.number),
    'Comments require a GitHub.com repository and an explicit github-token.'
  )
  const call = async (path, method = 'GET', body) => {
    const response = await request('https://api.github.com/repos/' + repo + path, {
      method,
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
      headers: {
        authorization: 'Bearer ' + token,
        'content-type': 'application/json',
        accept: 'application/vnd.github+json',
      },
      ...(body ? { body: JSON.stringify({ body }) } : {}),
    })
    check(response.ok, 'GitHub comment request failed. Check pull-requests: write.')
    return response.json()
  }
  const collection = '/issues/' + pr.number + '/comments'
  let existing
  for (let page = 1; page <= 10; page++) {
    const comments = await call(collection + '?per_page=100&page=' + page)
    existing = comments.find(
      (c) => c.user?.login === 'github-actions[bot]' && c.body?.startsWith(marker + '\n')
    )
    if (existing || comments.length < 100) break
    if (page === 10) return 'skipped'
  }
  const latest = await call('/pulls/' + pr.number)
  if (latest.head.sha !== pr.head.sha || latest.base.sha !== pr.base.sha) return 'superseded'
  const body = marker + '\n' + markdown(report, 55000)
  if (existing && Number.isSafeInteger(existing.id))
    await call('/issues/comments/' + existing.id, 'PATCH', body)
  else await call(collection, 'POST', body)
  return 'posted'
}
