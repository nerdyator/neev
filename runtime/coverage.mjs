#!/usr/bin/env node
// Reads whatever coverage report the tests wrote (lcov, Cobertura, Clover, JaCoCo or Go) and answers two questions:
// is the total still above the floor, and were the changed lines tested?
//   node .neev/coverage.mjs                 total only, plus uncommitted changes
//   node .neev/coverage.mjs --base <ref>    lines changed since <ref> (CI)
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync, readdirSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT, loadConfig, matches, parseDiff, real } from './check.mjs';

const ext = (p) => p.slice(p.lastIndexOf('.') + 1);

const attr = (tag, name) => new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`).exec(tag)?.[1];

/** @returns {Map<string, Map<number, number>>} file name as the report writes it, then line, then hits */
export function parseReport(text) {
  const out = new Map(); const hit = (f, n, c) => { if (!f || !n) return; const m = out.get(f) ?? out.set(f, new Map()).get(f); m.set(n, Math.max(m.get(n) ?? 0, c)); };
  if (/^mode: \w+/.test(text)) { // Go
    for (const m of text.matchAll(/^(.+):(\d+)\.\d+,(\d+)\.\d+ \d+ (\d+)$/gm)) for (let n = +m[2]; n <= +m[3]; n++) hit(m[1], n, +m[4]);
  } else if (/^\s*</.test(text)) {
    let pkg = '', file = '', clover = /<coverage[^>]*\bgenerated=/.test(text) || /<project\b/.test(text);
    for (const [tag] of text.matchAll(/<(?:package|class|sourcefile|file|line)\b[^>]*>/g)) {
      if (tag.startsWith('<package')) pkg = attr(tag, 'name') ?? '';
      else if (tag.startsWith('<sourcefile')) file = `${pkg ? `${pkg}/` : ''}${attr(tag, 'name')}`; // JaCoCo
      else if (tag.startsWith('<class')) file = attr(tag, 'filename') ?? file; // Cobertura
      else if (tag.startsWith('<file')) file = attr(tag, 'path') ?? attr(tag, 'name') ?? file; // Clover
      else if (attr(tag, 'nr')) hit(file, +attr(tag, 'nr'), +(attr(tag, 'ci') ?? 0));
      else if (attr(tag, 'number')) hit(file, +attr(tag, 'number'), +(attr(tag, 'hits') ?? 0));
      else if (clover && attr(tag, 'num')) hit(file, +attr(tag, 'num'), +(attr(tag, 'count') ?? 0));
    }
  } else { // lcov
    let file = ''; for (const l of text.split('\n')) { if (l.startsWith('SF:')) file = l.slice(3).trim(); else if (l.startsWith('DA:')) { const [n, c] = l.slice(3).split(','); hit(file, +n, +c); } }
  }
  return out;
}

const SKIP = new Set(['node_modules', '.git', '.neev', 'vendor', '.venv', 'venv', '.dart_tool', 'Pods', '.gradle']);
function find(dir, globs, depth = 0, out = []) {
  if (depth > 8) return out;
  for (const e of readdirSync(join(ROOT, dir), { withFileTypes: true })) { const p = dir ? `${dir}/${e.name}` : e.name; if (e.isDirectory()) { if (!SKIP.has(e.name)) find(p, globs, depth + 1, out); } else if (matches(p, globs)) out.push(p); }
  return out;
}

/** Match a name in a report to a file in the repo: exact path first, then the longest unique ending. */
export function locate(name, files, reportDir = '') {
  let n = name.replaceAll('\\', '/'); if (isAbsolute(n)) { const r = relative(ROOT, n).replaceAll('\\', '/'); if (!r.startsWith('..')) n = r; }
  n = n.replace(/^\.\//, ''); if (files.has(n)) return n;
  for (let d = reportDir; d; d = d.includes('/') ? d.slice(0, d.lastIndexOf('/')) : '') if (files.has(`${d}/${n}`)) return `${d}/${n}`;
  for (let part = n.replace(/^\/+/, ''); part; part = part.includes('/') ? part.slice(part.indexOf('/') + 1) : '') { const hits = [...files].filter((f) => f === part || f.endsWith(`/${part}`)); if (hits.length === 1) return hits[0]; if (hits.length > 1) return null; }
  return null;
}

export function measure(cfg, { base } = {}) {
  const git = (...a) => execFileSync('git', ['-c', 'core.quotepath=off', ...a], { cwd: ROOT, encoding: 'utf8', maxBuffer: 256e6, stdio: ['ignore', 'pipe', 'pipe'] });
  const files = new Set(git('ls-files', '-co', '--exclude-standard').split('\n').filter(Boolean)); const reports = find('', cfg.coverage.reports); const lines = new Map();
  for (const r of reports) for (const [name, hits] of parseReport(readFileSync(join(ROOT, r), 'utf8'))) {
    const f = locate(name, files, r.includes('/') ? r.slice(0, r.lastIndexOf('/')) : ''); if (!f || matches(f, cfg.paths.tests)) continue;
    const m = lines.get(f) ?? lines.set(f, new Map()).get(f); for (const [n, c] of hits) m.set(n, Math.max(m.get(n) ?? 0, c));
  }
  let all = 0, hit = 0; for (const m of lines.values()) for (const c of m.values()) { all++; if (c) hit++; }
  let diff = ''; try { diff = git('diff', '--no-color', '--no-ext-diff', '-U0', '--no-renames', base ? `${base}...HEAD` : 'HEAD'); } catch { /* no commit yet */ }
  let changed = 0, tested = 0; const missed = [], unseen = [], kinds = new Set([...lines.keys()].map(ext));
  for (const f of parseDiff(diff)) { const m = lines.get(f.path); if (m) for (const { line } of f.added) if (m.has(line)) { changed++; if (m.get(line)) tested++; else missed.push({ path: f.path, line }); } }
  // Many tools leave a file out of the report when no test loads it, which is exactly the file to hear about.
  for (const f of parseDiff(diff)) if (!lines.has(f.path) && f.added.some((x) => x.text.trim()) && kinds.has(ext(f.path)) && !matches(f.path, [...cfg.paths.tests, ...cfg.paths.notCode])) unseen.push(f.path);
  const pct = (a, b) => (b ? Math.floor((a / b) * 1000) / 10 : null); // rounded down, so 79.96 never shows as 80
  return { reports, total: pct(hit, all), changed: pct(tested, changed), changedLines: changed, missed, unseen };
}

if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) {
  const at = process.argv.indexOf('--base'); const base = at > 0 ? process.argv[at + 1] : undefined; const cfg = loadConfig(); const ci = Boolean(process.env.GITHUB_ACTIONS); const out = []; let fail = false;
  const judge = (check, text) => { const level = cfg.checks[check] ?? 'warn'; if (level === 'off') return; out.push(`${level === 'block' ? 'BLOCK' : 'warn '} [${check}] ${text}`); if (level === 'block') fail = true; };
  try {
    const m = measure(cfg, { base }); const { floor, changed: goal } = cfg.coverage;
    if (m.total === null) { if (floor > 0) judge('coverage-floor', `No coverage report was found, but the floor is ${floor}%. Make the full test command write one.`); else out.push('No coverage report yet. Make the full test command write one: lcov, Cobertura, Clover, JaCoCo or Go. See docs/testing.md.'); }
    else {
      out.push(`Coverage: ${m.total}% in total (floor ${floor}%).${m.changedLines ? ` Changed lines: ${m.changed}% of ${m.changedLines}.` : ' No measured lines changed.'}`);
      if (m.total < floor) judge('coverage-floor', `The total fell to ${m.total}%, below the floor of ${floor}%. Add tests for what this change left out.`);
      if (m.changedLines && m.changed < goal) judge('coverage-changed', `Only ${m.changed}% of the changed lines are tested. The target is ${goal}%.`);
      const by = {}; for (const x of m.missed) (by[x.path] ??= []).push(x.line);
      for (const [p, n] of Object.entries(by).slice(0, 10)) out.push(`    not tested: ${p}:${n.slice(0, 12).join(',')}${n.length > 12 ? ` and ${n.length - 12} more` : ''}`);
      if (m.unseen.length) out.push(`    not in the report, so probably no test loads ${m.unseen.length > 1 ? 'them' : 'it'}: ${m.unseen.slice(0, 5).join(', ')}${m.unseen.length > 5 ? ` and ${m.unseen.length - 5} more` : ''}`);
      if (Math.floor(m.total) > floor && !m.unseen.length && !m.missed.length) out.push(`The floor can go up to ${Math.floor(m.total)}. A person sets it in .neev/config.json.`);
      if (ci) for (const x of m.missed.slice(0, 10)) console.log(`::warning file=${x.path},line=${x.line}::This changed line is not covered by a test`);
    }
    console.log(out.join('\n')); if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Coverage\n\n\`\`\`\n${out.join('\n')}\n\`\`\`\n`);
    process.exitCode = fail ? 1 : 0;
  } catch (e) { console.error(`Coverage could not be read: ${e.stderr?.toString().trim() || e.message}`); process.exitCode = 2; }
}
