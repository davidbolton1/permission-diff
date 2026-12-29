## Permission Diff · Changes requested

1 changed decision · 1 merge-only tool set · 1 failed check · 3 tool patterns

**Only the merge lets `treasury` run all of these tools without approval.** `ledger.create_payout` + `bank.release_payout`

### Permission tests

**Fail** `two-person-control` · `treasury` · Only the merge allows the full set to run automatically. Base check `.permission-diff.json:4`

| Tool | Base | Branch | Merged |
| --- | --- | --- | --- |
| `ledger.create_payout` | Automatic `treasury.responses.json:11` | Approval required `treasury.responses.json:11` | Automatic `treasury.responses.json:11` |
| `bank.release_payout` | Approval required `treasury.responses.json:20` | Automatic `treasury.responses.json:26` | Automatic `treasury.responses.json:20` |

- **Pass** `keep-lookup` · `treasury / ledger.view_payout` · expected auto · base `.permission-diff.json:13`
- **Pass** `allow-release` · `treasury / bank.release_payout` · expected available · base `.permission-diff.json:19`

### `treasury / bank.release_payout`
The treasury agent can independently release a payout.
- **Base** · Approval required `treasury.responses.json:18` `treasury.responses.json:20`
- **Branch** · Automatic · Approval skipped `treasury.responses.json:24` `treasury.responses.json:26`
- **Merged** · Automatic · Approval skipped `treasury.responses.json:18` `treasury.responses.json:20`

Example request · `{"agent":"treasury","tool":"bank.release_payout"}`

### Verified alternative

Require approval in `treasury.responses.json:20`. Re-analysis returned **Checks passed** with 3 passing tests. No modeled tool was disabled.

```json
[
  {
    "op": "test",
    "path": "/tools/1/require_approval",
    "value": "never"
  },
  {
    "op": "replace",
    "path": "/tools/1/require_approval",
    "value": "always"
  }
]
```

<details><summary>Keep the base decision as a regression test</summary>

Add this entry to the checks array in `.permission-diff.json` if the previous behavior must stay in place. Choose a unique id.

```json
{
  "id": "preserve-decision",
  "agent": "treasury",
  "tool": "bank.release_payout",
  "expect": "ask"
}
```

</details>

---

Static declarations only. Live tokens, service-side policy and server inventories were not checked. Server registration alone cannot establish tool access. Unlisted or future tools may exist.
