// Docker Compose files. The placeholders really start and answer /health, so the whole setup
// can be run on day 0, before a language is chosen.
import { LATER, hasContainers, hasSql } from './questions.mjs';

const has = (a, ...k) => k.some((x) => a.kinds.includes(x));
const T = 'TODO(neev)';
export const slugOf = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'app';

/** The apps that run: { name, image, dir, http }. The worker is the API's code with another start command, unless they are separate services. */
export function apps(a) {
  const mono = a.layout === 'monorepo'; const out = [];
  if (mono) {
    if (has(a, 'web')) out.push({ name: 'web', image: 'web', dir: 'apps/web', http: true });
    if (has(a, 'api')) out.push({ name: 'api', image: 'api', dir: 'services/api', http: true });
  } else if (has(a, 'web', 'api')) out.push({ name: 'app', image: 'app', dir: 'src', http: true });
  if (has(a, 'worker')) {
    const host = out.find((x) => x.name === 'api' || x.name === 'app'); const own = !host || a.architecture === 'services';
    out.push({ name: 'worker', image: own ? 'worker' : host.image, dir: own ? (mono ? 'services/worker' : 'src') : host.dir, http: false });
  }
  return out;
}
export const containerCommands = (a) => (hasContainers(a) ? { dev: 'docker compose up --build --watch', build: 'docker compose -f compose.yaml build', deployLocal: 'docker compose -f compose.yaml up -d --build --wait' } : {});

const dockerfile = (app, extra = '') => `# The ${app.image} image: one app, one container. Its modules stay inside until one has a reason to leave.
# ${T}: this placeholder only answers /health. Replace both stages with your stack's, and keep the
# pinned images, the separate build stage, the non-root user and the health check.
FROM busybox:1.37 AS build
WORKDIR /src
COPY . .
# ${T}: install dependencies and build into /out.
RUN mkdir -p /out/www && printf '{"status":"ok"}' > /out/www/health && echo "${app.image}: placeholder" > /out/www/index.html

FROM busybox:1.37
WORKDIR /app
COPY --from=build /out ./
USER 10001:10001
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s --start-period=30s --start-interval=1s --retries=3 CMD wget -q -O /dev/null http://127.0.0.1:8080/health || exit 1
CMD ["httpd", "-f", "-v", "-p", "8080", "-h", "/app/www"]
${extra}`;

