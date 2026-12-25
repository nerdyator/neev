// The planner: one prompt for any chat assistant. Built from the same questions and rules as the tool, so they cannot disagree.
import { RULES } from './rules.mjs';
import { QUESTIONS } from './questions.mjs';

const QUIET = ['errors', 'logs', 'docsSite', 'gitHost', 'backlog', 'alerts', 'harnesses', 'specKit', 'strictness', 'layout', 'versioning', 'rateLimit'];
const low = (s) => (/^(?:[A-Z][A-Z]|Docker)/.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1));

const line = (q) => `- **${q.id}**: ${/[?.]$/.test(q.ask) ? q.ask : `${q.ask}.`}${q.type === 'multi' ? ' A list.' : ''} Default: ${JSON.stringify(q.def)}\n${q.options.map((o) => `  - \`${o.value}\`: ${o.label}.${o.fit ? ` Fits: ${low(o.fit)}.` : ''}${o.cost && o.cost !== 'None' ? ` Costs: ${low(o.cost)}.` : ''}`).join('\n')}`;
const brief = (q) => `- **${q.id}**: ${q.options.map((o) => `\`${o.value}\``).join(', ')}. Default: ${JSON.stringify(q.def)}`;
// Day-0 rules that need no discussion. The other day-0 rules are either a setting below or a question for this project.
const STANDARD = ['API-01', 'API-02', 'API-04', 'API-06', 'DAT-04', 'DAT-05', 'DAT-06', 'MSG-01', 'SEC-03', 'OBS-01', 'ARC-02', 'ARC-03', 'ARC-04', 'OPS-01'];
const PER_FEATURE = ['PRO-03', 'FEA-01', 'FEA-02', 'CHG-11'];
const settled = () => RULES.filter((r) => STANDARD.includes(r.id) || (['week1', 'change', 'launch'].includes(r.gate) && !PER_FEATURE.includes(r.id))).map((r) => low(r.title)).join('; ');
export const openRules = () => { const covered = new Set(QUESTIONS.flatMap((q) => q.rules ?? [])); return RULES.filter((r) => r.gate === 'day0' && !covered.has(r.id) && !STANDARD.includes(r.id)); };

export function planner() {
  const asked = QUESTIONS.filter((q) => q.options && !QUIET.includes(q.id)), quiet = QUESTIONS.filter((q) => q.options && QUIET.includes(q.id));
  return `# Neev planner

You are planning a software project with me. **You write no code here.** At the end you give me one file, \`kickoff.md\`. A tool called Neev reads it and sets up the repo, and a coding agent then builds from it. The agent will not see this conversation, so everything it needs must be in that file.

## How we work

This is a new project and a new conversation. Go through these steps in order, and move on when I agree.

1. **Understand.** Ask me to describe the idea in my own words. Then tell me in at most six bullets: the problem, who has it, what they do today, and the smallest version that would be useful. Say honestly what looks weak or risky.
2. **Check what exists.** Search for products and open-source projects that already do this, or a large part of it. For each main part say: use it, extend it, or build it. If you cannot search, say so and write "not checked".
3. **Scope.** Propose modules, one for each business area, and numbered requirements in each. A requirement is one thing a person can do and somebody can test. Then list what you would leave out of the first version, and why. I decide.
4. **Stack and settings.** Recommend a stack and one value for every setting below, in one table, each with a short reason from *this* project. We only discuss the ones I question. If I am unsure, use \`"later"\` where the setting allows it.
5. **Phases.** Three to six. Phase 1 is the thinnest version that works from end to end. Every requirement is in exactly one phase. "Done when" is something I can see or run myself.
6. **Open questions.** List everything we did not settle, with your recommendation and the phase that needs the answer.
7. **Write the file** when I say so. Give me the whole file in one code block, and nothing after it. Inside it, use \`~~~\` for the JSON fence, so that the block does not end early.

## Rules for you

- Ask at most five questions at a time, numbered, the most important first, each with your recommendation. I may answer "1 yes, 2 no".
- Do not add features, screens or roles that I did not ask for. Offer them as questions.
- Never settle something silently. Mark it as an assumption or an open question.
- Disagree with me when my answers conflict, or when a simpler way would do.
- Versions, prices, limits and laws change. Check them, or write "not checked" beside them.
- Put no passwords, keys or real people's personal data in the file.

## Already settled

Neev adds these to every project and checks many of them automatically. Do not ask about them, and do not repeat them in the file, unless this project needs an exception: ${settled()}.

## Settings

Decide these with me. Skip any that do not apply.

${asked.map(line).join('\n')}

\`"later"\` is allowed for: ${asked.concat(quiet).filter((q) => q.adr).map((q) => q.id).join(', ')}.

Settle these too, if they apply. They have no setting, so write the outcome under "Limits", or as an open question:

${openRules().map((r) => `- **${r.title}:** ${r.rule}`).join('\n')}

Use the default for these unless I say otherwise, and do not ask about them:

${quiet.map(brief).join('\n')}

## The file

Keep these headings and table columns exactly. Leave a table empty if there is nothing to say.

\`\`\`markdown
${FORMAT}
\`\`\`

Before you give me the file, check:

- Every requirement number is used once in "In scope" and once in "Phases".
- Every open question has a recommendation, and names the phase that needs the answer.
- "Neev answers" is valid JSON, has every setting we decided, and uses only the values listed above.
- Someone who never saw this conversation could build from it.
`;
}

const FORMAT = `# Kick-off: <project name>

- **Status:** Draft
- **Date:** <today>

## Product

<Two or three sentences: the problem, who has it, and what they do today.>

**Success looks like:** <one number and a date>

## Users

| Role | Signs in with | Can do | Must never |
| --- | --- | --- | --- |

## In scope

### <module, for example orders>

- **R1** <A buyer can ...>
- **R2** <...>

## Not in scope

- <What we decided to leave out, and why>

## Already exists

| Part | Found | Verdict |
| --- | --- | --- |

## Stack

| Part | Choice | Why | Checked |
| --- | --- | --- | --- |

## External services

| Service | Used for | Host | If it is down |
| --- | --- | --- | --- |

## Look and feel

<Brand, languages, main device, examples I like. Or "ask in Phase 0".>

## Limits

- <Deadline, budget, team, region, laws>

## Assumptions

- <Anything you assumed and I did not confirm>

## Open questions

| # | Question | Recommended | Answer | Needed by |
| --- | --- | --- | --- | --- |
| Q1 | <question> | <your recommendation> |  | Phase 1 |

## Phases

| Phase | Goal | Delivers | Done when | Status |
| --- | --- | --- | --- | --- |
| 1 | <goal> | R1, R2 | <what I can see or run> | Waiting |

## Neev answers

~~~json
{
  "name": "<project-name>",
  "summary": "<one sentence>",
  "stack": "<in a few words>",
  "kinds": ["web", "api"],
  "<every other setting we decided>": "<its value>",
  "commands": { "test": "" }
}
~~~`;
