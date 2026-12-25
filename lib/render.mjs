// Turns answers into a map of files. Pure: no disk access, so it can be previewed and tested.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { rulesFor } from './rules.mjs';
import { LATER, hasContainers, isModular } from './questions.mjs';
import { DOCKERIGNORE, apps, containerCommands, containerFiles, envLines } from './containers.mjs';
import { adrs, briefSections, docsFor } from './docs.mjs';
import { skillsFor } from './skills.mjs';

export const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).version;
export const hash = (s) => createHash('sha256').update(s).digest('hex').slice(0, 16);
const has = (a, ...k) => k.some((x) => a.kinds.includes(x));
const json = (o) => JSON.stringify(o, null, 2) + '\n';
const runtime = (f) => readFileSync(new URL(`../runtime/${f}`, import.meta.url), 'utf8');

const BLOCKING = ['secrets', 'env-file', 'hard-delete', 'audit-columns', 'destructive-migration', 'module-boundary', 'container-unsafe', 'feature-brief', 'coverage-floor', 'adr-format', 'waivers', 'agent-files-match', 'kickoff', 'open-decisions', 'release-docs', 'launch-checklist'];
const WARNING = ['tenant-column', 'hard-delete-orm', 'tests-with-code', 'contract-first', 'env-example', 'external-services', 'log-sensitive', 'container-hygiene', 'brand-in-code', 'coverage-changed'];
export function levels(strictness) {
  const always = new Set(['secrets', 'env-file', 'open-decisions', 'release-docs', 'launch-checklist']);
  return Object.fromEntries([...BLOCKING, ...WARNING].map((c) => [c, strictness === 'strict' ? 'block' : strictness === 'advisory' ? (always.has(c) ? 'block' : 'warn') : BLOCKING.includes(c) ? 'block' : 'warn']));
}

// Pinned, and fetched only when someone runs it. The result is git-ignored, so it cannot go stale.
const COLLECTION = 'npx --yes openapi-to-postmanv2@6.5.0 -s docs/api/openapi.yaml -o docs/api/postman-collection.json -p';
export function configFor(a, commands = {}) {
  const data = a.datastore && a.datastore !== 'none'; const soft = data && ['soft-purge', 'soft', LATER].includes(a.deletePolicy);
  const cols = ['created_at', 'created_by', 'updated_at', 'updated_by', ...(soft ? ['deleted_at', 'deleted_by'] : [])];
  const contract = { rest: ['docs/api/openapi.yaml', '**/openapi*.{yaml,yml,json}'], graphql: ['docs/api/schema.graphql', '**/*.graphql'], grpc: ['proto/**/*.proto', '**/*.proto'] }[a.apiStyle] ?? [];
  const given = Object.fromEntries(Object.entries(commands).filter(([, v]) => v)); const boxed = hasContainers(a) && apps(a).length > 0;
  return {
    neev: VERSION,
    commands: { setup: '', dev: '', lint: '', test: '', testFull: '', build: '', deployLocal: '', ...(a.apiStyle === 'rest' ? { collection: COLLECTION } : {}), ...containerCommands(a), ...given },
    checks: levels(a.strictness),
    softDelete: Boolean(soft), auditColumns: data ? cols : [], tenantColumn: a.tenancy === 'shared' ? 'tenant_id' : null,
    exempt: { hardDelete: ['sessions', 'refresh_tokens', '*_tokens', 'otps', '*_cache', 'outbox', 'jobs', 'idempotency_keys'], auditColumns: ['*_events', '*_log', '*_logs', '*_history', 'outbox', 'jobs', 'sessions', '*_tokens', 'otps', 'idempotency_keys', 'schema_migrations'], tenantColumn: ['tenants', 'tenant', 'organizations', 'organisations', 'countries', 'currencies', 'schema_migrations'] },
    modules: isModular(a) ? { folder: 'modules', public: ['exports', 'index', '*.module'], shared: ['shared', 'common'] } : null,
    brief: briefSections(a),
    brand: a.whiteLabel && !['no', LATER].includes(a.whiteLabel) ? [a.name] : [],
    coverage: { reports: ['**/lcov.info', '**/*.lcov', '**/coverage.xml', '**/cobertura*.xml', '**/clover.xml', '**/jacoco*.xml', '**/coverage.out', '**/cover.out'], floor: 0, changed: 70 },
    paths: {
      tests: ['**/test/**', '**/tests/**', '**/__tests__/**', '**/spec/**', '**/e2e/**', '**/evals/**', '**/integration_test/**', '**/androidTest/**', '**/*Tests/**', '**/*.test.*', '**/*.spec.*', '**/*_test.*', '**/test_*.py', '**/*Test.*', '**/*Tests.*'],
      migrations: ['**/migrations/**', '**/migration/**', '**/migrate/**', '**/alembic/versions/**', '**/changelogs/**'],
      api: ['app/api/**', '**/app/api/**', '**/pages/api/**', '**/src/**/api/**', '**/routes/**', '**/router/**', '**/routers/**', '**/controllers/**', '**/handlers/**', '**/resolvers/**', '**/endpoints/**', '**/*controller.*', '**/*Controller.*', '**/*.routes.*', '**/views.py', '**/urls.py'],
      contract: contract.flatMap((p) => (p.includes('{') ? p.match(/\{(.+)\}/)[1].split(',').map((e) => p.replace(/\{.+\}/, e)) : [p])),
      notCode: ['**/*.config.*', '**/*.d.ts', 'scripts/**', 'infra/**', 'docker/**', '**/generated/**', '**/*.gen.*', 'docs/**'],
    },
    releaseDocs: [...(a.stage === 'prototype' ? [] : ['docs/operations/runbook.md', 'docs/operations/pipeline.md', 'docs/operations/environments.md', 'docs/security/threat-model.md']), 'docs/architecture/hld.md', 'docs/requirements/nfr.md', ...(a.stage !== 'prototype' && a.sensitivity && a.sensitivity !== 'none' ? ['docs/security/privacy.md'] : []), ...(data ? ['docs/data/data-model.md'] : []), ...(has(a, 'ai') ? ['docs/ai/ai-features.md'] : []), ...(isModular(a) ? ['docs/architecture/modules.md'] : []), ...(a.stage !== 'prototype' && has(a, 'web', 'mobile') ? ['docs/design/screens.md'] : []), ...(boxed ? ['compose.yaml', ...apps(a).filter((x) => x.image === x.name).map((x) => `docker/${x.image}.Dockerfile`)] : [])],
    waivers: [],
  };
}

