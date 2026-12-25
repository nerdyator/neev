// Agent Skills, written from the project's own decisions. Names say when to use them,
// because Codex shows the model skill names only (no descriptions) by default since 0.176.
import { LATER, hasContainers, isModular, labelOf } from './questions.mjs';
import { apps } from './containers.mjs';

const has = (a, ...k) => k.some((x) => a.kinds.includes(x));
const pick = (a, id, map, other) => (a[id] === LATER || a[id] === undefined ? `**Not decided yet.** Ask the person, and record the answer with neev-record-architecture-decision.` : map[a[id]] ?? other ?? labelOf(id, a[id]));
const skill = (name, description, body) => ({ name, text: `---\nname: ${name}\ndescription: ${description}\n---\n\n${body.trim()}\n` });

export function skillsFor(a, cfg) {
  const out = []; const data = a.datastore && a.datastore !== 'none'; const api = a.apiStyle && a.apiStyle !== 'none';
  const brief = a.stage !== 'prototype', panels = (a.audiences ?? []).map((x) => ({ admin: 'admins and support', partner: 'partners', agency: 'agencies' })[x]); const branded = a.whiteLabel && a.whiteLabel !== 'no';
  const contract = cfg.paths.contract[0]; const soft = cfg.softDelete;

  out.push(skill('neev-run-kickoff', 'Work from docs/kickoff.md. Check the plan before any code (Phase 0), then build one approved phase at a time. Use when asked to start the project, do Phase 0, or build, continue or finish a phase.', `
# Work from the kick-off

\`docs/kickoff.md\` is what the person agreed in a planning conversation you did not see. Run \`node .neev/kickoff.mjs\` to see where it stands. If the file does not exist, use neev-start-new-feature.

**Only a person approves the plan or accepts a phase.** The guard stops you from writing code before that.

## Phase 0: the plan is a draft

Write no application code.

1. **Read** the whole kick-off, \`docs/decisions/\` and any code already here.
2. **Check it.** Look for requirements that conflict, that nobody could test, that need something from a later phase, or that cannot work as described. Say so plainly. Do not work around it in silence.
3. **Verify** every row in "Stack" marked "not checked" against the official documentation, and update the "Checked" column.
4. **Fill in the design documents** that apply, where they say \`TODO(neev)\`: \`docs/architecture/hld.md\`${isModular(a) ? ', `docs/architecture/modules.md`' : ''}${data ? ', `docs/data/data-model.md` with who may read and write each table' : ''}, \`docs/requirements/nfr.md\` with proposed numbers${brief ? ', `docs/security/threat-model.md`' : ''}${has(a, 'web', 'mobile') && brief ? ', and `docs/design/screens.md`' : ''}.${has(a, 'web', 'mobile') ? '\n5. **Look and feel:** if it is still open, show two different directions as plain HTML files in `docs/design/`, and let the person choose.' : ''}
${has(a, 'web', 'mobile') ? 6 : 5}. **Ask** everything that is open in one numbered list, each with your recommendation and its cost. Add new ones to "Open questions". Write the person's answers in the "Answer" column.
${has(a, 'web', 'mobile') ? 7 : 6}. **Stop.** Ask the person to read the plan and run \`node .neev/kickoff.mjs approve\`.

## Building a phase

1. **Check that you may start.** The plan is approved, the phase before is Accepted, and no question for this phase is unanswered. Then set this phase to Building.
2. **Phase 1 only:** create the application with its framework's own generator, in the folder Neev made (delete that folder's \`.gitkeep\` first).${hasContainers(a) ? ' Replace the placeholders in `docker/` using neev-change-docker-setup.' : ''} Give the person the lines to add under \`commands\` in \`.neev/config.json\`; you cannot edit that file.
3. **Plan the steps** for the requirements this phase delivers, with the test for each. Show the plan if the phase is large.${brief ? '\n   - The approved phase is already the agreed scope. Write a brief in `docs/features/` only for a requirement with several screens, several roles or money in it, and show it to the person.' : ''}
4. **Build** in small steps, using the skill for each kind of change. Name the requirement in the commit message: \`feat(orders): place an order (R3)\`.
5. **Build only what is listed.** Write other ideas down as numbered questions.
6. **If the scope has to change,** stop and ask. After they agree, change it and add a row under "Scope changes".

## Finishing a phase

1. Use neev-review-before-commit.
2. Go through "Done when" yourself and check each point by running it.
3. Set the phase to Done, commit, and report in this order:
   - How to see it working: the exact commands, address and test login.
   - Each requirement: done, partly done, or not done.
   - What is faked, assumed or untested. Never leave this out.
   - What the person must do, and your numbered questions for the next phase.
4. **Stop.** The person tries it and runs \`node .neev/kickoff.mjs approve\`, or tells you what to fix.
`));

  out.push(skill('neev-start-new-feature', 'Plan a new feature or larger change before writing code. Use when asked to build, add or implement something that takes more than a small edit.', `
# Start a new feature

Do these in order. Stop and ask the person only when an answer would change the design.

1. **Read** \`docs/README.md\`, the decision records that touch this area, and the code you will change.
2. ${brief ? `**Find its brief** in \`docs/features/\`, or copy \`docs/features/template.md\` and fill in what you know. Ask the person for the rest in one message: outcome, scope, which plans or account types get it${panels.length ? `, what changes for ${panels.join(', ')}` : ''}, languages${branded ? ', what a white-label customer sees' : ''}, and where its alerts go. "Nothing changes" is a good answer; silence is not. Use the words in \`docs/glossary.md\`; add new ones there.
   - **Only a person freezes a brief.** Do not design or build before that, unless they tell you to.
   - If the scope of a frozen brief has to change, stop and ask. After they agree, change it and add a row under "Scope changes".` : '**State the outcome** in one sentence, plus what is out of scope. Use the words in `docs/glossary.md`; add new ones there.'}
3. **Add a row to \`docs/requirements/nfr.md\`** with numbers for latency, availability, volume and retention. If the person has none, propose numbers and mark them as proposed.
4. **Check each of these** and write down only the ones that apply:
${isModular(a) ? '   - Which module owns this? A new one, or a change to what one offers: use neev-add-or-change-module.\n' : ''}   - New or changed data: use neev-change-database-schema.
   - New or changed API: use neev-change-api-endpoint.
   - A vendor or outside service: use neev-call-external-service.
   - A choice that is hard to undo: use neev-record-architecture-decision.
   - Who may use it, and what someone in another tenant or role sees.
   - New environment variable, secret, job or service: the pipeline changes too.
   - What the user sees while it loads, when it is empty and when it fails, and the exact words.
   - Messages people receive (email, SMS, push): a template in the user's language, never a sentence built in code.
   - What should alert someone, and in which channel. Add it to the runbook.
5. **Write the test list** before the code: the main path, each failure, and each permission boundary.
6. **Build in small steps.** Each step keeps the tests passing and is worth its own commit.
7. **Finish** with neev-review-before-commit.
`));

  if (isModular(a)) out.push(skill('neev-add-or-change-module', 'Rules for the modular monolith, covering module boundaries, exports, events, table ownership and splitting a module out. Use when adding a module, when one module needs something from another, or when a feature does not clearly belong to one.', `
# Add or change a module

The backend is one app made of modules. Read \`docs/architecture/modules.md\` first: it says which module owns what.

## Where does this code go?

1. Find the module that owns the data being changed. The code goes there.
2. If two modules seem to own it, the one that decides the rules owns it. The other reacts to an event.
3. Create a new module only for a new business area with its own data. Name it after the business (\`invoices\`), never a layer (\`helpers\`).

## Shape of a module

\`\`\`
modules/<name>/
  exports     what others may use: a file or a folder. Keep it small
  ...         everything else is private
  tests
\`\`\`

Use the framework's own module feature if it has one. The boundary rules stay the same.

## When module A needs something from module B

| Need | Do |
| --- | --- |
| An answer right now | Call a function in B's \`exports\`. Pass IDs and plain data, not database rows |
| To react to something | B sends an event such as \`order.paid\`; A listens. Handling it twice must be harmless |
| A list that mixes both | Ask each module and combine the results, or keep a small read copy fed by events |
| To change both together | They may be one module. Otherwise use events, and an undo step if the second part fails |

Never import B's internals, read B's tables, join into them, or add a foreign key to them. Store B's ID.

## So that it can scale later

- Keep nothing in memory that a second copy would miss: sessions, locks, counters, schedules, uploaded files.
- Calls through \`exports\` should make sense over a network too: few calls, plain data, clear errors.

## Finish

- Update \`docs/architecture/modules.md\`: tables, exports, events, dependencies.
- Test the module through its \`exports\`.
- Do not split a module into its own service unless the person asks. That needs a measured reason and a decision record.
`));

  if (data) out.push(skill('neev-change-database-schema', 'Rules for tables, columns, indexes, migrations, soft delete and queries. Use when creating or changing any schema, migration, model or query.', `
# Change the database

## This project's decisions

- Store: ${labelOf('datastore', a.datastore)}
- IDs: ${pick(a, 'ids', { uuidv7: 'UUIDv7, generated in the app or the database, never typed by hand.', 'bigint-public': 'A number as the primary key and a random public ID. Only the public ID leaves the server.', prefixed: 'Prefixed random IDs from the shared generator.', native: 'IDs generated by the data store.' })}
- Tenancy: ${pick(a, 'tenancy', { shared: '`tenant_id` on every table, first in every composite index, and applied by row-level security or the shared data layer. Never rely on each query remembering it.', schema: 'One schema per tenant. Migrations run for every tenant and report which ones failed.', database: 'One database per tenant. Never open a connection without a tenant.', single: 'Single tenant.' })}
- Delete: ${pick(a, 'deletePolicy', { 'soft-purge': 'Set `deleted_at` and `deleted_by`. A scheduled job removes personal data after its retention period.', soft: 'Set `deleted_at` and `deleted_by`.', archive: 'Copy the row and its relations to the archive table, then delete, in one transaction.', hard: 'Hard delete, for data that can be rebuilt.' })}

## Every new table

${isModular(a) ? '- One module owns it. Say which in \`docs/architecture/modules.md\`, and keep its migration with that module.\n' : ''}- Columns: ${cfg.auditColumns.map((c) => `\`${c}\``).join(', ')}${cfg.tenantColumn ? `, \`${cfg.tenantColumn}\`` : ''}. The "by" columns accept a system actor such as \`system:billing-job\`.
- Timestamps are UTC. Money is an integer in minor units plus a currency code.
- Label every column public, internal, personal or sensitive in \`docs/data/data-model.md\`.
- State the retention period. "Forever" needs a reason.
${soft ? `- Reads go through one place that filters deleted rows. Unique indexes cover live rows only, for example \`CREATE UNIQUE INDEX ... WHERE deleted_at IS NULL\`.
- Decide what happens to child rows when the parent is deleted or restored.` : ''}
- Important entities also write a history row per change: who, when, old value, new value.

