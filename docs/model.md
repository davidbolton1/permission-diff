# Supported policy semantics

## What is compared

The base is the target branch at event time. The PR branch is the contributor's tip. The result is the proposed merge commit. The Action verifies that both parents match the event and reads blobs by object ID without checking out either parent. The main diff is always base to result. A **merge-only** decision is strictly more permissive than both parents under the order `deny < ask < auto`. A client default is unresolved and never used to prove this condition. Two-tree comparisons omit that classification.

Agent ids are file stems, plus reserved native profiles `claude` and `copilot` when used. Give each profile a unique name. Keep those ids stable across snapshots. A missing profile or tool is blocked in the declared model, except that an unmatched Claude rule returns to the client default. A file rename to an unrecognized path can look like a removal. An application can still use untracked or generated configuration.

## Permission Diff manifest v1

The [billing example](../examples/refunds/merged/billing.agent.json) models the application's own declared checks. This is a portable input format for review. The action does not install these rules into any runtime. Export the data from your authorization source or maintain it alongside the real policy.

```json
{
  "version": 1,
  "scopes": ["refunds:read", "refunds:write"],
  "tools": {
    "payments.view_refund": {
      "requires": ["refunds:read"],
      "approval": "never"
    },
    "payments.issue_refund": {
      "requires": ["refunds:write"],
      "approval": { "aboveCents": 10000 },
      "maxCents": 250000
    }
  }
}
```

1. The tool must exist. Every required scope must be granted. An empty `requires` array is unconditional. Scope ids match literally and case-sensitively. A single `*` grant satisfies any requirement.
2. An amount greater than `maxCents` is blocked. The exact cap is included.
3. Approval is `always`, `never`, or required strictly above `aboveCents`. Amounts are integer US cents from 1 through 1,000,000,000,000. Do not model multi-currency or non-monetary limits with this field.
4. The analyzer partitions the amount domain at every threshold plus one and cap plus one on all supplied trees. The first integer in each interval represents the entire interval, since no supported predicate changes inside it. Distinct ranges can count as separate changes.

A tool added without all of its required scopes is reported as a blocked declaration. This does not count as a new grant. All monetary bounds and identifiers are validated. Unknown v1 manifest keys are rejected. File stems are 1–60 letters, digits, underscores or hyphens. Agent and server ids start with a letter, digit or underscore. Tool names can contain dots, underscores and hyphens. Scope ids may additionally contain colons and slashes. An optional `$schema` property is ignored.

## Native JSON

