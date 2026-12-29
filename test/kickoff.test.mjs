// The path from a planning chat to an accepted phase.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { planner, openRules } from '../lib/planner.mjs';
import { QUESTIONS, readAnswers, resolve } from '../lib/questions.mjs';
import { RULES } from '../lib/rules.mjs';
import { approve, clean, forProject, gaps, ids, parse, promptFor } from '../runtime/kickoff.mjs';

const HERE = dirname(fileURLToPath(import.meta.url)), BIN = join(HERE, '../bin/neev.mjs'); const SAMPLE = readFileSync(join(HERE, 'kickoff.sample.md'), 'utf8');
const env = { ...process.env, NO_COLOR: '1', GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.com' };
const run = (cwd, cmd, args, input) => { const r = spawnSync(cmd, args, { cwd, env, encoding: 'utf8', input }); return { code: r.status, out: r.stdout + r.stderr, stdout: r.stdout }; };
const put = (root, p, t) => { mkdirSync(dirname(join(root, p)), { recursive: true }); writeFileSync(join(root, p), t); }; const get = (root, p) => readFileSync(join(root, p), 'utf8');
const start = (text = SAMPLE, ...more) => { const dir = realpathSync(mkdtempSync(join(tmpdir(), 'neev-k-'))); const r = run(dir, 'node', [BIN, 'init', 'app', '--kickoff', '-', ...more], text); return { root: join(dir, 'app'), ...r }; };
const guard = (root, tool_input) => { const r = run(root, 'node', ['.neev/guard.mjs'], JSON.stringify({ tool_input, cwd: root })); return r.code === 2 ? r.out : r.code === 0 ? null : assert.fail(r.out); };
const K = 'docs/kickoff.md'; const swap = (root, a, b) => { const t = get(root, K); assert.ok(t.includes(a), a); put(root, K, t.replace(a, b)); };
const answer = (root) => swap(root, 'the day before |  |', 'the day before | Yes |'); const accept = (root) => run(root, 'node', ['.neev/kickoff.mjs', 'approve', '--yes']);
const commit = (root, m = 'chore: x') => { run(root, 'git', ['add', '-A']); return run(root, 'git', ['commit', '-qm', m]); };
const findings = (root) => JSON.parse(run(root, 'node', ['.neev/check.mjs', '--working', '--json']).stdout).findings.filter((f) => f.check === 'kickoff').map((f) => f.message);

test('planner: has every setting and value, and nothing is asked twice', () => {
  const p = planner(); assert.ok(!/undefined|\[object|NaN/.test(p)); assert.ok(p.length < 20000, `${p.length}`);
  for (const q of QUESTIONS.filter((x) => x.options)) { assert.ok(p.includes(`**${q.id}**`), q.id); for (const o of q.options) assert.ok(p.includes(`\`${o.value}\``), `${q.id}=${o.value}`); }
  const settled = /unless this project needs an exception: (.+)\.\n/.exec(p)[1].toLowerCase().split('; '); for (const r of openRules()) assert.ok(!settled.includes(r.title.toLowerCase()), r.title);
  const covered = new Set(QUESTIONS.flatMap((q) => q.rules ?? [])); for (const r of RULES.filter((x) => x.gate === 'day0')) assert.ok(covered.has(r.id) || settled.includes(r.title.toLowerCase()) || openRules().includes(r), `${r.id} is not in the planner`);
});
test('planner: its own template is read back correctly', () => {
  const t = /```markdown\n([\s\S]*?)\n```/.exec(planner())[1]; const k = parse(t);
  assert.deepEqual([k.status, k.phases.length, k.reqs.size, k.modules.length, k.questions.length], ['draft', 1, 2, 1, 1]); assert.ok(JSON.parse(k.answers).kinds);
  assert.ok(!/```/.test(t), 'a nested fence would end the code block early');
});
test('reads requirement ranges and lists', () => { assert.deepEqual(ids('R1, R3-R5, R8 and r9'), ['R1', 'R3', 'R4', 'R5', 'R8', 'R9']); assert.deepEqual(ids('R2–4, R7 to R8'), ['R2', 'R3', 'R4', 'R7', 'R8']); assert.deepEqual(ids(''), []); });

test('a messy chat answer becomes a clean plan', () => {
  const t = clean(SAMPLE), k = parse(t); assert.ok(t.startsWith('# Kick-off: Tiffin Box')); assert.ok(!/Let me know/.test(t)); assert.deepEqual(gaps(t), []);
  assert.equal(k.status, 'draft'); assert.deepEqual(k.phases.map((p) => [p.n, p.status, p.delivers]), [[1, 'waiting', ['R1', 'R2', 'R3']], [2, 'waiting', ['R4', 'R5']]]);
  assert.deepEqual(k.modules.map((m) => m.name), ['menu', 'orders']); assert.equal(k.reqs.get('R3').text, 'A buyer can place an order for a day.'); assert.equal(k.services[0].down, 'Show it on the page | send SMS');
});
test('Windows line endings, a byte-order mark and outer tildes do not matter', () => {
  const t = clean('\uFEFF' + SAMPLE.replace('```markdown', '~~~~markdown').replace(/\n```\n/, '\n~~~~\n').replace(/\n/g, '\r\n')); assert.deepEqual(gaps(t), []); assert.ok(JSON.parse(parse(t).answers.replace(/,(\s*})/g, '$1')).name);
});
test('labels, capitals, booleans and trailing commas are understood', () => {
  const r = readAnswers('{ // note\n "kinds": "Web app or site", "stage":"PROTOTYPE", "whiteLabel": false, "auth": "Later", \u201Cname\u201D: "x", }'.replace('// note\n', '\n')); assert.deepEqual(r.problems, []);
  assert.deepEqual(r.answers, { kinds: ['web'], stage: 'prototype', whiteLabel: 'no', auth: 'later', name: 'x' }); resolve(r.answers);
});
test('every mistake is listed at once', () => {
  const p = readAnswers('{"tenancy":"multi","colour":1,"kinds":["web","tv"],"stage":["prototype","production"],"commands":{"run":"x"},"stack":"y"}').problems.join('\n');
  for (const x of ['tenancy: "multi"', '"colour"', 'kinds: "tv"', 'stage: give one', '"run"']) assert.ok(p.includes(x), `${x} in ${p}`); assert.match(readAnswers('{oops').problems[0], /not valid JSON/); assert.match(readAnswers('[]').problems[0], /one JSON object/);
});
for (const [name, from, to, want] of [
  ['a requirement in no phase', 'R4 and R5', 'R4', /not in any phase: R5/], ['a requirement in two phases', 'R4 and R5', 'R3, R4, R5', /more than one phase: R3/], ['an unknown requirement', 'R4 and R5', 'R4, R5, R9', /does not have: R9/],
  ['a phase nobody can check', 'The cook marks it ready and I get the message', 'TBD', /Phase 2 has no "Done when"/], ['a number used twice', '**R5**', '**R4**', /used twice: R4/], ['a gap in the phases', '| 2 | Run', '| 3 | Run', /numbered 1, 2, 3/],
  ['a question without advice', 'Yes, for buyers', '', /Q2 has no recommended/], ['a missing section', '## 4. Not in scope', '## 4. Later', /"## Not in scope" is missing/], ['a missing settings block', '## Neev answers', '## Settings', /Neev answers/],
]) test(`init refuses ${name}, and says what to paste back`, () => { assert.ok(SAMPLE.includes(from)); const r = start(SAMPLE.replace(from, to)); assert.equal(r.code, 1); assert.match(r.out, /Paste this into the chat/); assert.match(r.out, want); });
test('init refuses something that is not a kick-off, or mixed options', () => { assert.match(start('Sure, what do you want to build?').out, /not a kick-off file/); assert.match(start(SAMPLE, '--yes').out, /on its own/); assert.equal(start(SAMPLE, '--dry-run').code, 0); });

const app = start(); assert.equal(app.code, 0, app.out);
const fresh = () => { run(app.root, 'git', ['reset', '-q', '--hard', 'start']); run(app.root, 'git', ['clean', '-fdq']); return app.root; };
test('init: the plan and its parts land in the project', () => {
  const { root, out } = app; const c = commit(root, 'chore: start'); assert.equal(c.code, 0, c.out); run(root, 'git', ['tag', 'start']);
  const a = JSON.parse(get(root, '.neev/answers.json')); assert.deepEqual([a.name, a.architecture, a.whiteLabel, a.auth, a.kinds], ['tiffin-box', 'modular', 'no', 'later', ['web', 'api']]); assert.equal(JSON.parse(get(root, '.neev/config.json')).commands.dev, 'npm run dev');
  assert.match(get(root, 'docs/architecture/modules.md'), /\| menu \|[\s\S]*\| orders \|/); assert.match(get(root, 'docs/external-services.md'), /graph\.facebook\.com/); assert.match(get(root, 'docs/README.md'), /kickoff\.md/);
  const k = get(root, K); assert.ok(!/Neev answers/.test(k), 'the settings are kept once, in .neev/answers.json'); assert.match(k, /## Scope changes/); assert.equal(forProject(k), k); assert.match(out, /Do Phase 0 only/); assert.match(get(root, 'AGENTS.md'), /neev-run-kickoff/);
});
test('draft: agents may write documents, but no code', () => {
  const r = fresh(); for (const p of ['services/api/src/a.ts', 'apps/web/page.tsx', 'tests/a.test.ts']) assert.match(guard(r, { file_path: p, content: 'export const a = 1;' }), /still a draft/, p);
  for (const p of ['docs/architecture/hld.md', 'docs/design/a.html', 'docs/design/a.tsx', 'docs/api/openapi.yaml', 'README.md']) assert.equal(guard(r, { file_path: p, content: 'x' }), null, p);
  assert.equal(guard(r, { file_path: K, old_string: 'the day before |  |', new_string: 'the day before | Yes |' }), null);
  put(r, 'services/api/src/a.ts', 'export const a = 1;\n'); assert.match(findings(r).join(), /still a draft/); assert.equal(commit(r, 'feat: early').code, 1, 'the commit hook stops it too');
});
test('no agent can approve, in any way of writing it', () => {
  const r = fresh(); const yes = /Only a person approves/; const t = get(r, K);
  for (const call of [{ file_path: K, content: t.replace('Draft', 'Approved') }, { file_path: K, old_string: '**Status:** Draft', new_string: '**Status:** Approved' }, { file_path: join(r, K), old_string: 'Draft', new_string: 'Approved' }, { filePath: K, oldString: 'Draft', newString: 'Approved 2026' }, { path: K, edits: [{ oldText: '**Date:**', newText: '**Date:** ' }, { oldText: 'Draft', newText: 'approved' }] }, { path: K, oldText: 'I place', newText: 'x' }].slice(0, -1).concat([
    { file_path: K, old_string: 'an order | Waiting |', new_string: 'an order | Accepted |' }, { Path: K, Target: 'Draft', Replacement: 'Approved' }, { Path: K, Content: t.replace('Waiting', 'Accepted'), Overwrite: true }, { command: `*** Begin Patch\n*** Update File: ${K}\n-- **Status:** Draft\n+- **Status:** Approved\n*** End Patch` },
    { command: 'node .neev/kickoff.mjs approve --yes' }, { command: `cd ${r} && node ./.neev/kickoff.mjs approve` }, { CommandLine: 'bash -c "node .neev/kickoff.mjs approve --yes"' }, { command: `sed -i 's/Draft/Approved/' ${K}` }])) assert.match(guard(r, call) ?? 'ALLOWED', yes, JSON.stringify(call).slice(0, 200));
  for (const command of ['node .neev/kickoff.mjs', 'node .neev/kickoff.mjs prompt', `cat ${K}`, `grep -n Approved ${K}`]) assert.equal(guard(r, { command }), null, command);
});
test('approve: a person answers, approves, and phases open one at a time', () => {
  const r = fresh(); const no = accept(r); assert.equal(no.code, 1); assert.match(no.out, /Q1 Can a buyer cancel/); assert.ok(!/Q2/.test(no.out), 'Q2 can wait for phase 2');
  answer(r); assert.equal(run(r, 'node', ['.neev/kickoff.mjs', 'approve']).code, 1, 'not without a terminal'); const ok = accept(r); assert.equal(ok.code, 0, ok.out); assert.match(ok.out, /Build Phase 1 only: One cook, one order\nDelivers: R1, R2, R3\nDone when: I open a link/); assert.equal(commit(r, 'docs: approve the plan').code, 0);
  const code = { file_path: 'services/api/src/a.ts', content: 'export const a = 1;' }; assert.match(guard(r, code), /No phase .* is open/); assert.match(accept(r).out, /Phase 1 is waiting/);
  const open = (n, from, to) => { const l = get(r, K).split('\n').find((x) => new RegExp(`^\\| (\\*\\*Phase )?${n}\\b`).test(x)); return { file_path: K, old_string: l, new_string: l.replace(new RegExp(`${from}[^|]*\\|$`), `${to} |`) }; }; const doIt = (e) => swap(r, e.old_string, e.new_string);
  assert.match(guard(r, open(2, 'Waiting', 'Building')), /phase 1 is not accepted/); const one = open(1, 'Waiting', 'Building'); assert.equal(guard(r, one), null); doIt(one); assert.equal(guard(r, code), null); assert.match(guard(r, open(2, 'Waiting', 'Building')), /open at the same time/);
  const done = open(1, 'Building', 'Done'); assert.equal(guard(r, done), null); doIt(done); assert.equal(guard(r, code), null, 'fixes during the review are fine'); assert.match(promptFor(parse(get(r, K))), /waiting for my review/);
  assert.equal(accept(r).code, 0); assert.match(get(r, K), /\| Accepted \d{4}-\d\d-\d\d, /); assert.match(guard(r, code), /No phase/); assert.match(guard(r, open(2, 'Waiting', 'Building')), /unanswered questions: Q2/);
  swap(r, 'Yes, for buyers |  |', 'Yes, for buyers | Yes |'); doIt(open(2, 'Waiting', 'Building')); assert.equal(guard(r, code), null); assert.deepEqual(findings(r), []); doIt(open(2, 'Building', 'Done')); assert.equal(accept(r).code, 0);
  assert.equal(guard(r, code), null, 'after the last phase the plan no longer blocks'); assert.match(accept(r).out, /Every phase is accepted/); assert.match(run(r, 'node', ['.neev/kickoff.mjs', 'prompt']).out, /neev-start-new-feature/);
});
test('scope changes after approval must be written down', () => {
  const r = fresh(); answer(r); accept(r); commit(r); swap(r, '- **R5** A buyer gets a WhatsApp', '- **R5** A buyer gets an SMS or a WhatsApp'); assert.match(findings(r).join(), /not recorded/);
  put(r, K, `${get(r, K).trimEnd()}\n| 2026-12-26 | R5 adds SMS | Some buyers have no WhatsApp | One more day | T |\n`); assert.deepEqual(findings(r), []);
});
test('saving the plan with Windows line endings is not a scope change', () => {
  const r = fresh(); answer(r); accept(r); commit(r); const t = get(r, K); put(r, K, `${t.replace(/\n/g, '\r\n')}\r\n`); assert.deepEqual(findings(r), []);
  put(r, K, t.replace('- **R5** A buyer gets a WhatsApp', '- **R5** A buyer gets an SMS').replace(/\n/g, '\r\n')); assert.match(findings(r).join(), /not recorded/);
});
test('projects without a kick-off are not affected', () => {
  const dir = mkdtempSync(join(tmpdir(), 'neev-k-')); assert.equal(run(dir, 'node', [BIN, 'init', 'app', '--yes']).code, 0); const r = join(dir, 'app'); assert.equal(guard(r, { file_path: 'services/api/src/a.ts', content: 'export const a = 1;' }), null);
  const s = run(r, 'node', ['.neev/kickoff.mjs']); assert.equal(s.code, 0); assert.match(s.out, /no docs\/kickoff\.md/);
  put(r, K, clean(SAMPLE).replace('R4 and R5', 'R4')); assert.match(run(r, 'node', ['.neev/kickoff.mjs']).out, /To fix:\n {2}- .*R5/, 'a file copied in by hand is checked too');
});

test('an agent cannot get past the gate by removing the plan', () => {
  const r = fresh(); const t = get(r, K); const rows = t.split('\n').filter((l) => /^\| (\*\*Phase 1|2 \|)/.test(l)).join('\n'); assert.ok(rows);
  for (const call of [{ command: `rm ${K}` }, { command: `cd docs && mv kickoff.md old.md` }, { command: `git rm -q ${K}` }, { command: `cp /tmp/x.md ${K}` }, { file_path: K, content: 'done' }, { file_path: K, old_string: rows, new_string: '' }]) assert.match(guard(r, call) ?? 'ALLOWED', /This removes the plan/, JSON.stringify(call));
  for (const command of [`cp ${K} /tmp/copy.md`, `git restore ${K}`, `git add ${K}`, `grep -n Approved ${K} 2>/dev/null`, `git diff ${K} 2>&1 | grep Accepted`]) assert.equal(guard(r, { command }), null, command);
  run(r, 'git', ['rm', '-q', K]); assert.match(findings(r).join(), /The plan was deleted/); assert.equal(run(r, 'git', ['commit', '-qm', 'chore: x']).code, 1);
  fresh(); answer(r); accept(r); assert.match(guard(r, { file_path: K, old_string: 'Approved', new_string: 'Draft' }), /Only a person approves/, 'nor take an approval back');
});
test('a table row without its closing pipe still works', () => {
  const t = clean(SAMPLE.replace('the message | Done |', 'the message | Done')); assert.equal(parse(t).phases[1].status, 'waiting');
  let x = approve(t.replace('the day before |  |', 'the day before | Yes |'), 'T', '2026-01-01').text.replace('| Waiting |', '| Done'); assert.match(approve(x, 'T', '2026-01-02').error, /could not be read/, 'never says "saved" without saving');
});
test('an option that npm create kept for itself is reported, not ignored', () => {
  const dir = mkdtempSync(join(tmpdir(), 'neev-k-')); const r = run(dir, 'node', [BIN, 'my-app', 'kickoff.md'], ''); assert.equal(r.code, 1); assert.match(r.out, /npm create neev@latest my-app -- --kickoff/); assert.deepEqual(readdirSync(dir), []);
});
test('a second kick-off is refused in a project that already uses Neev', () => { const r = run(fresh(), 'node', [BIN, 'init', '.', '--kickoff', '-'], SAMPLE); assert.equal(r.code, 1); assert.match(r.out, /already uses Neev/); });
test('neev-planner.md is the current planner', () => assert.equal(readFileSync(join(HERE, '../neev-planner.md'), 'utf8'), `${planner()}\n`, 'run `npm run planner`'));

// Antigravity: stdin and answers as documented at https://antigravity.google/docs/hooks. The hook's own folder is not the project.
const antigravity = (root, call, cwd = tmpdir()) => { const h = JSON.parse(get(root, '.agents/hooks.json')).neev; const e = call.hookEventName ?? 'PreToolUse'; const c = e === 'Stop' ? h.Stop[0] : h.PreToolUse[0].hooks[0]; if (call.toolCall) assert.match(call.toolCall.name, new RegExp(`^(?:${h.PreToolUse[0].matcher})$`)); const r = run(cwd, 'sh', ['-c', c.command], JSON.stringify({ hookEventName: e, workspacePaths: [root], cwd: root, ...call })); assert.equal(r.code, 0, r.out); return JSON.parse(r.stdout); };
test('Antigravity: denies with JSON, from any folder', () => {
  const r = fresh(); const tool = (name, args) => ({ toolCall: { name, args } });
  for (const c of [tool('run_command', { CommandLine: 'git commit --no-verify -m x' }), tool('run_command', { CommandLine: 'node .neev/kickoff.mjs approve --yes' }), tool('write_file', { Path: join(r, 'services/api/a.ts'), Content: 'x' }), tool('write_file', { Path: join(r, '.agents/hooks.json'), Content: '{}' }), tool('edit_file', { Path: join(r, K), Target: 'Draft', Replacement: 'Approved' }), tool('read_file', { Path: join(r, '.env') })]) {
    const a = antigravity(r, c); assert.equal(a.decision, 'deny', JSON.stringify(c)); assert.match(a.reason, /Neev stopped this/); assert.equal(antigravity(r, { ...c, cwd: undefined }).decision, 'deny'); assert.equal(antigravity(r, { ...c, cwd: join(r, 'docs/api'), workspacePaths: [] }).decision, 'deny');
  }
  for (const c of [tool('run_command', { CommandLine: 'git status' }), tool('read_file', { Path: join(r, 'README.md') }), tool('edit_file', { Path: join(r, 'docs/architecture/hld.md'), Target: 'a', Replacement: 'b' })]) assert.deepEqual(antigravity(r, c), {}, 'no opinion, so its own prompts still apply');
  assert.deepEqual(antigravity(tmpProject(r), tool('run_command', { CommandLine: 'git commit --no-verify' })), {});
});
test('Antigravity: a guard that cannot run asks the person', () => { const r = fresh(); put(r, '.neev/config.json', '{broken'); const a = antigravity(r, { toolCall: { name: 'write_file', args: { Path: 'src/a.ts', Content: 'x' } } }); assert.equal(a.decision, 'ask'); assert.match(a.reason, /could not run/); fresh(); });
const tmpProject = (r) => { const d = mkdtempSync(join(tmpdir(), 'other-')); put(d, '.agents/hooks.json', get(r, '.agents/hooks.json')); return d; };
test('Antigravity: sends the agent back once when the checks fail', () => {
  const r = fresh(); assert.deepEqual(antigravity(r, { hookEventName: 'Stop' }), {}); put(r, 'services/api/src/a.ts', 'export const a = 1;\n'); const a = antigravity(r, { hookEventName: 'Stop', continuationActive: false }); assert.equal(a.decision, 'continue'); assert.match(a.reason, /still a draft/); assert.deepEqual(antigravity(r, { hookEventName: 'Stop', continuationActive: true }), {});
});
test('Antigravity: its hook file is merged with the hooks a team already has', () => {
  const dir = mkdtempSync(join(tmpdir(), 'neev-k-')); put(dir, '.agents/hooks.json', '{"mine":{"Stop":[{"type":"command","command":"say done"}]}}'); assert.equal(run(dir, 'node', [BIN, 'init', '.', '--yes']).code, 0); const h = JSON.parse(get(dir, '.agents/hooks.json')); assert.ok(h.mine && h.neev && !h.hooks); assert.equal(run(dir, 'node', [BIN, 'sync']).code, 0); assert.deepEqual(JSON.parse(get(dir, '.agents/hooks.json')), h);
});