## Every changed table

1. **Expand:** add the new column or table. Nullable or with a default that does not rewrite the table.
2. **Migrate:** write to both, backfill in batches, then switch reads.
3. **Contract:** remove the old shape in a later release, once nothing reads it.

Check what the migration locks, and for how long, on production-sized data. Say how to undo it.

## Every new query

- It has a LIMIT, and it cannot run once per row of another query.
- Decide the index: filter columns first, then sort columns. Read the query plan if the table will pass 10,000 rows.
- Text search: start with the database's own full-text index. A search engine needs a decision record.
- Use the least-privileged database user: migrations, app, read-only and analytics are separate.
`));

  if (api) out.push(skill('neev-change-api-endpoint', 'Contract-first rules for endpoints, errors, pagination, idempotency, versioning, permissions and rate limits. Use when adding or changing any API, handler, resolver or webhook.', `
# Change the API

## Order of work

1. Change the contract first${contract ? `: \`${contract}\`` : ''}. Show it to the person if it adds or changes anything a client can see.
2. Write the tests from the contract: success, invalid input, no login, wrong user${cfg.tenantColumn || a.tenancy === 'schema' || a.tenancy === 'database' ? ', wrong tenant' : ''}, not found, and repeated request.
3. Write the handler. Keep it thin: check input, check permission, call the module, map the result.

