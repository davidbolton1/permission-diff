# Contributing

Start with two small synthetic configuration roots. If a finding depends on the merge, include the isolated PR branch too. Explain what the client would decide, cite its official documentation and include a case that must stay quiet.

- Run `node --test tests/*.test.mjs` with Node 22 or newer and a recent Git.
- Keep the comparison deterministic and offline. Unrecognized policy must be visible to the reviewer. Do not execute user code, start servers or print connection values.
- Keep native parsing and decision precedence in `src/model.mjs`, comparison and patch verification in `src/analyze.mjs`, and platform side effects in `action.mjs`. Add tests for both Markdown and machine-readable output when changing report semantics.
- Run `node scripts/demo.mjs` after report or fixture changes. Review the generated files under `docs/`. Check the HTML at narrow and wide widths. Use the keyboard to reach evidence, preview the repair, and export a review.
- When adding a production dependency file, update the installer file list and test a vendored invocation.
- Use synthetic data exclusively in bug reports and examples. Read [SECURITY.md](SECURITY.md) for sensitive disclosures.

Contributions are licensed under the project's MIT license.

## Optional browser checks

With Playwright and a Chromium build installed in your development environment, run `node scripts/check-browser.cjs`. Set `CHROMIUM_PATH` to use a specific local browser. This checks rapid editor reopening, compares each example with its local editor result, flags unexpected network requests, and checks five viewport widths. The production action and CLI do not depend on Playwright.
