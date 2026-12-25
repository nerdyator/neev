// The interview. Every question with `adr` becomes a decision record in docs/decisions/.
// "later" is always allowed on those: it creates an open ADR that blocks the release until answered.
const o = (value, label, fit = '', cost = '') => ({ value, label, fit, cost });
const has = (a, ...k) => k.some((x) => a.kinds.includes(x));
const serverSide = (a) => has(a, 'api', 'worker', 'web', 'mobile', 'ai');
const runs = (a) => has(a, 'api', 'worker', 'web');
const withData = (a) => serverSide(a) && a.datastore !== 'none';
const withApi = (a) => has(a, 'api', 'web', 'mobile', 'ai') && a.apiStyle !== 'none';

export const QUESTIONS = [
  { id: 'name', group: 'Project', type: 'text', ask: 'Project name', def: 'my-project' },
  { id: 'summary', group: 'Project', type: 'text', ask: 'One sentence: what does it do, and for whom?', def: '' },
  { id: 'kinds', group: 'Project', type: 'multi', ask: 'What are you building?', def: ['web', 'api'], options: [
    o('web', 'Web app or site'), o('mobile', 'Mobile app'), o('api', 'API or backend'), o('worker', 'Background jobs or data pipeline'),
    o('library', 'Library, SDK or CLI'), o('ai', 'AI features (LLM, voice, agents)') ] },
  { id: 'stage', group: 'Project', type: 'select', ask: 'How serious is it?', def: 'production', options: [
    o('prototype', 'Prototype', 'Core rules only, no launch gate'),
    o('production', 'Production', 'The full baseline'),
    o('regulated', 'Regulated or sensitive', 'The full baseline, and every check blocks') ] },
  { id: 'stack', group: 'Project', type: 'text', ask: 'Stack, in your own words (leave empty if undecided)', def: '' },
  { id: 'layout', group: 'Project', type: 'select', ask: 'Repo layout', def: 'monorepo', adr: 'Repository layout', rules: ['ARC-01'], options: [
    o('monorepo', 'Monorepo', 'One change can cover the client, API and contract together', 'CI needs to build only what changed'),
    o('single', 'Single app', 'One product with one deployable', 'Splitting later moves history around'),
    o('polyrepo', 'One repo per service', 'Teams release independently', 'Changes across repos need coordination and versioned contracts') ] },
  { id: 'architecture', group: 'Project', type: 'select', ask: 'How is the backend structured?', def: 'modular', when: runs, adr: 'Backend architecture', rules: ['ARC-01', 'ARC-03'], options: [
    o('modular', 'Modular monolith', 'One app to run, with modules that can be split out later', 'Boundaries hold only if they are enforced; modules cannot be released separately'),
    o('services', 'Separate services from the start', 'Several teams, or parts with very different load', 'Network failures, distributed data and more to run from day one'),
    o('simple', 'One simple app, no modules', 'Prototypes and small tools', 'Untangling it later means moving code and data together') ] },
  { id: 'runtime', group: 'Project', type: 'select', ask: 'How will it run?', def: 'compose', when: runs, adr: 'How it runs', rules: ['OPS-03', 'OPS-04', 'GRW-10'], options: [
    o('compose', 'Docker Compose, on laptops and on the server', 'Products that fit on one server', 'No automatic failover, and a short pause on each deploy'),
    o('orchestrator', 'Docker Compose locally, Kubernetes or a container service in production', 'Several servers, autoscaling or deploys without a pause', 'A cluster to learn, run and pay for'),
    o('platform', 'A managed platform that builds from source', 'Small teams and uneven traffic', 'Tied to that platform, and hard to run the same way locally'),
    o('none', 'No containers', 'One program on one machine', 'Each machine is set up by hand, or by scripts you maintain') ] },

  { id: 'audiences', group: 'Users', type: 'multi', ask: 'Who uses it, besides end users?', def: ['admin'], when: (a) => has(a, 'web', 'mobile', 'api'), options: [
    o('admin', 'Our own admins or support staff'), o('partner', 'Partners or resellers, with their own panel'), o('agency', 'Agencies that manage several client accounts') ] },
  { id: 'whiteLabel', group: 'Users', type: 'select', ask: 'White label: can a customer use their own brand?', def: 'no', when: (a) => has(a, 'web', 'mobile', 'api'), adr: 'White labelling', rules: ['FEA-03'], options: [
    o('no', 'No, always our brand', 'One product under one name', 'Adding it later means finding every place the brand appears'),
    o('theme', 'Their logo and colours', 'Customers who show it to their own users', 'Every screen and email is tested with more than one theme'),
    o('full', 'Everything: name, domain, sender address', 'Resellers who sell it as their own', 'Domains, certificates, email reputation and app-store listings for each customer') ] },

  { id: 'datastore', group: 'Data', type: 'select', ask: 'Main data store', def: 'sql', when: serverSide, adr: 'Main data store', rules: ['DAT-03', 'DAT-04'], options: [
    o('sql', 'Relational (PostgreSQL, MySQL)', 'Related data, reporting and strong consistency', 'Schema changes need planned migrations'),
    o('document', 'Document or key-value (MongoDB, DynamoDB, Firestore)', 'Known access patterns and very large scale', 'New query patterns can mean remodelling; joins and constraints move into code'),
    o('both', 'Both', 'Different parts have clearly different needs', 'Two systems to run, back up and keep consistent'),
    o('none', 'No data store', 'Stateless tools', 'None') ] },
  { id: 'tenancy', group: 'Data', type: 'select', ask: 'Tenancy: how is customer data separated?', def: 'shared', when: withData, adr: 'Tenancy model', rules: ['DAT-01'], options: [
    o('shared', 'Shared tables with a tenant_id column', 'Many small customers, lowest running cost', 'One missing filter leaks data, so enforce it with row-level security or one data layer'),
    o('schema', 'One schema per tenant', 'Tens to hundreds of customers who want more isolation', 'Every migration runs once per tenant'),
    o('database', 'One database per tenant', 'Large customers with isolation or residency terms', 'Highest cost and operating effort'),
    o('single', 'Single tenant', 'Internal tools and consumer apps', 'Adding tenants later touches every table and query') ] },
  { id: 'ids', group: 'Data', type: 'select', ask: 'Record IDs', def: 'uuidv7', when: withData, adr: 'Record identifiers', rules: ['DAT-02'], options: [
    o('uuidv7', 'UUIDv7', 'Unique without coordination and sorted by time, so indexes stay compact', 'Shows creation time; long in URLs'),
    o('bigint-public', 'Number inside, random public ID outside', 'Smallest indexes and fastest joins', 'Two IDs to keep straight'),
    o('prefixed', 'Prefixed random IDs (ord_8f3k...)', 'Easy to recognise in logs and support tickets', 'Stored as text, and needs one shared generator'),
    o('native', 'Whatever the data store generates', 'Document stores and small tools', 'Tied to that store') ] },
  { id: 'deletePolicy', group: 'Data', type: 'select', ask: 'What happens when something is deleted?', def: 'soft-purge', when: withData, adr: 'Delete and retention policy', rules: ['DAT-03', 'LCH-05'], options: [
    o('soft-purge', 'Soft delete, then purge personal data on a schedule', 'Recovery and history, while erasure requests can still be met', 'Every query needs the filter, unique indexes must ignore deleted rows, and a purge job must run'),
    o('soft', 'Soft delete only', 'No personal data is stored', 'Tables only grow'),
    o('archive', 'Move to an archive table, then delete', 'Large tables that must stay fast', 'Restoring means moving rows back with their relations'),
    o('hard', 'Hard delete', 'Caches and data that can be rebuilt', 'No recovery') ] },
  { id: 'sensitivity', group: 'Data', type: 'select', ask: 'Most sensitive data you will hold', def: 'personal', when: serverSide, options: [
    o('none', 'Nothing about people'), o('personal', 'Personal data (name, phone, email, location)'),
    o('sensitive', 'Health, financial, biometric or children\'s data'), o('card', 'Payment card data') ] },
  { id: 'privacy', group: 'Data', type: 'multi', ask: 'Privacy laws that may apply', def: ['dpdp'], when: (a) => serverSide(a) && a.sensitivity !== 'none', options: [
    o('dpdp', 'DPDP Act (India)'), o('gdpr', 'GDPR (EU, UK)'), o('hipaa', 'HIPAA (US health)'), o('other', 'Other or not sure') ] },

  { id: 'apiStyle', group: 'API', type: 'select', ask: 'API style', def: 'rest', when: (a) => has(a, 'api', 'web', 'mobile', 'ai'), adr: 'API style', rules: ['API-01', 'API-02'], options: [
    o('rest', 'REST with OpenAPI', 'Public APIs, partners and many client languages', 'Some over-fetching; the contract needs discipline'),
    o('graphql', 'GraphQL', 'Several clients that each need a different shape', 'Caching, cost limits and permissions are harder'),
    o('grpc', 'gRPC', 'Internal calls between services', 'Browsers need a proxy'),
    o('rpc', 'Typed RPC in one language (tRPC and similar)', 'One team that owns both ends', 'Not usable by outside clients'),
    o('none', 'No API', 'Static sites, libraries', 'None') ] },
  { id: 'pagination', group: 'API', type: 'select', ask: 'Pagination', def: 'cursor', when: withApi, adr: 'Pagination strategy', rules: ['API-03'], options: [
    o('cursor', 'Cursor for everything', 'Feeds and tables that grow; stable while rows are added', 'No jump to page 7'),
    o('mixed', 'Cursor by default, offset for small admin tables', 'Admin screens that need page numbers', 'Two patterns to document'),
    o('offset', 'Offset and limit', 'Small, stable data', 'Slow on deep pages, and rows shift while paging') ] },
  { id: 'versioning', group: 'API', type: 'select', ask: 'API versioning', def: 'path', when: withApi, adr: 'API versioning and deprecation', rules: ['API-05'], options: [
    o('path', 'In the path (/v1/)', 'Visible, easy to route and cache', 'A new major version is a big step'),
    o('header', 'By date in a header', 'Public APIs with many customers on different versions', 'Needs a compatibility layer per change'),
    o('additive', 'Additive changes only, no versions', 'You control every client', 'Mistakes stay forever') ] },
  { id: 'rateLimit', group: 'API', type: 'select', ask: 'Rate limiting', def: 'both', when: withApi, adr: 'Rate limiting', rules: ['LCH-02'], options: [
    o('both', 'Gateway limits per IP, app limits per user and tenant', 'Public products', 'Two places to configure'),
    o('gateway', 'Gateway only', 'Simple APIs', 'Cannot see the user, plan or cost of a call'),
    o('app', 'App only', 'No gateway in front', 'Abusive traffic still reaches your servers') ] },

  { id: 'auth', group: 'Access', type: 'select', ask: 'Sign-in', def: 'managed', when: serverSide, adr: 'Authentication', rules: ['SEC-01'], options: [
    o('managed', 'Managed provider', 'Fastest safe start; SSO and MFA included', 'Cost per user, and moving away takes planning'),
    o('selfhosted', 'Self-hosted identity server', 'Data residency or many users', 'You patch and run it'),
    o('framework', 'Library inside the app', 'Simple products with one app', 'You own MFA, SSO and account recovery'),
    o('none', 'No sign-in', 'Public or internal-network tools', 'Adding users later touches every record') ] },
  { id: 'permissions', group: 'Access', type: 'select', ask: 'Permissions', def: 'rbac', when: (a) => serverSide(a) && a.auth !== 'none', adr: 'Authorization model', rules: ['SEC-02'], options: [
    o('rbac', 'Roles', 'Clear job types', 'Special cases multiply roles'),
    o('policy', 'Policies on attributes (plan, region, status)', 'Rules that depend on data', 'Harder to answer "who can see this?"'),
    o('relationship', 'Relationships (owner, member, shared with)', 'Documents, folders and teams', 'Needs a dedicated service or careful modelling') ] },

  { id: 'errors', group: 'Operations', type: 'select', ask: 'Error tracking', def: 'sentry', adr: 'Error tracking', rules: ['OBS-02'], options: [
    o('sentry', 'Sentry', 'Broad language support, releases and source maps', 'Cost grows with events, so set a quota'),
    o('selfhosted', 'Self-hosted, Sentry-compatible (GlitchTip and similar)', 'Data must stay with you', 'One more service to run'),
    o('cloud', 'Cloud provider\'s own', 'One bill and one login', 'Weaker grouping and client-side support') ] },
  { id: 'logs', group: 'Operations', type: 'select', ask: 'Logs, metrics and traces', def: 'otel', adr: 'Observability', rules: ['OBS-01', 'OBS-03'], options: [
    o('otel', 'JSON logs with OpenTelemetry', 'Vendor can change without touching code', 'A collector to run'),
    o('cloud', 'JSON logs with the cloud provider\'s tools', 'Least setup', 'Tied to that cloud'),
    o('vendor', 'One vendor\'s agent (Datadog, New Relic)', 'Best tooling out of the box', 'Cost, and instrumentation tied to the vendor') ] },
  { id: 'alerts', group: 'Operations', type: 'select', ask: 'Where do alerts go?', def: 'slack', when: serverSide, options: [
    o('slack', 'Slack'), o('teams', 'Microsoft Teams'), o('chat', 'Another chat tool'), o('email', 'Email') ] },
  { id: 'docsSite', group: 'Operations', type: 'select', ask: 'Public user docs', def: 'fumadocs', adr: 'User documentation site', rules: ['DOC-04'], options: [
    o('fumadocs', 'Fumadocs', 'React and Next.js teams', 'You maintain a small app'),
    o('docusaurus', 'Docusaurus', 'Versioned docs and a large plugin list', 'Heavier look to customise'),
    o('markdown', 'Markdown in the repo for now', 'No public users yet', 'No search or versions') ] },
  { id: 'gitHost', group: 'Operations', type: 'select', ask: 'Git host', def: 'github', options: [
    o('github', 'GitHub'), o('gitlab', 'GitLab'), o('other', 'Other') ] },
  { id: 'backlog', group: 'Operations', type: 'select', ask: 'Backlog lives in', def: 'issues', options: [
    o('issues', 'GitHub or GitLab issues'), o('jira', 'Jira'), o('linear', 'Linear'), o('file', 'docs/backlog.md') ] },

  { id: 'harnesses', group: 'Coding agents', type: 'multi', ask: 'Coding agents the team uses', def: ['claude', 'antigravity', 'codex', 'opencode', 'pi'], options: [
    o('claude', 'Claude Code'), o('antigravity', 'Antigravity'), o('codex', 'Codex'), o('opencode', 'OpenCode'), o('pi', 'Pi') ] },
  { id: 'specKit', group: 'Coding agents', type: 'select', ask: 'Do you use Spec Kit?', def: 'no', options: [
    o('no', 'No'), o('yes', 'Yes, write the baseline into its constitution too') ] },
  { id: 'strictness', group: 'Coding agents', type: 'select', ask: 'How strict should the checks be?', def: 'standard', when: (a) => a.stage !== 'regulated', options: [
    o('standard', 'Standard', 'Clear violations block, judgement calls warn'),
    o('strict', 'Strict', 'Everything blocks'),
    o('advisory', 'Advisory', 'Only leaked secrets block. Good for existing projects') ] },
];