// ---------------------------------------------------------------- agent instructions
function agentsBlock(a, cfg, skills) {
  const rules = rulesFor(a); const on = (id) => rules.some((r) => r.id === id); const data = a.datastore && a.datastore !== 'none';
  const when = { 'neev-run-kickoff': 'Working from `docs/kickoff.md`: planning (Phase 0) or building a phase', 'neev-start-new-feature': 'Building anything larger than a small edit', 'neev-add-or-change-module': 'Adding a module, or using one module from another', 'neev-change-docker-setup': 'Touching a Dockerfile, compose file, port or volume', 'neev-change-database-schema': 'Touching a table, migration, model or query', 'neev-change-api-endpoint': 'Touching an endpoint, resolver, handler or webhook', 'neev-call-external-service': 'Calling a service this team does not run', 'neev-add-logging-and-errors': 'Adding logs or handling errors', 'neev-build-ui-screen': 'Building or changing a screen or component', 'neev-change-ai-prompt-or-model': 'Changing a prompt, model, agent tool or evaluation', 'neev-record-architecture-decision': 'Choosing a tool, pattern, vendor or data model', 'neev-review-before-commit': 'Before every commit and pull request', 'neev-prepare-release': 'Before a production release' };
  return `## Engineering baseline

${a.summary ? `${a.name}: ${a.summary}\n\n` : ''}${a.stack ? `Stack: ${a.stack}. ` : 'Stack: not decided yet. '}Decisions are in \`docs/decisions/\`; all rules are in \`docs/baseline.md\`. Follow them over your own habits.

### Commands

Run project commands through one entry point: \`node .neev/run.mjs <${Object.keys(cfg.commands).join(' | ')}>\`. Check your work with \`node .neev/check.mjs --working\`.

### Always

${[
    data && cfg.softDelete && '- Never permanently delete business records. Set `deleted_at` and `deleted_by`.',
    data && `- Every business table has ${cfg.auditColumns.map((c) => `\`${c}\``).join(', ')}${cfg.tenantColumn ? ` and \`${cfg.tenantColumn}\`` : ''}.`,
    isModular(a) && '- Put code in the module that owns its data. Use another module only through its `exports` or its events, never its tables or internals.',
    hasContainers(a) && apps(a).length > 0 && '- One container per app, not per module. Keep sessions, files and schedules outside the process, so an app can run as several copies.',
    a.stage !== 'prototype' && '- A feature starts with a brief in `docs/features/`. Never change the scope of a frozen one without recording it there.',
    on('API-01') && `- Change the API contract${cfg.paths.contract[0] ? ` (\`${cfg.paths.contract[0]}\`)` : ''} before the code. Every list uses the shared filter, sort and page format, with a maximum page size.`,
    cfg.brand.length > 0 && '- The product name, logo, colours, domain and sender address come from the customer\'s brand settings, never from code.',
    '- If `docs/kickoff.md` exists, it is the agreed plan. Write no code while it is a draft, build only the phase that is open, and never mark anything Approved or Accepted yourself.',
    '- Check permissions on the server, and deny by default.',
    '- Every behaviour change comes with a test, and every bug fix starts with a failing one. Run the tests before you commit.',
    '- Log JSON with the request ID. Never log secrets or personal data.',
    '- Every outbound call has a timeout and a retry limit, and its service is listed in `docs/external-services.md`.',
    '- Update docs, `.env.example` and the pipeline in the same change as the code.',
    '- Keep each change to one purpose. Do not fix unrelated things on the way.',
  ].filter(Boolean).join('\n')}

### Read the skill before you start

| Before you do this | Read |
| --- | --- |
${skills.map((s) => `| ${when[s.name]} | \`${s.name}\` |`).join('\n')}

