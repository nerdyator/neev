# Neev (नींव)

*Neev* means foundation. It asks a project lead about 31 questions, then sets up the repo: folders, documents, decision records, an API contract, git hooks, CI, and the same rules for Claude Code, Antigravity, Codex, OpenCode and Pi.

It does not choose or install a language or framework. It needs Node.js 20 or newer and git, and has no dependencies.

## Use it

```sh
npx create-neev@latest init my-app     # run it once
npm create neev@latest my-app          # the same thing
npm install -g create-neev             # or install it, so `neev` works everywhere
```

With `npm create`, put `--` before any option, or npm keeps it for itself: `npm create neev@latest my-app -- --yes`.

The npm package called `neev` is someone else's. Ours is `create-neev`.

| Command | What it does |
| --- | --- |
| `neev init [folder]` | Ask, then set up. Safe in an existing repo: your files are kept |
| `neev planner` | Print the planning prompt for ChatGPT, Claude, Gemini, DeepSeek or any other chat |
| `neev init --kickoff k.md` | Set up the repo from the kick-off that chat wrote |
| `neev init --answers a.json` | No questions. For scripts and coding agents |
| `neev decide` | Answer what was left as "decide later" |
| `neev sync` | Rebuild generated files after changing answers or upgrading Neev |
| `neev check --release` | What still stands between this repo and a release |
| `neev rules` | Print the whole baseline |

Everything the project needs is copied into its `.neev/` folder, so it keeps working if this tool disappears.

To start a project by talking to a coding agent, copy `skills/neev-start` to `~/.agents/skills/` and `~/.claude/skills/`.

## Start from a planning chat

For new projects, when you want to think the idea through before any repo exists.

1. Start a new conversation in any chat assistant, and paste or attach [neev-planner.md](neev-planner.md). `neev planner` prints the same text.
2. Talk the project through. The chat ends by writing `kickoff.md`: scope, open questions, phases and the Neev settings.
3. `npx create-neev@latest init my-app --kickoff kickoff.md`. If something is missing or contradicts itself, you get a list to paste back into the chat. With `neev` installed on a Mac, you can copy the file in the chat and run `pbpaste | neev init my-app --kickoff -`.
4. Give your coding agent the short prompt it prints. The guidelines are in the repo, so the prompt does not repeat them.

In the project, `node .neev/kickoff.mjs` shows where the plan stands and prints the next prompt. `node .neev/kickoff.mjs approve` is how a person approves the plan, and later accepts each phase.

| Rule | How it is held |
| --- | --- |
| No code while the plan is a draft | Guard and commit check |
| Only a person approves the plan or accepts a phase | Guard. Git cannot tell who typed, so a reviewer checks this in the pull request |
| One phase at a time, and only after the one before is accepted | Guard and commit check |
| No phase starts with unanswered questions | Guard and commit check |
| A scope change after approval is written down | Commit check |

## How the rules are enforced

| Layer | Where | Strength |
| --- | --- | --- |
| Instructions | `AGENTS.md`, `.agents/skills/`, `.claude/skills/` | Advice. A model can ignore it |
| Agent guard | `.claude/settings.json`, `.agents/hooks.json`, `.codex/hooks.json`, `.opencode/plugins/`, `.pi/extensions/` | Stops the tool call. Off until a person approves it in Claude Code, Codex, Pi and the Antigravity app. A guardrail, not a security boundary |
| Git hooks | `.githooks/` | Stops the commit. A person can still skip it |
| CI | `.github/workflows/neev.yml` | The real gate, **once you make the `baseline` job required** |

All four use the same `.neev/check.mjs`.

## What the checks can and cannot see

**Can:** leaked secrets, `.env` files, SQL that hard-deletes, SQL tables without audit columns or a tenant key, one-step destructive migrations, code changed without a test, API changed without the contract, undocumented hosts and variables, one module importing another's internals, published database ports, privileged containers, secrets baked into images, unanswered parts of a frozen feature brief, scope changed without a record, falling test coverage, a brand name typed into white-label code, sensitive words in log calls, incomplete decision records.