export const COMMANDS = [
  ['setup', 'Install dependencies and prepare the machine'],
  ['dev', 'Run locally'],
  ['lint', 'Lint and type-check'],
  ['test', 'Fast tests (run before every commit)'],
  ['testFull', 'Full test suite (run before push and in CI)'],
  ['build', 'Build'],
  ['deployLocal', 'Deploy locally, the way production runs'],
  ['collection', 'Generate the Postman collection from the contract', true], // has a default, so the interview does not ask
];

export const LATER = 'later';
export const isModular = (a) => a.architecture === 'modular';
export const hasContainers = (a) => ['compose', 'orchestrator'].includes(a.runtime);
export const hasSql = (a) => ['sql', 'both'].includes(a.datastore);
export function visible(q, a) { return !q.when || q.when(a); }

/** Fill in defaults and drop answers to questions that do not apply. Throws on an invalid value. */
export function resolve(raw = {}) {
  const a = {};
  for (const q of QUESTIONS) {
    if (!visible(q, a)) continue;
    let v = raw[q.id] ?? q.def;
    if (q.type === 'multi') {
      v = [].concat(v);
      const bad = v.filter((x) => !q.options.some((p) => p.value === x));
      if (bad.length) throw new Error(`${q.id}: unknown value "${bad[0]}". Use ${q.options.map((p) => p.value).join(', ')}.`);
      if (q.id === 'kinds' && !v.length) throw new Error('kinds: choose at least one.');
    } else if (q.type === 'select') {
      const ok = q.options.some((p) => p.value === v) || (q.adr && v === LATER);
      if (!ok) throw new Error(`${q.id}: unknown value "${v}". Use ${q.options.map((p) => p.value).join(', ')}${q.adr ? ', later' : ''}.`);
    } else v = String(v).trim();
    a[q.id] = v;
  }
  const known = new Set(QUESTIONS.map((q) => q.id));
  const extra = Object.keys(raw).filter((k) => !known.has(k));
  if (extra.length) throw new Error(`Unknown answer "${extra[0]}".`);
  if (a.stage === 'regulated') a.strictness = 'strict';
  return a;
}
/** Answers written by a chat assistant: accept a label or different capitals for a value, and list everything that is wrong at once. */
export function readAnswers(text) {
  const out = { problems: [] }; let raw; const plain = (text ?? '').replace(/[\u201C\u201D]/g, '"').replace(/^\s*\/\/.*$/gm, '').replace(/,(\s*[}\]])/g, '$1');
  try { raw = JSON.parse(plain); } catch (e) { return { problems: [`"Neev answers" is not valid JSON: ${e.message}`] }; }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { problems: ['"Neev answers" must be one JSON object.'] };
  const { commands = {}, ...given } = raw; const same = (x, y) => String(x).trim().toLowerCase() === y.toLowerCase();
  for (const k of Object.keys(commands)) if (!COMMANDS.some(([c]) => c === k)) out.problems.push(`commands: unknown command "${k}". Use ${COMMANDS.map(([c]) => c).join(', ')}.`);
  for (const [k, v] of Object.entries(given)) {
    const q = QUESTIONS.find((x) => x.id === k); if (!q) { out.problems.push(`Unknown setting "${k}".`); continue; } if (q.type === 'text') continue;
    const allowed = [...q.options.map((p) => p.value), ...(q.adr ? [LATER] : [])]; const wish = typeof v === 'boolean' ? (v ? 'yes' : 'no') : v;
    const found = [].concat(wish).map((x) => q.options.find((p) => same(x, p.value) || same(x, p.label))?.value ?? (q.adr && same(x, LATER) ? LATER : { bad: x }));
    for (const f of found) if (f.bad !== undefined) out.problems.push(`${k}: "${f.bad}" is not allowed. Use ${allowed.join(', ')}.`);
    if (q.type === 'select' && found.length !== 1) out.problems.push(`${k}: give one value, not ${found.length}.`); given[k] = q.type === 'multi' ? found : found[0];
  }
  return { ...out, answers: given, commands };
}
export const optionOf = (id, value) => QUESTIONS.find((q) => q.id === id)?.options?.find((p) => p.value === value);
export const labelOf = (id, value) => (value === LATER ? 'Not decided yet' : optionOf(id, value)?.label ?? value);