Skills are in \`.agents/skills/\`${a.harnesses.includes('claude') ? ' and, for Claude Code, `.claude/skills/`' : ''}. If your tool does not load them by name, open \`.agents/skills/<name>/SKILL.md\`.

### What you may not do

- Skip or switch off checks, hooks or tests. If a check is wrong, tell the person.
- Edit \`.neev/\`, \`.githooks/\` or the agent hook files, or add a \`neev:allow\` exception. Those are a person's decision.
- Read or write \`.env\` files, or use production credentials.
- Push to the main branch, force-push, deploy to production, delete Docker volumes, or destroy infrastructure or data.

### Done means

Checks and tests pass and you ran them, docs match the code, and you have said what you did not test and what a person still has to do.`;
}

const GUARD = '.neev/guard.mjs';
const claudeSettings = () => ({ hooks: {
  PreToolUse: [{ matcher: 'Bash|Edit|MultiEdit|Write|NotebookEdit|Read', hooks: [{ type: 'command', command: 'node', args: [`\${CLAUDE_PROJECT_DIR}/${GUARD}`], timeout: 20 }] }],
  Stop: [{ hooks: [{ type: 'command', command: 'node', args: [`\${CLAUDE_PROJECT_DIR}/${GUARD}`], timeout: 60 }] }] } });
const codexHooks = () => ({ hooks: {
  PreToolUse: [{ matcher: 'Bash|apply_patch', hooks: [{ type: 'command', command: `node "$(git rev-parse --show-toplevel)/${GUARD}"`, timeout: 20, statusMessage: 'Neev: checking this step' }] }],
  Stop: [{ hooks: [{ type: 'command', command: `node "$(git rev-parse --show-toplevel)/${GUARD}"`, timeout: 60, statusMessage: 'Neev: checking the result' }] }] } });

// Antigravity does not say in which folder it runs a hook, so this finds the project from the call itself. It runs under sh and cmd.exe.
const FIND = "const f=require('fs'),p=require('path'),i=f.readFileSync(0,'utf8'),j=JSON.parse(i);let r;for(let d of [j.cwd,...(j.workspacePaths||[]),process.cwd()])while(d&&!r){if(f.existsSync(p.join(d,'.neev/guard.mjs')))r=d;d=p.dirname(d)===d?'':p.dirname(d)}process.stdout.write(r?require('child_process').spawnSync(process.execPath,[p.join(r,'.neev/guard.mjs'),'--antigravity'],{input:i,cwd:r,encoding:'utf8'}).stdout||'{}':'{}')";
const antigravityHooks = () => ({ neev: { PreToolUse: [{ matcher: 'run_command|write_file|edit_file|read_file', hooks: [{ type: 'command', command: `node -e "${FIND}"`, timeout: 20 }] }], Stop: [{ type: 'command', command: `node -e "${FIND}"`, timeout: 60 }] } });

