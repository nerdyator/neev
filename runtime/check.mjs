#!/usr/bin/env node
// Neev checks. No dependencies; the git hooks, CI and the coding agents all run this same file.
//   node .neev/check.mjs --staged        what is about to be committed (pre-commit)
//   node .neev/check.mjs --working       everything changed since the last commit
//   node .neev/check.mjs --base <ref>    everything changed since <ref> (CI)
//   node .neev/check.mjs --all           the whole repo
//   node .neev/check.mjs --release       the whole repo, plus open decisions and unfinished docs
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { KICKOFF, changesIn, isApproved, load as loadKickoff, next as nextPhase, parse as parseKickoff, scopeOf, stateProblems } from './kickoff.mjs';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const git = (args, cwd = ROOT) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 256e6, stdio: ['ignore', 'pipe', 'pipe'] });
const lf = (t) => t?.replace(/\r\n/g, '\n') ?? null; // an editor on Windows may save CRLF, and that is not a change to the text
const tryGit = (args) => { try { return git(args); } catch { return null; } };

export function loadConfig(root = ROOT) { return JSON.parse(readFileSync(join(root, '.neev/config.json'), 'utf8')); }

// ---------------------------------------------------------------- helpers
const globCache = new Map();
export function glob(pattern) {
  if (!globCache.has(pattern)) {
    let s = '';
    for (let i = 0; i < pattern.length; i++) {
      const c = pattern[i];
      if (c === '*' && pattern[i + 1] === '*') { i++; if (pattern[i + 1] === '/') { i++; s += '(?:.*/)?'; } else s += '.*'; }
      else if (c === '*') s += '[^/]*';
      else s += c.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
    }
    globCache.set(pattern, new RegExp(`^${s}$`, /[A-Z]/.test(pattern) ? '' : 'i')); // a capital makes it exact, so *Test.* does not match latest.ts
  }
  return globCache.get(pattern);
}
export const matches = (path, patterns = []) => patterns.some((p) => glob(p).test(path));

export const CODE = /\.(m?[jt]sx?|c[jt]s|vue|svelte|astro|py|rb|php|go|rs|java|kts?|swift|dart|cs|fs|scala|ex|exs|clj|c|cc|cpp|h|hpp|m|mm|lua|r|sh|bash|sql|prisma|graphql|gql|proto)$/i;
export const OWN = /^(\.neev|\.agents|\.claude|\.codex|\.opencode|\.pi|\.githooks)\//;
const BINARY = /\.(png|jpe?g|gif|webp|ico|pdf|zip|gz|jar|woff2?|ttf|otf|mp[34]|mov|wasm|keystore|jks|lockb)$/i;
const LOCK = /(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lock|poetry\.lock|uv\.lock|Cargo\.lock|go\.sum|Gemfile\.lock|composer\.lock|Podfile\.lock|pubspec\.lock|packages\.lock\.json)$/;

