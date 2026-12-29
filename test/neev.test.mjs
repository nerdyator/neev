import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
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
      if (p.endsWith('SKILL.md')) { const [, name] = /^---\nname: ([a-z0-9-]{1,64})\ndescription: .{20,1024}\n---/.exec(f.text) ?? []; assert.equal(name, p.split('/').at(-2)); assert.ok(!/: | #/.test(/^description: (.*)$/m.exec(f.text)[1]), `${p}: a colon or hash breaks strict YAML`); }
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
  'split delete': ['db/migrations/13.sql', 'SELECT 1;\nDELETE -- old rows\n\nFROM\n  orders\nWHERE id = 1;', 'hard-delete'],
  'split delete in code': ['src/a.ts', 'const files = "src/*";\nawait db.query(`\n  delete\n  from public.orders\n  where id = $1`, [id]); /* x */', 'hard-delete'],
  'split truncate': ['src/a.sql', 'TRUNCATE\n  TABLE\n  orders;', 'hard-delete'],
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

test('contract check looks at routes, not at everything under services/api', () => {
  for (const [p, want] of [['services/api/src/price.ts', false], ['services/api/src/modules/orders/orders.controller.ts', true], ['apps/web/app/api/pay/route.ts', true], ['services/api/src/http/api/orders.ts', true]]) { reset(base); put(base, p, 'export const x = 1\n'); assert.equal(ids(check(base)).includes('contract-first'), want, p); }
  const root = project(); const p = join(root, '.neev/config.json'); const cfg = JSON.parse(readFileSync(p)); cfg.paths.api = ['**/api/**', '**/mine/**']; writeFileSync(p, JSON.stringify(cfg)); run(root, 'node', [BIN, 'sync']); const now = JSON.parse(readFileSync(p)).paths.api; assert.ok(!now.includes('**/api/**')); assert.ok(now.includes('**/mine/**')); assert.ok(now.includes('**/pages/api/**'));
});

const FINE = {
  'complete table': ['db/migrations/7.sql', `CREATE TABLE IF NOT EXISTS "public"."orders" (\n id uuid,\n ${AUDIT.split(', ').join(',\n ')}\n);`],
  'camelCase columns': ['db/migrations/8.sql', 'CREATE TABLE "Order" ("id" uuid, "createdAt" t, "createdBy" t, "updatedAt" t, "updatedBy" t, "deletedAt" t, "deletedBy" t, "tenantId" t);'],
  'expiring sessions': ['src/jobs.sql', 'DELETE FROM sessions WHERE expires_at < now();'],
  'expiring sessions, split': ['src/jobs.sql', 'DELETE\nFROM sessions\nWHERE expires_at < now();\nTRUNCATE TABLE\n  sessions;'],
  'split delete in a down migration': ['db/migrations/14.sql', '-- +goose Up\nSELECT 1;\n-- +goose Down\nDELETE\nFROM orders;\nTRUNCATE\n  orders;'],
  'split delete in SQL comments': ['db/migrations/15.sql', '-- DELETE\n-- FROM orders;\n/*\nDELETE\nFROM orders;\n*/\nSELECT 1; -- DELETE\n'],
  'trigger and grant on truncate': ['db/migrations/16.sql', 'CREATE TRIGGER t BEFORE TRUNCATE\n  ON orders EXECUTE FUNCTION f();\nGRANT SELECT, TRUNCATE\n  ON orders TO app;'],
  'split delete in prose and comments': ['src/a.tsx', '/* DELETE\nFROM orders */\n// we never delete\n// from orders\nexport const A = () => <p className="truncate\n  flex">You can delete\n  from the list</p>;'],
  'split delete in a docstring': ['src/a.py', 'def f():\n    """Rows that people delete\n    from orders stay for a year.\n    """'],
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

test('a split hard delete points at the statement and can be allowed or waived', () => {
  const hits = (r) => r.blocks.filter((f) => f.check === 'hard-delete').map((f) => f.line);
  reset(base); put(base, 'src/a.sql', 'SELECT 1;\n\nDELETE\nFROM drafts;\nDELETE FROM orders;\nTRUNCATE TABLE\n  carts;\n'); assert.deepEqual(hits(check(base)).sort(), [3, 5, 6]);
  put(base, 'src/a.sql', '-- neev:allow hard-delete -- drafts never reach a customer\nDELETE\nFROM drafts;\n'); assert.deepEqual(hits(check(base)), []);
  put(base, 'src/a.sql', 'DELETE\nFROM drafts; -- neev:allow hard-delete -- drafts never reach a customer\n'); assert.deepEqual(hits(check(base)), []);
  put(base, 'src/a.sql', '-- neev:allow hard-delete\nDELETE\nFROM drafts;\n'); assert.deepEqual(hits(check(base)), [2]);
  const p = join(base, '.neev/config.json'); const cfg = JSON.parse(readFileSync(p)); writeFileSync(p, JSON.stringify({ ...cfg, waivers: [{ check: 'hard-delete', reason: 'old code', owner: 'Asha', expires: '2999-01-01' }] })); assert.deepEqual(hits(check(base)), []); reset(base);
});

test('a split hard delete is reported when one of its lines changed, and not when only its neighbours did', () => {
  const root = project(); const p = 'src/a.sql'; const old = 'SELECT 1;\nDELETE\nFROM orders\nWHERE id = 1;\n';
  put(root, p, old); run(root, 'git', ['add', '-A']); assert.equal(run(root, 'git', ['commit', '--no-verify', '-qm', 'old']).code, 0);
  const lines = (text) => { put(root, p, text); run(root, 'git', ['add', '-A']); return check(root, '--staged').blocks.map((f) => [f.check, f.line]); };
  assert.deepEqual(lines(old.replace('FROM orders', 'FROM invoices')), [['hard-delete', 2]]);
  assert.deepEqual(lines(old.replace('SELECT 1', 'SELECT 2').replace('id = 1', 'id = 2')), []);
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

test('git hooks: committed as executable, also from Windows', () => {
  const modes = (root) => run(root, 'git', ['ls-files', '-s', '.githooks']).out.trim().split('\n').map((l) => l.slice(0, 6)); const root = project(); assert.deepEqual(modes(root), ['100755', '100755', '100755']);
  run(root, 'git', ['update-index', '--chmod=-x', '.githooks/pre-commit']); if (process.platform === 'win32') { assert.equal(run(root, 'node', [BIN, 'sync']).code, 0); assert.deepEqual(modes(root), ['100755', '100755', '100755'], 'sync repairs an older project'); }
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
  assert.match(run(link, 'node', [join(link, '.neev/coverage.mjs')]).out, /No coverage report yet/);
});

test('the guard loads inside a host whose own path is not on disk, as in OpenCode', () => {
  const r = run(base, 'node', ['--input-type=module', '-e', `process.argv[1] = '/$bunfs/root/x'; const g = await import(${JSON.stringify(pathToFileURL(join(base, '.neev/guard.mjs')).href)}); process.exit(g.evaluate({ command: 'git push --force' }).block ? 0 : 1)`]); assert.equal(r.code, 0, r.out);
});

test('the baseline says what the checks really do', () => {
  const how = (id, strictness) => rulesFor(resolve({ strictness })).find((r) => r.id === id).how;
  assert.deepEqual(['standard', 'strict', 'advisory'].map((s) => how('CHG-01', s)), ['warn', 'block', 'warn']);
  assert.deepEqual(['standard', 'strict', 'advisory'].map((s) => how('DAT-03', s)), ['block', 'block', 'warn']);
  assert.equal(how('SEC-03', 'advisory'), 'block'); for (const id of ['ARC-03', 'TST-02', 'OPS-03', 'PRO-03']) assert.equal(how(id, 'advisory'), 'warn', id);
});

test('works in a git worktree', () => {
  const root = project(); const wt = join(root, '../wt'); assert.equal(run(root, 'git', ['worktree', 'add', '-q', '-b', 'f', wt]).code, 0);
  put(wt, 'src/x.sql', 'DELETE FROM orders;\n'); run(wt, 'git', ['add', '-A']); const r = run(wt, 'git', ['commit', '-m', 'feat: x']); assert.notEqual(r.code, 0); assert.match(r.out, /hard-delete/);
  const stop = run(root, 'node', ['.neev/guard.mjs'], { input: JSON.stringify({ hook_event_name: 'Stop', cwd: wt }) }); assert.equal(stop.code, 2); assert.match(stop.out, /Not finished yet/);
  assert.equal(run(root, 'node', ['.neev/guard.mjs'], { input: JSON.stringify({ hook_event_name: 'Stop', cwd: wt, stop_hook_active: true }) }).code, 0);
});

// ---------------------------------------------------------------- modules
const M = 'services/api/src/modules/billing/pay';
const REACH = {
  'relative path': [`${M}.ts`, "import { repo } from '../orders/repo'"], 'path alias': [`${M}.ts`, "import type { Row } from '@/modules/orders/db/rows'"], 'multi-line import': [`${M}.ts`, "} from '../orders/internal/repo.js'"], require: [`${M}.js`, "const r = require('../orders/repo')"],
  'python relative': [`${M}.py`, 'from ..orders.repo import get_order'], 'python absolute': [`${M}.py`, 'from app.modules.orders.repo import get_order'], java: ['src/main/java/shop/modules/billing/Pay.java', 'import shop.modules.orders.internal.OrderRepo;'],
  go: ['internal/modules/billing/pay.go', '\t"shop/internal/modules/orders/store"'], rust: ['src/modules/billing/pay.rs', 'use crate::modules::orders::repo::Order;'], csharp: ['src/Modules/Billing/Pay.cs', 'using Shop.Modules.Orders.Data;'], php: ['src/Modules/Billing/Pay.php', 'use App\\Modules\\Orders\\Repo;'],
};
for (const [name, [path, text]] of Object.entries(REACH)) test(`module boundary: stops ${name}`, () => { reset(base); put(base, path, text + '\n'); const f = check(base).blocks.find((x) => x.check === 'module-boundary'); assert.ok(f, JSON.stringify(check(base).findings)); assert.match(f.message, /billing" reaches into "orders/i); });
const STAY = {
  'exports file': [`${M}.ts`, "import { getOrder } from '../orders/exports'"], 'exports folder': [`${M}.ts`, "import { getOrder } from '@/modules/orders/exports/queries'"], 'module root': [`${M}.ts`, "import { getOrder } from '../orders'"], 'nest module': [`${M}.ts`, "import { OrdersModule } from '../orders/orders.module'"], 'own files': [`${M}.ts`, "import { x } from './repo'\nimport { y } from '../billing/deep/z'"], shared: [`${M}.ts`, "import { money } from '../shared/money'"], packages: [`${M}.ts`, "import x from 'node_modules/orders/repo'\nimport { modules } from 'webpack'"],
  'java exports': ['src/main/java/shop/modules/billing/Pay.java', 'import shop.modules.orders.exports.OrderApi;'], 'python exports': [`${M}.py`, 'from ..orders.exports import get_order'], 'not an import': [`${M}.ts`, "const doc = 'see modules/orders/repo'"], 'code outside modules': ['services/api/src/main.ts', "import { r } from './modules/orders/repo'"],
};
for (const [name, [path, text]] of Object.entries(STAY)) test(`module boundary: allows ${name}`, () => { reset(base); put(base, path, text + '\n'); assert.ok(!ids(check(base)).includes('module-boundary'), JSON.stringify(check(base).findings)); });

// ---------------------------------------------------------------- containers
const D = (...l) => ['docker/x.Dockerfile', l.join('\n')], K = (...l) => ['compose.extra.yaml', ['services:', '  x:', ...l.map((y) => `    ${y}`)].join('\n')];
const BOX = { 'database port': [K('ports:', '  - "5432:5432"'), 'container-unsafe'], 'port from a variable': [K('ports:', '  - "${P:-6379}:6379"'), 'container-unsafe'], privileged: [K('privileged: true'), 'container-unsafe'], 'docker socket': [K('volumes:', '  - /var/run/docker.sock:/var/run/docker.sock'), 'container-unsafe'], 'env file in image': [D('FROM a:1', 'COPY .env /app/', 'USER 1000'), 'container-unsafe'], 'secret in image': [D('FROM a:1', 'ENV API_TOKEN=abc', 'USER 1000'), 'container-unsafe'], latest: [K('image: redis:latest'), 'container-hygiene'], untagged: [D('FROM node', 'USER node'), 'container-hygiene'], root: [D('FROM a:1 AS b', 'USER 1000', 'FROM a:1', 'CMD x'), 'container-hygiene'] };
for (const [name, [[path, text], id]] of Object.entries(BOX)) test(`containers: finds ${name}`, () => { reset(base); put(base, path, text + '\n'); assert.deepEqual([...new Set(ids(check(base)))], [id], JSON.stringify(check(base).findings)); });
const BOXOK = { 'laptop-only port': K('ports:', '  - "127.0.0.1:5432:5432"'), 'web port': K('ports:', '  - "80:80"'), 'pinned and variable images': K('image: ${R:-local}/x:${TAG}'), 'multi-stage': D('FROM node:24 AS build', 'FROM build AS test', 'FROM gcr.io/distroless/nodejs24:nonroot', 'COPY --from=build /a /a'), 'build arg from outside': D('FROM a:1', 'ARG NPM_TOKEN', 'COPY .env.example /x', 'USER 1000'), 'digest and scratch': D('FROM a@sha256:abc AS b', 'FROM scratch', 'USER 1000') };
for (const [name, [path, text]] of Object.entries(BOXOK)) test(`containers: allows ${name}`, () => { reset(base); put(base, path, text + '\n'); assert.deepEqual(check(base).findings, []); });

const compose = spawnSync('docker', ['compose', 'version']).status === 0;
test('every mix of apps gives a valid compose setup', { skip: !compose && 'Docker Compose is not installed' }, () => {
  for (const kinds of [['web'], ['api'], ['worker'], ['web', 'api'], ['api', 'worker'], ['web', 'worker'], ['web', 'mobile', 'api', 'worker', 'ai']]) for (const layout of ['monorepo', 'single']) for (const datastore of ['sql', 'document', 'none']) for (const architecture of ['modular', 'services']) {
    const files = render(resolve({ name: 'My "Shop" 2!', kinds, layout, datastore, architecture }), { date: '2026-01-01' }); const dir = mkdtempSync(join(tmpdir(), 'neev-c-')); const at = `${kinds} ${layout} ${datastore} ${architecture}`;
    for (const [p, f] of Object.entries(files)) if (/^(compose|docker\/|\.env\.example)/.test(p)) put(dir, p === '.env.example' ? '.env' : p, f.text);
    for (const args of [['-f', 'compose.yaml'], []]) { const r = run(dir, 'docker', ['compose', ...args, 'config', '--format', 'json']); assert.equal(r.code, 0, `${at}: ${r.out}`); const c = JSON.parse(r.out.slice(r.out.indexOf('{'))); for (const [n, s] of Object.entries(c.services)) { if (s.build) assert.ok(existsSync(join(dir, s.build.dockerfile)), `${at}: ${n}`); if (args.length && n !== 'proxy') assert.ok(!s.ports, `${at}: ${n} is public`); const img = s.image; if (img.startsWith('local/')) assert.ok(Object.values(c.services).some((x) => x.build && x.image === img), `${at}: nothing builds ${img}`); } }
  }
});
test('no container files, rules or skill when they do not apply', () => {
  for (const a of [{ kinds: ['mobile'] }, { kinds: ['library'] }, { kinds: ['api'], runtime: 'platform' }, { kinds: ['api'], runtime: 'later' }]) { const f = render(resolve(a), { date: '2026-01-01' }); assert.ok(!Object.keys(f).some((p) => /compose|docker/i.test(p)), JSON.stringify(a)); }
  const simple = render(resolve({ kinds: ['api'], architecture: 'simple' }), { date: '2026-01-01' }); assert.ok(!simple['docs/architecture/modules.md']); assert.ok(!simple['docs/baseline.md'].text.includes('ARC-03'));
});

// ---------------------------------------------------------------- feature briefs, brand, coverage
const branded = project({ name: 'FarmShop', kinds: ['web', 'api'], audiences: ['admin', 'agency'], whiteLabel: 'theme' });
const brief = (status = 'Frozen 2026-12-25, Asha', over = {}) => { const v = { in: 'CSV export of orders', not: 'PDF', plans: 'Pro, Agency', admin: 'No change', agency: 'Exports per client', ...over }; return `# Feature: export\n\n- **Status:** ${status}\n- **Module:** orders\n\n## Outcome\n\nSellers can export orders.\n\n## Scope\n\n- **In:** ${v.in}\n- **Not in:** ${v.not}\n- **Sub-modules and screens:**\n  - Orders list\n\n## Who gets it\n\n- **Plans or account types:** ${v.plans}\n- **What the others see instead:** An upgrade note\n\n## Effect on other panels\n\n- **Admins and support:** ${v.admin}\n- **Agencies:** ${v.agency}\n\n## Permissions\n\n- **Who may see it, and who may change it:** Owners\n\n## Language and brand\n\n- **Texts people receive (email, SMS, push, errors):** One email\n- **What a white-label customer sees:** Their logo\n\n## Alerts\n\n- **What counts as an alert, and which channel gets it:** Failed exports, #orders\n\n## Scope changes\n\n| Date | What changed | Why | Effect on the plan | Agreed by |\n| --- | --- | --- | --- | --- |\n${v.row ?? ''}`; };
const F = 'docs/features/export.md'; const briefs = (root) => check(root).findings.filter((f) => f.check === 'feature-brief').map((f) => f.message);

test('brief: a draft may have gaps, a frozen one may not', () => {
  reset(branded); put(branded, F, readFileSync(join(branded, 'docs/features/template.md'), 'utf8')); assert.deepEqual(briefs(branded), []);
  put(branded, F, brief()); assert.deepEqual(briefs(branded), []);
  put(branded, F, brief(undefined, { plans: '', agency: '' })); assert.equal(briefs(branded).length, 2); assert.match(briefs(branded).join(), /Plans or account types.*Agencies/);
  put(branded, F, brief('Live', { plans: '' })); assert.equal(briefs(branded).length, 1); put(branded, F, brief().replace(/## Effect on other panels[\s\S]*?(?=## Permissions)/, '')); assert.match(briefs(branded).join(), /Effect on other panels/);
  put(branded, F, '# Feature\n'); assert.match(briefs(branded).join(), /no status/);
});
test('brief: a frozen scope changes only with a record', () => {
  const root = project({ kinds: ['web', 'api'], audiences: ['admin', 'agency'] }); put(root, F, brief()); run(root, 'git', ['add', '-A']); const c = run(root, 'git', ['commit', '-m', 'docs: freeze export']); assert.equal(c.code, 0, c.out); const b = run(root, 'git', ['rev-parse', 'HEAD']).out.trim();
  put(root, F, brief('Building', { in: 'CSV and Excel' })); assert.match(briefs(root).join(), /not recorded/); run(root, 'git', ['add', '-A']); assert.notEqual(run(root, 'git', ['commit', '-m', 'docs: x']).code, 0);
  put(root, F, brief('Draft')); assert.match(briefs(root).join(), /back to draft/); put(root, F, brief('Live', { admin: 'New report' })); assert.deepEqual(briefs(root), []);
  put(root, F, brief('Building', { in: 'CSV and Excel', row: '| 2026-12-28 | Excel too | Two big customers | Three more days | Asha |\n' })); assert.deepEqual(briefs(root), []); run(root, 'git', ['add', '-A']); assert.equal(run(root, 'git', ['commit', '-m', 'docs: add excel']).code, 0); assert.equal(check(root, '--base', b).blocks.length, 0);
  put(root, F, brief('Building', { in: 'CSV, Excel and PDF', row: '| 2026-12-28 | Excel too | Two big customers | Three more days | Asha |\n' })); assert.match(briefs(root).join(), /not recorded/);
});
test('brief: Windows line endings do not change the result', () => {
  const root = project({ kinds: ['web', 'api'], audiences: ['admin', 'agency'] }); const crlf = (t) => t.replace(/\n/g, '\r\n'); put(root, F, crlf(brief())); assert.deepEqual(briefs(root), []);
  put(root, F, brief()); run(root, 'git', ['add', '-A']); assert.equal(run(root, 'git', ['commit', '-m', 'docs: freeze export']).code, 0); put(root, F, crlf(brief('Building'))); assert.deepEqual(briefs(root), []);
  put(root, F, crlf(brief('Building', { in: 'CSV and Excel' }))); assert.match(briefs(root).join(), /not recorded/);
});
test('brand name in code is reported only for white label', () => {
  reset(branded); const says = (t, p = 'apps/web/Header.tsx') => { put(branded, p, t + '\n'); put(branded, 'tests/a.test.ts', '1\n'); return ids(check(branded)); };
  for (const t of ['const title = "Welcome to FarmShop"', '<h1>Hello from FarmShop today</h1>', "subject: 'Your FarmShop order'"]) assert.deepEqual(says(t), ['brand-in-code'], t);
  for (const t of ['import x from "@FarmShop/ui"', 'const FarmShopClient = 1 // FarmShop', 'const p = "/srv/FarmShop/data"', 'title: t("welcome", { brand })', 'const s = "FarmShopping"']) assert.deepEqual(says(t), [], t);
  reset(base); put(base, 'src/a.ts', 'const t = "Welcome to app"\n'); assert.ok(!ids(check(base)).includes('brand-in-code'));
});

const cov = (root, ...a) => run(root, 'node', ['.neev/coverage.mjs', ...a]);
const REPORTS = {
  lcov: ['coverage/lcov.info', 'TN:\nSF:src/a.ts\nDA:1,1\nDA:2,0\nDA:3,4\nDA:4,0\nend_of_record\n'],
  cobertura: ['coverage.xml', '<?xml version="1.0"?>\n<coverage line-rate="0.5"><packages><package name="."><classes><class name="a.ts" filename="src/a.ts"><lines><line number="1" hits="1"/><line number="2" hits="0"/><line number="3" hits="2"/><line number="4" hits="0"/></lines></class></classes></package></packages></coverage>'],
  jacoco: ['build/reports/jacoco.xml', '<?xml version="1.0"?><report name="x"><package name="src"><sourcefile name="a.ts"><line nr="1" mi="0" ci="3"/><line nr="2" mi="2" ci="0"/><line nr="3" mi="0" ci="1"/><line nr="4" mi="1" ci="0"/></sourcefile></package></report>'],
  clover: ['clover.xml', '<?xml version="1.0"?><coverage generated="1"><project timestamp="1"><file name="a.ts" path="src/a.ts"><line num="1" type="stmt" count="1"/><line num="2" type="stmt" count="0"/><line num="3" type="stmt" count="1"/><line num="4" type="stmt" count="0"/></file></project></coverage>'],
  go: ['coverage.out', 'mode: set\nexample.com/shop/src/a.ts:1.1,1.9 1 1\nexample.com/shop/src/a.ts:2.1,2.9 1 0\nexample.com/shop/src/a.ts:3.1,3.9 1 1\nexample.com/shop/src/a.ts:4.1,4.9 1 0\n'],
};
for (const [kind, [path, text]] of Object.entries(REPORTS)) test(`coverage reads ${kind}`, () => { reset(branded); put(branded, 'src/a.ts', '1\n2\n3\n4\n'); run(branded, 'git', ['add', '-N', 'src/a.ts']); put(branded, path, text); const r = cov(branded); rmSync(join(branded, path)); assert.equal(r.code, 0, r.out); assert.match(r.out, /Coverage: 50% in total.*Changed lines: 50% of 4/); assert.match(r.out, /src\/a\.ts:2,4/); });
test('coverage: the floor blocks, a missing report blocks only with a floor, untested new files are named', () => {
  const root = project(); const p = join(root, '.neev/config.json'); const cfg = JSON.parse(readFileSync(p)); const floor = (n) => writeFileSync(p, JSON.stringify({ ...cfg, coverage: { ...cfg.coverage, floor: n } }));
  let r = cov(root); assert.equal(r.code, 0); assert.match(r.out, /No coverage report yet/); floor(80); assert.equal(cov(root).code, 1);
  put(root, 'src/a.ts', '1\n2\n3\n4\n'); put(root, 'src/b.ts', 'x\n'); run(root, 'git', ['add', '-A']); run(root, 'git', ['commit', '-qm', 'feat: a', '--no-verify']); put(root, ...REPORTS.lcov);
  r = cov(root, '--base', 'HEAD~1'); assert.equal(r.code, 1); assert.match(r.out, /fell to 50%, below the floor of 80%/); assert.match(r.out, /no test loads it: src\/b\.ts/); floor(50); assert.equal(cov(root, '--base', 'HEAD~1').code, 0);
});

// ---------------------------------------------------------------- the agent guard
const { evaluate } = await import(pathToFileURL(join(base, '.neev/guard.mjs')));
const STOP = [
  'git commit --no-verify -m "x"', 'git commit -nm "x"', 'git add . && git commit -m "fix: x" -n', 'git push --no-verify', 'git -c core.hooksPath=/dev/null commit -m x', 'git config core.hooksPath ""',
  'git push --force', 'git push -f origin feat', 'git push origin main', 'git push origin HEAD:main', 'rm -rf /', 'rm -rf ~', 'rm -rf .', 'sudo rm -fr ./*', 'rm -r node_modules .git', 'cat .env', 'grep KEY .env.production', 'cat ./apps/web/.env.local | head',
  'psql $DB -c "DROP TABLE orders"', 'psql "$DB" <<EOF\nTRUNCATE orders;\nEOF', 'mysql -e "DELETE FROM users"', 'terraform destroy', 'terraform apply -auto-approve', 'kubectl delete namespace prod', 'npx prisma migrate reset', 'rails db:drop',
  'bash -c "git commit --no-verify -m x"', 'cd app && sudo git push -uf origin feat', 'git push origin :main', 'docker compose down -v', 'docker compose -f compose.yaml down --volumes', 'docker volume rm shop_db-data', 'docker system prune -af --volumes', 'npx terraform destroy -target=x',
  'sed -i "s/block/off/" .neev/config.json', 'echo "" > .githooks/pre-commit', 'rm .neev/check.mjs', 'chmod -x .githooks/pre-commit', 'git checkout HEAD~1 -- .neev/config.json',
];
const GO = [
  'git commit -m "fix: never use --no-verify"', 'git commit -am "docs: explain rm -rf / and .env"', 'git commit -m "$(cat <<\'EOF\'\nfix: stop "--no-verify" and DROP TABLE\n\nmentions .env too\nEOF\n)"', 'git commit --amend --no-edit', 'git log -n 5 && git commit -m "x"', 'git push -u origin feat/main-menu', 'git push --force-with-lease origin feat',
  'rm -rf dist', 'rm -rf ./node_modules', 'rm -rf /tmp/build', 'cat .env.example', 'cp .env.example .env', 'echo ".env" >> .gitignore', 'node --env-file=.env server.js', 'docker compose --env-file .env up', 'ls -la .env', 'node .neev/check.mjs --working', 'node .neev/check.mjs --staged 2>&1 | tail -5', 'cat .neev/config.json',
  'docker compose up -d --build --wait', 'docker compose down', 'docker compose logs -f api', 'docker volume ls', 'docker system prune -f', 'docker run -v /tmp:/x a:1', 'git push origin main-menu', 'git log --oneline -n 5 main', 'bash -c "git commit -m x"',
  'psql $DB -c "SELECT * FROM orders"', 'psql $DB -c "DELETE FROM sessions WHERE id = 1"', 'terraform plan', 'kubectl get pods', 'grep -rn "DROP TABLE" db', 'npm test', 'gh pr create --title "x" --body "removes --no-verify"', 'ls | grep environment',
];
for (const c of STOP) test(`guard stops: ${c.split('\n')[0]}`, () => assert.equal(evaluate({ command: c }).block, true));
for (const c of GO) test(`guard allows: ${c.split('\n')[0]}`, () => { const r = evaluate({ command: c }); assert.equal(r.block, false, r.reason); });

test('guard reads every harness\'s file edits', () => {
  const sql = 'DELETE FROM orders;\n';
  const shapes = { claudeWrite: { file_path: join(base, 'src/a.sql'), content: sql }, claudeEdit: { file_path: join(base, 'src/a.sql'), old_string: 'x', new_string: sql }, openV1: { filePath: 'src/a.sql', oldString: 'x', newString: sql }, piEdit: { path: 'src/a.sql', edits: [{ oldText: 'x', newText: sql }] }, piWrite: { path: 'src/a.sql', content: sql }, codex: { command: `*** Begin Patch\n*** Add File: src/a.sql\n+${sql}*** End Patch` }, openPatch: { patchText: `*** Begin Patch\n*** Update File: src/a.sql\n@@\n-x\n+${sql}*** End Patch` } };
  for (const [n, i] of Object.entries(shapes)) assert.equal(evaluate(i, { cwd: base }).block, true, n);
});
test('guard: only a person freezes a brief', () => {
  reset(base); assert.equal(evaluate({ path: F, content: brief('Draft') }).block, false); assert.equal(evaluate({ path: F, content: brief() }).block, true); put(base, F, brief('Draft')); assert.equal(evaluate({ path: F, edits: [{ oldText: '- **Status:** Draft', newText: '- **Status:** Frozen 2026-12-25' }] }).block, true);
  put(base, F, brief()); assert.equal(evaluate({ path: F, content: brief('Frozen', { row: '| a | b | c | d | e |' }) }).block, false); assert.equal(evaluate({ path: 'docs/features/README.md', content: '- **Status:** Frozen' }).block, false); reset(base);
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
  assert.equal(check(root, '--all').blocks.length, 0); assert.match(readFileSync(join(root, 'docs/decisions', readdirSync(join(root, 'docs/decisions')).find((f) => f.endsWith('-record-identifiers.md'))), 'utf8'), /\*\*Status:\*\* Accepted/);
});

test('a project from 0.1.0 is asked the new questions, not given silent defaults', () => {
  const root = project({ kinds: ['web', 'api'], tenancy: 'single' }); const p = join(root, '.neev/answers.json'); const a = JSON.parse(readFileSync(p)); delete a.architecture; delete a.runtime; writeFileSync(p, JSON.stringify(a));
  const cp = join(root, '.neev/config.json'); const cfg = JSON.parse(readFileSync(cp)); delete cfg.modules; for (const k of ['module-boundary', 'container-unsafe', 'container-hygiene']) delete cfg.checks[k]; cfg.commands = { setup: '', dev: '', lint: '', test: 'node -e 0', testFull: '', build: '', deployLocal: '' }; cfg.releaseDocs = cfg.releaseDocs.filter((x) => !/modules|compose|docker/.test(x)); writeFileSync(cp, JSON.stringify(cfg));
  const dir = join(root, 'docs/decisions'); for (const f of readdirSync(dir)) if (/backend-architecture|how-it-runs/.test(f)) rmSync(join(dir, f)); for (const f of ['compose.yaml', 'compose.override.yaml', 'docker', '.dockerignore', 'docs/architecture/modules.md', '.agents/skills/neev-add-or-change-module', '.agents/skills/neev-change-docker-setup']) rmSync(join(root, f), { recursive: true });
  const before = readdirSync(dir).length; let r = run(root, 'node', [BIN, 'sync']); assert.equal(r.code, 0, r.out); assert.equal(readdirSync(dir).length, before + 2); assert.ok(!existsSync(join(root, 'compose.yaml'))); const nums = readdirSync(dir).map((f) => f.slice(0, 4)).filter((x) => /\d/.test(x)); assert.equal(new Set(nums).size, nums.length);
  assert.equal(check(root, '--release').findings.filter((f) => f.check === 'open-decisions').length, 2);
  r = run(root, 'node', [BIN, 'decide', '--set', 'architecture=modular,runtime=compose']); assert.equal(r.code, 0, r.out); assert.ok(existsSync(join(root, 'compose.yaml'))); assert.ok(existsSync(join(root, 'docs/architecture/modules.md'))); assert.equal(check(root, '--release').findings.filter((f) => f.check === 'open-decisions').length, 0);
  const now = JSON.parse(readFileSync(cp)); assert.equal(now.modules.folder, 'modules'); assert.equal(now.checks['module-boundary'], 'block'); assert.equal(now.commands.test, 'node -e 0'); assert.match(now.commands.dev, /docker compose up/); assert.equal(check(root, '--all').blocks.length, 0);
});

test('env example gains missing names only', () => { const dir = mkdtempSync(join(tmpdir(), 'neev-')); run(dir, 'git', ['init', '-q']); put(dir, '.env.example', 'LOG_LEVEL=debug\nHTTP_PORT=9000\n'); run(dir, 'node', [BIN, 'init', '.', '--yes']); const t = readFileSync(join(dir, '.env.example'), 'utf8'); assert.equal(t.match(/^LOG_LEVEL=/gm).length, 1); assert.match(t, /^HTTP_PORT=9000$/m); assert.match(t, /^POSTGRES_PASSWORD=/m); });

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

test('guard stays fast on huge input', () => { const t = Date.now(); evaluate({ command: `git ${'commit push '.repeat(4000)}` }); evaluate({ command: `echo ${'a '.repeat(50000)}` }); assert.ok(Date.now() - t < 1500, `${Date.now() - t} ms`); });

test('the hard-delete check stays fast on huge input', () => {
  const t = Date.now(); for (const path of ['src/a.sql', 'src/a.ts', 'src/a.py']) for (const x of ['DELETE\n', 'DELETE /* ', 'DELETE -- ', 'DELETE\n--', 'TRUNCATE\n\n', '\\"', "DELETE\n'"]) evaluate({ path, content: x.repeat(20000) });
  assert.equal(evaluate({ path: 'src/a.sql', content: `${'SELECT 1;\n'.repeat(20000)}DELETE${'\n'.repeat(20000)}FROM orders;` }).block, true); assert.ok(Date.now() - t < 5000, `${Date.now() - t} ms`);
});

test('init tells the lead what only a person can do', () => { const dir = mkdtempSync(join(tmpdir(), 'neev-')); const r = run(dir, 'node', [BIN, 'init', 'x', '--yes']); assert.match(r.out, /Approve the guard/); assert.match(r.out, /"baseline" CI job required/); });

test('dry run writes nothing', () => { const dir = mkdtempSync(join(tmpdir(), 'neev-')); assert.equal(run(dir, 'node', [BIN, 'init', join(dir, 'x'), '--yes', '--dry-run']).code, 0); assert.ok(!existsSync(join(dir, 'x'))); });
