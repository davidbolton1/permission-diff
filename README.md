# Permission Diff

[![Tests](https://github.com/davidbolton1/permission-diff/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/davidbolton1/permission-diff/actions/workflows/test.yml) · [MIT](LICENSE) · Node 22+ · Zero runtime dependencies

**What can your agent do after this PR merges?**

One branch gives a billing agent the `refunds:write` scope. Another adds the `issue_refund` tool. Neither branch can issue a refund on its own. Merge them and the agent can move money without asking.

Permission Diff checks both parents and the proposed GitHub merge. It points to the lines that grant access, shows a request that changes behavior and re-tests a narrower approval rule when one is available.

![A write scope and a refund tool combine in the merge to allow issuing refunds.](docs/merge.svg)

**[Try the interactive demo](https://davidbolton1.github.io/permission-diff/#payouts)** · [See the live PR](https://github.com/davidbolton1/permission-diff/pull/1) · [Install the Action](#install-the-github-action) · [Supported formats](#what-gets-picked-up)

## Try it in a minute

### In a browser

Open [Payout control](https://davidbolton1.github.io/permission-diff/#payouts). Select **With fix** and watch the failing test turn green. The agent can still create payouts, but a person must approve release. In [Approval limit](https://davidbolton1.github.io/permission-diff/#threshold), compare $100.00 with $100.01.

For offline use, [download the standalone HTML file](https://github.com/davidbolton1/permission-diff/raw/refs/heads/main/docs/index.html) or select **Save offline copy** at the bottom of the demo. Open the file in a browser.

Select **Compare files** to try your own configuration. Supply a base and a proposed result. Add the PR branch to detect access created only by the merge. Input stays in the tab. Exports include tool names, scope IDs, decisions and source locations. Remove credentials before pasting. The browser compares one configuration at a time.

### In a terminal

```sh
git clone https://github.com/davidbolton1/permission-diff.git
cd permission-diff
node cli.mjs demo
node cli.mjs demo payouts --format markdown
node cli.mjs demo threshold --format html > review.html
```

All six demos use fictional data. The CLI and Action use the same comparison engine as the browser. No package install, API key or model required.

### What a reviewer sees

| Billing request | Main | PR branch | Merged | With the suggested patch |
| --- | --- | --- | --- | --- |
| View a refund | Automatic | Automatic | Automatic | Automatic |
| Issue a refund | Blocked, no tool | Blocked, no scope | **Automatic** | **Approval required** |

[The review](docs/sample-review.md) links to the scope on main, the tool on the branch and the approval setting in the merge. The patch preserves the new workflow and passes both of the example's permission tests. The reviewer still decides whether to accept the new access.

## Catch combinations across MCP servers

In [PR #1](https://github.com/davidbolton1/permission-diff/pull/1), the treasury agent gained one bank tool. Meanwhile, a change to the ledger on the base branch had made payout creation automatic. **Only the merge let one agent create and release a payout without approval.**

| Tool | Base | Original PR | Original merge |
| --- | --- | --- | --- |
| `ledger.create_payout` | Automatic | Ask | Automatic |
| `bank.release_payout` | Blocked | Automatic | Automatic |

[The first check failed](https://github.com/davidbolton1/permission-diff/actions/runs/52628391318). The Action suggested narrowing the bank's approval exemption to status lookups. After [that one edit](https://github.com/davidbolton1/permission-diff/pull/1/commits/2e845a9fe4e3fc2266d1aa016e7bb0aa5330c5af), [the check passed](https://github.com/davidbolton1/permission-diff/actions/runs/52628506845). Both lookups stayed automatic. Release now needs a person.

Declare which duties must stay separate in `.permission-diff.json`. This example uses a native [OpenAI Responses MCP snapshot](examples/payouts/merged/treasury.responses.json).

```json
{
  "version": 1,
  "checks": [
    {
      "id": "two-person-control",
      "agent": "treasury",
      "tools": ["ledger.create_payout", "bank.release_payout"],
      "expect": "separate"
    }
  ]
}
```

See the [generated payout review](docs/payout-review.md) for the sources and a re-tested approval patch. The check verifies that at least one tool is blocked or asks for approval. An application must still enforce the approver's identity and independence.

## Run on your own repository

From a local checkout, point the CLI at Git refs or at two configuration roots. Use the actual merge to see combined access.

```sh
# From the repo under review, when HEAD is a two-parent merge
node /path/to/permission-diff/cli.mjs --pr HEAD --format html > review.html

# Compare two Git trees, without constructing a merge
node /path/to/permission-diff/cli.mjs --git main feature --format json

# Reproduce the billing example using three directories
node cli.mjs examples/refunds/main examples/refunds/merged --branch examples/refunds/branch --fail-on risk
```

The last example exits 1 on purpose. The local default is `--fail-on never`. Use `--help` for all flags.

## Install the GitHub Action

Save this workflow as `.github/workflows/permission-diff.yml`. The default job publishes a summary and inline annotations with read access and a complete checkout. It reads Git objects without running the proposed agent or calling its MCP servers.

```yaml
name: Review agent permissions
on: [pull_request, merge_group]
permissions:
  contents: read
jobs:
  permissions:
    runs-on: ubuntu-latest
    timeout-minutes: 5
    steps:
      - uses: actions/checkout@d23441a48e516b6c34aea4fa41551a30e30af803 # v6
        with:
          fetch-depth: 0
          persist-credentials: false
      - uses: davidbolton1/permission-diff@544803293e51220c64d7866eca6be2a5c826638a
        id: review
        with:
          fail-on: risk
```

The example pins the Action to the [commit tested on PR #1](https://github.com/davidbolton1/permission-diff/commit/544803293e51220c64d7866eca6be2a5c826638a). Review any new commit before updating the pin. Set `fail-on: never` for an observation period. See our [own workflow](.github/workflows/review.yml) for an example of preserving the HTML, Markdown and JSON reports even when the gate fails.

Want one [updating PR comment](https://github.com/davidbolton1/permission-diff/pull/1#issuecomment-8202078250)? The [workflow used on PR #1](https://github.com/davidbolton1/permission-diff/blob/90eabeac28755f59152554ba73306fa36810c5a7/.github/workflows/review.yml) shows the optional write permission, token input and report upload. It also sets `require-config` because that demo always expects an agent configuration. Read the [security guidance](SECURITY.md) before enabling comments.

<details>
<summary>Install a copy of the Action inside your own repository</summary>

The installer copies a self-contained Action and a workflow into a local Git repository. It never commits or pushes. Install in two stages so the first run can load a trusted copy.

1. Run `node scripts/install.mjs action /path/to/your-repo`. Review and land the new `.github/actions/permission-diff` directory on the base branch.
2. Run `node scripts/install.mjs workflow /path/to/your-repo`. Review and commit the [workflow](scripts/review.yml).

The installer refuses to overwrite files. To update an installation, install into a clean temporary repository and review the diff before copying the new files over. Keep the workflow and scanner under reviewer ownership.

</details>

Add a required check in your repository settings if you want a failed job to prevent merging. Re-run on the latest base or use a merge queue. A previous check cannot account for a newer base. Merge groups get a separate two-tree comparison, since a group can contain multiple PRs.

### What gets picked up

| Location | Modeled behavior |
| --- | --- |
| `.claude/settings.json` | Claude Code project MCP rules. Exact tools and whole-server wildcards. Deny, ask, allow precedence. |
| `*.responses.json` | OpenAI Responses MCP name filters, default approval, always, never and selective exemptions. |
| `copilot-mcp.json` | Exported Copilot cloud-agent MCP tool lists, including empty and wildcard lists. |
| `.mcp.json`, `.cursor/mcp.json`, `.vscode/mcp.json` | Server registration and opaque changes to endpoints, credentials, arguments and other settings. |
| `*.agent.json` | Optional Permission Diff manifest for tool grants, required scopes, approval thresholds and hard limits in US cents. |
| `.permission-diff.json` | Optional, base-anchored permission tests, including tests to keep legitimate work available. |

Starred formats are discovered at the repository root and under `agents/`. Other paths are relative to the root only. The native exports are saved JSON snapshots. This project neither fetches a live configuration nor parses application source. See the [exact supported subset](docs/model.md) before making the check required.

### Turn the decision into a test

Add `.permission-diff.json` beside the top-level config. The base version still runs if a PR deletes or rewrites it. New tests run too and are labeled as proposed.

```json
{
  "version": 1,
  "checks": [
    { "id": "keep-lookup", "agent": "billing", "tool": "payments.view_refund", "expect": "auto" },
    { "id": "human-approval", "agent": "billing", "tool": "payments.issue_refund", "expect": "protected" }
  ]
}
```

`protected` accepts blocked or approval-required calls. To require that the feature remain usable with a human in the loop, use `ask`. Generate a draft test for the prior decision with `--format test`. Rename its id before adding multiple generated tests.

### Gate and reports

| `fail-on` | Job fails when |
| --- | --- |
| `risk` (Action default) | A modeled call newly runs automatically, a required scope is removed, a wildcard scope is added, a change is unresolved, or a test fails. |
| `policy` | A base or proposed permission test fails. |
| `change` | Any modeled decision or configuration note changes, or a test fails. |
| `never` (CLI default) | Report only. |

Missing history, unsupported filter shapes, malformed recognized inputs and other analysis errors exit 2 in every mode. A blocked review exits 1. A successful run exits 0. Set `require-config: 'true'` or CLI `--require-config` to fail if no recognized configuration remains. This checks for files, not tool count.

Every run writes a job summary and up to ten finding annotations. Outputs are `status` (default verdict), `changed`, `merge-only`, `merge-only-sets`, `failed-checks` and temporary file paths `markdown`, `json`, `html`. Archive reports with your own artifact retention policy before the job ends. JSON includes unchanged decisions, source positions and any verified repair. HTML includes no source file text for real reviews.

Optional same-repository GitHub.com comments use `comment: 'true'` and `github-token: ${{ github.token }}` with `pull-requests: write`. The Action updates its own marked bot comment, skips forks and Dependabot, and checks both current SHAs first. A comment failure emits a warning and leaves the gate result intact. Use workflow concurrency to cancel stale runs. Comments are disabled by default. Read [SECURITY.md](SECURITY.md) first.

## Development

```sh
node --test tests/*.test.mjs
node scripts/demo.mjs
git diff -- docs/
```

The test suite builds a real two-parent merge in a temporary repository, invokes the Action with a local event fixture, and checks the emitted reports. The local test suite mocks GitHub comment requests. [Contribution guide](CONTRIBUTING.md) · [MIT](LICENSE)