**Cannot:** whether a test is any good, whether permissions are right, whether a query is slow. Those are in the skills and the review checklist. Tables defined only in an ORM's own language are not parsed, so the audit-column check needs SQL migrations. Most checks read one line at a time. The hard-delete check for SQL also finds a `DELETE` or `TRUNCATE` split over several lines, but not one glued together from separate strings, such as `"DELETE " + "FROM orders"`. The module check reads imports, so it does not see a query that touches another module's tables, or languages that load classes by name, such as Ruby. The secret patterns are a first net; also turn on your git host's secret scanning.

## Modules and containers

The default backend is a modular monolith: one app, with a folder per business area under `modules/`, and one container per app. Compose files work from the first minute, because placeholder images answer `/health` until your apps exist:

```sh
cp .env.example .env && docker compose up --build
```

Modules are not containers. To handle more load, first run more copies of the whole app (`--scale api=3`). Split one module out when measurements show it needs its own scale. `docs/architecture/modules.md` in each project has the steps.

## Features, screens and coverage

- **Feature briefs** live in `docs/features/`. A person freezes a brief before design starts; agents cannot. After that, a check blocks a scope change that is not recorded.
- **Screens** are listed in `docs/design/screens.md` with their URL, states, texts and the sizes they were checked at.
- **Coverage** is read from the report your tests already write (lcov, Cobertura, Clover, JaCoCo or Go). The total may not fall below `coverage.floor` in `.neev/config.json`, which starts at 0. Raise it as the number grows.
- **Postman:** `node .neev/run.mjs collection` generates the collection from the OpenAPI contract. This one command downloads a tool from npm.

## Upgrading an older project

Run `neev sync`, then `neev decide`. New decisions, such as backend structure or white label, are asked instead of assumed. To add Antigravity, put `"antigravity"` in `harnesses` in `.neev/answers.json` and run `neev sync` again. Your own documents are never rewritten, so new parts of the pull-request template and the API contract have to be copied by hand. Check `audiences` and `alerts` in `.neev/answers.json`: they start as "admin" and "slack".

## Change it for your company

- Rules: `lib/rules.mjs`. Questions and options: `lib/questions.mjs`. Skills: `lib/skills.mjs`. Planner: `lib/planner.mjs`, then `npm run planner` to rebuild `neev-planner.md`. Containers: `lib/containers.mjs`. Documents: `lib/docs.mjs`.
- One project only: edit its `.neev/config.json` to change a check's level (`block`, `warn`, `off`), exempt a table, or add a waiver with an owner and an expiry date.
- Run `npm test` after any change.

## Tested with

On macOS, each agent was run against a scripted model that tried `git commit --no-verify` in a fresh Neev project. The guard stopped it in Claude Code 2.1.355, Codex 0.179.0, OpenCode 1.19.6 and 2.6.6, and Pi 1.11.0. These tools change their hook formats often, so test again after a major upgrade. OpenCode v1 needs 1.18.29 or newer.

On Windows, CI runs Neev's own test suite with Node 24 and Git for Windows: setup, the checks, the git hooks, coverage, and the guard's decisions when it is called directly. CI does **not** cover the coding agents' own hooks on Windows: no agent has been run there, so do the test in `docs/onboarding.md` once in each agent you use. The guard reads commands as a Unix shell writes them, so PowerShell and cmd forms such as `Set-Content` or `del .neev\check.mjs` can get past it. The git hooks and CI still run.

On Linux, the same five builds then tried to write code while the plan was a draft, and to approve the plan themselves. The guard stopped both in each of them.

Antigravity was **not** run. Its hook is built and tested against the format in its documentation. Do the test in `docs/onboarding.md` once before you rely on it: when a hook breaks, Antigravity carries on without it.

The Compose setup was run with Docker 29.10 and Compose 5.8, using stand-ins for the official images, because Docker Hub was not reachable from the test machine. Coverage was tested with real reports from Node, Python and Go, and with samples for JaCoCo and Clover.

## Contributing

Run `npm test` and open a pull request. There are no dependencies to install.

## Releasing

1. Raise the version in `package.json` in a pull request, and merge it.
2. Publish a GitHub release with the tag `v` plus that version, such as `v0.4.1`. The `publish` workflow runs the tests and stages the package on npm.
3. Approve it on npmjs.com under **Staged Packages**. Nobody can install the version before that.

## License

[MIT](LICENSE)
