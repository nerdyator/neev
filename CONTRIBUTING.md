# Contributing to Neev

Thank you for helping. You can contribute a bug report, a missed or false alarm in a check, a better question or rule, clearer words, or a test on a system or coding agent we have not tried.

- **Small fix?** Open a pull request.
- **New question, rule, check or coding agent, or a changed default?** Open an [issue](https://github.com/nerdyator/neev/issues) first and say what problem it solves. These change what every new project gets, so it is better to agree before you write the code.
- **Not sure where to start?** The README lists what Neev [cannot see](README.md#what-the-checks-can-and-cannot-see) and what is [not tested yet](README.md#tested-with). Both are good places to look.

## Set up

You need Node.js 20 or newer and git. There is nothing to install.

1. [Fork the repo](https://github.com/nerdyator/neev/fork) and clone your fork:

   ```sh
   git clone https://github.com/<your-username>/neev.git
   cd neev
   ```

2. Run the tests. They take a minute or two, and create their sample projects in your system's temporary folder.

   ```sh
   npm test
   ```

3. Create a branch:

   ```sh
   git switch -c fix/short-description
   ```

## Try your change

Tests do not show you what a project lead sees, so also create a real project with your copy of Neev. Put it outside this repo:

```sh
node bin/neev.mjs init ../neev-demo --yes      # every default, no questions
node bin/neev.mjs init ../neev-demo2           # with the questions
node bin/neev.mjs init ../neev-demo3 --yes --dry-run   # only list the files
```

After another edit, update that project instead of creating a new one:

```sh
cd ../neev-demo
node ../neev/bin/neev.mjs sync
node .neev/check.mjs --working                 # run the checks on uncommitted changes
```

`sync` leaves a generated file alone if you edited it inside the demo project. Make your change in this repo, not in the demo's `.neev/` folder.

## How the code is organised

| Where | What it holds |
| --- | --- |
| `bin/neev.mjs` | The commands: `init`, `decide`, `sync` and the rest |
| `lib/questions.mjs` | The questions, their options and defaults |
| `lib/rules.mjs` | The baseline rules |
| `lib/skills.mjs` | The skills written for coding agents |
| `lib/docs.mjs` | The documents and decision records |
| `lib/containers.mjs` | Dockerfiles and Compose files |
| `lib/planner.mjs` | The planning prompt. `neev-planner.md` is built from it |
| `lib/render.mjs` | Turns the answers into the full list of files, including agent hooks, git hooks and CI |
| `lib/apply.mjs` | Writes those files without overwriting a person's work |
| `runtime/` | Copied into each project's `.neev/` folder: the checks, the agent guard, coverage and the kick-off |
| `test/` | The tests, using Node's built-in test runner |

`lib/` runs when someone sets up or updates a project. `runtime/` lives in other people's repos and runs on every commit, so take extra care there.

## Common changes

**A check misses something, or stops something it should not.** The checks are in `runtime/check.mjs`. In `test/neev.test.mjs`, add one line to the list that fits: `BAD` must block, `WARN` must warn, `FINE` must pass. For a new pattern, add a case that must be caught and a similar one that must be allowed. False alarms make people switch checks off.

**A new check.** Also add its name to `BLOCKING` or `WARNING` in `lib/render.mjs`, or it has no level.

**The agent guard.** It is in `runtime/guard.mjs`. Its commands are listed in `STOP` and `GO` in `test/neev.test.mjs`.

**A question.** Add it to `lib/questions.mjs`. Each option says when it fits and what it costs. If the answer is expensive to change later, give it an `adr` title, so it becomes a decision record and can be left as "decide later". Then use the answer in the files it should change.

**A rule.** Add it to `lib/rules.mjs` with a new ID and the reason it matters. Only mark it `block` or `warn` if a check really does that. Use `skill` when a reviewer has to judge it. Do not reuse or renumber IDs.

**The planner, or any question or rule.** Run `npm run planner` and commit `neev-planner.md`. A test fails if it is out of date.

## What we keep to

- **No dependencies**, in Neev or in what it copies into a project. Use what Node.js 20 includes.
- **No language or framework choices.** Neev works for any stack.
- **People's files are safe.** `init` and `sync` never overwrite what a person wrote, unless they ask with `sync --force`.
- **Claims are honest.** If a check has a gap, the README says so. If something was not tested, say that too.
- **Plain words.** Short sentences that a project lead who does not code can follow.

## Tests

Every bug fix and new behaviour needs a test that fails without your change. Run one file while you work, and all of them before you push:

```sh
node --test test/kickoff.test.mjs
npm test
```

You can narrow a run with `--test-name-pattern`, but some tests use what an earlier test set up, and fail when run without it. If that happens, run the whole file.

If you change how Neev connects to a coding agent, try it in that agent too, and give its name and version in the pull request. Automated tests do not start the agents.

## Open a pull request

1. Keep it to one purpose.
2. Write commit messages and the title in the [Conventional Commits](https://www.conventionalcommits.org) style, as in `fix: find hard deletes split across lines`. We use `feat`, `fix`, `docs`, `test` and `chore`.
3. Say what was wrong or missing, what changed, how you tested it, and what it does not cover.
4. Update the README if you changed what a user sees.
5. Leave the version in `package.json` alone. The maintainer raises it at release.

CI runs the tests on every system and Node.js version listed in [test.yml](.github/workflows/test.yml). On your first pull request, it may wait until a maintainer allows it to run.

You may use a coding agent. Read and understand everything it wrote before you open the pull request, because you answer for it in review.

## Report a bug

Open an [issue](https://github.com/nerdyator/neev/issues/new) with:

- the output of `npx create-neev@latest --version`, `node --version`, and your operating system
- the command you ran, what you expected and what happened
- for a check, the smallest piece of code that shows it
- for the guard, the coding agent and its version

Remove real keys, customer names and private code first. Issues are public.

A command that gets past the guard is an ordinary bug, because the guard is [a guardrail, not a security boundary](README.md#how-the-rules-are-enforced). If you find a security problem that could harm people who use Neev, do not post the details. Open an issue that only asks for a private way to reach the maintainer.

## Licence

Neev uses the [MIT licence](LICENSE). By contributing, you agree that your work is shared under it.
