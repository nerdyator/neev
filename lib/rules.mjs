// The Neev baseline: one catalog, used for docs/baseline.md, AGENTS.md, the skills and the checks.
// gate: when the rule is due. kinds: which products it applies to ("all" or a subset).
// how:  block  = a deterministic check stops the commit and the merge
//       warn   = a deterministic check reports it
//       skill  = the coding agent is told how, and a reviewer confirms
//       release= `check --release` stops the release
export const GATES = {
  day0: { title: 'Decide on day 0', lead: 'Expensive to change once data, clients or partners depend on them.' },
  week1: { title: 'Set up in week 1', lead: 'Cheap now, and every later change benefits.' },
  change: { title: 'Every change', lead: 'The definition of done for a pull request.' },
  launch: { title: 'Before launch', lead: 'Needed before real users or real data.' },
  growth: { title: 'When it grows', lead: 'Do nothing until the trigger happens.' },
};

const r = (id, gate, title, rule, why, how = 'skill', kinds = 'all') => ({ id, gate, title, rule, why, how, kinds });

export const RULES = [
  // ---------------------------------------------------------------- day 0
  r('ARC-01', 'day0', 'System shape', 'Default: a modular monolith. One backend, split into modules by business area such as orders or billing. Split out a service only for a named reason: scale, isolation or team ownership.', 'Merging services back is much harder than splitting a module out.'),
  r('ARC-02', 'day0', 'Background work', 'Decide how jobs run, retry and fail. Default: write an outbox row in the same transaction, publish to a queue, and send repeated failures to a dead-letter queue.', 'Lost or doubled messages, emails and payments that nobody can trace.'),
  r('ARC-03', 'day0', 'Module boundaries', 'Each module owns its tables and offers a small interface called `exports`. Other modules use that or its events, never its tables or internals. A register says who owns what.', 'Modules that share tables cannot be scaled or split out later.', 'block', ['api', 'worker', 'web']),
  r('ARC-04', 'day0', 'Stateless apps', 'Keep sessions, uploaded files, locks and schedules outside the process, so any app can run as several copies.', 'A second copy logs people out, loses files or runs jobs twice.', 'skill', ['api', 'worker', 'web']),
  r('DAT-01', 'day0', 'Tenancy', 'Pick single tenant, shared schema, schema per tenant or database per tenant. Carry the tenant key in every table, cache key, queue message and log line.', 'Touches every query, index, job and export.', 'warn', ['api', 'worker', 'web', 'mobile', 'ai']),
  r('DAT-02', 'day0', 'Record IDs', 'Use one ID type everywhere. Public IDs must not be guessable or reveal volume. Default: UUIDv7.', 'URLs, foreign keys and partner systems already hold the old IDs.', 'skill', ['api', 'worker', 'web', 'mobile', 'ai']),
  r('DAT-03', 'day0', 'Delete and retention', 'Soft-delete business records. Expire technical data such as sessions and tokens. Give personal data a purge date.', 'Hard-deleted rows are gone, and personal data kept forever becomes a legal problem.', 'block', ['api', 'worker', 'web', 'mobile', 'ai']),
  r('DAT-04', 'day0', 'Who changed what', 'Business tables carry created, updated and deleted, each with "at" and "by". "By" can be a system actor. Important entities also write an append-only history.', 'History that was never recorded cannot be rebuilt.', 'block', ['api', 'worker', 'web', 'mobile', 'ai']),
  r('DAT-05', 'day0', 'Time, money and text', 'Store UTC timestamps and the user\'s time zone separately. Store money as integer minor units plus a currency code. Use UTF-8 and E.164 phone numbers.', 'Old values are ambiguous and cannot be corrected in bulk.'),
  r('DAT-06', 'day0', 'Data classes', 'Label each field public, internal, personal or sensitive. The label decides logging, encryption, export and retention.', 'Without labels, every privacy request turns into an investigation.'),
  r('API-01', 'day0', 'Contract first', 'Write and review the API contract before the handler. Generate types, mocks and reference docs from it.', 'Clients get built on accidents of the first implementation.', 'warn', ['api', 'web', 'mobile', 'ai']),
  r('API-02', 'day0', 'One error format', 'Every error has the same shape: a stable code, a human message and the request ID. Default for REST: RFC 9457 problem details.', 'Each client ends up parsing each endpoint differently.', 'skill', ['api', 'web', 'mobile', 'ai']),
  r('API-03', 'day0', 'Pagination', 'Every list has a maximum page size. Use cursors for feeds and large sets, and offsets only for small admin tables.', 'Adding a limit later breaks clients that expected the full list.', 'skill', ['api', 'web', 'mobile', 'ai']),
  r('API-04', 'day0', 'Idempotency', 'Requests that create, charge or send accept an idempotency key. Webhook and queue consumers ignore an event ID they have already handled.', 'Retries turn into duplicate orders and double charges.', 'skill', ['api', 'worker', 'web', 'mobile', 'ai']),
  r('API-05', 'day0', 'Versioning', 'Choose a versioning scheme and a notice period for removals. Additive changes need no new version.', 'An API without a scheme can never remove anything.', 'skill', ['api', 'web', 'mobile', 'ai']),
  r('API-06', 'day0', 'Filter, sort and search', 'Every list uses one query format. Clients filter and sort only by approved fields, every sort ends on a unique field, and an unknown field returns an error.', 'Each endpoint invents its own format, and clients come to depend on all of them.', 'skill', ['api', 'web', 'mobile', 'ai']),
  r('MSG-01', 'day0', 'Backend messages', 'Emails, SMS, push and error texts come from templates in the user\'s language, with a default language as the fallback.', 'Sentences built inside code cannot be translated, only rewritten.', 'skill', ['api', 'worker']),
  r('FEA-03', 'day0', 'White label', 'Decide early whether customers can use their own brand. Name, logo, colours, domain and sender address then come from settings, never from code.', 'Later you have to find every place the brand was typed in.', 'warn', ['web', 'mobile', 'api']),
  r('SEC-01', 'day0', 'Sign-in', 'Choose who owns identity: a managed provider, a self-hosted one or the framework. Your own user ID stays separate from the provider\'s.', 'Changing provider can force every user to reset their login.'),
  r('SEC-02', 'day0', 'Permissions', 'Deny by default. Check on the server, in one place, with tenant and ownership included.', 'Checks scattered across handlers cannot be reviewed or trusted.'),
  r('SEC-03', 'day0', 'Secrets and config', 'Config comes from the environment and secrets from a secret manager. Nothing secret goes in the repo, the client bundle or a prompt.', 'A leaked key stays in git history until it is rotated.', 'block'),
  r('OBS-01', 'day0', 'Structured logs', 'Log JSON with timestamp, level, service, environment, request ID, tenant, actor and event name. Pass the request ID through jobs and outbound calls.', 'A request that crosses services cannot be followed.', 'warn'),
  r('OPS-01', 'day0', 'Environments and region', 'Local, staging and production use separate accounts, data and keys. Choose the region for data residency and latency.', 'Moving region is a full data migration.'),
  r('OWN-01', 'day0', 'Account ownership', 'Domains, cloud, repos, stores and vendor accounts belong to the company, with two admins and MFA.', 'Recovering an account from a former vendor or employee can stop the business.'),

  // ---------------------------------------------------------------- week 1
  r('REP-01', 'week1', 'Repo rules', 'Protect the main branch. Use short-lived branches, one review, conventional commits and code owners for risky folders.', 'History and responsibility stay readable.', 'block'),
  r('REP-02', 'week1', 'CI on every pull request', 'Run lint, types, tests, build, the baseline check, a secret scan and a dependency scan.', 'Every later rule depends on this one.', 'block'),
  r('REP-03', 'week1', 'Delivery and rollback', 'Build one artifact and promote it through the environments. Rolling back is one command.', 'Rebuilding per environment ships code nobody tested.'),
  r('REP-04', 'week1', 'Infrastructure as code', 'Create cloud resources from code. Console changes are for emergencies and get written back.', 'Nobody can recreate an environment made by hand.'),
  r('DEV-01', 'week1', 'One-command local setup', 'Setup, run, test and local deploy are one command each, with seed data. A new joiner is running within 30 minutes.', 'Slow setup means people test in staging.'),
  r('TST-01', 'week1', 'Test strategy', 'Write down what unit, integration, contract and end-to-end tests each cover, how test data is made, and what happens to a flaky test.', 'Without it the suite grows slow and gets ignored.'),
  r('TST-02', 'week1', 'Coverage report', 'Every pull request shows the coverage of the lines it changed. Total coverage may not fall below the recorded floor.', 'A good total hides new code that nobody tested.', 'block'),
  r('API-07', 'week1', 'API collection', 'The Postman collection is generated from the contract and never edited by hand.', 'A collection kept by hand is wrong within weeks.', 'skill', ['api', 'web', 'mobile', 'ai']),
  r('DOC-01', 'week1', 'Docs beside the code', 'Keep the HLD, LLDs for risky modules, runbook, pipeline doc and onboarding guide in the repo. Generate API reference from the contract.', 'Docs in another tool go stale without anyone noticing.', 'release'),
  r('DOC-02', 'week1', 'Decision records', 'Each significant decision is one short ADR with context, options considered, why the others lost, and consequences.', 'New people reopen settled questions, or are afraid to touch them.', 'block'),
  r('DOC-03', 'week1', 'NFR register', 'Each feature records numbers for latency, availability, volume and retention, and how each is measured.', '"It should be fast" cannot be tested.', 'release'),
  r('DOC-04', 'week1', 'User docs', 'Public docs live in the repo and deploy from CI, using Fumadocs, Docusaurus or similar.', 'Support answers the same questions by hand.'),
  r('OBS-02', 'week1', 'Error tracking', 'Send exceptions to a tracker with release, environment, user ID and request ID. Upload source maps and symbols.', 'Logs alone do not group, count or alert on a new error.'),
  r('OBS-03', 'week1', 'Metrics and traces', 'Measure traffic, errors, latency and saturation per service, and trace requests across services. Default: OpenTelemetry.', 'You learn about an outage from a customer.'),
  r('OBS-04', 'week1', 'Alert channel', 'Each feature or API names the chat channel, such as Slack, that gets its alerts, and what counts as one.', 'Alerts that go to everybody are read by nobody.', 'skill', ['api', 'worker', 'web', 'ai']),
  r('DAT-07', 'week1', 'Database roles', 'Use separate users for migrations, the app, read-only access and analytics. People do not write to production directly.', 'One leaked app credential can otherwise drop the schema.', 'skill', ['api', 'worker', 'web', 'mobile', 'ai']),
  r('DAT-08', 'week1', 'Migrations', 'Version every schema change, run it in CI, and test it against production-sized data.', 'A migration that is instant locally can lock a large table.', 'skill', ['api', 'worker', 'web', 'mobile', 'ai']),
  r('INT-01', 'week1', 'External-service register', 'For each vendor record endpoints, owner, auth, limits, timeout, retries, cost and what happens when it is down.', 'Nobody knows what breaks when a vendor does.', 'warn'),
  r('INT-02', 'week1', 'One adapter per vendor', 'Call each vendor through one module that owns timeouts, retries, logging and redaction.', 'Swapping a vendor otherwise touches the whole codebase.'),
  r('SEC-04', 'week1', 'Dependencies', 'Commit lock files, automate updates, and list the licences you accept.', 'Old packages are the easiest way in.'),
  r('PRO-01', 'week1', 'Backlog and glossary', 'Track work in one place with a definition of ready and of done. Keep a glossary so code, API and UI use the same words.', 'Three names for one concept becomes three implementations.'),
  r('PRO-02', 'week1', 'Product events', 'Agree event names and properties before the first event is sent.', 'Renamed events break every past comparison.', 'skill', ['web', 'mobile', 'api', 'ai']),
  r('OPS-02', 'week1', 'Feature flags', 'Release risky work behind a flag with an owner and an expiry date.', 'Deploy and release stay separate, and old flags get removed.'),
  r('OPS-03', 'week1', 'One container per app', 'Web, API, worker and database each run in their own container: pinned image, separate build stage, non-root user, health check, no secrets inside. A module is not a container.', 'What passed on a laptop is then what runs on the server.', 'block', ['api', 'worker', 'web']),
  r('OPS-04', 'week1', 'Docker Compose', 'One compose file describes every app with its limits, networks and health checks. Laptop-only changes go in the override file. Only the proxy is published, never the database.', 'Ports that Docker publishes bypass a host firewall such as ufw.', 'block', ['api', 'worker', 'web']),
  r('AGT-01', 'week1', 'Coding-agent policy', 'Agents get no production credentials and cannot switch off checks. A person reviews every merge.', 'An agent under pressure to finish will bypass a failing gate.', 'block'),

  // ---------------------------------------------------------------- every change
  r('CHG-01', 'change', 'Tests travel with code', 'New behaviour and every bug fix comes with a test. Fast tests pass before the commit and the full suite before the merge.', 'A fix without a test comes back.', 'warn'),
  r('CHG-02', 'change', 'Docs in the same pull request', 'Update the contract, ADR, env example, runbook and service register alongside the code that changed them.', 'A follow-up docs ticket never gets done.', 'warn'),
  r('CHG-03', 'change', 'Indexes', 'Each new query pattern gets an index decision. Read the query plan for any table expected to pass 10,000 rows.', 'Missing indexes only show up under real load.', 'skill', ['api', 'worker', 'web', 'mobile', 'ai']),
  r('CHG-04', 'change', 'Expand, migrate, contract', 'Add the new column, backfill and switch reads, then remove the old one in a later release.', 'A rename in one step breaks the version still running, and blocks rollback.', 'block', ['api', 'worker', 'web', 'mobile', 'ai']),
  r('CHG-05', 'change', 'Bounds on everything', 'No unbounded query, loop, upload, queue or retry.', 'Works with ten rows, fails with ten million.'),
  r('CHG-06', 'change', 'Outbound calls', 'Set a timeout, cap retries with backoff and jitter, and log the request and response with sensitive fields redacted.', 'One slow vendor can use up every worker you have.'),
  r('CHG-07', 'change', 'Pipeline impact', 'A new variable, secret, service, job or migration comes with its pipeline and environment change.', 'Works locally, fails on deploy.', 'warn'),
  r('CHG-08', 'change', 'Permission tests', 'Each new endpoint is tested for no login, the wrong user and the wrong tenant.', 'Broken access control is the most common serious web flaw.', 'skill', ['api', 'web', 'mobile', 'ai']),
  r('CHG-09', 'change', 'Validate at the edge', 'Check type, size and range for all input: requests, webhooks, files, queue messages and model output.', 'Bad data is far cheaper to reject than to clean.'),
  r('CHG-10', 'change', 'Audit events', 'Sign-ins, permission changes, exports, deletes and money movements write an audit event.', 'You cannot answer "who did this?" afterwards.'),
  r('CHG-11', 'change', 'Small pull requests', 'One purpose each, small enough to review properly.', 'Large ones get approved without being read.'),
  r('PRO-03', 'change', 'Frozen scope', 'A short brief for each feature is agreed and frozen before design starts. A later change is recorded with its reason and its effect on the plan.', 'Scope grows quietly, and nobody can say when or why.', 'block'),
  r('FEA-01', 'change', 'Effect on other panels', 'Each feature states what changes for admins, partners and agencies, even if the answer is "nothing".', 'Support finds out about the feature from a customer.', 'block', ['web', 'mobile', 'api']),
  r('FEA-02', 'change', 'Plan and account type', 'Each feature states which plan or account type gets it, such as an agency with several clients. The server checks that in one place.', 'Plan names spread through the code, and every price change becomes a project.', 'block', ['web', 'mobile', 'api']),

  // ---------------------------------------------------------------- launch
  r('LCH-01', 'launch', 'Threat model and security review', 'List what an attacker would want and how they would try. Fix high findings, and get an outside test if the data is sensitive.', '', 'release'),
  r('LCH-02', 'launch', 'Rate limits and abuse', 'Limit per user, IP and tenant, with tighter limits on sign-in, OTP, search and anything that costs money. Return 429 with Retry-After.', '', 'release', ['api', 'web', 'mobile', 'ai']),
  r('LCH-03', 'launch', 'Restore, not just backup', 'Restore a backup into a clean environment, time it, and compare with the data loss and downtime you promised.', '', 'release'),
  r('LCH-04', 'launch', 'Alerts and on-call', 'Alert on what users feel. Each alert has an owner and a runbook step.', '', 'release'),
  r('LCH-05', 'launch', 'Privacy', 'Notice, consent, export, correction, erasure and a breach process all work, and someone has tried them.', '', 'release'),
  r('LCH-06', 'launch', 'Load test', 'Test at three times the expected peak and write down what breaks first.', '', 'release'),
  r('LCH-07', 'launch', 'Rollback rehearsal', 'Roll back once on purpose, including a release that had a migration.', '', 'release'),
  r('LCH-08', 'launch', 'Support access', 'Support staff use an admin tool with its own permissions and an audit trail, not the database.', '', 'release'),
  r('LCH-09', 'launch', 'Cost alerts', 'Tag resources, set a budget, and alert at 50, 80 and 100 percent.', '', 'release'),
  r('LCH-10', 'launch', 'Legal pages and licences', 'Terms, privacy policy and open-source notices are published and checked by whoever owns legal.', '', 'release'),

  // ---------------------------------------------------------------- growth
  r('GRW-01', 'growth', 'Search engine', 'Add a dedicated search engine with a rebuild path.', 'Database full-text search misses its latency target, or users need typo tolerance and facets.'),
  r('GRW-02', 'growth', 'Cache', 'Add a cache with a key scheme, a TTL and an owner for invalidation.', 'A read is still too slow after indexing.'),
  r('GRW-03', 'growth', 'Partitions, archive and replicas', 'Partition or archive the largest tables, or add read replicas.', 'Purges, backups or migrations on one table no longer fit their window.'),
  r('GRW-04', 'growth', 'Contract tests', 'Verify consumers against the contract in CI.', 'A second team or an outside customer depends on the API.'),
  r('GRW-05', 'growth', 'Error budgets', 'Set SLOs and slow feature work when the budget runs out.', 'Reliability and features compete for the same week.'),
  r('GRW-06', 'growth', 'Analytics store', 'Copy data to a warehouse.', 'A report slows production.'),
  r('GRW-07', 'growth', 'Certification', 'Start SOC 2 or ISO 27001 evidence collection.', 'The first enterprise security questionnaire arrives.'),
  r('GRW-08', 'growth', 'Second region', 'Design failover and practise it.', 'A contract or the cost of downtime demands it.'),
  r('GRW-09', 'growth', 'Split out a module', 'Run it as its own app behind the interface it already has, with its own database.', 'Measurements show that one module needs its own scale, isolation or release timing.', 'skill', ['api', 'worker', 'web']),
  r('GRW-10', 'growth', 'More than one server', 'Move the same images to Kubernetes or a managed container service.', 'One server is not enough, or a pause during deploys is not acceptable.', 'skill', ['api', 'worker', 'web']),

  // ---------------------------------------------------------------- web
  r('WEB-01', 'week1', 'Progressive loading', 'Lazy-load routes, below-the-fold images and heavy components. Never lazy-load the main content of the first screen.', 'Lazy-loading the hero image makes the page slower.', 'skill', ['web']),
  r('WEB-02', 'week1', 'Performance budget', 'Hold LCP at 2.5 s, INP at 200 ms and CLS at 0.1 for the 75th percentile, and check bundle size in CI.', 'Pages slow down a little with each release.', 'skill', ['web']),
  r('WEB-03', 'change', 'Every state designed', 'Each screen handles loading, empty, error, partial, offline and no-permission.', 'Only the happy path gets built otherwise.', 'skill', ['web', 'mobile']),
  r('WEB-04', 'change', 'Accessibility', 'Meet WCAG 2.2 AA: keyboard use, focus, labels, contrast and target size. Test on every pull request.', 'Retrofitting it means rebuilding components.', 'skill', ['web', 'mobile']),
  r('WEB-05', 'week1', 'Browser security', 'Set a content security policy, secure cookies, CSRF protection and a strict CORS list.', 'A strict policy is hard to add once inline scripts exist.', 'skill', ['web']),
  r('WEB-07', 'week1', 'Readable URLs', 'Every screen has a readable URL that includes its filters, sort, tab and page. Old addresses redirect.', 'People cannot share, bookmark or go back, and old links break.', 'skill', ['web']),
  r('WEB-08', 'change', 'Responsive', 'Check every screen at the agreed sizes. Default: 360, 768 and 1280 px wide, with no sideways scrolling.', 'It is designed on a laptop and used on a phone.', 'skill', ['web']),
  r('UX-01', 'change', 'Interface text', 'Button, empty-state, error and confirmation texts are written during design. An error says what happened and what to do next.', 'Otherwise the developer writes them last, in a hurry.', 'skill', ['web', 'mobile']),
  r('WEB-06', 'day0', 'Languages', 'Keep text out of components from the start if a second language is likely.', 'Extracting strings later touches every screen.', 'skill', ['web', 'mobile']),

  // ---------------------------------------------------------------- mobile
  r('MOB-01', 'day0', 'Forced update', 'The first release checks a minimum supported version from the server.', 'You cannot add it to versions that are already installed.', 'skill', ['mobile']),
  r('MOB-02', 'day0', 'Offline and sync', 'Decide what works offline, how writes queue, and who wins a conflict.', 'It changes the data model and every screen.', 'skill', ['mobile']),
  r('MOB-03', 'day0', 'Signing keys and stores', 'Signing keys are backed up and store accounts belong to the company.', 'A lost key can mean publishing a new app.', 'skill', ['mobile']),
  r('MOB-04', 'change', 'Old versions still work', 'The API supports every app version above the minimum. Test the oldest one.', 'Users update over months, not minutes.', 'skill', ['mobile']),
  r('MOB-05', 'change', 'Device permissions', 'Ask in context, and keep working when the answer is no.', 'Asking on first launch gets refused.', 'skill', ['mobile']),
  r('MOB-06', 'week1', 'On-device data', 'Keep tokens in the keychain or keystore. Ship no secrets inside the app.', 'App bundles are easy to unpack.', 'skill', ['mobile']),
  r('MOB-07', 'launch', 'Staged rollout', 'Release to a small percentage first and halt below your crash-free target.', '', 'release', ['mobile']),

  // ---------------------------------------------------------------- AI features
  r('AIF-01', 'day0', 'Data sent to models', 'List which data classes may go to which provider, and under what retention terms.', 'Data already sent cannot be recalled.', 'skill', ['ai']),
  r('AIF-02', 'week1', 'Evaluation set', 'Collect real examples with expected results before tuning prompts. Run them in CI on every prompt or model change.', 'Without it, each prompt fix quietly breaks something else.', 'skill', ['ai']),
  r('AIF-03', 'change', 'Prompts and models are code', 'Version prompts and pin model names. Log prompt version, model, tokens, cost and outcome for each call.', 'You cannot explain or repeat a past answer.', 'skill', ['ai']),
  r('AIF-04', 'change', 'Model output is untrusted', 'Validate it against a schema. Give tools the least access they need, and require approval for anything irreversible.', 'Text in a document or web page can steer the model.', 'skill', ['ai']),
  r('AIF-05', 'launch', 'Cost caps and fallback', 'Cap spend per request, user and tenant. Define what the user sees when the model is slow, wrong or down.', '', 'release', ['ai']),
];