function composeFile(a) {
  const list = apps(a); const sql = hasSql(a); const slug = slugOf(a.name); const http = list.filter((x) => x.http); const main = http.find((x) => x.name !== 'web') ?? http[0];
  const usesDb = (x) => sql && !(x.name === 'web' && has(a, 'api')); const s = [];
  s.push(`# How ${slug} runs, on a laptop and on the server. One container per app; a module is not a container.
#   Laptop:  docker compose up --build --watch          (adds compose.override.yaml by itself)
#   Server:  TAG=<commit> docker compose -f compose.yaml up -d --no-build --wait
# Values come from .env. See docs/operations/containers.md.
name: ${slug}

x-app: &app
  restart: unless-stopped
  init: true
  cap_drop: [ALL]
  security_opt: ["no-new-privileges:true"]
  stop_grace_period: 30s
  logging: &logs
    driver: json-file
    options: { max-size: 10m, max-file: "5" }
  # ${T}: measure, then set limits that fit each app.
  deploy: &limits
    resources:
      limits: { cpus: "1.0", memory: 512M }

services:`);
  if (http.length) s.push(`  # The only container open to the outside. It also spreads requests over the copies of each app.
  proxy:
    image: caddy:2-alpine
    restart: unless-stopped
    ports:
      - "\${HTTP_PORT:-80}:80"
      - "\${HTTPS_PORT:-443}:443"
    environment:
      SITE_ADDRESS: \${SITE_ADDRESS:-:80}
    volumes:
      - ./docker/Caddyfile:/etc/caddy/Caddyfile:ro
      - proxy-data:/data
    networks: [edge]
    logging: *logs
    depends_on:
${http.map((x) => `      ${x.name}: { condition: service_healthy }`).join('\n')}
`);
  for (const x of list) {
    const env = ['LOG_LEVEL: ${LOG_LEVEL:-info}', usesDb(x) && `DATABASE_URL: postgres://app:\${POSTGRES_PASSWORD:?Set POSTGRES_PASSWORD in .env}@db:5432/app`, x.name === 'web' && has(a, 'api') && 'API_URL: http://api:8080'].filter(Boolean);
    s.push(`${x.http ? '' : x.image === x.name ? '' : `  # The same image as ${x.image}, started differently, so it scales on its own.\n`}  ${x.name}:
    <<: *app
    image: \${REGISTRY:-local}/${slug}-${x.image}:\${TAG:-dev}
${x.image === x.name ? `    build: { context: ., dockerfile: docker/${x.image}.Dockerfile }\n` : ''}${x.http ? '' : `    command: ["sleep", "infinity"] # ${T}: your worker's start command\n    healthcheck: { disable: true } # ${T}: check that it still takes jobs\n`}    environment:
${env.map((e) => `      ${e}`).join('\n')}
    networks: [edge${usesDb(x) ? ', data' : ''}]
${usesDb(x) ? '    depends_on:\n      db: { condition: service_healthy }\n      migrate: { condition: service_completed_successfully }\n' : ''}`);
  }
  if (sql && list.some(usesDb)) {
    const img = (main && usesDb(main) ? main : list.find(usesDb)).image;
    s.push(`  # Runs once per deploy, before the apps start, however many copies there are.
  migrate:
    <<: *app
    image: \${REGISTRY:-local}/${slug}-${img}:\${TAG:-dev}
    restart: "no"
    command: ["echo", "${T}: run your migrations here"]
    healthcheck: { disable: true }
    environment:
      DATABASE_URL: postgres://app:\${POSTGRES_PASSWORD:?Set POSTGRES_PASSWORD in .env}@db:5432/app
    networks: [data]
    depends_on:
      db: { condition: service_healthy }

  # ${T}: using a managed database in production? Set DATABASE_URL there and drop this service.
  # ${T}: "app" owns the schema here. Give the apps their own user without that right (DAT-07).
  db:
    image: postgres:18-alpine
    restart: unless-stopped
    shm_size: 128m
    stop_grace_period: 60s
    environment:
      POSTGRES_USER: app
      POSTGRES_DB: app
      POSTGRES_PASSWORD: \${POSTGRES_PASSWORD:?Set POSTGRES_PASSWORD in .env}
    volumes:
      - db-data:/var/lib/postgresql
    networks: [data]
    logging: *logs
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U app -d app"]
      interval: 5s
      timeout: 3s
      retries: 10
`);
  } else if (a.datastore === 'document') s.push(`  # ${T}: add your data store here for local work, on the "data" network and without a public port.\n`);
  const data = sql && list.some(usesDb);
  s.push(`networks:
  edge: {}${data ? '\n  data: { internal: true } # no way in or out except through the apps' : ''}
${http.length || data ? `\nvolumes:\n${[http.length && '  proxy-data: {}', data && '  db-data: {}'].filter(Boolean).join('\n')}\n` : ''}`);
  return s.join('\n').replace(/\n{3,}/g, '\n\n');
}

function overrideFile(a) {
  const list = apps(a).filter((x) => x.image === x.name); const sql = hasSql(a) && apps(a).length > 0;
  return `# For laptops only. Docker Compose adds this file by itself, unless you pass -f compose.yaml.
services:
${list.map((x) => `  ${x.name}:
    environment: { LOG_LEVEL: debug }
    develop:
      watch: # rebuild when the code changes. ${T}: use "sync" if your framework reloads by itself
        - { action: rebuild, path: ./${x.dir} }
${x.dir.startsWith('src') ? '' : '        - { action: rebuild, path: ./packages }\n'}`).join('\n')}${sql ? `
  db:
    ports: ["127.0.0.1:\${DB_PORT:-5432}:5432"] # this laptop only
    networks: [data, edge] # Docker does not publish ports from an internal network
` : ''}`;
}

function caddyfile(a) {
  const http = apps(a).filter((x) => x.http).map((x) => x.name);
  const to = (n, pad) => [`reverse_proxy {`, `\tdynamic a ${n} 8080 {`, '\t\trefresh 5s', '\t}', '\tlb_policy round_robin', '\tlb_try_duration 5s', '}'].map((l) => pad + l).join('\n');
  const body = http.includes('web') && http.includes('api') ? `\thandle_path /api/* {\n${to('api', '\t\t')}\n\t}\n\thandle {\n${to('web', '\t\t')}\n\t}` : to(http[0], '\t');
  return `# SITE_ADDRESS is ":80" on a laptop. Set it to your domain on the server and Caddy gets the certificate itself.\n{$SITE_ADDRESS} {\n\tencode zstd gzip\n${body}\n}\n`;
}

function guide(a) {
  const list = apps(a); const slug = slugOf(a.name); const first = list.find((x) => x.name !== 'web') ?? list[0]; const sql = hasSql(a); const c = 'docker compose -f compose.yaml';
  return `# Containers

| Container | Image | What it is | Copies |
| --- | --- | --- | --- |
${[list.some((x) => x.http) && '| `proxy` | Caddy | The only one open to the outside. HTTPS, routing, load balancing | 1 |', ...list.map((x) => `| \`${x.name}\` | \`${slug}-${x.image}\` | ${x.name === 'worker' ? `Background jobs${x.image === x.name ? '' : `. Same code as \`${x.image}\`, different start command`}` : x.name === 'web' ? 'What users see' : 'The backend, with all its modules'} | 1 or more |`), sql && '| `migrate` | Same as the backend | Runs migrations once, then stops | 1, then gone |', sql && '| `db` | PostgreSQL | Not reachable from outside | 1 |'].filter(Boolean).join('\n')}

