#!/usr/bin/env node
// Runs a project command by name, so hooks, CI, scripts and agents never hard-code a language or tool.
//   node .neev/run.mjs test        Commands live in .neev/config.json.
import { spawnSync, execFileSync } from 'node:child_process';
import { ROOT, loadConfig } from './check.mjs';

const [name, ...rest] = process.argv.slice(2); const { commands } = loadConfig();
if (!name || !(name in commands)) { console.log('Commands:'); for (const [k, v] of Object.entries(commands)) console.log(`  ${k.padEnd(12)} ${v || '(not set)'}`); process.exit(name ? 1 : 0); }
if (name === 'setup') { try { execFileSync('git', ['config', 'core.hooksPath', '.githooks'], { cwd: ROOT, stdio: 'ignore' }); console.log('Git hooks are on.'); } catch { console.log('Not a git repo yet, so git hooks are off. Run this again after `git init`.'); } }
let cmd = commands[name]; if (!cmd && name === 'testFull') cmd = commands.test;
if (!cmd) {
  const code = (() => { try { return execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' }).split('\n').some((p) => /\.(m?[jt]sx?|py|rb|php|go|rs|java|kt|swift|dart|cs|scala|ex)$/.test(p) && !/^\.(neev|opencode|pi)\//.test(p)); } catch { return false; } })();
  if (/^test/.test(name) && code) { console.error('This repo has code but no test command. Set commands.test in .neev/config.json.'); process.exit(1); }
  console.log(`"${name}" is not set yet in .neev/config.json. Skipped.`); process.exit(0);
}
console.log(`> ${cmd}`);
const r = spawnSync([cmd, ...rest].join(' '), { cwd: ROOT, stdio: 'inherit', shell: true }); process.exit(r.status ?? 1);