export const HOW = {
  block: 'Blocked by a check',
  warn: 'Reported by a check',
  skill: 'Agent skill and review',
  release: 'Release gate',
};

const STAGE_GATES = {
  prototype: ['day0', 'change'],
  production: ['day0', 'week1', 'change', 'launch', 'growth'],
  regulated: ['day0', 'week1', 'change', 'launch', 'growth'],
};

export function applies(rule, answers) {
  if (!STAGE_GATES[answers.stage ?? 'production'].includes(rule.gate) && !['SEC-03', 'REP-01', 'AGT-01'].includes(rule.id)) return false;
  if (['PRO-03', 'FEA-01', 'FEA-02'].includes(rule.id) && answers.stage === 'prototype') return false;
  if (rule.id === 'FEA-01' && !answers.audiences?.length) return false;
  if (rule.id === 'FEA-03' && answers.whiteLabel === 'no') return false;
  if (rule.kinds === 'all') return true;
  if (answers.datastore === 'none' && rule.id.startsWith('DAT-')) return false;
  if (answers.apiStyle === 'none' && rule.id.startsWith('API-')) return false;
  if (['ARC-03', 'GRW-09'].includes(rule.id) && ['simple', 'services'].includes(answers.architecture)) return false;
  if (['OPS-03', 'OPS-04', 'GRW-10'].includes(rule.id) && ['platform', 'none'].includes(answers.runtime)) return false;
  return rule.kinds.some((k) => answers.kinds.includes(k));
}
/** The label must match what the checks do at this strictness, not only at "standard". */
const howFor = (rule, { strictness }) => (strictness === 'strict' && rule.how === 'warn' ? 'block' : strictness === 'advisory' && rule.how === 'block' && /^(ARC|DAT|DOC|TST|OPS|CHG|PRO|FEA)-/.test(rule.id) ? 'warn' : rule.how);
export const rulesFor = (answers) => RULES.filter((x) => applies(x, answers)).map((x) => ({ ...x, how: howFor(x, answers) }));