## This project's decisions

- Style: ${pick(a, 'apiStyle', {}, undefined)}
- Errors: ${a.apiStyle === 'rest' ? 'RFC 9457 problem details (`application/problem+json`) with a stable `code` and the `requestId`.' : 'one shape everywhere, with a stable code and the request ID.'} Never return a stack trace or a database message.
- Pagination: ${pick(a, 'pagination', { cursor: 'cursor. The response returns `items` and `nextCursor`; the default page is 25 and the maximum is 100.', mixed: 'cursor by default. Offset only for admin tables under 10,000 rows. The maximum page is 100.', offset: 'offset and limit. The maximum page is 100, and deep pages are refused.' })}
- Versioning: ${pick(a, 'versioning', { path: 'in the path. Adding is free; removing or changing meaning needs a new version and a notice period.', header: 'a date in the header. Each breaking change ships with a compatibility layer.', additive: 'additive only. Never remove or repurpose a field.' })}
- Rate limits: ${pick(a, 'rateLimit', { both: 'gateway per IP, app per user and tenant.', gateway: 'at the gateway.', app: 'in the app.' })} Return 429 with \`Retry-After\`. Sign-in, OTP, search and paid calls get tighter limits.
- Permissions: ${a.auth === 'none' ? 'no sign-in in this product. Treat every caller as hostile.' : pick(a, 'permissions', { rbac: 'roles, checked in the shared policy module.', policy: 'policies, evaluated in the shared policy module.', relationship: 'relationships, through the shared permission service.' }) + ' Deny by default.'}

## Always

- Requests that create, charge or send accept an \`Idempotency-Key\` and return the first result again on a repeat.
- Every list has a maximum page size.
- **Filter, sort and search look the same on every list:** \`?status=paid&createdAt[gte]=2026-01-01&sort=-createdAt&q=rice\`. Allow only the fields named in the contract, and return 400 for any other. The server adds the ID as the last sort field, so pages never repeat or skip a row. Decide the index for each allowed field.
${brief ? `- **Which plan or account type may use it** is checked in one shared place, such as \`can(account, 'exports')\`. Never compare plan names in a handler.
` : ''}- Error texts come from templates by \`code\`, in the user's language, with the default language as the fallback.
- Incoming webhooks: verify the signature on the raw body, store the event ID, answer fast, and do the work in a job.
- Outgoing webhooks: signed, retried with backoff, and safe to receive twice.
- Never trust an ID, role, price or tenant sent by the client.
${a.apiStyle === 'rest' ? `
## Afterwards

