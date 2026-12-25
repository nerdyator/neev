#!/usr/bin/env node
// Neev guard: looks at a coding agent's tool call before it runs and stops the ones that break a rule.
// Claude Code and Codex run this file as a hook (JSON on stdin, exit 2 = blocked).
// Antigravity runs it too, with --antigravity (JSON on stdin, JSON answer on stdout, exit 0).
// OpenCode and Pi import evaluate() from their plugin.
// It is a guardrail, not a security boundary: the git hooks and CI stay the real gate.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, realpathSync, readFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CODE, OWN, ROOT, contentFindings, isAgreed, isBrief, loadConfig, matches } from './check.mjs';
import { KICKOFF, agreed, closed, load as loadKickoff, parse as parseKickoff, stateProblems } from './kickoff.mjs';

const real = (p) => { try { return realpathSync(p); } catch { const up = dirname(p); return up === p ? p : join(real(up), basename(p)); } };
// The rules themselves. Agents may read these files but not change them.
const PROTECTED = /(?:^|\/)(\.neev\/(?!answers)|\.githooks\/|\.claude\/settings(\.local)?\.json$|\.codex\/(hooks\.json|config\.toml)$|\.opencode\/plugins\/neev\.js$|\.pi\/extensions\/neev\.ts$|\.agents\/hooks\.json$)/;
const PROTECTED_IN_SHELL = /\.neev\/|\.githooks|\.claude\/settings|\.codex\/(?:hooks|config)|\.opencode\/plugins\/neev|\.pi\/extensions\/neev|\.agents\/hooks/;
const ENV_PATH = /(^|\/)\.env(\.(?!example\b|sample\b|template\b|dist\b)[\w-]+)*$/;
const ENV_IN_SHELL = /(?:^|[\s'"=<(/])\.env(?!\.(?:example|sample|template|dist)\b)(?:\.[\w-]+)?(?=$|[\s'"|;&)>])/;

const COMMANDS = [
  [/\bcore\.hooksPath\b|\bHUSKY=0\b/i, 'This turns the git hooks off.', 'Leave the hooks on. A person can change them.'],
  [/\b(?:DROP\s+(?:DATABASE|SCHEMA|TABLE)|TRUNCATE)\b/i, 'This destroys data.', 'Write a migration that follows expand, migrate, contract, and let a person run it.', /\b(?:psql|mysql|mariadb|sqlite3|mongosh?|sqlcmd|cockroach|supabase|wrangler|clickhouse(?:-client)?)\b/],
  [/\bDELETE\s+FROM\b(?![\s\S]*\bWHERE\b)/i, 'This deletes every row.', 'Soft-delete the rows you mean, with a WHERE clause.', /\b(?:psql|mysql|mariadb|sqlite3|sqlcmd|cockroach|supabase|wrangler|clickhouse(?:-client)?)\b/],
  [/\bprisma\s+(?:migrate\s+reset|db\s+push\s[^|;&\n]{0,200}--(?:force-reset|accept-data-loss))|\b(?:rails|rake)\s+db:(?:drop|reset)|\bartisan\s+(?:migrate:(?:fresh|reset)|db:wipe)|\bmanage\.py\s+flush\b|\bsupabase\s+db\s+reset\b/, 'This wipes the database.', 'If it is a throwaway local database, ask the person to run it.'],
];

const segments = (c) => c.split(/&&|\|\||[;|\n]/).map((x) => x.trim()).filter(Boolean);
const words = (seg) => (seg.match(/(?:"[^"]*"|'[^']*'|[^\s"'])+/g) ?? []).map((w) => w.replace(/["']/g, ''));
const WIDE = /^(?:\/|~|\$HOME|\$\{HOME\}|\.{1,2}|\*|\.git)(?:\/)?\*?$/;
const name = (x) => x.split('/').pop();
function wordRules(seg, depth = 0) {
  const w = words(seg); while (/^(?:sudo|env|command|time|\w+=.*)$/.test(w[0] ?? '')) w.shift();
  if (depth < 3 && /^(?:ba|z|da)?sh$/.test(name(w[0] ?? ''))) for (const inner of w.slice(1).filter((x) => /\s/.test(x)).flatMap(segments)) { const hit = wordRules(inner, depth + 1); if (hit) return hit; }
  const after = (...tools) => { const i = w.findIndex((x) => tools.includes(name(x))); return i < 0 ? null : w.slice(i + 1); };
  const git = after('git');
  if (git) {
    const has = (...x) => x.some((y) => git.includes(y));
    if (has('commit', 'push', 'merge', 'rebase', 'am') && has('--no-verify')) return ['This skips the checks.', 'Fix what the check reports, then commit normally. If the check is wrong, tell the person.'];
    if (has('commit') && git.slice(git.indexOf('commit') + 1).some((x) => /^-[a-zA-Z]*n[a-zA-Z]*$/.test(x))) return ['This skips the checks (-n means --no-verify).', 'Commit without -n.'];
    if (has('push')) {
      const args = git.slice(git.indexOf('push') + 1);
      if (args.some((x) => x === '--force' || /^-[a-zA-Z]*f[a-zA-Z]*$/.test(x) || x.startsWith('+'))) return ['A force push can erase other people\'s work.', 'Use --force-with-lease on your own branch, or ask the person.'];
      if (args.some((x) => /^(?:[^:]*:)?(?:refs\/heads\/)?(?:main|master|production)$/.test(x))) return ['This pushes straight to a protected branch.', 'Push a branch and open a pull request.'];
    }
  }
  const infra = after('terraform', 'tofu', 'terragrunt', 'pulumi', 'cdk', 'sst');
  if (infra && (infra.some((x) => x === 'destroy' || x === 'remove') || (infra.includes('apply') && infra.some((x) => /^--?auto-approve/.test(x))))) return ['This changes or destroys infrastructure without review.', 'Run a plan and show it to the person.'];
  const kube = after('kubectl'), helm = after('helm');
  if ((kube?.includes('delete') && kube.some((x) => /^(?:ns|namespaces?|pv|pvc|persistentvolumes?|persistentvolumeclaims?|crd)(?:\/|$)/.test(x))) || helm?.some((x) => x === 'uninstall' || x === 'delete')) return ['This removes running infrastructure.', 'Ask the person to do this.'];
  const docker = after('docker', 'docker-compose', 'podman', 'podman-compose');
  if (docker && ((docker.includes('down') && docker.some((x) => x === '-v' || x === '--volumes')) || (docker.includes('volume') && docker.some((x) => x === 'rm' || x === 'prune')) || (docker.includes('prune') && docker.includes('--volumes')))) return ['This deletes Docker volumes, and the database lives in one.', 'Use `docker compose down` without -v. Ask the person if the data really should go.'];
  if (w[0] === 'rm' && w.some((x) => /^-[a-zA-Z]*[rR]|^--recursive$/.test(x)) && w.slice(1).some((x) => WIDE.test(x))) return ['This deletes far more than one task needs.', 'Delete specific files by name.'];
  const shown = seg.replace(/--env-file[=\s]+\S+/g, '').replace(/(?:^|\s)(?:source|\.)\s+\S*\.env\S*/g, '');
  if (ENV_IN_SHELL.test(shown) && !/\.(?:git|docker)ignore\b/.test(seg) && !/^(?:ls|test|\[|echo(?!.*>)|git\s+(?:check-ignore|status|rm\s+(?:-\S+\s+)*--cached)|cp\s+\S*\.env\.(?:example|sample|template))(?=\s|$)/.test(seg)) return ['Environment files hold secrets.', 'Read .env.example for the names. Ask the person if you need a value set.'];
  return null;
}

/** Turn any harness's tool call into { command, writes: [{path, text}], reads: [path] }. */
export function normalise(input) {
  const i = input && typeof input === 'object' ? input : {}; const out = { command: '', writes: [], reads: [] };
  const patch = [i.patchText, i.patch, i.command, i.input].find((v) => typeof v === 'string' && v.includes('*** Begin Patch'));
  if (patch) {
    let cur = null;
    for (const l of patch.split('\n')) {
      const m = /^\*\*\* (?:Add|Update|Delete) File: (.+)$/.exec(l.trim()) ?? /^\*\*\* Move to: (.+)$/.exec(l.trim());
      if (m) out.writes.push((cur = { path: m[1].trim(), text: '' })); else if (cur && l.startsWith('+')) cur.text += l.slice(1) + '\n';
    }
    return out;
  }
  const cmd = i.command ?? i.cmd ?? i.script ?? i.CommandLine; if (cmd) { out.command = Array.isArray(cmd) ? cmd.join(' ') : String(cmd); return out; }
  const path = i.file_path ?? i.filePath ?? i.path ?? i.notebook_path ?? i.Path; if (typeof path !== 'string') return out;
  const pair = (e) => ({ from: e.old_string ?? e.oldString ?? e.oldText ?? e.Target, to: e.new_string ?? e.newString ?? e.newText ?? e.Replacement });
  const edits = [i, ...(Array.isArray(i.edits) ? i.edits : [])].map(pair).filter((e) => typeof e.to === 'string'); const whole = i.content ?? i.Content;
  const texts = [whole, i.new_source, ...edits.map((e) => e.to)].filter((t) => typeof t === 'string');
  if (texts.length || ['edits', 'old_string', 'oldString', 'oldText', 'Target'].some((x) => x in i)) out.writes.push({ path, text: texts.join('\n'), edits, whole: typeof whole === 'string', append: i.Append === true }); else out.reads.push(path);
  return out;
}

/** The file as it will be after this call, or null when that cannot be known (a patch). */
function after(now, w) {
  if (w.whole) return w.append ? now + w.text : w.text; if (!w.edits?.length) return null;
  let t = now; for (const e of w.edits) { if (typeof e.from !== 'string' || !e.from || !t.includes(e.from)) return null; t = t.replace(e.from, () => e.to); } return t;
}
const GONE = ['This removes the plan, and with it the rule that a person approves it.', 'Change only the part you mean. A person decides when a plan is no longer used.'];
function removesPlan(seg) {
  const w = words(seg); while (/^(?:sudo|env|command)$/.test(w[0] ?? '')) w.shift(); const at = w.findLastIndex((x) => /(?:^|\/)kickoff\.md$/.test(x)); if (at < 0) return false; const tool = name(w[0]);
  return ['rm', 'mv', 'unlink', 'truncate'].includes(tool) || (tool === 'git' && (w.includes('rm') || w.includes('mv'))) || (['cp', 'ln', 'install'].includes(tool) && at === w.length - 1);
}
/** Agents work on the plan, but only a person says yes to it. */
function kickoffRule(root, w) {
  let now = ''; try { now = readFileSync(join(root, KICKOFF), 'utf8'); } catch { /* new file */ } const then = after(now, w); const before = parseKickoff(now);
  const yes = ['Only a person approves the plan or accepts a phase.', 'Set a finished phase to Done, show the person what they can see and run, and ask them to run `node .neev/kickoff.mjs approve`.'];
  if (then === null) return /\bStatus:?\*{0,2}:?\s*\**\s*Approved\b|\bAccepted\b/i.test(w.text) ? yes : null;
  const next = parseKickoff(then); const had = agreed(before), has = agreed(next); if (has.some((x) => !had.includes(x)) || had.some((x) => !has.includes(x))) return yes;
  if (before.phases.length && !(next.status && next.phases.length && next.reqs.size)) return GONE;
  const old = stateProblems(before).map(([m]) => m); return stateProblems(next).find(([m]) => !old.includes(m)) ?? null;
}

/** @returns {{block: boolean, reason?: string}} */
export function evaluate(input, { root = ROOT, cwd = root } = {}) {
  const { command, writes, reads } = normalise(input); const no = (why, fix) => ({ block: true, reason: `Neev stopped this. ${why} ${fix}` });
  const local = (p) => { const abs = isAbsolute(p) ? p : resolve(cwd, p); const r = relative(real(root), real(abs)); return (r.startsWith('..') ? relative(root, abs) : r).replaceAll('\\', '/'); };

  if (command) {
    // Text in a commit message or a printed string is not a command.
    const sql = /\b(?:psql|mysql|mariadb|sqlite3)\b/.test(command);
    const bare = command.replace(/<<-?\s*(['"]?)(\w+)\1([^\n]*)\n[\s\S]*?\n\s*\2\b/g, (m, _q, _w, rest) => (sql ? m : ` ${rest}`)).replace(/(\s(?:-[a-zA-Z]*m|--message|--body|--title)[=\s]*)("(?:[^"\\]|\\.)*"|'[^']*')/g, '$1MSG');
    for (const [re, why, fix, only] of COMMANDS) if (re.test(bare) && (!only || only.test(bare))) return no(why, fix);
    if (PROTECTED_IN_SHELL.test(bare) && /(?:>|\btee\b|\bsed\b[^|;&]*\s-i|\bperl\b[^|;&]*\s-[a-z]*i|\b(?:rm|mv|cp|ln|chmod|truncate|install)\s|\bgit\s+(?:rm|mv|checkout|restore)\b)/.test(bare.replace(/2>&1|[12]?>\s*\/dev\/null/g, ''))) return no('This changes the project\'s own rules.', 'Explain to the person what should change and why, and let them do it.');
    const redirects = bare.replace(/2>&1|[12&]?>\s*\/dev\/null/g, ''); if (segments(bare).some(removesPlan)) return no(...GONE);
    if (/\bkickoff\.mjs['"]?\s+approve\b/.test(bare) || (/\bkickoff\.md\b/.test(bare) && /\b(?:Approved|Accepted)\b/i.test(command) && /(?:>|\btee\b|\bsed\b|\bperl\b|\bpython3?\b|\bnode\b)/.test(redirects))) return no('Only a person approves the plan or accepts a phase.', 'Show them what is ready, and ask them to run `node .neev/kickoff.mjs approve`.');
    for (const seg of segments(bare)) { const hit = wordRules(seg); if (hit) return no(...hit); }
    return { block: false };
  }

  for (const p of reads) if (ENV_PATH.test(local(p))) return no('Environment files hold secrets.', 'Read .env.example for the names.');
  if (!writes.length) return { block: false };
  const cfg = loadConfig(root); const shut = (cfg.checks.kickoff ?? 'block') === 'block' ? closed(loadKickoff(root)) : null;
  for (const w of writes) {
    const path = local(w.path);
    if (PROTECTED.test(path)) return no(`${path} is part of the project's own rules.`, 'Explain to the person what should change and why, and let them edit it.');
    if (ENV_PATH.test(path)) return no('Environment files hold secrets.', 'Add the variable name to .env.example and ask the person to set the value.');
    if (/neev:allow\s+[a-z-]+/i.test(w.text) && !/\.mdx?$/.test(path)) return no('Only a person can add a neev:allow exception.', 'Fix the code instead, or tell the person why an exception is needed.');
    if (isBrief(path) && isAgreed(w.text)) { let now = ''; try { now = readFileSync(join(root, path), 'utf8'); } catch { /* new file */ } if (!isAgreed(now)) return no('Only a person freezes a feature brief.', 'Leave the status as Draft, show the brief to the person, and ask them to freeze it.'); }
    if (path === KICKOFF) { const hit = kickoffRule(root, w); if (hit) return no(...hit); }
    if (shut && CODE.test(path) && !path.startsWith('..') && !OWN.test(path) && !path.startsWith('docs/') && !matches(path, cfg.paths.contract)) return no(...shut);
    const added = w.text.split('\n').map((text, n) => ({ line: n + 1, text }));
    const hit = contentFindings({ path, added }, cfg).find((f) => cfg.checks[f.check] === 'block');
    if (hit) return no(`${path}: ${hit.message}`, hit.fix);
  }
  return { block: false };
}

if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) {
  try {
    const call = JSON.parse(readFileSync(0, 'utf8') || '{}'); const event = call.hook_event_name ?? call.hookEventName;
    // Antigravity ignores exit codes and reads a JSON answer. An empty object means "no opinion": its own permission prompts still apply.
    const stop = (text, decision) => { if (process.argv.includes('--antigravity')) return console.log(JSON.stringify({ decision, reason: text })); console.error(text); process.exitCode = 2; };
    if (event === 'Stop') {
      // One pass only: if the agent was already sent back once, let it stop and report.
      let top = ROOT; try { top = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: call.cwd ?? ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { /* not a repo yet */ }
      const file = join(top, '.neev/check.mjs'); // the worktree the agent is in, which may not be this one
      if (!call.stop_hook_active && !call.continuationActive && existsSync(file)) {
        const run = spawnSync(process.execPath, [file, '--working'], { encoding: 'utf8' });
        if (run.status === 1) stop(`Not finished yet. Fix the BLOCK items, or explain to the person why you cannot.\n${run.stdout}`, 'continue');
      }
    } else {
      const res = evaluate(call.tool_input ?? call.toolCall?.args, { cwd: call.cwd ?? ROOT });
      if (res.block) stop(res.reason, 'deny');
    }
  } catch (e) {
    const text = `Neev guard could not run, so this call was not checked: ${e.message}`; console.error(text);
    if (process.argv.includes('--antigravity')) console.log(JSON.stringify({ decision: 'ask', reason: text })); else process.exitCode = 1; // Antigravity ignores a failed hook, so ask the person instead
  }
}
