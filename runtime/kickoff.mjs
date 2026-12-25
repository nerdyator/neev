#!/usr/bin/env node
// Reads docs/kickoff.md: the agreed scope, open questions and phases that the coding agents build from.
//   node .neev/kickoff.mjs            where the project stands, and the prompt to give your coding agent next
//   node .neev/kickoff.mjs prompt     only that prompt, ready to copy
//   node .neev/kickoff.mjs approve    a person approves the plan, or accepts a finished phase
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';

export const KICKOFF = 'docs/kickoff.md';
const REQUIRED = ['Product', 'Users', 'In scope', 'Not in scope', 'Open questions', 'Phases'];
const CHANGES = '## Scope changes\n\nAfter the plan is approved, every change to the scope gets a row here.\n\n| Date | What changed | Why | Effect on the plan | Agreed by |\n| --- | --- | --- | --- | --- |\n';

/** Take the file out of whatever a chat assistant wrapped around it, and reset everything only a person may set. */
export function clean(text) {
  let t = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'); const start = t.search(/^#\s+Kick-?\s?off\b/im); if (start > 0) t = t.slice(start);
  const json = /^##\s*(?:\d+[.)]\s*)?Neev answers\b[^\n]*\n[\s\S]*?^\s*(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\s*\1`*\s*$/im.exec(t); if (json) t = t.slice(0, json.index + json[0].length);
  t = t.replace(/^([ \t]*\|.*[^|\s])[ \t]*$/gm, '$1 |'); // a table row may come without its closing pipe
  t = t.replace(/^(\s*-?\s*\*{0,2}Status:?\*{0,2}:?\s*).*$/im, '$1Draft');
  return t.replace(/^(\|\s*(?:\*\*)?(?:Phase\s*)?\d+\b.*\|)\s*(?:\*\*)?(?:Building|Done|Accepted|Waiting|Approved|Planned|Not started|To ?do|Pending)[^|]*\|\s*$/gim, '$1 Waiting |').trim() + '\n';
}

