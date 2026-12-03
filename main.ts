// Token Launch Radar — entrypoint (Node 22, standard library only).
//
// Reads the sealed snapshot, scores every pre-token protocol with the
// radar-7 model in lib/model.ts, writes the ranked board to
// /output/board.json, the dashboard's data to /output/data.js, copies
// dashboard/ and screenshots/ to /output, and writes /output/dossier.json
// with the vendored make.fun library (vendor/makefun-board.ts, unchanged).
//
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json|dir>
//
// In the grader's container the snapshot is /input/snapshot.json and the
// output directory is /output; both are the defaults here. The run is
// deterministic: no clock, no randomness, no network — two runs write the
// same bytes.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const TEXT_MAX_BYTES = 65_536;
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

function flag(name: string, fallback: string): string {
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === `--${name}` && i + 1 < argv.length) return argv[i + 1]!;
    if (argv[i]!.startsWith(`--${name}=`)) return argv[i]!.slice(name.length + 3);
  }
  return fallback;
}

function resolveInput(given: string): string {
  if (given.endsWith('.json')) return given;
  return join(given, 'snapshot.json');
}

function copyDir(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const names: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    if (!statSync(src).isFile()) continue;
    copyFileSync(src, join(to, name));
    names.push(name);
  }
  return names;
}

const inputPath = resolveInput(flag('input', '/input'));
if (!existsSync(inputPath)) {
  process.stderr.write(`token-launch-radar: no snapshot at ${inputPath} (pass --input <snapshot.json|directory>)\n`);
  process.exit(2);
}
const outDir = flag('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(inputPath, 'utf8'));
const { board, radar } = buildRadar(snapshot);
const problem = boardIssue(board, snapshot);
if (problem !== null) {
  process.stderr.write(`token-launch-radar: board refused: ${problem}\n`);
  process.exit(1);
}

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(outDir, 'data.js'), dataScript(radar));

const dashFiles = copyDir(join(ROOT, 'dashboard'), join(outDir, 'dashboard'));
if (dashFiles.length === 0) {
  process.stderr.write('token-launch-radar: dashboard/ is empty\n');
  process.exit(1);
}
// The dossier's text shows the dashboard's source whole only while it fits
// in 65,536 bytes; warn loudly when the page grows past it.
const dashBytes = dashFiles.reduce((sum, name) => sum + statSync(join(outDir, 'dashboard', name)).size, 0);
if (dashBytes > TEXT_MAX_BYTES) {
  process.stderr.write(`token-launch-radar: dashboard source is ${dashBytes} bytes, over the ${TEXT_MAX_BYTES} byte dossier text cap (judge reads a cut source)\n`);
}
const shots = copyDir(join(ROOT, 'screenshots'), join(outDir, 'screenshots'));
if (shots.length < 3) {
  process.stderr.write(`token-launch-radar: screenshots/ holds ${shots.length} image(s), need 3\n`);
  process.exit(1);
}
for (const name of shots) {
  if (!IMAGE_NAME.test(name)) {
    process.stderr.write(`token-launch-radar: bad screenshot name ${name}\n`);
    process.exit(1);
  }
}

writeFileSync(
  join(outDir, 'dossier.json'),
  buildDossier(outDir, {
    text_max_bytes: TEXT_MAX_BYTES,
    screenshots: { max: 4, max_bytes: 524_288 },
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  }),
);

const top = board[0]!;
const bottom = board[board.length - 1]!;
const dossierBytes = statSync(join(outDir, 'dossier.json')).size;
process.stdout.write(
  `token-launch-radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} watchlist, ${board.length} board rows\n` +
    `token-launch-radar: rank 1 ${top.slug} ${top.implied_value_usd} USD; rank ${board.length} ${bottom.slug} ${bottom.implied_value_usd} USD\n` +
    `token-launch-radar: dashboard source ${dashBytes} bytes, dossier.json ${dossierBytes} bytes\n` +
    `token-launch-radar: wrote board.json, data.js, dashboard/ (${dashFiles.length} files), screenshots/ (${shots.length} images), dossier.json\n`,
);
