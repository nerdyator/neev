#!/usr/bin/env node
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { COMMANDS, LATER, QUESTIONS, hasContainers, optionOf, readAnswers, resolve as resolveAnswers, visible } from '../lib/questions.mjs';
import { RULES, rulesFor } from '../lib/rules.mjs';
import { VERSION, configFor, render, withKickoff } from '../lib/render.mjs';
import { apply } from '../lib/apply.mjs';
import { apps, containerCommands } from '../lib/containers.mjs';
import { adrs, baselineTables } from '../lib/docs.mjs';
import { planner } from '../lib/planner.mjs';
import { clean, forProject, gaps, parse as parseKickoff, promptFor } from '../runtime/kickoff.mjs';
import * as ui from '../lib/prompt.mjs';

const HELP = `Neev ${VERSION}: start any project on a solid engineering baseline.

  neev planner                 Print the planning prompt for ChatGPT, Claude, Gemini, DeepSeek or any other chat
  neev init [folder]           Ask, then set up a new or existing project
       --kickoff <file.md>     Set it up from the kick-off that chat wrote (- reads standard input)
       --answers <file.json>   Take answers from a file instead of asking
       --yes                   Accept every default
       --dry-run               Show what would be written
  neev decide                  Answer the questions left for later
  neev sync [--force]          Rebuild generated files from .neev/answers.json
  neev check [flags]           Run the project's checks (--staged --working --base <ref> --all --release)
  neev questions               List every question and its allowed answers, as JSON
  neev rules                   Print the full baseline as Markdown
`;
const argv = process.argv.slice(2); const KNOWN = ['planner', 'init', 'decide', 'sync', 'check', 'questions', 'rules', 'help'];
const cmd = KNOWN.includes(argv[0]) ? argv.shift() : argv.includes('--help') || argv.includes('-h') ? 'help' : argv.includes('--version') ? 'version' : 'init';
const flag = (n) => { const i = argv.indexOf(n); return i >= 0 ? (argv.splice(i, 1), true) : false; };
const value = (n) => { const i = argv.indexOf(n); if (i < 0) return undefined; const [, v] = argv.splice(i, 2); if (!v) throw new Error(`${n} needs a value.`); return v; };
const git = (cwd, ...a) => { try { return execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return null; } };
// Windows has no executable bit, so git would record the hooks without one, and git on macOS and Linux skips such hooks. Set it in the index instead.
const executable = (root, hooks, ...how) => { if (process.platform === 'win32') for (const h of hooks) git(root, 'update-index', ...how, '--chmod=+x', '--', h); };
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const load = (root) => { const p = join(root, '.neev/answers.json'); if (!existsSync(p)) throw new Error('No Neev project here. Run `neev init` first.'); const had = JSON.parse(readFileSync(p, 'utf8'));
  // A question added in a newer Neev is an open decision for an older project, never a silent default.
  const a = resolveAnswers(had); const fresh = QUESTIONS.filter((q) => q.adr && had[q.id] === undefined && a[q.id] !== undefined).map((q) => q.id); return fresh.length ? resolveAnswers({ ...had, ...Object.fromEntries(fresh.map((id) => [id, LATER])) }) : a; };

