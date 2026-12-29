## Permission Diff · Changes requested

1 changed decision · 1 merge-only decision · 1 failed check · 2 tool patterns

**The billing agent can independently issue a refund.** Neither parent grants that level of access alone.

### Permission tests
- **Fail** `human-approval` · `billing / payments.issue_refund` · expected protected · got Automatic · regression · base `.permission-diff.json:10` → `billing.agent.json:11`
- **Pass** `keep-lookup` · `billing / payments.view_refund` · expected auto · base `.permission-diff.json:4`

### Merge only · `billing / payments.issue_refund`
The billing agent can independently issue a refund.
The base supplies refunds:write and the branch supplies payments.issue_refund. `billing.agent.json:3` + `billing.agent.json:9`

- **Base** · Blocked · Tool absent from the manifest `billing.agent.json:4`
- **Branch** · Blocked · Missing scope refunds:write `billing.agent.json:3` `billing.agent.json:10`
- **Merged** · Automatic · No approval required `billing.agent.json:11` `billing.agent.json:9` `billing.agent.json:3`

Example request · `{"agent":"billing","tool":"payments.issue_refund"}`

### Verified alternative

Require approval in `billing.agent.json:11`. Re-analysis returned **Review needed** with 2 passing tests. No modeled tool was disabled.

```json
[
  {
    "op": "test",
    "path": "/tools/payments.issue_refund/approval",
    "value": "never"
  },
  {
    "op": "replace",
    "path": "/tools/payments.issue_refund/approval",
    "value": "always"
  }
]
```

<details><summary>Keep the base decision as a regression test</summary>

Add this entry to the checks array in `.permission-diff.json` if the previous behavior must stay in place. Choose a unique id.

```json
{
  "id": "preserve-decision",
  "agent": "billing",
  "tool": "payments.issue_refund",
  "expect": "deny"
}
```

</details>

---

Static declarations only. Live tokens, service-side policy and server inventories were not checked.