const OPENCODE = `// Neev guard for OpenCode. One file for both plugin APIs: v2 calls setup(), v1 (1.18.29 or newer) calls server().
import { evaluate } from "../../.neev/guard.mjs"

const stop = (input, cwd) => {
  const res = evaluate(input, { cwd })
  if (res.block) throw new Error(res.reason)
}

export default {
  id: "neev.guard",
  async setup(ctx) {
    await ctx.tool.hook("execute.before", (event) => stop(event.input, ctx.location?.directory))
  },
  async server({ directory }) {
    return { "tool.execute.before": async (_input, output) => stop(output.args, directory) }
  },
}
`;
const PI = `// Neev guard for Pi. Loads after you trust the project.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { evaluate } from "../../.neev/guard.mjs";

export default function (pi: ExtensionAPI) {
  pi.on("tool_call", async (event, ctx) => {
    const res = evaluate(event.input, { cwd: ctx.cwd });
    if (res.block) return { block: true, reason: res.reason };
  });
}
`;

// ---------------------------------------------------------------- git hooks and CI
const hook = (body) => `#!/bin/sh\n# Neev. The same checks run in CI, so skipping this only moves the failure.\ncd "$(git rev-parse --show-toplevel)" || exit 1\ncommand -v node >/dev/null 2>&1 || { echo "Neev needs Node.js 20 or newer on your PATH."; exit 1; }\n${body}`;
const HOOKS = {
  '.githooks/pre-commit': hook('node .neev/check.mjs --staged || exit 1\nnode .neev/run.mjs test\n'),
  '.githooks/pre-push': hook('node .neev/run.mjs testFull\n'),
  '.githooks/commit-msg': hook(`head -n 1 "$1" | grep -Eq '^((feat|fix|docs|refactor|perf|test|build|ci|chore|style|revert)(\\([^)]+\\))?!?: .+|Merge .+|Revert .+|fixup! .+|squash! .+)' && exit 0\necho "Start the message with a type, for example: feat(orders): add refunds"\necho "Types: feat fix docs refactor perf test build ci chore style revert"\nexit 1\n`),
};
const CONTAINER_CI = `      - name: Containers build, start and answer
        run: |
          cp .env.example .env
          docker compose -f compose.yaml up -d --build --wait --wait-timeout 180 || { docker compose -f compose.yaml ps -a; docker compose -f compose.yaml logs --tail 50; exit 1; }
          docker compose -f compose.yaml down
`;
const github = (a) => `name: neev
on:
  pull_request:
  push:
    branches: [main]
permissions:
  contents: read
concurrency:
  group: neev-\${{ github.ref }}
  cancel-in-progress: true
jobs:
  baseline:
    runs-on: ubuntu-latest
    timeout-minutes: 30
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          fetch-depth: 0
          persist-credentials: false
      - uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0
        with:
          node-version: 22
      - name: Neev checks on this change
        if: github.event_name == 'pull_request'
        env:
          BASE: \${{ github.event.pull_request.base.sha }}
        run: node .neev/check.mjs --base "$BASE"
      - name: Neev checks on the whole repo
        if: github.event_name == 'push'
        run: node .neev/check.mjs --all
      # Install your toolchain here if it is not Node.
      - run: node .neev/run.mjs setup
      - run: node .neev/run.mjs lint
      - run: node .neev/run.mjs testFull
      - name: Coverage of the changed lines
        env:
          BASE: \${{ github.event.pull_request.base.sha }}
        run: node .neev/coverage.mjs \${BASE:+--base "$BASE"}
${hasContainers(a) && apps(a).length ? CONTAINER_CI : '      - run: node .neev/run.mjs build\n'}      # Add a dependency scan for your stack here (REP-02), for example OSV-Scanner.
`;
const gitlab = (a) => `# Install your toolchain in this image, or replace it with one that has Node.js and your stack.
image: node:22
stages: [baseline]
baseline:
  stage: baseline
  variables:
    GIT_DEPTH: "0"
  rules:
    - if: $CI_PIPELINE_SOURCE == "merge_request_event"
    - if: $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH
  script:
    - |
      if [ -n "$CI_MERGE_REQUEST_DIFF_BASE_SHA" ]; then
        node .neev/check.mjs --base "$CI_MERGE_REQUEST_DIFF_BASE_SHA"
      else
        node .neev/check.mjs --all
      fi
    - node .neev/run.mjs setup
    - node .neev/run.mjs lint
    - node .neev/run.mjs testFull
    - node .neev/coverage.mjs \${CI_MERGE_REQUEST_DIFF_BASE_SHA:+--base "$CI_MERGE_REQUEST_DIFF_BASE_SHA"}
${hasContainers(a) && apps(a).length ? '    # Building the images here needs a runner with Docker. Add that job, then run: docker compose -f compose.yaml build\n' : '    - node .neev/run.mjs build\n'}    # Add a dependency scan for your stack here (REP-02), for example OSV-Scanner.
`;
const PR = `## What and why

Feature brief: docs/features/

## How it was tested

## Check before asking for review

- [ ] New behaviour has a test that fails without this change
- [ ] Contract, docs, \`.env.example\` and decision records match the code
- [ ] Permissions checked for no login, the wrong user and the wrong tenant
- [ ] New lists use the shared filter, sort and page format, and new queries have an index
- [ ] New screens checked at every agreed size, with their texts written
- [ ] Safe to deploy while the old version runs, and safe to roll back
- [ ] New \`neev:allow\` lines are explained here

## A person must do before or after deploy
`;

