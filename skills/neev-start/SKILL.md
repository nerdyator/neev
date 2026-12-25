---
name: neev-start
description: Start a new project, or bring an existing repo onto the Neev engineering baseline, by interviewing the project lead in chat. Use when someone says start a project, set up a repo, bootstrap, or add our engineering standards.
---

# Start a project with Neev

You run the interview in chat; the `neev` tool writes the files. Never write them by hand.

**If the person already has a `kickoff.md` from a planning chat,** skip the interview. Run `npx github:nerdyator/neev init <folder> --kickoff <file>`. If it lists problems, show them to the person; do not invent the missing parts. Then follow the skill neev-run-kickoff in the new project.

1. Run `npx github:nerdyator/neev questions`. It prints every question with its options, default, what each option fits and what it costs.
2. Ask what they are building, for whom, how serious it is, what the most sensitive data is, and who else uses it: admins, partners, agencies, or customers who want their own brand. For an existing repo, read it first and skip what you can already see.
3. For the remaining questions, recommend one answer each with a one-line reason from **this** project. Show them together in one table and ask what they want to change. Do not ask 31 questions one by one.
4. Push back when an answer conflicts with what they told you. Examples: hard delete with an audit need, a single tenant for a product sold to companies, "no sign-in" with personal data, separate services for a small team.
5. If they are unsure about a decision, use `"later"` where `canDecideLater` is true. It opens a record that blocks the release until answered.
6. Write the agreed answers to a temporary JSON file, with a `commands` object for setup, dev, lint, test, testFull, build and deployLocal if known. Then run:
   ```
   npx github:nerdyator/neev init <folder> --answers <file> --dry-run
   npx github:nerdyator/neev init <folder> --answers <file>
   ```
7. Tell them what only a person can do: approve the hooks in each coding agent, and make the `baseline` CI job required on the main branch.
8. Create the application itself with the framework's own generator, inside the folder Neev made. Delete that folder's `.gitkeep` first. Then replace the placeholder in `docker/` with a real Dockerfile, using the skill neev-change-docker-setup. Ask the person to set the commands in `.neev/config.json`, because agents cannot edit it.
