# Security model

Permission Diff analyzes static declarations. It cannot validate a live token, a server's actual behavior, an agent's instruction hierarchy, other clients, or whether your application enforces a manifest. Verify any consequential change with your runtime authorization tests. No part of the scanner issues tool calls.

## Operating the Action

- Run on GitHub-hosted runners with `pull_request` and read-only `contents`. The default mode makes no API calls and needs no token. The reviewer reads bounded Git objects from a complete local clone. It does not import code from a PR, execute config commands, interpolate shell fragments or follow a configuration symlink.
- Protect the workflow, base policy, vendored scanner and configuration discovery paths through code review and repository rules. A PR can modify an ordinary workflow definition. For mandatory controls use a centrally governed required workflow or equivalent review protection. Require up-to-date checks or run the merge queue check.
- Pin third-party actions to audited commits. Use `persist-credentials: false`. Do not load the reviewer from a proposed tree or run application setup scripts in the review job. The installer is for trusted local checkouts.
- Avoid `pull_request_target`. It is explicitly rejected. See [GitHub's guidance](https://docs.github.com/en/actions/reference/security/securely-using-pull_request_target).
- Optional comment mode sends review Markdown to GitHub.com. Use a same-repository PR and a short-lived `github.token` with `pull-requests: write`. Do not pass a personal token. The marker and bot login prevent accidental edits to ordinary comments. They are not a substitute for trusted workflow ownership.
- Check the source and runtime after applying a patch. A green review means the selected gate passed on the observed inputs. Failing to cover a file or omitting a deployment layer can lead to incomplete findings.

## Report privacy

Use identifiers intended for reviewers. The report includes agent, tool and scope ids, check ids, config paths, field names, decision amounts, and supported approval values. It suppresses server connection values, launch args, environment variables, URLs, headers and unrecognized rules. Never store credentials in identifiers. Do not commit real secrets for analysis. Restrict artifact access and retention to match your repository's sensitivity. The offline demo ships only fictional configuration text. Its optional comparison editor accepts your own files locally. It uses no remote libraries, analytics or persistent browser storage. Close the editor to discard its source fields and use **Clear local review** to clear its in-memory results. Remove credentials before pasting, avoid untrusted extensions and treat exported files as sensitive. A browser may retain page history, clipboard contents or session state independently.

## Reporting a problem

Use GitHub's private vulnerability reporting channel if enabled. Otherwise request a private contact from a maintainer without sharing sensitive information. Supply a minimal synthetic regression fixture and the affected revision. Do not post live configuration, access tokens or customer data.