const OPENAPI = (a) => `openapi: 3.1.0
info:
  title: ${JSON.stringify(a.name)}
  version: 0.1.0
servers:
  - url: ${`${hasContainers(a) && has(a, 'web') && has(a, 'api') && a.layout === 'monorepo' ? '/api' : ''}${a.versioning === 'path' ? '/v1' : ''}` || '/'}
paths:
  /health:
    get:
      summary: Is the service up?
      operationId: getHealth
      security: []
      responses:
        "200":
          description: Up
          content:
            application/json:
              schema:
                type: object
                required: [status]
                properties:
                  status: { type: string, const: ok }
        default: { $ref: "#/components/responses/Problem" }
components:
  parameters:
    Limit:
      name: limit
      in: query
      schema: { type: integer, minimum: 1, maximum: 100, default: 25 }
${a.pagination === 'offset' ? `    Offset:
      name: offset
      in: query
      schema: { type: integer, minimum: 0, maximum: 10000, default: 0 }
` : `    Cursor:
      name: cursor
      in: query
      description: The nextCursor from the previous page. Treat it as opaque.
      schema: { type: string }
`}    Sort:
      name: sort
      in: query
      description: "Approved fields only, separated by commas. A leading minus means descending: -createdAt,name. The server adds the ID as the last field."
      schema: { type: string, maxLength: 200 }
    Search:
      name: q
      in: query
      description: "Free text over the fields this endpoint documents. Filters are one parameter per field, status=paid, and ranges are createdAt[gte]=2026-01-01. An unknown field returns 400."
      schema: { type: string, maxLength: 200 }
    IdempotencyKey:
      name: Idempotency-Key
      in: header
      required: true
      description: Send the same key when retrying. The first result is returned again.
      schema: { type: string, minLength: 16, maxLength: 128 }
  schemas:
    Problem:
      description: RFC 9457 problem details, plus a stable code and the request ID.
      type: object
      required: [type, title, status, code, requestId]
      properties:
        type: { type: string, format: uri-reference }
        title: { type: string }
        status: { type: integer }
        detail: { type: string }
        instance: { type: string }
        code: { type: string, description: Stable. Clients may depend on it. }
        requestId: { type: string }
        errors:
          type: array
          items:
            type: object
            required: [field, code]
            properties:
              field: { type: string }
              code: { type: string }
              message: { type: string }
  responses:
    Problem:
      description: Any error
      content:
        application/problem+json:
          schema: { $ref: "#/components/schemas/Problem" }
`;