/** The project's copy. The answers move to .neev/answers.json, so they are not kept twice. */
export const forProject = (text) => { const t = text.replace(/^##[ \t]*(?:\d+[.)][ \t]*)?Neev answers\b[\s\S]*?(?=^##[ \t]|(?![\s\S]))/im, '').trimEnd(); return `${t}\n${section(t, 'Scope changes') === undefined ? `\n${CHANGES}` : ''}`; };

export const section = (t, h) => new RegExp(`^##[ \\t]*(?:\\d+[.)][ \\t]*)?${h}\\b[^\\n]*\\n([\\s\\S]*?)(?=^##[ \\t]|(?![\\s\\S]))`, 'im').exec(t)?.[1].trim();
export function table(text) {
  const rows = (text ?? '').split('\n').filter((l) => /^\s*\|/.test(l)).map((l) => l.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim().replaceAll('\\|', '|')));
  if (rows.length < 2) return []; const head = rows[0].map((h) => h.toLowerCase().replace(/[*`]/g, ''));
  return rows.slice(1).filter((r) => !r.every((c) => /^:?-*:?$/.test(c))).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}
const col = (row, ...names) => { for (const n of names) { const k = Object.keys(row).find((x) => x === n || x.startsWith(n)); if (k !== undefined) return row[k]; } return ''; };
/** "R1, R3-R5 and R8" -> [R1, R3, R4, R5, R8] */
export function ids(text) {
  const out = []; for (const m of (text ?? '').matchAll(/\bR(\d+)(?:\s*(?:-|–|—|to)\s*R?(\d+))?\b/gi)) for (let n = +m[1], end = +(m[2] ?? m[1]); n <= end && n - +m[1] < 200; n++) out.push(`R${n}`);
  return [...new Set(out)];
}
const blank = (s) => !s || /^(?:[-–—?.\s]*|tbd|todo|open|pending|none yet|n\/a|<.*>|\(.*\))$/i.test(s.replace(/[*_`]/g, '').trim());

export function parse(text) {
  const reqs = new Map(), modules = [], twice = []; let mod = null;
  for (const l of (section(text, 'In scope') ?? '').split('\n')) {
    const h = /^###+\s+(.+)$/.exec(l); if (h) { modules.push((mod = { name: h[1].replace(/[*`]/g, '').replace(/^\d+[.)]\s*/, '').replace(/^module:?\s*/i, '').split(/\s*[:(–—]/)[0].trim(), reqs: [] })); continue; }
    const r = /^\s*(?:[-*+]|\d+[.)]|\|)\s*(?:\[[ x]\]\s*)?\**\s*(R\d+)\**\s*[:.|)–—-]*\s*\**\s*(.+)$/i.exec(l); if (!r) continue;
    const id = r[1].toUpperCase(); if (reqs.has(id)) twice.push(id); reqs.set(id, { text: r[2].replace(/\s*\|.*$/, '').trim(), module: mod?.name }); mod?.reqs.push(id);
  }
  const questions = table(section(text, 'Open questions')).map((r, i) => ({ id: col(r, '#', 'id', 'no') || `Q${i + 1}`, ask: col(r, 'question'), recommended: col(r, 'recommend', 'suggest'), answer: col(r, 'answer'), by: +(/\d+/.exec(col(r, 'needed', 'phase', 'block'))?.[0] ?? 1) }));
  const phases = table(section(text, 'Phases')).map((r) => ({ n: +(/\d+/.exec(col(r, 'phase', '#'))?.[0] ?? NaN), goal: col(r, 'goal', 'name', 'what'), delivers: ids(col(r, 'deliver', 'requirement', 'scope')), done: col(r, 'done when', 'done', 'accept'), status: (/[a-z]+/i.exec(col(r, 'status'))?.[0] ?? 'waiting').toLowerCase() })).filter((p) => p.n > 0);
  const answers = /(`{3,}|~{3,})[^\n]*\n([\s\S]*?)\n\s*\1/.exec(section(text, 'Neev answers') ?? '')?.[2] ?? /\{[\s\S]*\}/.exec(section(text, 'Neev answers') ?? '')?.[0];
  const services = table(section(text, 'External services')).map((r) => ({ name: col(r, 'service', 'name'), use: col(r, 'used for', 'use', 'purpose'), host: col(r, 'host', 'domain', 'api'), down: col(r, 'if it is down', 'if', 'fallback') })).filter((s) => !blank(s.name));
  return { title: /^#\s+Kick-?\s?off:?\s*(.+)$/im.exec(text)?.[1].trim(), status: /^\s*-?\s*\*{0,2}Status:?\*{0,2}:?\s*\**\s*(\w+)/im.exec(text)?.[1].toLowerCase(), modules, reqs, twice, questions, phases, services, answers };
}
export const isApproved = (k) => k?.status === 'approved';
export const load = (root) => { const p = join(root, KICKOFF); return existsSync(p) ? parse(readFileSync(p, 'utf8')) : null; };

/** What is wrong with the file itself. Written so that it can be pasted back to the assistant that wrote it. */
export function gaps(text) {
  const k = parse(text), out = [];
  if (!k.title) out.push('The first line must be "# Kick-off: <project name>".');
  if (!k.status) out.push('Add "- **Status:** Draft" under the title.');
  for (const h of REQUIRED) if (!section(text, h)) out.push(`The section "## ${h}" is missing or empty.`);
  if (section(text, 'In scope') && !k.reqs.size) out.push('"In scope" has no numbered requirements. Write each as "- **R1** A buyer can ...", grouped under "### <module>" headings.');
  if (k.twice.length) out.push(`These requirement numbers are used twice: ${[...new Set(k.twice)].join(', ')}.`);
  if (section(text, 'Phases') && !k.phases.length) out.push('"Phases" has no table with the columns Phase, Goal, Delivers, Done when, Status.');
  if (k.phases.length) {
    const planned = k.phases.flatMap((p) => p.delivers); const none = [...k.reqs.keys()].filter((r) => !planned.includes(r)); const unknown = [...new Set(planned.filter((r) => !k.reqs.has(r)))]; const dup = [...new Set(planned.filter((r, i) => planned.indexOf(r) !== i))];
    if (none.length) out.push(`These requirements are not in any phase: ${none.join(', ')}.`);
    if (unknown.length) out.push(`The phases mention requirements that "In scope" does not have: ${unknown.join(', ')}.`);
    if (dup.length) out.push(`These requirements are in more than one phase: ${dup.join(', ')}. Split them, or pick one phase.`);
    for (const p of k.phases) { if (blank(p.done)) out.push(`Phase ${p.n} has no "Done when". Write something a person can see or run.`); if (!p.delivers.length) out.push(`Phase ${p.n} delivers no requirement.`); }
    k.phases.forEach((p, i) => { if (p.n !== i + 1) out.push(`Phases must be numbered 1, 2, 3 without gaps. Found ${p.n} in place ${i + 1}.`); });
  }
  for (const q of k.questions) if (blank(q.answer) && blank(q.recommended)) out.push(`${q.id} has no recommended answer.`);
  return out;
}

const waiting = (k, n) => k.questions.filter((q) => q.by <= n && blank(q.answer));
/** What is wrong with where the project stands. */
export function stateProblems(k) {
  const out = []; if (!isApproved(k)) return out; const busy = k.phases.filter((p) => ['building', 'done'].includes(p.status));
  for (const p of k.phases) if (!['waiting', 'building', 'done', 'accepted'].includes(p.status)) out.push([`Phase ${p.n} has the unknown status "${p.status}".`, 'Use Waiting, Building, Done or Accepted.']);
  if (busy.length > 1) out.push([`Phases ${busy.map((p) => p.n).join(' and ')} are open at the same time.`, 'Finish one, and let a person accept it, before starting the next.']);
  for (const p of busy) {
    const before = k.phases.find((x) => x.n < p.n && x.status !== 'accepted'); if (before && busy.length === 1) out.push([`Phase ${p.n} was started, but phase ${before.n} is not accepted.`, `Ask a person to accept phase ${before.n} first.`]);
    const q = waiting(k, p.n); if (q.length) out.push([`Phase ${p.n} was started with unanswered questions: ${q.map((x) => x.id).join(', ')}.`, 'Ask the person, and write their answers in the table.']);
  }
  return out;
}
/** What a person has said yes to. An agent may never add to this list. */
export const agreed = (k) => (k ? [...(isApproved(k) ? ['the plan'] : []), ...k.phases.filter((p) => p.status === 'accepted').map((p) => `phase ${p.n}`)] : []);
/** The part of the file that is frozen once the plan is approved. */
export const scopeOf = (t) => JSON.stringify([section(t, 'In scope'), section(t, 'Not in scope'), parse(t).phases.map((p) => [p.n, p.delivers, p.done])]);
export const changesIn = (t) => table(section(t, 'Scope changes')).length;
/** Why code may not be written now, or null. */
export function closed(k) {
  if (!k) return null;
  if (!isApproved(k)) return ['The plan in docs/kickoff.md is still a draft, so no code yet.', 'Do Phase 0: check the plan, fill in the design documents and list the open questions. Then ask the person to run `node .neev/kickoff.mjs approve`.'];
  if (!current(k) && next(k)) return ['No phase in docs/kickoff.md is open.', `If the person asked for phase ${next(k).n}, set its status to Building first. If not, stop and ask.`];
  return null;
}
export const current = (k) => k.phases.find((p) => ['building', 'done'].includes(p.status)) ?? null;
export const next = (k) => k.phases.find((p) => p.status !== 'accepted') ?? null;

const HOW = 'Follow the skill neev-run-kickoff (.agents/skills/neev-run-kickoff/SKILL.md).';
export function promptFor(k) {
  if (!isApproved(k)) return `Read AGENTS.md, then docs/kickoff.md. ${HOW}\n\nDo Phase 0 only: check the plan against this repo, fill in the design documents, and give me your open questions in one numbered list, each with your recommendation. Write no code. Then stop and wait for me.`;
  const p = next(k); if (!p) return 'Read AGENTS.md. Every phase in docs/kickoff.md is accepted. For new work, follow the skill neev-start-new-feature (.agents/skills/neev-start-new-feature/SKILL.md).\n\nThe next feature is: ';
  const list = p.delivers.join(', '); const rest = 'Build only what is listed. Bring suggestions to me as numbered questions. When it is done, show me how to see it working, tell me what is missing, faked or assumed, set the phase to Done, and stop.';
  if (p.status === 'done') return `Read AGENTS.md, then docs/kickoff.md. ${HOW}\n\nPhase ${p.n} (${p.goal}) is waiting for my review. Fix only what I list here, then stop:\n\n1. `;
  return `Read AGENTS.md, then docs/kickoff.md and the documents it points to. ${HOW}\n\n${p.status === 'building' ? 'Continue' : 'Build'} Phase ${p.n} only: ${p.goal}\nDelivers: ${list}\nDone when: ${p.done}\n\n${rest}`;
}

/** The text after a person said yes, or the reason why not. */
export function approve(text, who, date) {
  const k = parse(text);
  if (!isApproved(k)) {
    const bad = gaps(text); if (bad.length) return { error: `The kick-off is not complete:\n${bad.map((b) => `  - ${b}`).join('\n')}` };
    const q = waiting(k, 1); if (q.length) return { error: `Answer these first, in the "Answer" column of docs/kickoff.md. Copy the recommendation if you agree:\n${q.map((x) => `  ${x.id} ${x.ask}\n     Recommended: ${x.recommended || 'none'}`).join('\n')}` };
    return { what: `the plan: ${k.reqs.size} requirements in ${k.phases.length} phases\n${k.phases.map((p) => `  Phase ${p.n}: ${p.goal} (${p.delivers.join(', ')})`).join('\n')}`, text: text.replace(/^(\s*-?\s*\*{0,2}Status:?\*{0,2}:?\s*).*$/im, `$1Approved ${date}, ${who}`) };
  }
  const p = k.phases.find((x) => x.status === 'done');
  if (!p) { const n = next(k); return { error: n ? `Nothing is waiting for you. Phase ${n.n} is ${n.status}.` : 'Every phase is accepted.' }; }
  const rows = text.split('\n'); const from = rows.findIndex((l) => /^##[ \t]*(?:\d+[.)][ \t]*)?Phases\b/i.test(l)); const at = rows.findIndex((l, i) => i > from && new RegExp(`^\\s*\\|\\s*\\**(?:Phase\\s*)?${p.n}\\b`, 'i').test(l));
  rows[at] = rows[at].replace(/\|[^|]*\|\s*$/, `| Accepted ${date}, ${who} |`);
  if (parse(rows.join('\n')).phases.find((x) => x.n === p.n)?.status !== 'accepted') return { error: `The Status cell of phase ${p.n} in docs/kickoff.md could not be read. Check that the row ends with "| Done |".` };
  return { what: `phase ${p.n}: ${p.goal}\n  Delivers: ${p.delivers.join(', ')}\n  Done when: ${p.done}`, text: rows.join('\n') };
}

const real = (p) => { try { return realpathSync(p); } catch { return p; } };
if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..'); const file = join(root, KICKOFF); const cmd = process.argv[2];
  if (!existsSync(file)) { console.log('This project has no docs/kickoff.md. Plan one with the Neev planner, or build with the skill neev-start-new-feature.'); process.exit(cmd ? 1 : 0); }
  const text = readFileSync(file, 'utf8'); const k = parse(text);
  if (cmd === 'prompt') console.log(promptFor(k));
  else if (cmd === 'approve') {
    let who = ''; try { who = execFileSync('git', ['config', 'user.name'], { cwd: root, encoding: 'utf8' }).trim(); } catch { /* not set */ }
    const d = new Date(); const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; const r = approve(text, who || 'the project lead', date);
    if (r.error) { console.error(r.error); process.exit(1); }
    console.log(`You are approving ${r.what}\n`);
    if (!process.stdin.isTTY && !process.argv.includes('--yes')) { console.error('A person approves this, in a terminal.'); process.exit(1); }
    if (!process.argv.includes('--yes')) { const rl = createInterface({ input: process.stdin, output: process.stdout }); const a = await rl.question(`Approve as ${who || 'the project lead'}? Type yes: `); rl.close(); if (!/^y(es)?$/i.test(a.trim())) { console.log('Nothing changed.'); process.exit(0); } }
    writeFileSync(file, r.text); console.log(`\nSaved in ${KICKOFF}. Commit it, then give your coding agent this:\n\n${promptFor(parse(r.text))}`);
  } else {
    console.log(`${k.title ?? 'Kick-off'}: ${isApproved(k) ? 'plan approved' : 'plan is a draft, no code yet'}`); for (const p of k.phases) console.log(`  Phase ${p.n}  ${p.status.padEnd(9)} ${p.goal}`);
    const bad = isApproved(k) ? stateProblems(k).map(([m]) => m) : gaps(text); if (bad.length) console.log(`\nTo fix:\n${bad.map((b) => `  - ${b}`).join('\n')}`);
    const q = waiting(k, isApproved(k) ? (next(k)?.n ?? 0) : 1); if (q.length) console.log(`\nNeeds your answer now: ${q.map((x) => x.id).join(', ')}`);
    const done = k.phases.some((p) => p.status === 'done'); if (!isApproved(k) || done) console.log(`\nWhen you agree: node .neev/kickoff.mjs approve`);
    console.log(`\nPrompt for your coding agent:\n\n${promptFor(k)}`);
  }
}
