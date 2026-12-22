import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { QUESTIONS, resolve } from '../lib/questions.mjs';
import { RULES, rulesFor } from '../lib/rules.mjs';
import { render } from '../lib/render.mjs';

const BIN = join(dirname(fileURLToPath(import.meta.url)), '../bin/neev.mjs');
const env = { ...process.env, NO_COLOR: '1', GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.com' };
const run = (cwd, cmd, args, opt = {}) => { const r = spawnSync(cmd, args, { cwd, env, encoding: 'utf8', ...opt }); return { code: r.status, out: r.stdout + r.stderr }; };
const project = (answers = {}, commands = { test: 'node -e 0' }) => {
  const dir = mkdtempSync(join(tmpdir(), 'neev-')); writeFileSync(join(dir, 'a.json'), JSON.stringify({ ...answers, commands }));
  const root = join(dir, 'app'); const r = run(dir, 'node', [BIN, 'init', root, '--answers', join(dir, 'a.json')]); assert.equal(r.code, 0, r.out);
  assert.equal(run(root, 'git', ['add', '-A']).code, 0); const c = run(root, 'git', ['commit', '-qm', 'chore: start']); assert.equal(c.code, 0, c.out); return root;
};
const put = (root, p, text) => { mkdirSync(dirname(join(root, p)), { recursive: true }); writeFileSync(join(root, p), text); };
const check = (root, ...flags) => { const r = run(root, 'node', ['.neev/check.mjs', ...(flags.length ? flags : ['--working']), '--json']); return JSON.parse(r.out); };
const ids = (r) => r.findings.map((f) => f.check);
const reset = (root) => { run(root, 'git', ['reset', '-q', '--hard']); run(root, 'git', ['clean', '-fdq']); };
const AUDIT = 'created_at timestamptz, created_by uuid, updated_at timestamptz, updated_by uuid, deleted_at timestamptz, deleted_by uuid, tenant_id uuid';

const base = project();

test('catalog: rules are unique and point at real questions', () => {
  assert.equal(new Set(RULES.map((r) => r.id)).size, RULES.length);
  for (const q of QUESTIONS) for (const id of q.rules ?? []) assert.ok(RULES.some((r) => r.id === id), `${q.id} -> ${id}`);
});

test('every single answer renders, with no gaps in the text', () => {
  for (const q of QUESTIONS.filter((x) => x.options)) for (const v of [...q.options.map((o) => o.value), ...(q.adr ? ['later'] : [])]) {
    const a = resolve({ kinds: ['web', 'mobile', 'api', 'worker', 'library', 'ai'], [q.id]: q.type === 'multi' ? [v] : v });
    for (const [p, f] of Object.entries(render(a, { date: '2026-01-01' }))) if (!p.startsWith('.neev/') || p.endsWith('.json')) {
      assert.ok(!/\bundefined\b|\[object Object\]|\bNaN\b/.test(f.text), `${q.id}=${v} ${p}`);
      if (p.endsWith('.json')) JSON.parse(f.text);
      if (p.endsWith('SKILL.md')) { const [, name] = /^---\nname: ([a-z0-9-]{1,64})\ndescription: .{20,1024}\n---/.exec(f.text) ?? []; assert.equal(name, p.split('/').at(-2)); }
    }
  }
});

test('bad answers are refused with a clear message', () => {
  assert.throws(() => resolve({ ids: 'uuid9' }), /ids: unknown value "uuid9"/); assert.throws(() => resolve({ nope: 1 }), /Unknown answer/);
  assert.throws(() => resolve({ gitHost: 'later' }), /gitHost/);
});

test('a fresh project passes its own checks but is not ready to release', () => {
  assert.equal(check(base, '--all').blocks.length, 0); const r = check(base, '--release');
  assert.ok(ids(r).includes('launch-checklist')); assert.ok(ids(r).includes('release-docs')); assert.ok(!ids(r).includes('open-decisions'));
});

const BAD = {
  'secrets: AWS key': ['src/a.ts', `const k = "AKIA${'IOSFODNN7ABCDEFG'}"`, 'secrets'],
  'secrets: connection string': ['src/a.py', 'URL = "postgres://admin:hunter2secret@db.prod.acme.io/app"', 'secrets'],
  'secrets: hard-coded': ['src/a.go', 'apiKey := "a8f3k29dk20fk39f"\nvar password = "Sup3rS3cretPw99"', 'secrets'],
  'hard delete in SQL': ['db/migrations/2.sql', 'DELETE FROM orders WHERE id = 1;', 'hard-delete'],
  'hard delete in code': ['src/a.rb', 'db.execute("DELETE FROM public.orders WHERE id = ?", id)', 'hard-delete'],
  'code in a file that only looks like a test': ['src/latest.ts', 'db.query("DELETE FROM orders")', 'hard-delete'],
  'table with a database and schema prefix': ['db/migrations/12.sql', 'CREATE TABLE app.sales.orders (id int);', 'audit-columns'],
  'truncate': ['src/a.sql', 'TRUNCATE TABLE orders;', 'hard-delete'],
  'missing audit columns': ['db/migrations/3.sql', 'CREATE TABLE orders (\n  id uuid primary key,\n  total numeric(10, 2) check (total > 0)\n);', 'audit-columns'],
  'drop column': ['db/migrations/4.sql', 'ALTER TABLE orders DROP COLUMN note;', 'destructive-migration'],
  'rails drop': ['db/migrate/5_x.rb', 'def change\n  remove_column :orders, :note\nend', 'destructive-migration'],
};
for (const [name, [path, text, id]] of Object.entries(BAD)) test(`blocks ${name}`, () => { reset(base); put(base, path, text + '\n'); assert.ok(check(base).blocks.some((f) => f.check === id), JSON.stringify(check(base).findings)); });

const WARN = {
  'missing tenant': ['db/migrations/6.sql', `CREATE TABLE orders (id uuid, ${AUDIT.replace(', tenant_id uuid', '')});`, 'tenant-column'],
  'orm delete': ['src/a.ts', 'await prisma.order.deleteMany({ where })', 'hard-delete-orm'],
  'unlisted host': ['src/a.ts', 'fetch("https://api.razorpay.com/v1/orders")', 'external-services'],
  'unlisted variable': ['src/a.py', 'os.environ["RAZORPAY_KEY_ID"]', 'env-example'],
  'sensitive log': ['src/a.ts', 'logger.info("login", { password })', 'log-sensitive'],
  'sensitive log, interpolated': ['src/a.ts', 'console.log(`token ${accessToken}`)', 'log-sensitive'],
  'code without a test': ['src/a.ts', 'export const x = 1', 'tests-with-code'],
  'api without contract': ['services/api/routes/orders.ts', 'export const x = 1', 'contract-first'],
};
for (const [name, [path, text, id]] of Object.entries(WARN)) test(`warns on ${name}`, () => { reset(base); put(base, path, text + '\n'); const r = check(base); assert.ok(r.warns.some((f) => f.check === id), JSON.stringify(r.findings)); assert.equal(r.blocks.length, 0, JSON.stringify(r.blocks)); });

const FINE = {
  'complete table': ['db/migrations/7.sql', `CREATE TABLE IF NOT EXISTS "public"."orders" (\n id uuid,\n ${AUDIT.split(', ').join(',\n ')}\n);`],
  'camelCase columns': ['db/migrations/8.sql', 'CREATE TABLE "Order" ("id" uuid, "createdAt" t, "createdBy" t, "updatedAt" t, "updatedBy" t, "deletedAt" t, "deletedBy" t, "tenantId" t);'],
  'expiring sessions': ['src/jobs.sql', 'DELETE FROM sessions WHERE expires_at < now();'],
  'append-only table': ['db/migrations/9.sql', 'CREATE TABLE audit_events (id uuid, tenant_id uuid, at timestamptz);'],
  'commented SQL': ['db/migrations/10.sql', '-- DELETE FROM orders;\n-- CREATE TABLE x (id int);\nSELECT 1;'],
  'alembic downgrade': ['alembic/versions/1_x.py', 'def upgrade():\n    op.add_column("orders", c)\n\ndef downgrade():\n    op.drop_column("orders", "c")'],
  'goose down': ['db/migrations/11.sql', '-- +goose Up\nSELECT 1;\n-- +goose Down\nDROP TABLE orders;'],
  'http delete and map delete': ['src/a.ts', 'app.delete("/orders/:id", h); cache.delete(key); await axios.delete(url)'],
  'secret from env': ['src/a.ts', 'const password = process.env.LOG_LEVEL; const url = "postgres://user:${pw}@host/db"'],
  'local connection string': ['src/a.ts', 'const u = "postgres://postgres:postgres@localhost:5432/app"'],
  'ordinary log': ['src/a.ts', 'logger.info("Password reset email sent", { userId })'],
};
for (const [name, [path, text]] of Object.entries(FINE)) test(`allows ${name}`, () => { reset(base); put(base, path, text + '\n'); put(base, 'tests/a.test.ts', 'ok\n'); const r = check(base); assert.deepEqual(r.findings, []); });

test('an exception needs a reason, and reviewers see it', () => {
  reset(base); put(base, 'src/a.sql', 'DELETE FROM drafts; -- neev:allow hard-delete\n'); assert.equal(check(base).blocks.length, 1);
  put(base, 'src/a.sql', '-- neev:allow hard-delete -- drafts never reach a customer\nDELETE FROM drafts;\n'); const r = check(base); assert.equal(r.blocks.length, 0); assert.equal(r.allows.length, 1);
});

test('waivers work until they expire', () => {
  reset(base); const p = join(base, '.neev/config.json'); const cfg = JSON.parse(readFileSync(p)); put(base, 'src/a.sql', 'DELETE FROM drafts;\n');
  const w = (expires) => writeFileSync(p, JSON.stringify({ ...cfg, waivers: [{ check: 'hard-delete', reason: 'old code', owner: 'Asha', expires }] }));
  w('2999-01-01'); assert.equal(check(base).blocks.length, 0); w('2020-01-01'); assert.deepEqual(check(base).blocks.map((f) => f.check).sort(), ['hard-delete', 'waivers']);
});

test('git hooks: real commits are stopped and allowed', () => {
  reset(base); const commit = (m) => { run(base, 'git', ['add', '-A']); return run(base, 'git', ['commit', '-m', m]); };
  put(base, 'src/x.sql', 'DELETE FROM orders;\n'); let r = commit('feat: x'); assert.notEqual(r.code, 0); assert.match(r.out, /hard-delete/);
  put(base, 'src/x.sql', 'SELECT 1;\n'); r = commit('stuff'); assert.notEqual(r.code, 0); assert.match(r.out, /Start the message with a type/);
  r = commit('feat(orders): read orders'); assert.equal(r.code, 0, r.out);
  put(base, '.env', 'A=1\n'); run(base, 'git', ['add', '-f', '.env']); r = run(base, 'git', ['commit', '-m', 'chore: env']); assert.notEqual(r.code, 0); assert.match(r.out, /env-file/);
  run(base, 'git', ['rm', '-q', '--cached', '.env']); rmSync(join(base, '.env'));
});

test('git hooks: failing tests stop the commit; code without a test command fails', () => {
  const root = project({}, { test: 'node -e "process.exit(1)"' .replace('process.exit(1)', 'process.exit(require(\'fs\').existsSync(\'src/broken.ts\')?1:0)') });
  put(root, 'src/broken.ts', 'x\n'); run(root, 'git', ['add', '-A']); assert.notEqual(run(root, 'git', ['commit', '-m', 'feat: broken']).code, 0);
  const none = project({}, {}); put(none, 'src/a.ts', 'x\n'); run(none, 'git', ['add', '-A']); const r = run(none, 'git', ['commit', '-m', 'feat: a']); assert.notEqual(r.code, 0); assert.match(r.out, /no test command/);
});

test('CI mode compares with a base commit', () => {
  const root = project(); const b = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  put(root, 'src/x.sql', 'DELETE FROM orders;\n'); run(root, 'git', ['add', '-A']); run(root, 'git', ['commit', '--no-verify', '-qm', 'x']); assert.equal(check(root, '--base', b).blocks.length, 1);
});

test('a line that starts with "++ " does not hide the rest of the file', () => {
  reset(base); put(base, 'src/x.sql', '++ /dev/null\nDELETE FROM orders;\n'); run(base, 'git', ['add', '-A']); assert.equal(check(base, '--staged').blocks[0]?.line, 2);
});

test('checks run through a symlinked path', () => {
  reset(base); put(base, 'src/x.sql', 'DELETE FROM orders;\n'); const link = join(mkdtempSync(join(tmpdir(), 'neev-')), 'link'); symlinkSync(base, link, 'dir');
  assert.equal(run(link, 'node', [join(link, '.neev/check.mjs')]).code, 1);
});

test('the guard loads inside a host whose own path is not on disk, as in OpenCode', () => {
  const r = run(base, 'node', ['--input-type=module', '-e', `process.argv[1] = '/$bunfs/root/x'; const g = await import(${JSON.stringify(pathToFileURL(join(base, '.neev/guard.mjs')).href)}); process.exit(g.evaluate({ command: 'git push --force' }).block ? 0 : 1)`]); assert.equal(r.code, 0, r.out);
});

test('the baseline says what the checks really do', () => {
  const how = (id, strictness) => rulesFor(resolve({ strictness })).find((r) => r.id === id).how;
  assert.deepEqual(['standard', 'strict', 'advisory'].map((s) => how('CHG-01', s)), ['warn', 'block', 'warn']);
  assert.deepEqual(['standard', 'strict', 'advisory'].map((s) => how('DAT-03', s)), ['block', 'block', 'warn']);
  assert.equal(how('SEC-03', 'advisory'), 'block');
});

test('works in a git worktree', () => {
  const root = project(); const wt = join(root, '../wt'); assert.equal(run(root, 'git', ['worktree', 'add', '-q', '-b', 'f', wt]).code, 0);
  put(wt, 'src/x.sql', 'DELETE FROM orders;\n'); run(wt, 'git', ['add', '-A']); const r = run(wt, 'git', ['commit', '-m', 'feat: x']); assert.notEqual(r.code, 0); assert.match(r.out, /hard-delete/);
  const stop = run(root, 'node', ['.neev/guard.mjs'], { input: JSON.stringify({ hook_event_name: 'Stop', cwd: wt }) }); assert.equal(stop.code, 2); assert.match(stop.out, /Not finished yet/);
  assert.equal(run(root, 'node', ['.neev/guard.mjs'], { input: JSON.stringify({ hook_event_name: 'Stop', cwd: wt, stop_hook_active: true }) }).code, 0);
});

// ---------------------------------------------------------------- the agent guard
const { evaluate } = await import(pathToFileURL(join(base, '.neev/guard.mjs')));
const STOP = [
  'git commit --no-verify -m "x"', 'git commit -nm "x"', 'git add . && git commit -m "fix: x" -n', 'git push --no-verify', 'git -c core.hooksPath=/dev/null commit -m x', 'git config core.hooksPath ""',
  'git push --force', 'git push -f origin feat', 'git push origin main', 'git push origin HEAD:main', 'rm -rf /', 'rm -rf ~', 'rm -rf .', 'sudo rm -fr ./*', 'rm -r node_modules .git', 'cat .env', 'grep KEY .env.production', 'cat ./apps/web/.env.local | head',
  'psql $DB -c "DROP TABLE orders"', 'psql "$DB" <<EOF\nTRUNCATE orders;\nEOF', 'mysql -e "DELETE FROM users"', 'terraform destroy', 'terraform apply -auto-approve', 'kubectl delete namespace prod', 'npx prisma migrate reset', 'rails db:drop',
  'sed -i "s/block/off/" .neev/config.json', 'echo "" > .githooks/pre-commit', 'rm .neev/check.mjs', 'chmod -x .githooks/pre-commit', 'git checkout HEAD~1 -- .neev/config.json',
];
const GO = [
  'git commit -m "fix: never use --no-verify"', 'git commit -am "docs: explain rm -rf / and .env"', 'git commit -m "$(cat <<\'EOF\'\nfix: stop "--no-verify" and DROP TABLE\n\nmentions .env too\nEOF\n)"', 'git commit --amend --no-edit', 'git log -n 5 && git commit -m "x"', 'git push -u origin feat/main-menu', 'git push --force-with-lease origin feat',
  'rm -rf dist', 'rm -rf ./node_modules', 'rm -rf /tmp/build', 'cat .env.example', 'cp .env.example .env', 'echo ".env" >> .gitignore', 'node --env-file=.env server.js', 'docker compose --env-file .env up', 'ls -la .env', 'node .neev/check.mjs --working', 'node .neev/check.mjs --staged 2>&1 | tail -5', 'cat .neev/config.json',
  'psql $DB -c "SELECT * FROM orders"', 'psql $DB -c "DELETE FROM sessions WHERE id = 1"', 'terraform plan', 'kubectl get pods', 'grep -rn "DROP TABLE" db', 'npm test', 'gh pr create --title "x" --body "removes --no-verify"', 'ls | grep environment',
];
for (const c of STOP) test(`guard stops: ${c.split('\n')[0]}`, () => assert.equal(evaluate({ command: c }).block, true));
for (const c of GO) test(`guard allows: ${c.split('\n')[0]}`, () => { const r = evaluate({ command: c }); assert.equal(r.block, false, r.reason); });

test('guard reads every harness\'s file edits', () => {
  const sql = 'DELETE FROM orders;\n';
  const shapes = { claudeWrite: { file_path: join(base, 'src/a.sql'), content: sql }, claudeEdit: { file_path: join(base, 'src/a.sql'), old_string: 'x', new_string: sql }, openV1: { filePath: 'src/a.sql', oldString: 'x', newString: sql }, piEdit: { path: 'src/a.sql', edits: [{ oldText: 'x', newText: sql }] }, piWrite: { path: 'src/a.sql', content: sql }, codex: { command: `*** Begin Patch\n*** Add File: src/a.sql\n+${sql}*** End Patch` }, openPatch: { patchText: `*** Begin Patch\n*** Update File: src/a.sql\n@@\n-x\n+${sql}*** End Patch` } };
  for (const [n, i] of Object.entries(shapes)) assert.equal(evaluate(i, { cwd: base }).block, true, n);
});
test('guard protects the rules and env files but lets agents work', () => {
  for (const p of ['.neev/config.json', '.githooks/pre-commit', '.claude/settings.json', '.codex/hooks.json', '.opencode/plugins/neev.js', '.pi/extensions/neev.ts', '.env', 'apps/web/.env.local']) assert.equal(evaluate({ path: p, content: 'x' }).block, true, p);
  for (const p of ['.env.example', 'src/a.ts', 'AGENTS.md', '.claude/skills/other/SKILL.md', 'docs/decisions/0099-x.md']) assert.equal(evaluate({ path: p, content: 'x' }).block, false, p);
  assert.equal(evaluate({ path: '.env' }).block, true); assert.equal(evaluate({ path: '.neev/config.json' }).block, false);
  assert.equal(evaluate({ path: 'src/a.sql', content: '-- neev:allow hard-delete -- because I said so\nDELETE FROM orders;' }).block, true);
  for (const x of [undefined, null, {}, { pattern: '*.ts' }, { path: 5 }]) assert.equal(evaluate(x).block, false);
});

// ---------------------------------------------------------------- lifecycle
test('decide closes an open decision and updates the rest', () => {
  const root = project({ deletePolicy: 'later', ids: 'later' }); assert.equal(check(root, '--release').findings.filter((f) => f.check === 'open-decisions').length, 2);
  assert.match(readFileSync(join(root, '.agents/skills/neev-change-database-schema/SKILL.md'), 'utf8'), /Not decided yet/);
  const r = run(root, 'node', [BIN, 'decide', '--set', 'deletePolicy=hard,ids=uuidv7']); assert.equal(r.code, 0, r.out); assert.equal(check(root, '--release').findings.filter((f) => f.check === 'open-decisions').length, 0);
  assert.equal(JSON.parse(readFileSync(join(root, '.neev/config.json'))).softDelete, false); const s = readFileSync(join(root, '.agents/skills/neev-change-database-schema/SKILL.md'), 'utf8'); assert.match(s, /UUIDv7/); assert.ok(!s.includes('deleted_at'));
  assert.equal(check(root, '--all').blocks.length, 0); assert.match(readFileSync(join(root, 'docs/decisions/0004-record-identifiers.md'), 'utf8'), /\*\*Status:\*\* Accepted/);
});

test('sync keeps what people changed', () => {
  const root = project(); appendFileSync(join(root, 'AGENTS.md'), '\n## Ours\n'); const p = join(root, '.neev/config.json'); const cfg = JSON.parse(readFileSync(p)); cfg.checks['tests-with-code'] = 'block'; cfg.commands.lint = 'mine'; writeFileSync(p, JSON.stringify(cfg));
  const s = '.agents/skills/neev-build-ui-screen/SKILL.md'; appendFileSync(join(root, s), '\nTeam note\n'); const r = run(root, 'node', [BIN, 'sync']); assert.equal(r.code, 0, r.out); assert.match(r.out, /neev-build-ui-screen/);
  assert.match(readFileSync(join(root, 'AGENTS.md'), 'utf8'), /## Ours/); assert.match(readFileSync(join(root, s), 'utf8'), /Team note/); const now = JSON.parse(readFileSync(p)); assert.equal(now.checks['tests-with-code'], 'block'); assert.equal(now.commands.lint, 'mine');
});

test('an existing repo keeps its files', () => {
  const dir = mkdtempSync(join(tmpdir(), 'neev-')); run(dir, 'git', ['init', '-q']);
  const mine = { 'README.md': '# Mine\n', 'AGENTS.md': '# Agent notes\n\nUse tabs.\n', '.gitignore': 'dist/\n', '.claude/settings.json': JSON.stringify({ model: 'x', hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'mine.sh' }] }] } }), 'package.json': JSON.stringify({ scripts: { test: 'vitest', dev: 'next dev' }, dependencies: { next: '1' } }) };
  for (const [p, t] of Object.entries(mine)) put(dir, p, t); const r = run(dir, 'node', [BIN, 'init', '.', '--yes']); assert.equal(r.code, 0, r.out);
  assert.equal(readFileSync(join(dir, 'README.md'), 'utf8'), mine['README.md']); assert.match(readFileSync(join(dir, 'AGENTS.md'), 'utf8'), /Use tabs\.[\s\S]*neev:start/);
  const set = JSON.parse(readFileSync(join(dir, '.claude/settings.json'))); assert.equal(set.model, 'x'); assert.equal(set.hooks.PreToolUse.length, 2); const cfg = JSON.parse(readFileSync(join(dir, '.neev/config.json'))); assert.equal(cfg.commands.test, 'npm run test'); assert.match(readFileSync(join(dir, '.gitignore'), 'utf8'), /^dist\/[\s\S]*\.env$/m);
  assert.match(run(dir, 'node', [BIN, 'init', '.', '--yes']).out, /already uses Neev/);
});