function folders(a) {
  if (a.layout === 'polyrepo' || a.layout === 'single' || a.layout === LATER) return ['src', 'tests', ...(a.stage === 'prototype' ? [] : ['infra'])];
  return [has(a, 'web') && 'apps/web', has(a, 'mobile') && 'apps/mobile', has(a, 'api') && 'services/api', apps(a).some((x) => x.dir === 'services/worker') && 'services/worker', has(a, 'library') && 'packages/library', has(a, 'ai') && 'packages/ai', 'packages/shared', 'tests', a.stage !== 'prototype' && 'infra'].filter(Boolean);
}

/**
 * @returns {Record<string, {text: string, how: 'write'|'block'|'json'|'lines'|'once', mode?: number}>}
 * write = ours, updated by sync unless edited. once = a starting point, never touched again.
 * block = our section inside a shared file. json = our hooks merged in. lines = missing lines appended.
 */
export function render(a, { commands = {}, config, who = 'the project lead', date } = {}) {
  const cfg = config ?? configFor(a, commands); const skills = skillsFor(a, cfg); const f = {};
  const write = (p, text, mode) => (f[p] = { text, how: 'write', mode }); const once = (p, text, mode) => (f[p] = { text, how: 'once', mode });

  for (const x of ['check.mjs', 'guard.mjs', 'kickoff.mjs', 'run.mjs', 'coverage.mjs']) write(`.neev/${x}`, runtime(x));
  once('.neev/config.json', json(cfg)); write('.neev/answers.json', json(a));

  f['AGENTS.md'] = { how: 'block', text: agentsBlock(a, cfg, skills), title: `# ${a.name}` };
  for (const s of skills) write(`.agents/skills/${s.name}/SKILL.md`, s.text);
  if (a.harnesses.includes('claude')) {
    f['CLAUDE.md'] = { how: 'block', text: '@AGENTS.md' };
    f['.claude/settings.json'] = { how: 'json', text: json(claudeSettings()) };
    for (const s of skills) write(`.claude/skills/${s.name}/SKILL.md`, s.text);
  }
  if (a.harnesses.includes('codex')) f['.codex/hooks.json'] = { how: 'json', text: json(codexHooks()) };
  if (a.harnesses.includes('antigravity')) f['.agents/hooks.json'] = { how: 'json', text: json(antigravityHooks()) };
  if (a.harnesses.includes('opencode')) write('.opencode/plugins/neev.js', OPENCODE);
  if (a.harnesses.includes('pi')) write('.pi/extensions/neev.ts', PI);
  if (a.specKit === 'yes') f['.specify/memory/constitution.md'] = { how: 'block', title: `# ${a.name} constitution`, text: `## Engineering baseline (binding)\n\nEvery plan must pass these before design starts and again before tasks are written.\n\n${rulesFor(a).filter((r) => ['day0', 'change'].includes(r.gate)).map((r) => `- **${r.id} ${r.title}.** ${r.rule}`).join('\n')}\n\nFull list: \`docs/baseline.md\`. Decisions: \`docs/decisions/\`. A plan that breaks a rule needs a decision record first.` };

  for (const [p, t] of Object.entries(HOOKS)) write(p, t, 0o755);
  if (a.gitHost === 'github') { write('.github/workflows/neev.yml', github(a)); once('.github/pull_request_template.md', PR); once('.github/dependabot.yml', '# Add one block for each package manager in the repo.\nversion: 2\nupdates:\n  - package-ecosystem: github-actions\n    directory: /\n    schedule: { interval: weekly }\n'); once('.github/CODEOWNERS', '# Risky paths need a named reviewer. Replace the names, then remove the "#".\n# /.neev/           @your-org/leads\n# /.githooks/       @your-org/leads\n# /docs/decisions/  @your-org/leads\n# /infra/           @your-org/leads\n# **/migrations/**  @your-org/leads\n'); }
  if (a.gitHost === 'gitlab') { once('.gitlab-ci.yml', gitlab(a)); once('.gitlab/merge_request_templates/Default.md', PR); }

  for (const [p, t] of Object.entries(docsFor(a, cfg, who, date))) (p === 'docs/baseline.md' ? write : once)(p, t);
  for (const [p, d] of Object.entries(adrs(a, who, date))) { once(p, d.text); f[p].question = d.question; }
  if (a.apiStyle === 'rest') once('docs/api/openapi.yaml', OPENAPI(a));
  if (a.apiStyle === 'graphql') once('docs/api/schema.graphql', '"""The contract. Change this file before the resolvers."""\ntype Query {\n  health: String!\n}\n\n"""Every list uses this shape. first is at most 100."""\ntype PageInfo {\n  endCursor: String\n  hasNextPage: Boolean!\n}\n');
  if (a.apiStyle === 'grpc') once('proto/health/v1/health.proto', `syntax = "proto3";\n\npackage health.v1;\n\n// The contract. Change .proto files before the handlers.\nservice HealthService {\n  rpc Check(CheckRequest) returns (CheckResponse);\n}\n\nmessage CheckRequest {}\n\nmessage CheckResponse {\n  string status = 1;\n}\n`);

  once('README.md', `# ${a.name}\n\n${a.summary || 'TODO(neev): what this does and for whom.'}\n\n\`\`\`sh\nnode .neev/run.mjs setup   # once per clone, also turns on the git hooks\nnode .neev/run.mjs dev     # run it\nnode .neev/run.mjs test    # test it\n\`\`\`\n\nNew here? Start with [docs/onboarding.md](docs/onboarding.md). Everything else is in [docs/](docs/README.md).\n`);
  f['.env.example'] = { how: 'env', text: `# Names and safe sample values only. Copy to .env and fill in real values there.\nLOG_LEVEL=info\n${envLines(a)}` };
  for (const [p, t] of Object.entries(containerFiles(a))) once(p, t);
  if (hasContainers(a) && apps(a).length) f['.dockerignore'] = { how: 'lines', text: DOCKERIGNORE };
  once('.editorconfig', 'root = true\n\n[*]\ncharset = utf-8\nend_of_line = lf\ninsert_final_newline = true\ntrim_trailing_whitespace = true\nindent_style = space\nindent_size = 2\n\n[*.{py,rs,java,kt,swift,cs,php}]\nindent_size = 4\n\n[{*.go,Makefile}]\nindent_style = tab\n\n[*.md]\ntrim_trailing_whitespace = false\n');
  f['.gitignore'] = { how: 'lines', text: '.env\n.env.*\n!.env.example\n.DS_Store\n*.log\n*.pem\n*.p12\n*.keystore\n*.jks\nnode_modules/\ndist/\nbuild/\ncoverage/\nlcov.info\ncoverage.xml\ncoverage.out\ndocs/api/postman-collection.json\n.claude/settings.local.json\nCLAUDE.local.md\n' };
  f['.gitattributes'] = { how: 'lines', text: '* text=auto eol=lf\n' };
  if (a.stage !== 'prototype') once('CHANGELOG.md', '# Changelog\n\nNewest first. Write what changed for the person using it.\n\n## Unreleased\n'), once('SECURITY.md', '# Security\n\nReport a problem privately to TODO(neev): address. Please do not open a public issue.\n\nWe reply within 3 working days.\n');
  for (const d of folders(a)) once(`${d}/.gitkeep`, '');
  if (has(a, 'ai')) once('evals/README.md', '# Evaluations\n\nOne file per feature: real inputs, expected results and how each is scored. Run them on every prompt or model change, and put the before and after scores in the pull request.\n');
  return f;
}

/** Put an agreed kick-off into a rendered project: the plan itself, and the parts of it that already have a document. */
export function withKickoff(files, k, text) {
  files['docs/kickoff.md'] = { text, how: 'once' }; const cell = (x) => String(x ?? '').replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
  const edit = (p, from, to) => { if (files[p]?.text.includes(from)) files[p] = { ...files[p], text: files[p].text.replace(from, () => to) }; };
  edit('docs/README.md', '| --- | --- | --- |\n', '| --- | --- | --- |\n| [kickoff.md](kickoff.md) | The agreed plan: scope, open questions, phases | A phase starts or ends, or the scope changes |\n');
  const mods = k.modules.filter((m) => m.reqs.length).map((m) => m.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')).filter(Boolean);
  if (mods.length) edit('docs/architecture/modules.md', '| TODO(neev) |  |  |  |  | None yet |', mods.map((m) => `| ${m} | TODO(neev) |  |  |  | None yet |`).join('\n'));
  const head = '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |\n';
  edit('docs/external-services.md', head, head + k.services.map((s) => `| ${cell(s.name)} | ${cell(s.host)} | ${cell(s.use)} | TODO(neev) |  |  |  |  |  |  | ${cell(s.down)} |\n`).join(''));
  return files;
}