**A module is a folder; a container is something you run.** Do not make a container per module. Scale the whole app first, because it is one flag. Split a module out only when measurements show it needs its own scale.

## Everyday commands

| To | Run |
| --- | --- |
| Start on a laptop | \`node .neev/run.mjs dev\` |
| Start the way production does | \`node .neev/run.mjs deployLocal\` |
| See what is running | \`${c} ps\` |
| Follow one app's logs | \`${c} logs -f ${first?.name ?? 'app'}\` |
| Stop, and keep the data | \`docker compose down\` (never add \`-v\`: it deletes the database) |

${a.runtime === 'compose' ? `## On the server

| To | Run |
| --- | --- |
| Deploy a version | \`TAG=<commit> ${c} pull && TAG=<commit> ${c} up -d --no-build --wait\` |
| Roll back | The same, with the previous commit |
| Run three copies of one app | \`TAG=<commit> ${c} up -d --no-build --scale ${first?.name ?? 'app'}=3 --no-recreate\` |
${sql ? `| Back up the database | \`${c} exec -T db pg_dump -U app -Fc app > backup.dump\`, then copy it to another machine |\n` : ''}
Set \`TAG\` in the server's \`.env\` as well, or a later command without it starts the wrong version. To keep three copies for good, add \`deploy: { <<: *limits, replicas: 3 }\` to that app in \`compose.yaml\`.

## What Compose does not do

- It runs on one server. If that server stops, everything stops.
- A deploy replaces containers, so there is a short pause.
- It does not add copies when traffic grows. You do.

When one of these is no longer acceptable, move the same images to Kubernetes or a managed container service (GRW-10).` : `## In production

The same images run on ${T}: Kubernetes, ECS, Cloud Run or similar. \`compose.yaml\` stays the way to run everything locally. Keep the limits, health checks and start commands the same in both places.`}
`;
}

export function containerFiles(a) {
  if (!hasContainers(a) || !apps(a).length) return {};
  const f = { 'compose.yaml': composeFile(a), 'compose.override.yaml': overrideFile(a), 'docs/operations/containers.md': guide(a) };
  if (apps(a).some((x) => x.http)) f['docker/Caddyfile'] = caddyfile(a);
  for (const x of apps(a).filter((y) => y.image === y.name)) f[`docker/${x.image}.Dockerfile`] = dockerfile(x);
  return f;
}
export const DOCKERIGNORE = '.git\n.env\n.env.*\n!.env.example\n**/node_modules\n**/dist\n**/build\n**/coverage\n.neev\n.agents\n.claude\n.codex\n.opencode\n.pi\ndocs\n*.md\n';
export const envLines = (a) => (hasContainers(a) && apps(a).length ? `${hasSql(a) ? '# Letters and digits only: it is also used inside a URL.\nPOSTGRES_PASSWORD=localonlychangeme\n' : ''}${apps(a).some((x) => x.http) ? '# A laptop uses ports 8080 and 8443. On a server set 80, 443 and your domain.\nHTTP_PORT=8080\nHTTPS_PORT=8443\nSITE_ADDRESS=:80\n' : ''}` : '');
export { LATER };