- [Responses MCP](../examples/responses/merged/support.responses.json). A JSON object containing a `tools` array, with `type: "mcp"`, a unique `server_label` and `server_url` or `connector_id`. Explicit `allowed_tools` arrays or `{ "tool_names": [...] }` list names. Omission includes a symbolic `server.*` for all remaining and future tools. Omitted approval means ask. Supported explicit values are `"always"`, `"never"` or `{ "never": { "tool_names": [...] } }`. More complex filters are rejected. Other tool types and `tool_choice` are outside the decision model and changes are flagged. This is a review of MCP configuration, not the effective behavior of every request parameter. [OpenAI guide](https://developers.openai.com/api/docs/guides/tools-connectors-mcp)
- [Claude Code](../examples/claude/merged/.claude/settings.json). Project `permissions.deny`, `permissions.ask` and `permissions.allow` entries in the form `mcp__server__tool` or `mcp__server__*`, evaluated in that order. The analyzer treats names as already normalized and splits on the first double underscore after the prefix. It does not evaluate other globs, command or file rules, hooks, organizational settings, workspace trust, additional modes or live inventory. Changes involving partial coverage are marked unknown. An unmatched tool returns to the client default. [Claude Code permissions](https://code.claude.com/docs/en/permissions)
- Copilot cloud agent. Save the repository settings export as `copilot-mcp.json` with `mcpServers` mapping server names to objects with a `tools` array. Exact entries and `"*"` grant automatic tool use. An empty list disables all. This adapter targets cloud-agent selection, excluding Copilot code review and interactive clients. [Copilot documentation](https://docs.github.com/en/copilot/how-tos/copilot-on-github/customize-copilot/configure-mcp-servers)
- [.mcp.json](../examples/servers/merged/.mcp.json) and `.cursor/mcp.json` expect `mcpServers`. `.vscode/mcp.json` expects `servers` and also accepts comments and trailing commas. Server settings are compared structurally with values hidden. Registration is a review item. A change to existing launch, endpoint, credentials or other server settings is unresolved and blocks the default gate. These files are never treated as proof of particular tools. Profiles are independent and not combined across different clients.

A wildcard row represents the remainder after explicitly named tools in the supplied snapshots and tests. It says nothing about whether an unnamed tool exists on the live server. The reports do not assign risk by matching action verbs. Tool names inform display text only.

## Checks and repair

Single-tool checks require a unique `id`, an `agent`, a concrete `tool`, and one `expect` value. Use `server.tool` for native profiles. Optional `fromCents` and `toCents` are inclusive. With no bounds the assertion applies to every modeled interval for that tool.

| Expectation | Passing decisions |
| --- | --- |
| `deny` | Blocked |
| `ask` | Approval required |
| `auto` | Automatic |
| `protected` | Blocked or approval required |
| `available` | Automatic or approval required |

**Separate duties.** Use `"expect": "separate"` with a `tools` array of two to eight distinct, concrete names in a single agent profile. Native MCP names can span multiple servers on that agent. The rule passes when at least one member has no automatic calls and is conclusively blocked or asks for approval. If every member has any automatic call, the rule fails. Calls may use different amounts. Group rules do not accept amount bounds. Unresolved client defaults cannot establish separation on their own.

A tool set is merge-only when both parent snapshots conclusively separate the duties and the merged snapshot grants automatic use of every member. `counts.combinedSets` and the `merge-only-sets` output count distinct agent and tool sets. `counts.combined` and `merge-only` continue to count individual decision intervals. This is a declaration about permissions, with no assumption that the operations actually ran or shared a payout ID.

A check referring to an agent missing from every snapshot fails as unresolved. Client defaults do not satisfy a single-tool check. A failed check on base is reported as existing debt and still fails the gate. Proposed checks never replace base checks during review. Tool ids must match your export. Use a positive availability test alongside negative tests to catch accidental removal of a profile.

Repair is intentionally bounded. For the first new automatic decision, try a prior approval setting or always-ask, limit Responses exemptions to existing automatic tools, or restore a Claude ask rule. Re-evaluate the complete model, both sets of checks, and every old and new decision boundary. Accept an edit only when all default blockers clear and changed outcomes move from automatic to approval. An automatic call that was already automatic on the base cannot be turned into a prompt as a side effect. A **review** verdict may remain for newly accessible tools. Ambiguous, multi-edit and unsupported cases may have no patch. There is no global minimality guarantee.

The CLI's `--format patch` emits an RFC 6902 array for the merged file identified by `repair.path`. Replacements include a test of the existing value. An addition has no absence precondition. Review the exact source revision and re-run after applying. Nothing writes to the repository automatically.

## Limits

At most 100 recognized files per snapshot, 256 KiB each and 2 MiB total. At most 25,000 values per JSON file, 32 levels deep, 256 entries per grant or tool-name list, 200 checks, 300 connections and 1,200 named tool patterns per tree. The combined report supports up to 6,000 decision intervals and 2,500 notes. To bound repair cost, synthesis is skipped above 1,500 intervals. Git tree listings are bounded at 32 MiB. Unsupported input errors are terminal. Large summaries are shortened with notice. The JSON report retains the full comparison.

See [GitHub's pull_request event documentation](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#pull_request) for when merge refs are available. Conflicted PRs require resolution before a merge-ref run. Merge-group reviews use two snapshots.

