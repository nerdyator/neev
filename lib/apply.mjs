// Writes a rendered file map to disk without destroying anything that is already there.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { hash } from './render.mjs';

const START = '<!-- neev:start (generated, edit outside these markers) -->', END = '<!-- neev:end -->';
const MANIFEST = '.neev/manifest.json';
const read = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : null);
const isNeev = (h) => JSON.stringify(h).includes('.neev/guard.mjs');

function merged(current, file, path) {
  if (file.how === 'block') {
    const block = `${START}\n${file.text}\n${END}`;
    if (current === null) return `${file.title ? `${file.title}\n\n` : ''}${block}\n`;
    const s = current.indexOf(START), e = current.indexOf(END);
    return s >= 0 && e > s ? current.slice(0, s) + block + current.slice(e + END.length) : `${current.trimEnd()}\n\n${block}\n`;
  }
  if (file.how === 'json') {
    if (current === null) return file.text;
    let have; try { have = JSON.parse(current); } catch { throw new Error(`${path} is not plain JSON, so Neev cannot add its hooks. Fix it and run again.`); }
    const want = JSON.parse(file.text); if (!want.hooks) return JSON.stringify({ ...have, ...want }, null, 2) + '\n'; // Antigravity: one key per hook
    have.hooks ??= {};
    for (const [event, groups] of Object.entries(want.hooks)) have.hooks[event] = [...(have.hooks[event] ?? []).filter((g) => !isNeev(g)), ...groups];
    return JSON.stringify(have, null, 2) + '\n';
  }
  if (file.how === 'env') {
    if (current === null) return file.text;
    const keys = new Set([...current.matchAll(/^\s*#?\s*([A-Z][A-Z0-9_]*)=/gm)].map((m) => m[1])); const add = file.text.split('\n').filter((l) => /^[A-Z]/.test(l) && !keys.has(l.split('=')[0]));
    return add.length ? `${current.trimEnd()}\n\n# Neev\n${add.join('\n')}\n` : current;
  }
  const have = new Set((current ?? '').split('\n').map((l) => l.trim())); const add = file.text.split('\n').filter((l) => l && !have.has(l));
  return current === null ? file.text : add.length ? `${current.trimEnd()}\n\n# Neev\n${add.join('\n')}\n` : current;
}

/** @returns {{created: string[], updated: string[], kept: string[], same: string[]}} kept = left alone because a person owns or edited it */
export function apply(root, files, { dry = false, force = false } = {}) {
  const manifest = JSON.parse(read(join(root, MANIFEST)) ?? '{}'); const out = { created: [], updated: [], kept: [], same: [] };
  const plan = [];
  for (const [path, file] of Object.entries(files)) {
    const at = join(root, path); const current = read(at); let text = file.text;
    if (file.how === 'write') {
      if (current !== null && current !== text && !force && manifest[path] !== hash(current)) { out.kept.push(path); continue; }
      manifest[path] = hash(text);
    } else if (file.how === 'once') { if (current !== null) { if (current !== text) out.kept.push(path); else out.same.push(path); continue; } }
    else text = merged(current, file, path);
    if (current === text) { out.same.push(path); continue; }
    (current === null ? out.created : out.updated).push(path); plan.push([at, text, file.mode]);
  }
  // Generated files that no longer apply (a skill for a removed option) stay on disk but are reported.
  out.stale = Object.keys(manifest).filter((p) => !files[p] && existsSync(join(root, p)));
  if (!dry) {
    for (const [at, text, mode] of plan) { mkdirSync(dirname(at), { recursive: true }); writeFileSync(at, text); if (mode) chmodSync(at, mode); }
    mkdirSync(join(root, '.neev'), { recursive: true }); writeFileSync(join(root, MANIFEST), JSON.stringify(manifest, null, 2) + '\n');
  }
  return out;
}
