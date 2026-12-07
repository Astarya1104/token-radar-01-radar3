// Token Radar: a pre-token DeFi protocol radar (Node 22, standard library only).
//
// The program reads the sealed snapshot (--input <snapshot.json>, default the kit's
// input/snapshot.json), fits a ridge regression of ln(market cap) on the snapshot's OWN traded
// protocols, applies it to every pre-token protocol to get an implied value, fits a token-odds
// model, ranks the board, and writes everything into $MAKEFUN_OUTPUT_DIR (default: out):
//
//   board.json     the ranked board
//   data.js        the dashboard's whole dataset, as a script assigning a global
//   dashboard/     the copied static page
//   screenshots/   the three images copied from this repository's screenshots/
//   dossier.json   the summary the judge reads, written by buildDossier from vendor/makefun-board.ts
//
// Run it outside the grader's container with:
//   rm -rf out && MAKEFUN_OUTPUT_DIR=out node --experimental-strip-types main.ts \
//     --input /c/Users/User/qwork/kitTR/token-radar-01-kit/input/snapshot.json

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

/** The scorer's own caps (reference/gate.json): the text cap shapes the bytes, the rest refuse. */
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** --name <value> out of the arguments, or the fallback. */
function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

/**
 * On Windows, accept a git-bash/MSYS path such as /c/Users/x/snapshot.json by spelling it as the
 * native C:/Users/x/snapshot.json that Node's fs expects; every other path is returned unchanged.
 */
function nativePath(p: string): string {
  if (process.platform !== 'win32') return p;
  const m = /^\/([A-Za-z])\/(.*)$/.exec(p);
  return m === null ? p : `${m[1]!.toUpperCase()}:/${m[2]!}`;
}

const inputArg = nativePath(arg('input', '/input'));
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory>\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { board, radar, quality } = buildRadar(snapshot);
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(out, 'data.js'), dataScript(radar));

/** Copy one directory's regular files into `to`, skipping names that start with a dot. */
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3) {
  process.stderr.write(`token radar: screenshots/ holds ${shots.length} image${shots.length === 1 ? '' : 's'}: hand in 3, the board, a detail view and a filtered view\n`);
  process.exit(1);
}
for (const name of shots) {
  if (!IMAGE_NAME.test(name)) {
    process.stderr.write(`token radar: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters\n`);
    process.exit(1);
  }
}

// The dossier is written last: the scorer rebuilds it from this output and compares bytes.
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: { max_files: 400, max_bytes: 4_194_304 } }));

const covered = snapshot.watchlist.filter((s) => board.some((r) => r.slug === s)).length;
const ws = radar.fit.terms;
process.stdout.write(
  `token radar: ${snapshot.protocols.length} protocols in the snapshot, ${snapshot.watchlist.length} on the watchlist, ${board.length} rows scored (watchlist covered ${covered}/${snapshot.watchlist.length})\n` +
    `token radar: model ${radar.model_version}: ${radar.fit.comparables} comparables, ridge lambda ${radar.fit.lambda} (GCV ${radar.fit.gcv.toFixed(4)})\n` +
    `token radar: intercept ${radar.fit.intercept.toFixed(4)}\n` +
    ws.map((t, j) => `token radar:   coef ${t} = ${radar.fit.coefficients[j]!.toFixed(4)}`).join('\n') +
    `\n` +
    `token radar: out-of-fold rank correlation rho = ${quality.oof_rho.toFixed(4)} (95% CI ${quality.rho_ci_low.toFixed(4)}..${quality.rho_ci_high.toFixed(4)}, ${quality.folds}-fold, ${quality.bootstrap} bootstraps); in-sample rho (labelled, not the model's quality) = ${quality.in_sample_rho.toFixed(4)}\n` +
    `token radar: odds model base rate ${radar.odds.base_rate}, rule: ${radar.odds.rule}\n` +
    `token radar: wrote ${join(out, 'board.json')}, ${join(out, 'data.js')}, ${join(out, 'dashboard')}, ${join(out, 'screenshots')} (${shots.length} images) and ${join(out, 'dossier.json')}\n`,
);