/** Best guess at the stack and commands, so an existing repo needs fewer answers. */
function detect(root) {
  const at = (f) => existsSync(join(root, f)); const c = {}; let stack = '';
  if (at('package.json')) {
    let p = {}; try { p = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')); } catch { /* unreadable */ }
    const pm = at('pnpm-lock.yaml') ? 'pnpm' : at('yarn.lock') ? 'yarn' : at('bun.lock') || at('bun.lockb') ? 'bun' : 'npm'; const s = p.scripts ?? {}; const run = (n) => (s[n] && !/no test specified/.test(s[n]) ? `${pm} run ${n}` : '');
    Object.assign(c, { setup: `${pm} install`, dev: run('dev') || run('start'), lint: run('lint'), test: run('test'), testFull: run('test:all') || run('test:ci'), build: run('build') });
    const deps = Object.keys({ ...p.dependencies, ...p.devDependencies }); stack = ['next', 'react-native', 'expo', 'react', 'vue', 'svelte', '@nestjs/core', 'express', 'fastify', 'hono'].filter((d) => deps.includes(d)).join(', ');
  } else if (at('pubspec.yaml')) { Object.assign(c, { setup: 'flutter pub get', dev: 'flutter run', lint: 'flutter analyze', test: 'flutter test' }); stack = 'Flutter'; }
  else if (at('go.mod')) { Object.assign(c, { setup: 'go mod download', lint: 'go vet ./...', test: 'go test -short ./...', testFull: 'go test ./...', build: 'go build ./...' }); stack = 'Go'; }
  else if (at('Cargo.toml')) { Object.assign(c, { setup: 'cargo fetch', dev: 'cargo run', lint: 'cargo clippy', test: 'cargo test', build: 'cargo build --release' }); stack = 'Rust'; }
  else if (at('pyproject.toml')) { const uv = at('uv.lock'); Object.assign(c, { setup: uv ? 'uv sync' : 'pip install -e .', test: uv ? 'uv run pytest' : 'pytest' }); stack = 'Python'; }
  return { commands: Object.fromEntries(Object.entries(c).filter(([, v]) => v)), stack };
}

async function interview(raw, found) {
  const a = {}; let group = ''; const count = QUESTIONS.length; let n = 0;
  console.log(ui.dim('\nEnter accepts the suggestion. Ctrl+C stops without writing anything.'));
  for (const q of QUESTIONS) {
    n++; if (!visible(q, a)) continue;
    if (raw[q.id] !== undefined) { a[q.id] = raw[q.id]; continue; }
    if (q.group !== group) { group = q.group; console.log(`\n${ui.bold(ui.cyan(group))} ${ui.dim(`${n} of ${count}`)}`); }
    const def = q.id === 'stack' ? found.stack : q.def;
    a[q.id] = q.type === 'text' ? await ui.text(q.ask, def) : await ui.choose(q.ask, q.options, { multi: q.type === 'multi', def, later: Boolean(q.adr) });
    if (q.id === 'kinds' && !a.kinds.length) a.kinds = [...q.def];
  }
  const commands = { ...containerCommands(resolveAnswers(a)), ...found.commands };
  if (!raw.__commands) {
    console.log(`\n${ui.bold(ui.cyan('Commands'))} ${ui.dim('leave empty if you do not know yet')}`);
    for (const [k, label, quiet] of COMMANDS) if (!quiet) commands[k] = await ui.text(label, commands[k] ?? '');
  }
  return { answers: resolveAnswers(a), commands };
}

function summary(res, dry) {
  const n = (k) => res[k].length; const w = dry ? 'Would create' : 'Created';
  console.log(`\n${ui.green('✓')} ${w} ${n('created')} files${n('updated') ? `, ${dry ? 'would update' : 'updated'} ${n('updated')}` : ''}.`);
  if (n('kept')) console.log(`${ui.yellow('!')} Left ${n('kept')} existing file${n('kept') > 1 ? 's' : ''} as you had ${n('kept') > 1 ? 'them' : 'it'}:\n${res.kept.map((p) => `    ${p}`).join('\n')}`);
  if (res.stale?.length) console.log(`${ui.yellow('!')} No longer used, delete if you agree:\n${res.stale.map((p) => `    ${p}`).join('\n')}`);
}

async function init() {
  const yes = flag('--yes'), dry = flag('--dry-run'), file = value('--answers'), plan = value('--kickoff');
  const bad = argv.find((x) => x.startsWith('-')); if (plan && (file || yes)) throw new Error('Use --kickoff on its own: the answers are inside it.'); if (bad) throw new Error(`Unknown option ${bad}. Run \`neev help\`.`);
  if (argv.length > 1) throw new Error(`I expected one folder, but got "${argv.join('" and "')}". If you used npm create, put -- before the options: npm create neev@latest ${argv[0]} -- --kickoff kickoff.md`);
  const root = resolve(argv[0] ?? '.'); const found = detect(root);
  if (existsSync(join(root, '.neev/answers.json'))) throw new Error('This project already uses Neev. Use `neev decide` for open questions or `neev sync` to rebuild.');
  const kick = plan ? readKickoff(plan) : null;
  const given = kick ? { ...kick.answers, commands: kick.commands } : file ? JSON.parse(readFileSync(resolve(file), 'utf8')) : {}; const { commands: gc, ...raw } = given;
  raw.name ??= argv[0] || file || yes || kick ? basename(root) : undefined; if (raw.name === undefined) delete raw.name;
  let answers, commands;
  if (yes || file || kick) { if (found.stack && !raw.stack) raw.stack = found.stack; answers = resolveAnswers(raw); commands = { ...found.commands, ...gc }; }
  else ({ answers, commands } = await interview(raw, found));

  const unknown = Object.keys(commands).find((k) => !COMMANDS.some(([c]) => c === k)); if (unknown) throw new Error(`Unknown command "${unknown}". Use ${COMMANDS.map(([c]) => c).join(', ')}.`);
  const who = git(root, 'config', 'user.name') || 'the project lead';
  const files = render(answers, { commands, who, date: today() }); if (kick) withKickoff(files, kick.k, kick.text);
  if (!dry) mkdirSync(root, { recursive: true });
  const res = apply(root, files, { dry }); summary(res, dry);
  if (dry) { console.log(res.created.map((p) => `    ${p}`).join('\n')); return; }

  if (git(root, 'rev-parse', '--show-toplevel') === null) { git(root, 'init', '-b', 'main'); console.log(`${ui.green('✓')} Started a git repo.`); }
  const top = git(root, 'rev-parse', '--show-toplevel'); const hooks = git(root, 'config', 'core.hooksPath');
  if (top && resolve(top) !== root && git(root, 'rev-parse', '--show-prefix')) console.log(`${ui.yellow('!')} This folder is inside a larger repo, so the git hooks are not on. Run Neev at the repo root instead.`);
  else if (hooks && hooks !== '.githooks') console.log(`${ui.yellow('!')} Git hooks already come from "${hooks}". Add \`node .neev/check.mjs --staged\` to your pre-commit hook there.`);
  else { git(root, 'config', 'core.hooksPath', '.githooks'); console.log(`${ui.green('✓')} Git hooks are on.`); }
  executable(root, [...res.created, ...res.updated].filter((p) => p.startsWith('.githooks/')), '--add');

  if (git(root, 'rev-parse', '--verify', '-q', 'HEAD') !== null) { // existing code: say up front what CI on main will find
    const r = spawnSync(process.execPath, [join(root, '.neev/check.mjs'), '--all', '--json'], { encoding: 'utf8', maxBuffer: 256e6 }); let old = []; try { old = JSON.parse(r.stdout).blocks; } catch { /* reported by the check itself */ }
    if (old.length) console.log(`${ui.yellow('!')} The existing code already breaks ${old.length} blocking rule${old.length > 1 ? 's' : ''} (${[...new Set(old.map((f) => f.check))].join(', ')}). Run \`node .neev/check.mjs --all\`, then fix them or add waivers with an expiry date.`);
  }
  const open = QUESTIONS.filter((q) => answers[q.id] === LATER);
  console.log(`${ui.green('✓')} ${rulesFor(answers).length} of ${RULES.length} rules apply. See docs/baseline.md.`);
  if (open.length) console.log(`${ui.yellow('!')} Open decisions: ${open.map((q) => q.adr).join(', ')}. Run \`neev decide\`.`);
  console.log(`\n${ui.bold('Next')}\n  1. Set any missing commands in .neev/config.json${commands.test ? '' : ' (test is empty)'}\n  2. Commit: git add -A && git commit -m "chore: start on the Neev baseline"${hasContainers(answers) && apps(answers).length ? '\n     Try it now: cp .env.example .env && docker compose up --build. Placeholders answer until your apps exist' : ''}\n${answers.harnesses.length ? '  3. Approve the guard once in each agent. docs/onboarding.md says how\n' : ''}  4. ${answers.gitHost === 'other' ? 'Run node .neev/check.mjs --base <main> in your CI and make it required' : 'Make the "baseline" CI job required on the main branch. Without that, every check can be skipped'}\n`);
  if (kick) console.log(`${ui.bold('Then give your coding agent this')}\n\n${promptFor(parseKickoff(kick.text))}\n\n${ui.dim('node .neev/kickoff.mjs shows where the plan stands and prints the next prompt.')}\n`);
}

/** The file a chat assistant wrote. Everything that is wrong comes back at once, ready to paste into that chat. */
function readKickoff(path) {
  const text = clean(readFileSync(path === '-' ? 0 : resolve(path), 'utf8')); const k = parseKickoff(text); const read = readAnswers(k.answers ?? '');
  if (!k.title && !k.phases.length && !k.reqs.size) throw new Error('This is not a kick-off file. It should start with "# Kick-off: <project name>". Run `neev planner` for the prompt that makes one.');
  const bad = [...gaps(text), ...(k.answers ? read.problems : ['The section "## Neev answers" with its JSON block is missing.'])];
  for (const p of k.phases) if (p.status !== 'waiting') bad.push(`Phase ${p.n} must have the status Waiting. A person changes it later.`);
  if (!bad.length) try { resolveAnswers(read.answers); } catch (e) { bad.push(e.message); }
  if (bad.length) throw new Error(`This kick-off is not ready. Paste this into the chat that wrote it:\n\nPlease correct kickoff.md and give me the whole file again:\n${bad.map((b) => `- ${b}`).join('\n')}`);
  return { k, text: forProject(text), answers: read.answers, commands: Object.fromEntries(Object.entries(read.commands).filter(([, v]) => typeof v === 'string' && v.trim())) };
}

async function decide() {
  const root = resolve(git('.', 'rev-parse', '--show-toplevel') ?? '.'); const a = load(root);
  const open = QUESTIONS.filter((q) => a[q.id] === LATER && visible(q, a)); const set = value('--set');
  if (!open.length) return console.log('Nothing is open.');
  const who = git(root, 'config', 'user.name') || 'the project lead'; const before = { ...a };
  if (set) for (const pair of set.split(',')) { const [k, v] = pair.split('='); if (!open.some((q) => q.id === k)) throw new Error(`"${k}" is not an open question. Open: ${open.map((q) => q.id).join(', ')}.`); a[k] = v; }
  else for (const q of open) a[q.id] = await ui.choose(q.ask, q.options, { def: q.def, later: true });
  const next = resolveAnswers(a); const old = adrs(before, who, today()); const dir = join(root, 'docs/decisions'); let done = 0;
  for (const q of open.filter((x) => next[x.id] !== LATER)) {
    const slugged = Object.entries(old).find(([, d]) => d.question === q.id)[0].replace(/^.*\/\d{4}-/, ''); const file = readdirSync(dir).find((f) => f.endsWith(slugged));
    const text = Object.values(adrs(next, who, today())).find((d) => d.question === q.id).text; done++;
    const target = file ?? `${String(Math.max(0, ...readdirSync(dir).map((f) => Number(/^\d{4}(?=-)/.exec(f)?.[0] ?? 0))) + 1).padStart(4, '0')}-${slugged}`;
    writeFileSync(join(dir, target), text.replace(/^# \d{4}/, `# ${target.slice(0, 4)}`)); console.log(`${ui.green('✓')} ${q.adr}: ${optionOf(q.id, next[q.id]).label}`);
  }
  if (done) sync(root, next, before);
}

function sync(root, a, before = a, force = false) {
  const p = join(root, '.neev/config.json'); const cfg = JSON.parse(readFileSync(p, 'utf8')); const was = configFor(before), now = configFor(a);
  // Follow the answers, but keep every setting a person changed by hand.
  for (const k of ['softDelete', 'auditColumns', 'tenantColumn', 'releaseDocs', 'modules', 'brief', 'brand', 'coverage']) if (cfg[k] === undefined || JSON.stringify(cfg[k]) === JSON.stringify(was[k])) cfg[k] = now[k];
  for (const [k, v] of Object.entries(now.checks)) if (cfg.checks[k] === undefined || cfg.checks[k] === was.checks[k]) cfg.checks[k] = v;
  for (const [k, v] of Object.entries(now.commands)) if (!cfg.commands[k] || cfg.commands[k] === was.commands[k]) cfg.commands[k] = v || cfg.commands[k] || '';
  if (JSON.stringify(cfg.paths?.contract) === JSON.stringify(was.paths.contract)) cfg.paths.contract = now.paths.contract;
  // Before 0.3.0 this pattern also matched every file under services/api.
  if (cfg.paths?.api?.includes('**/api/**')) cfg.paths.api = [...new Set(cfg.paths.api.flatMap((x) => (x === '**/api/**' ? now.paths.api.filter((y) => /\/api\/\*\*$/.test(y)) : [x])))];
  cfg.neev = VERSION; writeFileSync(p, JSON.stringify(cfg, null, 2) + '\n');
  const files = render(a, { config: cfg, who: git(root, 'config', 'user.name') || 'the project lead', date: today() });
  // Records and starter documents belong to the team after init. Sync adds a record only for a question this project never had, under the next free number.
  const dir = join(root, 'docs/decisions'); const records = existsSync(dir) ? readdirSync(dir).filter((f) => /^\d{4}-/.test(f)) : []; let n = Math.max(0, ...records.map((f) => Number(f.slice(0, 4))));
  for (const [path, file] of Object.entries(files)) {
    if (file.how !== 'once') continue; const record = /^docs\/decisions\/\d{4}(-.+)$/.exec(path);
    if (record || path.endsWith('.gitkeep') || path === '.neev/config.json') delete files[path];
    if (record && !records.some((f) => f.endsWith(record[1]))) { const id = String(++n).padStart(4, '0'); files[`docs/decisions/${id}${record[1]}`] = { ...file, text: file.text.replace(/^# \d{4}/, `# ${id}`) }; }
  }
  const res = apply(root, files, { force }); executable(root, Object.keys(files).filter((p) => p.startsWith('.githooks/'))); res.kept = res.kept.filter((x) => files[x].how === 'write'); summary(res, false);
}

try {
  if (cmd === 'help') console.log(HELP);
  else if (cmd === 'version') console.log(VERSION);
  else if (cmd === 'planner') console.log(planner());
  else if (cmd === 'rules') console.log(`# Neev baseline\n\n${baselineTables(RULES)}`);
  else if (cmd === 'questions') console.log(JSON.stringify(QUESTIONS.map(({ when, ...q }) => ({ id: q.id, ask: q.ask, type: q.type, default: q.def, conditional: Boolean(when), canDecideLater: Boolean(q.adr), options: q.options })), null, 2));
  else if (cmd === 'check') { const root = git('.', 'rev-parse', '--show-toplevel') ?? '.'; if (!existsSync(join(root, '.neev/check.mjs'))) throw new Error('No Neev project here. Run `neev init` first.'); process.exitCode = spawnSync(process.execPath, [join(root, '.neev/check.mjs'), ...argv], { stdio: 'inherit' }).status ?? 1; }
  else if (cmd === 'sync') { const root = resolve(git('.', 'rev-parse', '--show-toplevel') ?? '.'); sync(root, load(root), undefined, flag('--force')); }
  else if (cmd === 'decide') await decide();
  else await init();
} catch (e) { console.error(`${ui.red('✗')} ${e.message}`); process.exitCode = 1; } finally { ui.closePrompts(); }
