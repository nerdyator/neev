// Arrow-key prompts with no dependencies. Falls back to typed numbers when there is no terminal.
import readline from 'node:readline';
const C = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (n) => (s) => (C ? `\x1b[${n}m${s}\x1b[0m` : String(s));
export const bold = paint(1), dim = paint(2), green = paint(32), cyan = paint(36), yellow = paint(33), red = paint(31);

const clip = (s, w) => ([...s].length > w ? [...s].slice(0, w - 1).join('') + '…' : s);

let shared, lines = [], waiting = [], ended = false;
function piped() {
  if (shared) return;
  shared = readline.createInterface({ input: process.stdin });
  shared.on('line', (l) => (waiting.length ? waiting.shift()(l) : lines.push(l)));
  shared.on('close', () => { ended = true; waiting.splice(0).forEach((f) => f('')); });
}
const nextLine = () => { piped(); return lines.length ? Promise.resolve(lines.shift()) : ended ? Promise.resolve('') : new Promise((r) => waiting.push(r)); };
export function closePrompts() { shared?.close(); if (process.stdin.isTTY) process.stdin.pause(); }

export async function text(label, def = '') {
  const hint = def ? dim(` (${def})`) : '';
  if (!process.stdin.isTTY) { process.stdout.write(`${label}${hint}: `); const v = (await nextLine()).trim(); console.log(v); return v || def; }
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await new Promise((res) => {
      rl.on('SIGINT', () => { rl.close(); console.log('\nStopped. Nothing was written.'); process.exit(130); });
      rl.question(`${bold(label)}${hint}\n${cyan('›')} `, (v) => res(v.trim() || def));
    });
  } finally { rl.close(); }
}

export async function choose(label, options, { multi = false, def, later = false } = {}) {
  const items = later ? [...options, { value: 'later', label: 'Decide later', fit: 'Opens a decision record that blocks the release until answered' }] : options;
  const picked = new Set(multi ? def : []);
  let at = Math.max(0, items.findIndex((i) => i.value === (multi ? null : def)));

  if (!process.stdin.isTTY) {
    console.log(label);
    items.forEach((i, n) => console.log(`  ${n + 1}. ${i.label}`));
    const raw = (await nextLine()).trim();
    if (!raw) return multi ? [...picked] : items[at].value;
    const vals = raw.split(/[\s,]+/).map((t) => items[Number(t) - 1]?.value ?? items.find((i) => i.value === t)?.value).filter(Boolean);
    if (!vals.length) throw new Error(`"${raw}" is not one of the options for: ${label}`);
    return multi ? vals : vals[0];
  }

  return new Promise((resolve) => {
    const out = process.stdout; let drawn = 0;
    const draw = () => {
      const w = Math.max(40, (out.columns || 80) - 2);
      const rows = [bold(clip(label, w)) + dim(multi ? '  space to pick, enter to confirm' : '')];
      items.forEach((i, n) => {
        const on = n === at; const mark = multi ? (picked.has(i.value) ? green('◉') : '○') : on ? green('●') : '○';
        rows.push(`${on ? cyan('›') : ' '} ${mark} ${on ? bold(clip(i.label, w - 5)) : clip(i.label, w - 5)}`);
      });
      const cur = items[at];
      rows.push(dim(clip(cur.fit ? `    Fits: ${cur.fit}` : '', w)), dim(clip(cur.cost && cur.cost !== 'None' ? `    Cost: ${cur.cost}` : '', w)));
      if (drawn) out.write(`\x1b[${drawn}A\x1b[0J`);
      out.write(rows.join('\n') + '\n'); drawn = rows.length;
    };
    const done = (v) => {
      process.stdin.off('keypress', onKey); process.stdin.setRawMode(false); process.stdin.pause();
      out.write(`\x1b[${drawn}A\x1b[0J`);
      const names = [].concat(v).map((x) => items.find((i) => i.value === x)?.label).join(', ') || 'none';
      console.log(`${green('✓')} ${label} ${dim('·')} ${cyan(names)}`); resolve(v);
    };
    const onKey = (_s, k) => {
      if (k.ctrl && k.name === 'c') { process.stdin.setRawMode(false); console.log('\nStopped. Nothing was written.'); process.exit(130); }
      if (k.name === 'up' || k.name === 'k') at = (at - 1 + items.length) % items.length;
      else if (k.name === 'down' || k.name === 'j') at = (at + 1) % items.length;
      else if (multi && k.name === 'space') { const v = items[at].value; picked.has(v) ? picked.delete(v) : picked.add(v); }
      else if (k.name === 'return') return done(multi ? items.filter((i) => picked.has(i.value)).map((i) => i.value) : items[at].value);
      else return;
      draw();
    };
    readline.emitKeypressEvents(process.stdin); process.stdin.setRawMode(true); process.stdin.resume();
    process.stdin.on('keypress', onKey); draw();
  });
}