const ALLOW = /neev:allow\s+([a-z-]+)\s*(?:--|—|:)?\s*(.*)$/i;
/** `neev:allow <check> -- reason` on the same line or the line above. A reason is required. */
function allowed(file, line, check) {
  if (!file.lines) file.byLine ??= new Map(file.added.map((a) => [a.line, a.text]));
  for (const n of [line, line - 1]) {
    const m = ALLOW.exec(file.lines?.[n - 1] ?? file.byLine?.get(n) ?? '');
    if (m && m[1].toLowerCase() === check) return m[2].replace(/[*/>#\s-]+$/, '').trim().length >= 8;
  }
  return false;
}

// ---------------------------------------------------------------- content rules (also used by guard.mjs)
const SECRETS = [
  ['AWS access key', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['private key', /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY/],
  ['GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})/],
  ['GitLab token', /\bglpat-[A-Za-z0-9_-]{20,}/],
  ['Slack token', /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['Stripe or Razorpay live key', /\b(?:[sr]k_live_[0-9A-Za-z]{16,}|rzp_live_[0-9A-Za-z]{12,})/],
  ['OpenAI or Anthropic key', /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{32,}/],
  ['password in a connection string', /\b[a-z][a-z0-9+]*:\/\/[^\s:/@'"`]+:(?!\$|<|\{|password@|postgres@|secret@|example|changeme)[^\s@'"`]{6,}@(?!localhost|127\.0\.0\.1|db[:/]|postgres[:/])/i],
  ['hard-coded secret', /\b(?:password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token|private[_-]?key)\b["']?\s*[:=]\s*["'](?!.*(?:example|changeme|placeholder|your[_-]|xxx|<|\$\{|process\.env|test|dummy|fake))[^"'\s]{12,}["']/i],
];
const SENSITIVE = /\b(password|passwd|otp|pin_?code|cvv|card_?number|aadhaar|aadhar|pan_?number|ssn|secret|access_?token|refresh_?token|auth_?token|api_?key|authorization)\b/i;
const LOGCALL = /\b(console\.(?:log|info|warn|error|debug)|log(?:ger|ging)?\.\w+|slog\.\w+|print(?:ln|f)?|fmt\.Print\w*|Log\.[dviwe]|Timber\.\w+|NSLog|os_log|debugPrint)\s*\(/i;

// Only the text up to the last "*/" can hold a block comment. Searching past it for each unclosed "/*" is slow on huge files.
const stripSqlComments = (s, end = s.lastIndexOf('*/') + 2) => (end < 2 ? s : s.slice(0, end).replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')) + s.slice(end)).replace(/--[^\n]*/g, (m) => ' '.repeat(m.length));
const lineAt = (text, i) => text.slice(0, i).split('\n').length;
const unquote = (s) => s.replace(/["'`[\]]/g, '').split('.').pop();
const norm = (s) => s.toLowerCase().replace(/_/g, '');

/** Every CREATE TABLE in a SQL text: { name, columns, line }. */
export function createTables(sql) {
  const text = stripSqlComments(sql); const out = [];
  const re = /\bCREATE\s+(?:(?:GLOBAL|LOCAL|TEMP|TEMPORARY|UNLOGGED)\s+)*TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?((?:["'`[]?[\w$]+["'`\]]?\.)*["'`[]?[\w$]+["'`\]]?)\s*\(/gi;
  for (let m; (m = re.exec(text)); ) {
    let depth = 1, i = re.lastIndex, start = i; const parts = [];
    for (; i < text.length && depth; i++) {
      if (text[i] === '(') depth++; else if (text[i] === ')') depth--;
      if ((text[i] === ',' && depth === 1) || !depth) { parts.push(text.slice(start, i)); start = i + 1; }
    }
    if (depth) continue; // unfinished statement, for example an edit fragment
    const columns = parts.map((p) => unquote(p.trim().split(/\s+/)[0] ?? '')).filter(Boolean);
    out.push({ name: unquote(m[1]), columns, line: lineAt(text, m.index), temp: /\bTEMP/i.test(m[0]) });
  }
  return out;
}

const NAME = '((?:["\'`[]?\\w+["\'`\\]]?\\.)*["\'`[]?\\w+["\'`\\]]?)';
const HARD_DELETE = new RegExp(`\\b(?:DELETE\\s+FROM|TRUNCATE(?:\\s+TABLE)?)\\s+(?:ONLY\\s+)?(?!(?:TABLE|ONLY)\\b)${NAME}`, 'i');
const HASH_COMMENTS = /\.(py|rb|sh|bash|exs?|r|graphql|gql)$/i;
// Each pattern steps over strings, so that "src/*" or "https://" does not start a comment. None can rescan the text, so huge files stay fast.
const STRINGS = `"[^"\\\\\\n]*(?:\\\\.[^"\\\\\\n]*)*"?|'[^'\\\\\\n]*(?:\\\\.[^'\\\\\\n]*)*'?`, SQL_NOTE = '(?<!\\S)--(?!\\S)[^\\n]*';
const MASK = {
  sql: new RegExp(`${STRINGS}|/\\*[\\s\\S]*?(?:\\*/|$)|--[^\\n]*`, 'g'),
  hash: new RegExp(`${STRINGS}|/\\*.{0,200}?\\*/|(?<!\\S)#[^\\n]*|${SQL_NOTE}`, 'g'),
  slash: new RegExp(`${STRINGS}|/\\*[\\s\\S]*?(?:\\*/|$)|(?<!:)//[^\\n]*|${SQL_NOTE}`, 'g'),
};
/** The text with its comments turned into spaces, so every position and line number stays the same. */
const maskComments = (path, text) => text.replace(MASK[/\.sql$/i.test(path) ? 'sql' : HASH_COMMENTS.test(path) ? 'hash' : 'slash'], (m) => (/^["']/.test(m) ? m : m.replace(/[^\n]/g, ' ')));
// Where a statement can start and how it can go on. This tells "delete\nfrom orders where" from a sentence that happens to say "delete\nfrom the list".
const STARTS = /(?:^|[;"'`()$]|<<[~-]?["']?\w+["']?|\b(?:begin|then|else|loop|do|as))\s*$/i;
const GOES_ON = /^\s*(?:(?:as\s+)?\w+\s*)??(?:$|[;"'`)]|\b(?:where|using|returning|order|limit|cascade|restrict|restart|continue)\b)/i;
/** Hard deletes whose keywords and table name are on more than one line: { table, from, to }, counted from line 1 of the text. */
function splitDeletes(path, code) {
  if (!/\b(?:DELETE|TRUNCATE)\b/i.test(code)) return [];
  const text = maskComments(path, code), out = []; let line = 1, at = 0;
  for (const m of text.matchAll(new RegExp(HARD_DELETE, 'gi'))) {
    if (!m[0].includes('\n')) continue;
    const end = m.index + m[0].length;
    const certain = /^(?:DELETE\s+FROM|TRUNCATE\s+TABLE)\b/.test(m[0]); // capitals: SQL, not prose
    const shaped = () => STARTS.test(text.slice(Math.max(0, m.index - 200), m.index)) && GOES_ON.test(text.slice(end, end + 200));
    const cssClass = /^truncate\s+(?!table\b)/.test(m[0]) && !/\.sql$/i.test(path); // class="truncate\n flex"
    if (!certain && (cssClass || !shaped())) continue;
    for (; at < m.index; at++) if (text[at] === '\n') line++;
    out.push({ table: unquote(m[1]), from: line, to: line + m[0].split('\n').length - 1 });
  }
  return out;
}

const IMPORTS = /^\s*(?:import|from|use|using|include|require|require_once|export)\b|\bfrom\s+["']|\b(?:require|import)\s*\(/;
/** The other module's internals that this line reaches into, or null. Works on paths, dotted names and :: names. */
export function crossModule(path, text, cfg) {
  const m = cfg.modules; const here = m && new RegExp(`(?:^|/)${m.folder}/([^/]+)/.`, 'i').exec(path);
  if (!here || !(IMPORTS.test(text) || (path.endsWith('.go') && /^\s*(?:[\w.]+\s+)?"[^"]+"\s*$/.test(text)))) return null;
  const refs = [...text.matchAll(/["'`]([^"'`\s]+)["'`]/g)].map(([, r]) => (r.startsWith('.') ? posix.join(posix.dirname(path), r) : r));
  const up = /^\s*from\s+(\.+)([\w.]*)\s+import\b/.exec(text); if (up) refs.push(posix.join(posix.dirname(path), '../'.repeat(up[1].length - 1), up[2].replaceAll('.', '/')));
  if (!refs.length) refs.push(...(text.match(/\w+(?:(?:\.|::|\\)\w+)+/g) ?? []).map((r) => r.replace(/::|[.\\]/g, '/')));
  const target = new RegExp(`(?:^|/)${m.folder}/([^/]+)(?:/(.+))?$`, 'i');
  for (const r of refs) {
    const t = target.exec(r); if (!t || !t[2]) continue;
    const other = t[1].toLowerCase(), entry = t[2].split('/')[0].replace(/\.(?:m?[jt]sx?|vue|svelte|py|rb|php|go|dart)$/i, '');
    if (other !== here[1].toLowerCase() && !matches(other, m.shared) && !matches(entry, m.public)) return { from: here[1], to: t[1], entry: t[2] };
  }
  return null;
}

const DATA_PORTS = '5432|3306|1433|1521|27017|6379|9200|5672|15672|9092|11211|8123|26257';
function containerFindings(path, added, whole, push) {
  const docker = /(?:^|\/)(?:Dockerfile|Containerfile)[^/]*$|\.(?:Dockerfile|Containerfile)$/i.test(path), compose = /(?:^|\/)(?:docker-)?compose[^/]*\.ya?ml$/i.test(path);
  if (!docker && !compose) return;
  const stages = new Set([...whole.matchAll(/^\s*FROM\s.*\sAS\s+(\S+)/gim)].map((m) => m[1].toLowerCase()));
  const loose = (img) => img !== 'scratch' && !img.includes('$') && !img.includes('@') && !stages.has(img.toLowerCase()) && (!/:[^/]+$/.test(img) || img.endsWith(':latest'));
  for (const { line, text } of added) {
    const t = text.replace(/(^|\s)#.*$/, ''); const unsafe = (msg, fix) => push('container-unsafe', line, msg, fix);
    const img = (docker ? /^\s*FROM\s+(?:--\S+\s+)*(\S+)/i : /^\s+image:\s*["']?([^\s"']+)/).exec(t)?.[1];
    if (img && loose(img)) push('container-hygiene', line, `Image "${img}" can change under you.`, 'Pin a version, for example postgres:18.');
    if (docker) {
      if (/^\s*(?:COPY|ADD)\b.*[\s/]\.env(?!\.example)(?:[.\s]|$)/i.test(t)) unsafe('This copies an environment file into the image.', 'Pass values when the container starts.');
      if (/^\s*(?:ENV|ARG)\s+\w*(?:PASSWORD|SECRET|TOKEN|API_?KEY|PRIVATE_?KEY)\w*(?:=|\s+)(?!["']?\$)\S/i.test(t)) unsafe('This stores a secret in the image, where anyone who can pull it can read it.', 'Pass it when the container starts, or use a build secret mount.');
    } else {
      if (/^\s+privileged:\s*true/.test(t)) unsafe('A privileged container can take over the server.', 'Remove it, or add only the one capability the app needs.');
      if (/docker\.sock/.test(t)) unsafe('Mounting the Docker socket gives this container control of the server.', 'Find another way, or have a person add an exception.');
      if (new RegExp(`^\\s*-\\s*["']?(?!127\\.0\\.0\\.1:|\\[?::1)(?:[\\d.]+:)?(?:\\d+|\\$\\{[^}]+\\}):(?:${DATA_PORTS})(?:/tcp)?["']?\\s*$`).test(t)) unsafe('This publishes a data store to the network, past a host firewall such as ufw.', 'Remove the port. Other containers reach it by service name. For local tools use "127.0.0.1:5432:5432".');
    }
  }
  if (docker && /^\s*FROM\s/im.test(whole)) {
    const last = whole.slice(whole.search(/^\s*FROM\s(?![\s\S]*^\s*FROM\s)/im)); const users = [...last.matchAll(/^\s*USER\s+(\S+)/gim)];
    if (!/^\s*FROM\s.*(?:nonroot|unprivileged|rootless)/im.test(last) && (!users.length || /^(?:root|0)(?::|$)/.test(users.at(-1)[1]))) push('container-hygiene', added.at(-1)?.line, 'The app runs as root inside the container.', 'Add a USER line with a non-root user at the end of the last stage.');
  }
}

export function contentFindings(file, cfg) {
  const found = []; const { path, added } = file;
  const push = (check, line, message, fix) => { if (!allowed(file, line, check)) found.push({ check, path, line, message, fix }); };
  const isCode = CODE.test(path) && !OWN.test(path);
  const isTest = matches(path, cfg.paths.tests);
  const code = file.lines?.join('\n') ?? added.map((a) => a.text).join('\n');
  const addedLines = new Set(added.map((a) => a.line));
  const undo = (file.lines ?? added.map((a) => a.text)).findIndex((t) => /^\s*--\s*(?:\+\w+\s+down|migrate:down|down\b)|\bdef down(?:grade)?\b|\bdown\s*(?:\(|=|:)/i.test(t));
  const inUndo = (line) => undo >= 0 && line > undo; // the rollback half of a migration may drop things

  const hardDelete = (line, table) => { if (!matches(table, cfg.exempt.hardDelete)) push('hard-delete', line, `This permanently deletes rows from "${table}".`, 'Set deleted_at and deleted_by instead. If rows here are meant to expire, a person adds the table to exempt.hardDelete in .neev/config.json.'); };

  for (const { line, text } of added) {
    if (!/^\.neev\/.*\.mjs$/.test(path)) for (const [name, re] of SECRETS) {
      if (name === 'hard-coded secret' && (isTest || !/\.(\w+)$/.test(path) || /\.(md|mdx)$/.test(path))) continue;
      if (re.test(text)) { push('secrets', line, `This looks like a ${name}.`, 'Remove it, rotate the key if it is real, and read it from the environment or secret manager.'); break; }
    }
    if (!isCode || isTest) continue;
    const reach = crossModule(path, text, cfg);
    if (reach) push('module-boundary', line, `Module "${reach.from}" reaches into "${reach.to}" (${reach.entry}).`, `Use what "${reach.to}" offers in its ${cfg.modules.public[0]}, or an event. If something is missing there, add it to that module's ${cfg.modules.public[0]}.`);
    const bare = path.endsWith('.sql') ? text.replace(/--.*$/, '') : text;
    if (cfg.softDelete && !inUndo(line)) {
      const del = HARD_DELETE.exec(bare);
      if (del) hardDelete(line, unquote(del[1]));
      else if (/\b(?:deleteMany|delete_all|destroy_all|destroyAll|forceDelete|force_delete|hard_?delete|bulk_?delete)\b\s*[(!.]?|\bprisma\.\w+\.delete\(/i.test(bare)) push('hard-delete-orm', line, 'This ORM call may permanently delete rows.', 'Use the soft-delete helper, or confirm the table is meant to be purged.');
    }
    if (cfg.brand?.length && !matches(path, cfg.paths.notCode)) { const b = cfg.brand.find((n) => n.length > 3 && new RegExp(`(["'\`])(?:(?!\\1).)*(?<![\\w./@-])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w./-])|>[^<{]*\\b${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b[^<{]*<`).test(bare) && !IMPORTS.test(bare)); if (b) push('brand-in-code', line, `The brand name "${b}" is typed into the code.`, 'Read it from the customer\'s brand settings, so a white-label customer sees their own.'); }
    const drop = /\bDROP\s+(TABLE|COLUMN|SCHEMA|DATABASE)\b|\bRENAME\s+(?:COLUMN\b|TO\b)|\bALTER\s+COLUMN\s+\S+\s+(?:SET\s+DATA\s+)?TYPE\b/i.exec(bare) ?? (matches(path, cfg.paths.migrations) ? /\b(?:drop_?column|remove_?column|rename_?column|drop_?table|rename_?table|(?:Remove|Rename)Field|DeleteModel|RenameModel)\b/i.exec(bare) : null);
    if (drop && !inUndo(line) && (matches(path, cfg.paths.migrations) || path.endsWith('.sql')) && !/(?:^|[/._-])down(?:[/._-]|$)/i.test(path)) push('destructive-migration', line, `"${drop[0]}" breaks the version that is still running and cannot be rolled back.`, 'Expand first (add the new shape, backfill, switch reads) and remove the old shape in a later release.');
    // Fixed words inside quotes are fine ("Password reset sent"); variables and interpolated values are not.
    const logged = LOGCALL.exec(bare); const args = logged && bare.slice(logged.index + logged[0].length).replace(/"[^"{$]*"|'[^'{$]*'|`[^`$]*`/g, (q, at, all) => (/^\s*:/.test(all.slice(at + q.length)) ? q : ''));
    if (args && SENSITIVE.test(args.replace(/([a-z])([A-Z])/g, '$1_$2'))) push('log-sensitive', line, 'This log line may contain a secret or personal data.', 'Log an ID, or pass the value through the redaction helper.');
  }

  if (cfg.softDelete && isCode && !isTest) for (const { table, from, to } of splitDeletes(path, code)) {
    const lines = Array.from({ length: to - from + 1 }, (_, i) => (file.lines ? from + i : added[from + i - 1].line));
    if (inUndo(lines[0]) || !lines.some((n) => addedLines.has(n)) || lines.some((n) => allowed(file, n, 'hard-delete'))) continue;
    hardDelete(lines[0], table);
  }

  if (!/\.mdx?$/.test(path)) containerFindings(path, added, code, push);

  if (isCode && !isTest && (path.endsWith('.sql') || /\bCREATE\s+TABLE\b/i.test(code))) for (const t of createTables(code)) {
    if (file.lines && ![...addedLines].some((n) => n >= t.line && n <= t.line + t.columns.length + 4)) continue;
    if (t.temp || matches(t.name, cfg.exempt.auditColumns)) continue;
    const have = new Set(t.columns.map(norm)); const missing = cfg.auditColumns.filter((c) => !have.has(norm(c)));
    if (missing.length) push('audit-columns', t.line, `Table "${t.name}" is missing ${missing.join(', ')}.`, 'Add the columns. Append-only logs and join tables can be listed in exempt.auditColumns by a person.');
    if (cfg.tenantColumn && !have.has(norm(cfg.tenantColumn)) && !matches(t.name, cfg.exempt.tenantColumn)) push('tenant-column', t.line, `Table "${t.name}" has no ${cfg.tenantColumn}.`, `Add ${cfg.tenantColumn}, or list the table in exempt.tenantColumn if it is shared by all tenants.`);
  }
  return found;
}

// ---------------------------------------------------------------- what changed
export function parseDiff(diff) {
  const files = []; let f = null, line = 0, left = 0; // left = lines still inside this hunk, where "+++ x" is content and not a header
  for (const l of diff.split('\n')) {
    if (left && /^[+-]/.test(l)) { left--; if (f && l[0] === '+') f.added.push({ line: line++, text: l.slice(1) }); }
    else if (l.startsWith('diff --git')) { f = null; }
    else if (l.startsWith('+++ ')) { const p = l.slice(4).replace(/^"?b\//, '').replace(/"$/, ''); f = p === '/dev/null' ? null : { path: p, added: [] }; if (f) files.push(f); }
    else if (l.startsWith('@@')) { const [, gone = 1, at, come = 1] = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))?/.exec(l); line = Number(at); left = Number(gone) + Number(come); }
  }
  return files;
}

function collect(mode, base) {
  const D = ['-c', 'core.quotepath=off', '-c', 'diff.noprefix=false', '-c', 'diff.mnemonicPrefix=false', 'diff', '--no-color', '--no-ext-diff', '-U0', '--no-renames'];
  const whole = (path) => { try { const t = readFileSync(join(ROOT, path), 'utf8'); if (t.includes('\0')) return null; const lines = t.split('\n'); return { path, lines, added: lines.map((text, i) => ({ line: i + 1, text })) }; } catch { return null; } };
  const list = (args) => (tryGit(['-c', 'core.quotepath=off', 'ls-files', ...args]) ?? '').split('\n').filter((p) => p && !BINARY.test(p) && !LOCK.test(p));
  const hasHead = tryGit(['rev-parse', '--verify', '-q', 'HEAD']) !== null;
  if (mode === 'all' || (mode === 'working' && !hasHead)) {
    const files = list(['-co', '--exclude-standard']).map(whole).filter(Boolean);
    return { files, changed: files.map((f) => f.path), deleted: [] };
  }
  const range = mode === 'staged' ? ['--cached'] : mode === 'base' ? [`${base}...HEAD`] : ['HEAD'];
  const files = parseDiff(git([...D, ...range])).filter((f) => !BINARY.test(f.path) && !LOCK.test(f.path));
  for (const f of files) {
    const text = mode === 'staged' ? tryGit(['show', `:${f.path}`]) : mode === 'base' ? tryGit(['show', `HEAD:${f.path}`]) : null;
    if (text !== null) f.lines = text.split('\n'); else { const w = whole(f.path); if (w) f.lines = w.lines; }
  }
  if (mode === 'working') for (const p of list(['-o', '--exclude-standard'])) { const w = whole(p); if (w) files.push(w); }
  const names = git([...D.slice(0, 7), '--no-renames', '--name-status', ...range]).split('\n').filter(Boolean).map((l) => l.split('\t'));
  const deleted = names.filter(([s]) => s === 'D').map(([, p]) => p);
  return { files, changed: [...new Set([...names.filter(([s]) => s !== 'D').map(([, p]) => p), ...files.map((f) => f.path)])], deleted };
}

// ---------------------------------------------------------------- change rules
const ENV_USE = [/process\.env\.([A-Z][A-Z0-9_]+)/g, /process\.env\[["']([A-Z][A-Z0-9_]+)["']\]/g, /import\.meta\.env\.([A-Z][A-Z0-9_]+)/g, /os\.(?:environ(?:\.get)?|getenv)\s*[([]\s*["']([A-Z][A-Z0-9_]+)["']/g, /os\.Getenv\(["']([A-Z][A-Z0-9_]+)["']\)/g, /System\.getenv\(["']([A-Z][A-Z0-9_]+)["']\)/g, /ENV(?:\.fetch\(|\[)["']([A-Z][A-Z0-9_]+)["']/g, /\benv\(["']([A-Z][A-Z0-9_]+)["']/g, /Deno\.env\.get\(["']([A-Z][A-Z0-9_]+)["']\)/g, /env::var\(["']([A-Z][A-Z0-9_]+)["']\)/g];
const ENV_SKIP = new Set(['NODE_ENV', 'CI', 'HOME', 'PATH', 'PORT', 'TZ', 'DEV', 'PROD', 'MODE', 'SSR', 'BASE_URL', 'NO_COLOR']);
const HOST_SKIP = /(?:^|\.)(?:example\.(?:com|org|net)|localhost|w3\.org|schema\.org|json-schema\.org|json\.schemastore\.org|test|invalid|local|internal|github\.com|npmjs\.org|mozilla\.org|apache\.org|opensource\.org|rfc-editor\.org|ietf\.org)$|^\d|^\$|^localhost/i;

const section = (t, h) => new RegExp(`^##\\s*${h}[ \\t]*\\n([\\s\\S]*?)(?=^##\\s|(?![\\s\\S]))`, 'mi').exec(t)?.[1].trim();
export const briefStatus = (t) => /^-?\s*\*{0,2}Status:?\*{0,2}:?\s*\**\s*(\w+)/mi.exec(t ?? '')?.[1].toLowerCase();
export const isAgreed = (t) => ['frozen', 'building', 'live'].includes(briefStatus(t));
export const isBrief = (p) => /(?:^|\/)docs\/features\/(?!README|template)[^/]+\.md$/i.test(p);
/** A feature brief may be incomplete while it is a draft. Once frozen it must be complete, and a change to its scope must be recorded. */
export function briefProblems(now, before, wanted) {
  const out = [];
  if (!briefStatus(now)) return [['The brief has no status.', 'Add "- **Status:** Draft", or Frozen with a date and a name.']];
  if (!isAgreed(now)) return isAgreed(before) ? [['A frozen brief went back to draft.', 'Keep it frozen and record the change under "Scope changes".']] : [];
  const blank = (x) => !x || /TODO\(neev\)/.test(x) || !x.replace(/<!--[\s\S]*?-->/g, '').replace(/^\s*-\s*\*\*[^*]+\*\*\s*$/gm, '').trim();
  for (const h of wanted) if (blank(section(now, h))) out.push([`The brief is frozen, but "${h}" is not answered.`, 'Answer it. "None" or "No change" is a good answer when it is true.']);
  for (const l of now.matchAll(/^\s*-\s*\*\*([^*]+?):?\*\*:?[ \t]*$(?!\n[ \t]+\S)/gm)) out.push([`The brief is frozen, but "${l[1]}" is not answered.`, 'Answer it. "None" or "No change" is a good answer when it is true.']);
  const rows = (t) => (section(t, 'Scope changes') ?? '').split('\n').filter((l) => /^\s*\|/.test(l) && /\w/.test(l)).length;
  if (isAgreed(before) && section(before, 'Scope') !== section(now, 'Scope') && rows(now) <= rows(before)) out.push(['The scope changed after it was frozen, and the change is not recorded.', 'Add a row under "Scope changes": date, what changed, why, effect on the plan, who agreed.']);
  return out;
}

function changeFindings({ files, changed }, cfg, mode, base) {
  const out = []; const push = (check, path, message, fix, line) => out.push({ check, path, line, message, fix });
  const read = (p) => { try { return lf(readFileSync(join(ROOT, p), 'utf8')); } catch { return ''; } };
  const source = changed.filter((p) => CODE.test(p) && !OWN.test(p) && !matches(p, cfg.paths.tests) && !matches(p, cfg.paths.migrations) && !matches(p, cfg.paths.notCode));

  for (const p of changed) if (/(^|\/)\.env(\.[\w-]+)*$/.test(p) && !/\.(example|sample|template|dist)$/.test(p)) push('env-file', p, 'An environment file is about to be committed.', 'Run `git rm --cached` on it, add it to .gitignore, and rotate anything it contained.');

  if (mode !== 'all') {
    if (source.length && !changed.some((p) => matches(p, cfg.paths.tests))) push('tests-with-code', source[0], `${source.length} source file${source.length > 1 ? 's' : ''} changed and no test did.`, 'Add or update a test that fails without this change.');
    const api = changed.filter((p) => source.includes(p) && matches(p, cfg.paths.api));
    if (cfg.paths.contract.length && api.length && !changed.some((p) => matches(p, cfg.paths.contract))) push('contract-first', api[0], 'API code changed but the contract did not.', `Update ${cfg.paths.contract[0]} first if the request, response or errors changed.`);
  }

  const envDocs = read('.env.example'); const register = read('docs/external-services.md'); const seenEnv = new Set(), seenHost = new Set();
  for (const f of files) {
    if (!CODE.test(f.path) || OWN.test(f.path) || matches(f.path, cfg.paths.tests)) continue;
    for (const { line, text } of f.added) {
      for (const re of ENV_USE) for (const m of text.matchAll(re)) {
        if (ENV_SKIP.has(m[1]) || seenEnv.has(m[1]) || new RegExp(`^\\s*#?\\s*${m[1]}=`, 'm').test(envDocs)) continue;
        seenEnv.add(m[1]); if (!allowed(f, line, 'env-example')) push('env-example', f.path, `${m[1]} is used but missing from .env.example.`, 'Add it with a safe sample value, and add it to each environment in the pipeline.', line);
      }
      for (const m of text.matchAll(/\b(?:https?|wss?|grpcs?):\/\/([a-z0-9][a-z0-9.-]*\.[a-z]{2,})/gi)) {
        const host = m[1].toLowerCase(); if (HOST_SKIP.test(host) || seenHost.has(host) || register.toLowerCase().includes(host)) continue;
        seenHost.add(host); if (!allowed(f, line, 'external-services')) push('external-services', f.path, `${host} is not in docs/external-services.md.`, 'Add a row: owner, auth, limits, timeout, retries, cost, and what happens when it is down.', line);
      }
    }
  }

  const plan = loadKickoff(ROOT); const later = mode === 'all' ? null : lf(tryGit(['show', `${mode === 'base' ? (tryGit(['merge-base', base, 'HEAD'])?.trim() || base) : 'HEAD'}:${KICKOFF}`]));
  if (!plan && later && nextPhase(parseKickoff(later))) push('kickoff', KICKOFF, 'The plan was deleted, but its phases are not finished.', 'Bring it back with `git restore --staged --worktree docs/kickoff.md`. To stop using a plan, a person sets "kickoff" to "off" in .neev/config.json.');
  if (plan) {
    const code = changed.filter((p) => CODE.test(p) && !OWN.test(p) && !/^(?:docs|docker)\//.test(p) && !matches(p, cfg.paths.contract));
    if (code.length && mode !== 'all' && !isApproved(plan)) push('kickoff', code[0], 'There is code in this change, but the plan in docs/kickoff.md is still a draft.', 'A person approves the plan first: `node .neev/kickoff.mjs approve`.');
    for (const [message, fix] of stateProblems(plan)) push('kickoff', KICKOFF, message, fix);
    const now = read(KICKOFF); if (later && isApproved(parseKickoff(later)) && scopeOf(later) !== scopeOf(now) && changesIn(now) <= changesIn(later)) push('kickoff', KICKOFF, 'The scope changed after the plan was approved, and the change is not recorded.', 'Add a row under "Scope changes": date, what changed, why, effect on the plan, who agreed.');
  }
  for (const p of changed) if (isBrief(p)) {
    const old = mode === 'all' ? null : lf(tryGit(['show', `${mode === 'base' ? (tryGit(['merge-base', base, 'HEAD'])?.trim() || base) : 'HEAD'}:${p}`]));
    for (const [message, fix] of briefProblems(read(p), old, cfg.brief ?? [])) push('feature-brief', p, message, fix);
  }
  for (const p of changed) if (/^docs\/decisions\/\d{4}-.*\.md$/.test(p)) {
    const t = read(p); const missing = ['Status', 'Context', 'Decision', 'Options considered', 'Consequences'].filter((h) => !new RegExp(`(^##\\s*${h}\\b)|(^-?\\s*\\*{0,2}${h}\\*{0,2}:)`, 'mi').test(t));
    if (t && missing.length) push('adr-format', p, `The decision record has no ${missing.join(', ')} section.`, 'Follow docs/decisions/template.md.');
  }
  return out;
}

export function decisions(root = ROOT) {
  const dir = join(root, 'docs/decisions'); if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => /^\d{4}-.*\.md$/.test(f)).sort().map((f) => {
    const t = readFileSync(join(dir, f), 'utf8');
    return { file: `docs/decisions/${f}`, title: /^#\s*(.+)$/m.exec(t)?.[1] ?? f, status: (/^-?\s*\*{0,2}Status\*{0,2}:\s*\**\s*(\w+)/mi.exec(t)?.[1] ?? '').toLowerCase() };
  });
}

function repoFindings(cfg, release) {
  const out = []; const push = (check, path, message, fix) => out.push({ check, path, message, fix });
  const today = new Date().toISOString().slice(0, 10);
  for (const w of cfg.waivers ?? []) if (!w.reason || !w.owner || !w.expires || w.expires < today) push('waivers', '.neev/config.json', `The waiver for "${w.check}" ${w.expires < today ? `expired on ${w.expires}` : 'needs a reason, an owner and an expiry date'}.`, 'Fix the problem it covers, or have its owner renew it.');
  const a = join(ROOT, '.agents/skills'), c = join(ROOT, '.claude/skills');
  if (existsSync(a) && existsSync(c)) for (const s of readdirSync(a).filter((x) => x.startsWith('neev-'))) {
    const read = (d) => { try { return readFileSync(join(d, s, 'SKILL.md'), 'utf8'); } catch { return null; } };
    if (read(a) !== read(c)) push('agent-files-match', `.claude/skills/${s}`, 'Claude Code and the other agents have different versions of this skill.', 'Copy the correct one over the other, or run `neev sync`.');
  }
  if (release) {
    for (const d of decisions()) if (d.status === 'proposed' || !d.status) push('open-decisions', d.file, `Still open: ${d.title.replace(/^\d+[.:]?\s*/, '')}.`, 'Run `neev decide`, or edit the record and set its status to Accepted.');
    for (const p of cfg.releaseDocs ?? []) {
      let t = null; try { t = readFileSync(join(ROOT, p), 'utf8'); } catch { /* missing */ }
      const left = (t?.match(/TODO\(neev\)/g) ?? []).length;
      if (t === null) push('release-docs', p, 'This document is missing.', 'Write it, or remove it from releaseDocs with your lead\'s agreement.');
      else if (left) push('release-docs', p, `${left} part${left > 1 ? 's' : ''} still to fill in.`, 'Search the file for TODO(neev).');
    }
    const open = (() => { try { return (readFileSync(join(ROOT, 'docs/launch-checklist.md'), 'utf8').match(/^- \[ \]/gm) ?? []).length; } catch { return 0; } })();
    if (open) push('launch-checklist', 'docs/launch-checklist.md', `${open} launch item${open > 1 ? 's' : ''} not ticked.`, 'Do each one and link the evidence.');
  }
  return out;
}

export function runChecks({ mode = 'working', base, release = false } = {}) {
  const cfg = loadConfig(); const change = collect(mode, base);
  const all = [...change.files.filter((f) => !BINARY.test(f.path)).flatMap((f) => contentFindings(f, cfg)), ...changeFindings(change, cfg, mode, base), ...repoFindings(cfg, release)];
  const today = new Date().toISOString().slice(0, 10);
  const waived = (f) => (cfg.waivers ?? []).some((w) => w.check === f.check && w.reason && w.owner && w.expires >= today && (!w.paths || matches(f.path, w.paths)));
  const kept = all.filter((f) => !waived(f)).map((f) => ({ ...f, level: cfg.checks[f.check] ?? 'warn' })).filter((f) => f.level !== 'off');
  const allows = change.files.filter((f) => !OWN.test(f.path) && !/\.mdx?$/.test(f.path)).flatMap((f) => f.added.filter((l) => ALLOW.test(l.text)).map((l) => ({ path: f.path, line: l.line, text: l.text.trim() })));
  return { findings: kept, blocks: kept.filter((f) => f.level === 'block'), warns: kept.filter((f) => f.level === 'warn'), allows, files: change.changed.length };
}

export function format({ blocks, warns, allows, files }, { color = false } = {}) {
  const c = (n, s) => (color ? `\x1b[${n}m${s}\x1b[0m` : s); const out = [];
  const show = (f, tag) => out.push(`${tag} ${f.path}${f.line ? `:${f.line}` : ''}  [${f.check}]\n    ${f.message}\n    Fix: ${f.fix}`);
  blocks.forEach((f) => show(f, c(31, 'BLOCK'))); warns.forEach((f) => show(f, c(33, 'warn ')));
  if (allows.length) out.push(`${allows.length} new neev:allow exception${allows.length > 1 ? 's' : ''} for a reviewer to check:\n` + allows.map((a) => `    ${a.path}:${a.line}  ${a.text}`).join('\n'));
  out.push(blocks.length ? c(31, `Neev: ${blocks.length} to fix, ${warns.length} to look at (${files} files).`) : c(32, `Neev: passed, ${warns.length} to look at (${files} files).`));
  return out.join('\n');
}

// Real paths, or a symlinked folder would pass without checking. OpenCode's argv[1] is not a file on disk, so this must not throw.
export const real = (p) => { try { return realpathSync(p); } catch { return p; } };
if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) {
  const args = process.argv.slice(2); const at = args.indexOf('--base');
  const release = args.includes('--release');
  const mode = args.includes('--staged') ? 'staged' : at >= 0 ? 'base' : args.includes('--all') || release ? 'all' : 'working';
  try {
    const res = runChecks({ mode, base: args[at + 1], release });
    if (args.includes('--json')) console.log(JSON.stringify(res, null, 2)); else console.log(format(res, { color: process.stdout.isTTY && !process.env.NO_COLOR }));
    process.exitCode = res.blocks.length ? 1 : 0;
  } catch (e) { console.error(`Neev could not run: ${e.stderr?.toString().trim() || e.message}`); process.exitCode = 2; }
}
