# Neev (नींव)

*Neev* means foundation. It asks a project lead about 26 questions, then sets up the repo: folders, documents, decision records, an API contract, git hooks, CI, and the same rules for Claude Code, Codex, OpenCode and Pi.

It does not choose or install a language or framework. It needs Node.js 20 or newer and git, and has no dependencies.

## Use it

```sh
npx github:nerdyator/neev init my-app     # run it once
npm install -g github:nerdyator/neev      # or install it, so `neev` works everywhere
```

It is not on npm yet, so do not run `npx create-neev`: until we publish that name, anyone could.

| Command | What it does |
| --- | --- |
| `neev init [folder]` | Ask, then set up. Safe in an existing repo: your files are kept |
| `neev init --answers a.json` | No questions. For scripts and coding agents |
| `neev decide` | Answer what was left as "decide later" |
| `neev sync` | Rebuild generated files after changing answers or upgrading Neev |
| `neev check --release` | What still stands between this repo and a release |
| `neev rules` | Print the whole baseline |

Everything the project needs is copied into its `.neev/` folder, so it keeps working if this tool disappears.

To start a project by talking to a coding agent, copy `skills/neev-start` to `~/.agents/skills/` and `~/.claude/skills/`.

## How the rules are enforced

| Layer | Where | Strength |
| --- | --- | --- |
| Instructions | `AGENTS.md`, `.agents/skills/`, `.claude/skills/` | Advice. A model can ignore it |
| Agent guard | `.claude/settings.json`, `.codex/hooks.json`, `.opencode/plugins/`, `.pi/extensions/` | Stops the tool call. Off until a person approves it in Claude Code, Codex and Pi. A guardrail, not a security boundary |
| Git hooks | `.githooks/` | Stops the commit. A person can still skip it |
| CI | `.github/workflows/neev.yml` | The real gate, **once you make the `baseline` job required** |

All four use the same `.neev/check.mjs`.

## What the checks can and cannot see

**Can:** leaked secrets, `.env` files, SQL that hard-deletes, SQL tables without audit columns or a tenant key, one-step destructive migrations, code changed without a test, API changed without the contract, undocumented hosts and variables, sensitive words in log calls, incomplete decision records.

**Cannot:** whether a test is any good, whether permissions are right, whether a query is slow. Those are in the skills and the review checklist. Tables defined only in an ORM's own language are not parsed, so the audit-column check needs SQL migrations. Most checks read one line at a time, so a `DELETE` and its `FROM` on separate lines are missed. The secret patterns are a first net; also turn on your git host's secret scanning.

## Change it for your company

- Rules: `lib/rules.mjs`. Questions and options: `lib/questions.mjs`. Skills: `lib/skills.mjs`. Documents: `lib/docs.mjs`.
- One project only: edit its `.neev/config.json` to change a check's level (`block`, `warn`, `off`), exempt a table, or add a waiver with an owner and an expiry date.
- Run `npm test` after any change.

## Tested with

On macOS, each agent was run against a scripted model that tried `git commit --no-verify` in a fresh Neev project. The guard stopped it in Claude Code 2.1.355, Codex 0.179.0, OpenCode 1.19.6 and 2.6.6, and Pi 1.11.0. These tools change their hook formats often, so test again after a major upgrade. Windows is not tested.

## Contributing

Run `npm test` and open a pull request. There are no dependencies to install.

## License

[MIT](LICENSE)