The Postman collection is generated, not edited: \`node .neev/run.mjs collection\` writes \`docs/api/postman-collection.json\` from the contract. It is git-ignored. Bruno and Insomnia can import the contract itself.
` : ''}`));

  if (hasContainers(a) && apps(a).length) { const list = apps(a); out.push(skill('neev-change-docker-setup', 'Rules for Dockerfiles, Docker Compose, ports, networks, volumes and scaling. Use when changing a Dockerfile or compose file, adding a container, replacing the placeholder images, or when something works locally but not in a container.', `
# Change the Docker setup

Apps: ${list.map((x) => `\`${x.name}\`${x.image === x.name ? '' : ` (same image as \`${x.image}\`)`}`).join(', ')}. Read \`docs/operations/containers.md\` for the commands.

- \`compose.yaml\` is how it runs on the server. \`compose.override.yaml\` is only for laptops, and Compose adds it by itself.
- One container per **app**, never per module. A second start command of the same code uses the same image.

## Replacing a placeholder Dockerfile

The files in \`docker/\` start a tiny server that only answers \`/health\`. Once the real app exists:

1. Read the framework's current guide for production images.
2. Build stage: copy the lock file and install first, then copy the code, so installs are cached. Build context is the repo root.
3. Final stage: only what is needed to run. Pinned base image, non-root \`USER\`, no build tools, no test files.
4. Listen on port 8080 on all interfaces. Answer \`/health\` without touching the database.
5. Keep a \`HEALTHCHECK\`. Check that the command it uses exists in the image.
6. Stop cleanly on SIGTERM: finish open requests and jobs, then exit.
7. Remove the TODO(neev) lines you have dealt with, and set the real \`command\` for ${list.some((x) => x.name === 'worker') ? 'the worker and ' : ''}migrations.
8. Prove it: run \`node .neev/run.mjs deployLocal\`, then \`docker compose -f compose.yaml ps\`. Every app must be healthy.

## Rules

- Pin every image version. Never use \`latest\`.
- No secrets in a Dockerfile, a build argument or a compose file. Name the variable in \`.env.example\` and pass it with \`environment\`, only to the apps that need it.
- Only \`proxy\` has public ports. Docker's published ports bypass a host firewall such as ufw. For local tools, use \`127.0.0.1:5432:5432\` in the override file.
- No \`privileged\`, no Docker socket, no host network.
- Data lives in a named volume, or outside. Anything written inside a container is lost.
- A new app needs: its own image, limits, a health check, a network, a line in \`docs/operations/containers.md\`, and a route in \`docker/Caddyfile\` if people reach it.
- Never delete volumes. The database is in one.
`)); }

  out.push(skill('neev-call-external-service', 'Rules for vendors and outside APIs, covering adapter, timeout, retry, logging, cost and fallback. Use when adding or changing any call to a service this team does not run, including SDKs.', `
# Call an external service

1. Read the vendor's current documentation. Do not rely on memory for endpoints, limits or prices.
2. Add or update its row in \`docs/external-services.md\`: endpoints, owner, auth, limits, timeout, retries, cost, data sent, and what happens when it is down.
3. Put every call behind one adapter for that vendor. Nothing else imports its SDK.
4. In the adapter:
   - Set a connect and a total timeout. The default in most libraries is far too long, or none.
   - Retry only what is safe to repeat, at most 3 times, with backoff and jitter. Respect \`Retry-After\`.
   - Send an idempotency key when the vendor supports one.
   - Log one event per call: vendor, operation, duration, status, attempt, request ID, and the request and response **after redaction**.
   - Map vendor errors to this project's own error codes.
5. Decide what the user sees when it is slow or down, and test that with a fake that times out and one that fails.
6. New key: add the name to \`.env.example\`, and tell the person which secret to create in each environment.
`));

  out.push(skill('neev-add-logging-and-errors', 'Rules for logs, error handling, request IDs, audit events, metrics and redaction. Use when adding logs, handling exceptions, tracking user activity or debugging something the logs could not explain.', `
# Logging and errors

One JSON object per line, to stdout. Observability: ${pick(a, 'logs', { otel: 'OpenTelemetry.', cloud: 'the cloud provider\'s tools.', vendor: 'the chosen vendor\'s agent.' })} Error tracking: ${pick(a, 'errors', { sentry: 'Sentry.', selfhosted: 'the self-hosted, Sentry-compatible tracker.', cloud: 'the cloud provider\'s tool.' })}

Required fields: \`timestamp\` (UTC), \`level\`, \`service\`, \`env\`, \`version\`, \`requestId\`, \`event\`, and where known \`tenantId\` and \`actorId\`.

\`event\` is a fixed name such as \`order.created\`. Put changing values in their own fields, not inside the message, so people can filter on them.

## What to log

| Moment | Level | Fields |
| --- | --- | --- |
| Request in | info | method, route template, actor, sizes |
| Response out | info | status, duration, error code |
| Step inside a request | debug | step name, counts, decisions taken |
| Call to an external service | info | vendor, operation, status, duration, attempt |
| Handled problem | warn | code, what was done about it |
| Exception | error | error type, stack, request ID, input shape without values |
| Important user action | audit event | actor, action, target, before and after, IP |

## Rules

- Create or accept the request ID at the edge, and pass it to jobs, queues and outbound calls. Return it to the client.
- Redact with an allow-list: log the fields you named, drop the rest. Never log passwords, tokens, OTPs, card data, full documents or raw request bodies.
- Catch an exception only to add context, translate it or recover. Log it once, where it is handled.
- Audit events go to their own append-only store, not to the application log.
- High-volume success logs may be sampled. Errors and audit events never are.

## Alerts

- An alert means a person must act now: errors above normal, failed or stuck jobs, a vendor that is down, spend above its cap.
- Send it to the channel named for this feature in \`docs/operations/runbook.md\`, and add the row if there is none.
- It says what broke, for whom, since when, and links to the runbook step. Never put personal data in it.
- Group repeats. One hundred failures are one alert with a count.
`));

  if (has(a, 'web', 'mobile')) out.push(skill('neev-build-ui-screen', 'Rules for screens and components, covering states, responsive sizes, URLs, interface text, progressive loading, accessibility and forms. Use when building or changing any page, screen or component.', `
# Build a screen

Design every state before the happy path: loading, empty, error with retry, partial data, offline, no permission, and very long content.
${brief ? `
Find the screen in \`docs/design/screens.md\`, or add it. When you finish, update its row truthfully: "sizes checked" means you looked at it at those sizes.
` : ''}${has(a, 'web') ? `
## Sizes

Check at 360, 768 and 1280 px wide${brief ? ', or the sizes agreed in `docs/design/screens.md`' : ''}. Start from the smallest. Nothing scrolls sideways, tables turn into cards or scroll inside their own box, and nothing depends on hovering.

## URL

- Every screen has its own readable URL, in lower case with hyphens.
- Filters, sort, search, tab and page live in the URL, with the same names as the API. Test it: set filters, reload, press back, and open the link in a private window.
- Changing an address needs a redirect from the old one. Never put personal data or tokens in a URL.
` : ''}
## Words

- Write button, empty-state, error and confirmation texts with the design, not at the end. Buttons say what happens ("Send invoice"). Errors say what happened and what to do next. Empty states say how to fill them.
- Never leave placeholder text. If you are unsure of the wording, propose it and tell the person.
${branded ? '- The product name, logo, colours and support address come from the customer\'s brand settings. Check the screen with a second brand.\n' : ''}
## Progressive loading

- Load by route. Load heavy parts (charts, editors, maps) when they are needed.
- Lazy-load images below the fold, with fixed width and height so nothing jumps.
- **Never** lazy-load the main image or text of the first screen. Load it first.
- Long lists: page or virtualise them.
- Show a skeleton shaped like the content if loading takes more than about 300 ms.
${has(a, 'web') ? `
## Budget (75th percentile, real users)

LCP under 2.5 s, INP under 200 ms, CLS under 0.1. A new dependency over 30 KB compressed needs a reason in the pull request.
` : ''}
## Accessibility (WCAG 2.2 AA)

- Everything works by keyboard${has(a, 'mobile') ? ' or screen reader' : ''}, in a sensible order, with a visible focus.
- Real buttons, links, labels and headings. Error text is tied to its field.
- Contrast 4.5:1 for text. Colour is never the only signal.
- Touch targets are at least 24 px, better 44 px. Text can grow to 200% without breaking.

## Forms and text

- Check input on the client for speed and on the server for truth. Keep what the user typed after an error.
- Prevent double submit, and send an idempotency key.
- Text comes from the translation file. Dates, numbers and money use the user's locale.
${has(a, 'mobile') ? `
## Mobile

- Ask for a device permission at the moment it is needed, and keep working if refused.
- Tokens go in the keychain or keystore. Nothing secret ships in the app.
- Handle: killed in the background, slow network, rotation, small screen, older OS version.
- The API must still work for the oldest supported app version.
` : ''}`));

  if (has(a, 'ai')) out.push(skill('neev-change-ai-prompt-or-model', 'Rules for prompts, models, tools, evaluation, cost and safety. Use when adding or changing any LLM call, prompt, agent tool, retrieval step or voice pipeline.', `
# Change an AI feature

1. **Evaluate first.** Run the set in \`evals/\` and note the score. No set yet? Collect at least 20 real examples with expected results before changing the prompt.
2. **Prompts are files** in the repo with a version. Model names are pinned, not "latest".
3. **Output is untrusted input.** Validate it against a schema. On failure, retry once, then use the fallback.
4. **Everything the model reads can try to steer it**: user text, documents, web pages, tool results. Tools get the least access they need, use the caller's permissions, and require a person for anything irreversible.
5. **Data:** send only the classes allowed in \`docs/ai/ai-features.md\`. Redact the rest.
6. **Limits:** set a timeout, a token cap, a maximum number of steps, and spend caps per user and tenant.
7. **Log** prompt version, model, tokens, cost, latency, tool calls and outcome for each call.
8. **Evaluate again** and put both scores in the pull request. A drop needs the person's agreement.
`));

  out.push(skill('neev-record-architecture-decision', 'Write or update a decision record (ADR). Use when choosing a tool, pattern, vendor or data model, when a decision is marked "Not decided yet", or when a past decision changes.', `
# Record a decision

Write one when the choice is hard to undo, affects more than one module, adds a vendor, or someone will ask "why?" later.

1. Look in \`docs/decisions/\` for an existing record. If this replaces it, set the old one to \`Superseded by NNNN\`. Never rewrite an accepted record.
2. Copy \`docs/decisions/template.md\` to the next number.
3. Give at least two real options, including doing nothing. For each: when it fits, what it costs, and why it lost.
4. Consequences include the bad ones, and what would make the team revisit this.
5. Leave the status as \`Proposed\` until the person agrees. Only then set \`Accepted\` with the date and name.
6. Mention the record number in the pull request, and in a code comment where the choice looks surprising.
`));

  out.push(skill('neev-review-before-commit', 'Self-review of the current changes against the project baseline. Use before every commit or pull request, and when asked to review code.', `
# Review before commit

Run, and fix what they report:

\`\`\`
node .neev/check.mjs --working
node .neev/run.mjs lint
node .neev/run.mjs test
\`\`\`

Then read your own diff and answer each question with a file and line, not from memory. The checks above cannot see these:

- **Tests:** would the new test fail without this change? Try it if unsure.
- **Permissions:** who can call this, and is that checked on the server for the right ${cfg.tenantColumn ? 'tenant and ' : ''}owner?
- **Coverage:** run \`node .neev/run.mjs testFull\`, then \`node .neev/coverage.mjs\`. Test the changed lines it lists, or say why not.
- **Bounds:** what happens with zero rows, one row and a million? With a huge upload? With the same request twice?
- **Failure:** what if the vendor times out, or the process dies halfway?
- **Data:** is anything personal logged, cached, sent to a vendor or left behind after deletion?
${data ? '- **Queries:** does each new query have an index and a limit? Can the migration run while the old version is live?\n' : ''}- **Docs:** did the contract, \`.env.example\`, runbook, service register or a decision record need a change?
- **Pipeline:** will this deploy with what is already configured? List anything a person must set up.
${isModular(a) ? '- **Module:** is each piece of code in the module that owns its data? Does any query touch another module\'s tables?\n' : ''}${brief ? '- **Brief:** does this match the frozen brief in \\`docs/features/\\`? Is it closed to plans and account types that should not have it?\n' : ''}- **Scope:** is anything here not needed for this change? Take it out.

Report: what changed, what you tested and the result, what you did not test, and what the person must do. Never say tests pass without having run them.

If a check is wrong, tell the person. Do not skip it, edit it or add an exception yourself.
`));

  if (a.stage !== 'prototype') out.push(skill('neev-prepare-release', 'Release and launch readiness. Use before a production deploy, a first launch, an app store submission or a risky migration.', `
# Prepare a release

1. Run \`node .neev/check.mjs --release\`. It lists open decisions, unfinished documents and unticked launch items.
2. For each item in \`docs/launch-checklist.md\`, look for real evidence: a test run, a dashboard link, a dated restore. Do not tick an item for the person; tell them what is missing.
3. Write the release note: what changes for users, new variables or secrets, migrations, flags, and vendor changes.
4. Write the rollback: the exact command, how long it takes, and what happens to data written in between. If a migration cannot be undone, say so first.
5. Name what to watch for the first hour, and the number that means "roll back".
${has(a, 'mobile') ? '6. Mobile: check the minimum supported version, the oldest app against the new API, store notes, signing, and the staged rollout percentage.\n' : ''}
A person presses the button.
`));
  return out;
}