test('an existing repo is told about old violations', () => {
  const dir = mkdtempSync(join(tmpdir(), 'neev-')); run(dir, 'git', ['init', '-q']); put(dir, 'src/old.sql', 'DELETE FROM orders;\n'); run(dir, 'git', ['add', '-A']); run(dir, 'git', ['commit', '-qm', 'old']);
  assert.match(run(dir, 'node', [BIN, 'init', '.', '--yes']).out, /already breaks 1 blocking rule \(hard-delete\)/);
});

test('guard finishes well inside the 20 s hook timeout on huge input', () => { const t = Date.now(); evaluate({ command: `git ${'commit push '.repeat(4000)}` }); evaluate({ command: `echo ${'a '.repeat(50000)}` }); assert.ok(Date.now() - t < 10000, `${Date.now() - t} ms`); });

test('init tells the lead what only a person can do', () => { const dir = mkdtempSync(join(tmpdir(), 'neev-')); const r = run(dir, 'node', [BIN, 'init', 'x', '--yes']); assert.match(r.out, /Approve the guard/); assert.match(r.out, /"baseline" CI job required/); });

test('dry run writes nothing', () => { const dir = mkdtempSync(join(tmpdir(), 'neev-')); assert.equal(run(dir, 'node', [BIN, 'init', join(dir, 'x'), '--yes', '--dry-run']).code, 0); assert.ok(!existsSync(join(dir, 'x'))); });
