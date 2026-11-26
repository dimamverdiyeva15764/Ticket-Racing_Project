// Renders every Mermaid diagram in ../../architecture to PNG and SVG for the report.
// Sources: *.mmd files, and ```mermaid blocks inside *.md files (named <file>-<n>).
// Uses the locally installed Microsoft Edge instead of downloading Chromium.
// Usage: node render_diagrams.js
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ARCH = path.resolve(__dirname, '..', '..', 'architecture');
const OUT = path.resolve(__dirname, 'figures');
const TMP = path.resolve(__dirname, '.mmd-tmp');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(TMP, { recursive: true });
const pcfg = path.join(TMP, 'puppeteer.json');
fs.writeFileSync(pcfg, JSON.stringify({ executablePath: EDGE, headless: 'shell' }));
const mcfg = path.join(TMP, 'mermaid.json');
fs.writeFileSync(mcfg, JSON.stringify({ theme: 'default', flowchart: { htmlLabels: true }, sequence: { mirrorActors: false } }));

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]);
}

const jobs = [];
for (const f of walk(ARCH)) {
  const base = path.basename(f).replace(/\.(mmd|md)$/i, '');
  if (f.endsWith('.mmd')) jobs.push({ name: base, src: fs.readFileSync(f, 'utf8'), from: f });
  else if (f.endsWith('.md')) {
    const blocks = [...fs.readFileSync(f, 'utf8').matchAll(/```mermaid\r?\n([\s\S]*?)```/g)];
    blocks.forEach((m, i) => jobs.push({ name: `${base}-${i + 1}`, src: m[1], from: f }));
  }
}

// Optional filter: node render_diagrams.js final-architecture SEQUENCES-1
const only = process.argv.slice(2);
if (only.length) jobs.splice(0, jobs.length, ...jobs.filter(j => only.includes(j.name)));

const mmdc = path.join(__dirname, 'node_modules', '.bin', process.platform === 'win32' ? 'mmdc.cmd' : 'mmdc');
const failures = [];
for (const j of jobs) {
  const inFile = path.join(TMP, j.name + '.mmd');
  fs.writeFileSync(inFile, j.src);
  try {
    for (const ext of ['png', 'svg']) {
      const args = ['-i', inFile, '-o', path.join(OUT, `${j.name}.${ext}`), '-p', pcfg, '-c', mcfg, '-b', 'white', '-q'];
      if (ext === 'png') args.push('-s', '3', '-w', '1600');
      execFileSync(mmdc, args, { stdio: 'pipe', shell: true });
    }
    console.log(`ok   ${j.name}`);
  } catch (e) {
    const msg = (e.stderr || e.stdout || e.message).toString().split('\n').filter(Boolean).slice(0, 6).join(' | ');
    failures.push(j.name);
    console.log(`FAIL ${j.name} (${path.relative(ARCH, j.from)}): ${msg}`);
  }
}
console.log(`\n${jobs.length} diagrams, ${failures.length} failed${failures.length ? ': ' + failures.join(', ') : ''}`);
process.exit(failures.length ? 1 : 0);
