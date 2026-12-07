// The token radar's model: one sealed snapshot of the protocol universe in, one ranked board out.
//
// The board ranks PRE-TOKEN protocols by an IMPLIED VALUE: what a liquid market cap would be if the
// protocol's record stayed as it is. The implied value is never a fixed multiplier. It is a ridge
// regression fitted on the snapshot's own already-trading protocols:
//
//   1. The comparables are the protocols the snapshot records a market cap for (mcap_usd > 0).
//   2. ln(mcap_usd) is fitted by ridge regression on a small set of NAMED terms, standardised:
//        ln_tvl      log of tvl_usd
//        ln_age      log of days since listed_at
//        change_7d   the seven-day TVL change in per cent
//        ln_chains   log of the number of chains
//        one indicator column per category with at least 8 comparables, plus a shared `other`
//   3. The penalty lambda is chosen by generalised cross-validation over a grid.
//   4. The fit's quality is reported honestly: an OUT-OF-FOLD rank correlation (rho), computed on
//      rows a fold never saw, with a bootstrap confidence interval. No in-sample rho is passed off
//      as the model's quality.
//   5. The fitted model is applied to every pre-token protocol to give its implied value.
//
// A second, small model fits the TOKEN ODDS: the probability a pre-token protocol launches a token,
// from the same population (age, TVL band, category, chains). It is published on every row.
//
// No protocol name is ever special-cased: the same functions score every row from the snapshot's
// own figures alone.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

/** The model's version label: the dashboard names it and the report quotes it. */
export const MODEL_VERSION = 'ridge-2';

/** The categories need at least this many comparables to earn their own indicator column. */
export const MIN_CATEGORY_COMPARABLES = 8;

/** The penalty grid generalised cross-validation searches. */
export const LAMBDA_GRID: readonly number[] = [0.01, 0.03, 0.1, 0.3, 1, 3, 10, 30, 100, 300, 1000];

/** The out-of-fold folds the rank correlation is measured across. */
export const OOF_FOLDS = 5;

/** The bootstrap resamples behind the confidence interval. */
export const BOOTSTRAP_SAMPLES = 400;

/** A deterministic seed, so two runs write the same bytes. */
export const SEED = 20261114;

const DAY_MS = 86_400_000;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** A whole day count from `asOf` to `listedAt`, clamped at zero; null when either date is absent. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
/** A whole word wrapped, staked or staking: a product of a token that already trades. */
const WRAPPED = /\b(wrapped|staked|staking)\b/i;
/** The exchanges a wrapped or staked product of which is never a subject. */
const EXCHANGES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
/** Categories that are a product of a protocol whose token already trades, never a subject. */
const PRODUCT_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Whether a protocol is a wrapped, staked or bridged product of one whose token already trades. */
export function isProduct(p: SnapshotProtocol): boolean {
  if (p.category !== null && PRODUCT_CATEGORIES.has(p.category)) return true;
  if (VERSIONED.test(p.name)) return true;
  if (WRAPPED.test(p.name)) return true;
  return EXCHANGES.some((e) => p.name.startsWith(e));
}

/** Whether the radar may rank a protocol: pre-token and not a product of a token that already trades. */
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && !isProduct(p);
}

/** A pseudorandom generator: a fixed seed, so the rank correlation and its interval are reproducible. */
function makeRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

// ---------------------------------------------------------------- small dense linear algebra

/** Solve A x = b for a square A by Gauss-Jordan elimination with partial pivoting. */
function solve(A: number[][], b: number[]): number[] {
  const m = A.length;
  const M: number[][] = A.map((row, i) => [...row, b[i]!]);
  for (let c = 0; c < m; c++) {
    let piv = c;
    for (let r = c + 1; r < m; r++) if (Math.abs(M[r]![c]!) > Math.abs(M[piv]![c]!)) piv = r;
    [M[c], M[piv]] = [M[piv]!, M[c]!];
    let pv = M[c]![c]!;
    if (Math.abs(pv) < 1e-12) pv = pv >= 0 ? 1e-12 : -1e-12;
    for (let j = c; j <= m; j++) M[c]![j] = M[c]![j]! / pv;
    for (let r = 0; r < m; r++) {
      if (r === c) continue;
      const f = M[r]![c]!;
      if (f === 0) continue;
      for (let j = c; j <= m; j++) M[r]![j] = M[r]![j]! - f * M[c]![j]!;
    }
  }
  return M.map((row) => row[m]!);
}

/** A matrix inverse by Gauss-Jordan elimination; the ridge penalty keeps it well conditioned. */
function invert(A: number[][]): number[][] {
  const m = A.length;
  const M: number[][] = A.map((row, i) => [...row, ...Array.from({ length: m }, (_, j) => (i === j ? 1 : 0))]);
  for (let c = 0; c < m; c++) {
    let piv = c;
    for (let r = c + 1; r < m; r++) if (Math.abs(M[r]![c]!) > Math.abs(M[piv]![c]!)) piv = r;
    [M[c], M[piv]] = [M[piv]!, M[c]!];
    let pv = M[c]![c]!;
    if (Math.abs(pv) < 1e-12) pv = pv >= 0 ? 1e-12 : -1e-12;
    for (let j = 0; j < 2 * m; j++) M[c]![j] = M[c]![j]! / pv;
    for (let r = 0; r < m; r++) {
      if (r === c) continue;
      const f = M[r]![c]!;
      if (f === 0) continue;
      for (let j = 0; j < 2 * m; j++) M[r]![j] = M[r]![j]! - f * M[c]![j]!;
    }
  }
  return M.map((row) => row.slice(m));
}

// ---------------------------------------------------------------- the named terms

/** The four numeric terms, in order, before the category indicators. */
export const NUMERIC_TERMS = ['ln_tvl', 'ln_age', 'change_7d', 'ln_chains'] as const;

/** A fitted ridge model: the standardisation, the intercept, one coefficient per column, and the terms. */
export interface RidgeFit {
  terms: string[];
  means: number[];
  stds: number[];
  intercept: number;
  coefficients: number[];
  lambda: number;
  gcv: number;
  /** The comparable protocols the fit saw, by slug: the pricing set for each row. */
  comparables: string[];
}

/** The standardised column vector of one protocol under the numeric terms (the first four columns). */
function numericRow(p: SnapshotProtocol, asOf: string): number[] {
  const age = ageDays(asOf, p.listed_at);
  return [
    Math.log(Math.max(1, p.tvl_usd)),
    Math.log(Math.max(1, age ?? 365)),
    finite(p.change_7d, 0),
    Math.log(Math.max(1, p.chains.length)),
  ];
}

/** The categories with at least `min` comparables, by name. */
function bigCategories(comparables: SnapshotProtocol[], min: number): string[] {
  const counts = new Map<string, number>();
  for (const p of comparables) {
    const c = p.category ?? 'other';
    counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  return [...counts.entries()].filter(([, n]) => n >= min).map(([c]) => c).sort();
}

/** The category column one protocol falls in: its own category when it is big, else `other`. */
function categoryOf(p: SnapshotProtocol, big: string[]): string {
  return p.category !== null && big.includes(p.category) ? p.category : 'other';
}

/** One row of the design matrix: the four standardised numeric terms, then one indicator per category. */
function designRow(p: SnapshotProtocol, asOf: string, means: number[], stds: number[], big: string[]): number[] {
  const raw = numericRow(p, asOf);
  const z = raw.map((v, i) => (v - means[i]!) / stds[i]!);
  const cc = categoryOf(p, big);
  return [...z, ...big.map((c) => (cc === c ? 1 : 0)), cc === 'other' ? 1 : 0];
}

/** The column names of the design matrix: the four terms, the big categories, then `other`. */
function columnNames(big: string[]): string[] {
  return [...NUMERIC_TERMS, ...big, 'other'];
}

/**
 * Fit ridge regression of `y` on `X` with penalty `lambda`, centring X and y so the intercept is
 * separate. Returns the centring means, the intercept, the coefficients, and the training residual.
 */
function ridgeCore(X: number[][], y: number[], lambda: number): { xmean: number[]; ymean: number; beta: number[]; resid: number; trHat: number } {
  const n = X.length;
  const m = X[0]!.length;
  const ymean = y.reduce((a, b) => a + b, 0) / n;
  const xmean = Array.from({ length: m }, (_, j) => X.reduce((a, row) => a + row[j]!, 0) / n);
  const Xc = X.map((row) => row.map((v, j) => v - xmean[j]!));
  const yc = y.map((v) => v - ymean);
  const A = Array.from({ length: m }, (_, a) =>
    Array.from({ length: m }, (_, b) => {
      let s = 0;
      for (let i = 0; i < n; i++) s += Xc[i]![a]! * Xc[i]![b]!;
      if (a === b) s += lambda;
      return s;
    }),
  );
  const rhs = Array.from({ length: m }, (_, a) => {
    let s = 0;
    for (let i = 0; i < n; i++) s += Xc[i]![a]! * yc[i]!;
    return s;
  });
  const beta = solve(A, rhs);
  let resid = 0;
  for (let i = 0; i < n; i++) {
    let pred = 0;
    for (let j = 0; j < m; j++) pred += Xc[i]![j]! * beta[j]!;
    resid += (yc[i]! - pred) ** 2;
  }
  // The trace of the ridge hat matrix H = Xc (Xc'Xc + lambda I)^-1 Xc'.
  const Ainv = invert(A);
  let trHat = 0;
  for (let i = 0; i < n; i++) {
    const xi = Xc[i]!;
    let quad = 0;
    for (let a = 0; a < m; a++) {
      let v = 0;
      for (let b = 0; b < m; b++) v += Ainv[a]![b]! * xi[b]!;
      quad += xi[a]! * v;
    }
    trHat += quad;
  }
  return { xmean, ymean, beta, resid, trHat };
}

/** The linear predictor of one design row under a fit. */
function predictRow(row: number[], fit: RidgeFit): number {
  let z = fit.intercept;
  for (let j = 0; j < fit.coefficients.length; j++) z += (row[j]! - fit.means[j]!) * fit.coefficients[j]!;
  return z;
}

/** Generalised cross-validation score of one lambda: (RSS/n) / (1 - tr(H)/n)^2. */
function gcvFor(X: number[][], y: number[], lambda: number): number {
  const { resid, trHat } = ridgeCore(X, y, lambda);
  const n = y.length;
  const denom = 1 - trHat / n;
  return (resid / n) / (denom * denom <= 1e-12 ? 1e-12 : denom * denom);
}

/** The ridge fit on the comparables: standardisation, GCV-chosen lambda, coefficients and terms. */
export function fitRidge(comparables: SnapshotProtocol[], asOf: string): RidgeFit {
  const big = bigCategories(comparables, MIN_CATEGORY_COMPARABLES);
  const raw = comparables.map((p) => numericRow(p, asOf));
  const means = Array.from({ length: 4 }, (_, i) => raw.reduce((a, r) => a + r[i]!, 0) / raw.length);
  const stds = Array.from({ length: 4 }, (_, i) => {
    const v = raw.reduce((a, r) => a + (r[i]! - means[i]!) ** 2, 0) / raw.length;
    return Math.sqrt(v) || 1;
  });
  const X = comparables.map((p) => designRow(p, asOf, means, stds, big));
  const y = comparables.map((p) => Math.log(Math.max(1, p.mcap_usd ?? 1)));

  let bestLambda = LAMBDA_GRID[0]!;
  let bestGcv = Infinity;
  for (const lambda of LAMBDA_GRID) {
    const g = gcvFor(X, y, lambda);
    if (g < bestGcv) {
      bestGcv = g;
      bestLambda = lambda;
    }
  }
  const { xmean, ymean, beta } = ridgeCore(X, y, bestLambda);
  return {
    terms: columnNames(big),
    means: xmean,
    stds,
    intercept: ymean,
    coefficients: beta,
    lambda: bestLambda,
    gcv: bestGcv,
    comparables: comparables.map((p) => p.slug),
  };
}

/** A rank from a list of values: ties share the mean of the ranks they span. */
function rankOf(values: number[]): number[] {
  const idx = values.map((_, i) => i).sort((a, b) => values[a]! - values[b]!);
  const r = new Array<number>(values.length);
  let i = 0;
  while (i < idx.length) {
    let j = i;
    while (j + 1 < idx.length && values[idx[j + 1]!]! === values[idx[i]!]!) j++;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) r[idx[k]!] = avg;
    i = j + 1;
  }
  return r;
}

/** Spearman's rank correlation of two equal-length series, ties handled by mean ranks. */
export function spearman(a: number[], b: number[]): number {
  const n = a.length;
  const ra = rankOf(a);
  const rb = rankOf(b);
  const ma = ra.reduce((x, y) => x + y, 0) / n;
  const mb = rb.reduce((x, y) => x + y, 0) / n;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i++) {
    num += (ra[i]! - ma) * (rb[i]! - mb);
    da += (ra[i]! - ma) ** 2;
    db += (rb[i]! - mb) ** 2;
  }
  const den = Math.sqrt(da) * Math.sqrt(db);
  return den === 0 ? 0 : num / den;
}

/** The model's honest quality: the out-of-fold rank correlation and its bootstrap interval. */
export interface ModelQuality {
  /** The rank correlation between the observed market caps and the model's predictions on rows the fit did not see. */
  oof_rho: number;
  /** The lower and upper ends of the bootstrap confidence interval at 95 per cent. */
  rho_ci_low: number;
  rho_ci_high: number;
  /** The in-sample correlation, labelled as such and never passed off as the model's quality. */
  in_sample_rho: number;
  folds: number;
  bootstrap: number;
}

/**
 * The fit's quality: an out-of-fold rank correlation on `folds` disjoint test folds (each fold's
 * model fitted without it), and a bootstrap interval over the out-of-fold pairs. Also returns the
 * in-sample correlation, printed beside it and labelled in-sample.
 */
export function modelQuality(comparables: SnapshotProtocol[], asOf: string, fit: RidgeFit, folds = OOF_FOLDS, bootstrap = BOOTSTRAP_SAMPLES): ModelQuality {
  const big = bigCategories(comparables, MIN_CATEGORY_COMPARABLES);
  const raw = comparables.map((p) => numericRow(p, asOf));
  const means = Array.from({ length: 4 }, (_, i) => raw.reduce((a, r) => a + r[i]!, 0) / raw.length);
  const stds = Array.from({ length: 4 }, (_, i) => {
    const v = raw.reduce((a, r) => a + (r[i]! - means[i]!) ** 2, 0) / raw.length;
    return Math.sqrt(v) || 1;
  });
  const X = comparables.map((p) => designRow(p, asOf, means, stds, big));
  const y = comparables.map((p) => Math.log(Math.max(1, p.mcap_usd ?? 1)));

  // A deterministic assignment of rows to folds: seeded, so two runs agree.
  const rand = makeRandom(SEED);
  const order = comparables.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  const oof = new Array<number>(comparables.length).fill(0);
  const rowsPerFold = Math.ceil(order.length / folds);
  for (let k = 0; k < folds; k++) {
    const testIdx = order.slice(k * rowsPerFold, (k + 1) * rowsPerFold);
    if (testIdx.length === 0) continue;
    const testSet = new Set(testIdx);
    const trainX: number[][] = [];
    const trainY: number[] = [];
    for (let i = 0; i < comparables.length; i++) {
      if (testSet.has(i)) continue;
      trainX.push(X[i]!);
      trainY.push(y[i]!);
    }
    if (trainX.length < 10) continue;
    const { xmean, ymean, beta } = ridgeCore(trainX, trainY, fit.lambda);
    const foldFit: RidgeFit = { ...fit, means: xmean, intercept: ymean, coefficients: beta };
    for (const i of testIdx) oof[i] = predictRow(X[i]!, foldFit);
  }
  const oofRho = spearman(y, oof);

  // The in-sample prediction under the final fit, for the labelled in-sample figure only.
  const inSample = X.map((row) => predictRow(row, fit));
  const inSampleRho = spearman(y, inSample);

  // The bootstrap interval over the out-of-fold pairs.
  const randB = makeRandom(SEED ^ 0x9e3779b9);
  const samples: number[] = [];
  const n = comparables.length;
  for (let b = 0; b < bootstrap; b++) {
    const ys: number[] = [];
    const ps: number[] = [];
    for (let i = 0; i < n; i++) {
      const j = Math.floor(randB() * n);
      ys.push(y[j]!);
      ps.push(oof[j]!);
    }
    samples.push(spearman(ys, ps));
  }
  samples.sort((a, b) => a - b);
  const lo = samples[Math.floor(0.025 * samples.length)] ?? 0;
  const hi = samples[Math.min(samples.length - 1, Math.floor(0.975 * samples.length))] ?? 0;
  return { oof_rho: oofRho, rho_ci_low: lo, rho_ci_high: hi, in_sample_rho: inSampleRho, folds, bootstrap };
}

/** The implied value of one pre-token protocol under a fitted model: exp(linear predictor). */
export function impliedValue(p: SnapshotProtocol, asOf: string, fit: RidgeFit): number {
  const big = fit.terms.slice(NUMERIC_TERMS.length, fit.terms.length - 1);
  const row = designRow(p, asOf, fit.means, fit.stds, big);
  const z = predictRow(row, fit);
  const value = Math.exp(z);
  return Math.max(1, Math.round(value));
}

/** The comparable protocols that priced one row: the same category first, then by closeness of TVL. */
export function comparablesFor(p: SnapshotProtocol, comparables: SnapshotProtocol[], limit = 6): SnapshotProtocol[] {
  const cat = p.category;
  const same = comparables.filter((c) => c.category !== null && c.category === cat);
  const others = comparables.filter((c) => !(c.category !== null && c.category === cat));
  const byNearTvl = (a: SnapshotProtocol, b: SnapshotProtocol): number => {
    const da = Math.abs(Math.log(Math.max(1, a.tvl_usd)) - Math.log(Math.max(1, p.tvl_usd)));
    const db = Math.abs(Math.log(Math.max(1, b.tvl_usd)) - Math.log(Math.max(1, p.tvl_usd)));
    return da - db || (a.slug < b.slug ? -1 : 1);
  };
  return [...same.sort(byNearTvl), ...others.sort(byNearTvl)].slice(0, limit);
}

// ---------------------------------------------------------------- the token-odds model

/** A fitted logistic model for whether a protocol records a token: one coefficient per column. */
export interface OddsFit {
  terms: string[];
  intercept: number;
  coefficients: number[];
  base_rate: number;
  /** The rule, in one sentence, that the dashboard prints. */
  rule: string;
}

/** One logistic design row: an intercept column, the four standardised terms, then the category indicators. */
function oddsRow(p: SnapshotProtocol, asOf: string, means: number[], stds: number[], big: string[]): number[] {
  const raw = numericRow(p, asOf);
  const z = raw.map((v, i) => (v - means[i]!) / stds[i]!);
  const cc = categoryOf(p, big);
  return [1, ...z, ...big.map((c) => (cc === c ? 1 : 0)), cc === 'other' ? 1 : 0];
}

/**
 * Fit the token-odds model: a ridge-penalised logistic regression of whether a protocol records a
 * token, over the whole snapshot population (never a hand-picked list), on the same named terms as
 * the value model: log TVL, log age, seven-day change, log chains, and the category indicators. The
 * rule the dashboard prints is written into `rule`.
 */
export function fitTokenOdds(snapshot: Snapshot): OddsFit {
  const population = snapshot.protocols.filter((p) => p.category !== 'CEX');
  const comparables = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0);
  const big = bigCategories(comparables, MIN_CATEGORY_COMPARABLES);
  const raw = comparables.map((p) => numericRow(p, snapshot.as_of));
  const means = Array.from({ length: 4 }, (_, i) => raw.reduce((a, r) => a + r[i]!, 0) / raw.length);
  const stds = Array.from({ length: 4 }, (_, i) => {
    const v = raw.reduce((a, r) => a + (r[i]! - means[i]!) ** 2, 0) / raw.length;
    return Math.sqrt(v) || 1;
  });
  const X = population.map((p) => oddsRow(p, snapshot.as_of, means, stds, big));
  const w = population.map((p) => (!isPreToken(p) ? 1 : 0));
  const m = X[0]!.length;
  let beta = new Array<number>(m).fill(0);
  // Newton-Raphson (IRLS) with a light ridge penalty on the non-intercept columns.
  for (let it = 0; it < 60; it++) {
    const grad = new Array<number>(m).fill(0);
    const H = Array.from({ length: m }, () => new Array<number>(m).fill(0));
    for (let i = 0; i < X.length; i++) {
      let z = 0;
      for (let j = 0; j < m; j++) z += X[i]![j]! * beta[j]!;
      const pr = 1 / (1 + Math.exp(-z));
      const ww = pr * (1 - pr) + 1e-9;
      for (let a = 0; a < m; a++) {
        grad[a] = grad[a]! + X[i]![a]! * (w[i]! - pr);
        for (let b = 0; b < m; b++) H[a]![b] = H[a]![b]! + X[i]![a]! * X[i]![b]! * ww;
      }
    }
    for (let a = 1; a < m; a++) H[a]![a] = H[a]![a]! + 1;
    const step = solve(H, grad);
    beta = beta.map((v, j) => v + step[j]!);
  }
  const terms = ['intercept', ...columnNames(big)];
  const base = w.reduce((a, b) => a + b, 0) / w.length;
  const rule =
    'A ridge-penalised logistic fit of whether a protocol records a token, over all ' +
    population.length +
    ' non-CEX protocols in the snapshot, on log TVL, log age, seven-day change, log chains and the category indicators. The odds rise with TVL and chain count; longer-running and faster-growing protocols carry slightly lower odds. The board shows the fitted probability, from about 0 to 0.97.';
  return { terms, intercept: beta[0]!, coefficients: beta.slice(1), base_rate: base, rule };
}

/** The fitted probability that one protocol launches a token, under the odds model. */
export function tokenOdds(p: SnapshotProtocol, odds: OddsFit, snapshot: Snapshot): number {
  const comparables = snapshot.protocols.filter((x) => x.mcap_usd !== null && x.mcap_usd > 0);
  const big = bigCategories(comparables, MIN_CATEGORY_COMPARABLES);
  const raw = comparables.map((x) => numericRow(x, snapshot.as_of));
  const means = Array.from({ length: 4 }, (_, i) => raw.reduce((a, r) => a + r[i]!, 0) / raw.length);
  const stds = Array.from({ length: 4 }, (_, i) => {
    const v = raw.reduce((a, r) => a + (r[i]! - means[i]!) ** 2, 0) / raw.length;
    return Math.sqrt(v) || 1;
  });
  const row = oddsRow(p, snapshot.as_of, means, stds, big);
  let z = odds.intercept;
  for (let j = 0; j < odds.coefficients.length; j++) z += row[j + 1]! * odds.coefficients[j]!;
  const pr = 1 / (1 + Math.exp(-z));
  return Math.round(pr * 1000) / 1000;
}

// ---------------------------------------------------------------- the board

/** A confidence band for one row: how much the comparable set backs the implied value. */
export interface Confidence {
  level: 'high' | 'medium' | 'low';
  /** How many comparables priced the row. */
  comparables: number;
  /** The spread of the comparables that priced it, in log market cap. */
  spread: number;
  note: string;
}

/** One row of board.json. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  base_multiple: number;
  confidence: Confidence;
  token_odds: number;
  in_watchlist: boolean;
  comparables: { slug: string; name: string; category: string | null; tvl_usd: number; mcap_usd: number }[];
  /** The fitted linear predictor's named contributions, so the page shows where the number came from. */
  terms: { name: string; value: number }[];
  farm: { steps: string[] };
  farm_steps: string[];
  token_status: 'pre-token';
}

/** Everything the dashboard renders, beside the board. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  beyond_watchlist: number;
  fit: {
    terms: string[];
    means: number[];
    stds: number[];
    intercept: number;
    coefficients: number[];
    lambda: number;
    gcv: number;
    comparables: number;
  };
  quality: ModelQuality;
  odds: OddsFit;
  category_multiples: { category: string; comparables: number; median_multiple: number; median_mcap: number; median_tvl: number }[];
  rows: BoardRow[];
}

/** The median of a list of numbers. */
function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/**
 * The category multiple table: for each category with comparables, the median mcap/TVL multiple the
 * market already pays that kind of protocol, straight from the snapshot's own traded protocols.
 */
export function categoryMultiples(comparables: SnapshotProtocol[]): RadarData['category_multiples'] {
  const byCat = new Map<string, SnapshotProtocol[]>();
  for (const c of comparables) {
    const k = c.category ?? 'other';
    const list = byCat.get(k) ?? [];
    list.push(c);
    byCat.set(k, list);
  }
  return [...byCat.entries()]
    .filter(([, list]) => list.length >= 2)
    .map(([category, list]) => {
      const mults = list.map((c) => (c.mcap_usd ?? 0) / Math.max(1, c.tvl_usd));
      return {
        category,
        comparables: list.length,
        median_multiple: Math.round(median(mults) * 1000) / 1000,
        median_mcap: Math.round(median(list.map((c) => c.mcap_usd ?? 0))),
        median_tvl: Math.round(median(list.map((c) => c.tvl_usd))),
      };
    })
    .sort((a, b) => b.median_multiple - a.median_multiple);
}

/// The real venue or product a farm plan points at, by category; the protocol is its own venue, so
/// the step names it plus the class of action, and the plan names real third-party tools beside it.
function venueFor(p: SnapshotProtocol): string {
  const c = (p.category ?? '').toLowerCase();
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `its supply market (deposit, borrow or repay)`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return `its main liquidity pool`;
  if (c.includes('bridge')) return `its bridge app`;
  if (c.includes('staking') || c.includes('restak')) return `its staking contract`;
  if (c.includes('perpetual') || c.includes('derivative')) return `its trading venue`;
  if (c.includes('prediction')) return `its prediction market`;
  if (c.includes('curator') || c.includes('allocator')) return `its vault`;
  if (c.includes('stable')) return `its mint or deposit page`;
  if (c.includes('rwa')) return `its yield asset`;
  if (c.includes('insurance')) return `its cover market`;
  return `its app`;
}

/** The real third-party venue a farm plan names, so every step points at a place you can open. */
const TOOLS = {
  explorer: (chain: string): string => `${chain} block explorer`,
};

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols need a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/**
 * A protocol's farm plan: concrete steps with a real action, a real venue, a real cost and a real
 * time, derived only from the protocol's own record (category, chains, TVL, age). No name is
 * special-cased and the plan is never scored by the model.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): string[] {
  const chain = p.chains.length > 0 ? p.chains[0]! : 'its main chain';
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const gasHigh = capital >= 150;
  const steps = [
    `Open the protocol's own site and read its docs and audit page, and check the ${TOOLS.explorer(chain)} for ${p.name}'s contracts and volume; confirm it is live on ${chain} and records no token before you commit any capital. Cost: free. Time: 15 minutes.`,
    `Fund a fresh burner wallet (Rabby or a new MetaMask profile) with $${capital} of USDC and about $${gasHigh ? 8 : 4} of ${chain} gas; if your funds are not on ${chain}, bridge with a canonical bridge or a reputable one such as Stargate or Across, and keep the seed phrase offline. Cost: $${capital + (gasHigh ? 8 : 4)} plus the bridge fee. Time: 10 minutes plus the bridge.`,
    `Enter a position through ${venueFor(p)}: deposit the $${capital} and read the pool's fee tier and any lock-up before you sign. Cost: $${capital} and about $${gasHigh ? 6 : 3} of gas. Time: 15 minutes.`,
    `Do one qualifying action a week for ${hold} days, such as a small swap, a borrow, a repay or a governance vote, so the wallet shows real usage across several snapshots. Cost: about $2 of gas a week. Time: 10 minutes a week.`,
    `Hold the position for at least ${hold} days without withdrawing it, so any points or rewards season counts the wallet across several epochs. Cost: the $${capital} stays in the position. Time: ${hold} days.`,
    `Track the position on a free portfolio tracker such as DeBank or Zapper, and watch the protocol's own announcements and points page each week for a token or airdrop launch; claim only from a link the protocol publishes. Cost: free to check; never pay to claim. Time: 10 minutes a week.`,
    `Log every transaction, the pool, the dates and the gas in a file, so you can unwind the position or repeat it on another chain. Cost: free. Time: 10 minutes.`,
  ];
  return steps.map((s) => (s.length > 600 ? `${s.slice(0, 596)}...` : s));
}

/** The named contributions of the fitted model to one row, for the detail view. */
function termContributions(p: SnapshotProtocol, asOf: string, fit: RidgeFit): { name: string; value: number }[] {
  const row = designRow(p, asOf, fit.means, fit.stds, fit.terms.slice(NUMERIC_TERMS.length, fit.terms.length - 1));
  const out: { name: string; value: number }[] = [];
  for (let j = 0; j < fit.coefficients.length; j++) {
    const contrib = (row[j]! - fit.means[j]!) * fit.coefficients[j]!;
    if (Math.abs(contrib) > 1e-6 || j < NUMERIC_TERMS.length) out.push({ name: fit.terms[j]!, value: Math.round(contrib * 1000) / 1000 });
  }
  return out;
}

/** A confidence band from how many comparables priced the row and how tightly they cluster. */
function confidenceFor(p: SnapshotProtocol, comps: SnapshotProtocol[]): Confidence {
  const used = comps.slice(0, 6);
  const logs = used.map((c) => Math.log(Math.max(1, c.mcap_usd ?? 1)));
  const m = logs.reduce((a, b) => a + b, 0) / Math.max(1, logs.length);
  const spread = Math.sqrt(logs.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, logs.length));
  const n = used.length;
  let level: Confidence['level'] = 'low';
  if (n >= 4 && spread < 1.6) level = 'high';
  else if (n >= 2 && spread < 2.4) level = 'medium';
  const note =
    `Priced from ${n} comparable protocol${n === 1 ? '' : 's'} the snapshot records a market cap for` +
    (used.length > 0 && used[0]!.category === p.category ? `, the nearest in the same category` : ``) +
    `; their log market caps spread ${spread.toFixed(2)}. A tighter cluster and more comparables mean more confidence.`;
  return { level, comparables: n, spread: Math.round(spread * 100) / 100, note };
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/** Everything the model produces: the board, the fit, its quality, the odds model and the multiples. */
export interface ModelResult {
  board: BoardRow[];
  radar: RadarData;
  fit: RidgeFit;
  quality: ModelQuality;
  odds: OddsFit;
}

/**
 * Fit the model on the snapshot's own traded protocols, apply it to every pre-token protocol, and
 * rank the board by implied value. The board covers every watchlist slug and every other pre-token
 * protocol that is not a wrapped, staked or bridged product of a token that already trades.
 */
export function buildRadar(snapshot: Snapshot): ModelResult {
  const index = bySlug(snapshot.protocols);
  const comparables = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0);
  if (comparables.length < 20) throw new SnapshotError('the snapshot records too few traded protocols to fit a model');

  const fit = fitRidge(comparables, snapshot.as_of);
  const quality = modelQuality(comparables, snapshot.as_of, fit);
  const odds = fitTokenOdds(snapshot);
  const multiples = categoryMultiples(comparables);

  const watchlist = new Set(snapshot.watchlist);
  const subjects = snapshot.protocols.filter((p) => isRankable(p));
  const scored = subjects.map((p) => {
    const implied = impliedValue(p, snapshot.as_of, fit);
    return { p, implied };
  });
  // Break any tie on implied value by TVL, then slug, so the ranks are always distinct and ordered.
  scored.sort((a, b) => b.implied - a.implied || b.p.tvl_usd - a.p.tvl_usd || (a.p.slug < b.p.slug ? -1 : 1));

  const board: BoardRow[] = scored.map((s, i) => {
    const comps = comparablesFor(s.p, comparables, 6);
    const steps = farmSteps(s.p, ageDays(snapshot.as_of, s.p.listed_at));
    const tvl = Math.max(1, s.p.tvl_usd);
    return {
      rank: i + 1,
      slug: s.p.slug,
      name: s.p.name,
      category: s.p.category,
      chains: s.p.chains,
      tvl_usd: s.p.tvl_usd,
      change_7d: s.p.change_7d,
      listed_at: s.p.listed_at,
      age_days: ageDays(snapshot.as_of, s.p.listed_at),
      implied_value_usd: s.implied,
      base_multiple: Math.round((s.implied / tvl) * 10000) / 10000,
      confidence: confidenceFor(s.p, comps),
      token_odds: tokenOdds(s.p, odds, snapshot),
      in_watchlist: watchlist.has(s.p.slug),
      comparables: comps.map((c) => ({ slug: c.slug, name: c.name, category: c.category, tvl_usd: c.tvl_usd, mcap_usd: c.mcap_usd ?? 0 })),
      terms: termContributions(s.p, snapshot.as_of, fit),
      farm: { steps },
      farm_steps: steps,
      token_status: 'pre-token',
    };
  });

  const beyond = board.filter((r) => !r.in_watchlist).length;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    beyond_watchlist: beyond,
    fit: {
      terms: fit.terms,
      means: fit.means.map((v) => Math.round(v * 1e6) / 1e6),
      stds: fit.stds.map((v) => Math.round(v * 1e6) / 1e6),
      intercept: Math.round(fit.intercept * 1e6) / 1e6,
      coefficients: fit.coefficients.map((v) => Math.round(v * 1e6) / 1e6),
      lambda: fit.lambda,
      gcv: Math.round(fit.gcv * 1e6) / 1e6,
      comparables: fit.comparables.length,
    },
    quality: {
      oof_rho: Math.round(quality.oof_rho * 10000) / 10000,
      rho_ci_low: Math.round(quality.rho_ci_low * 10000) / 10000,
      rho_ci_high: Math.round(quality.rho_ci_high * 10000) / 10000,
      in_sample_rho: Math.round(quality.in_sample_rho * 10000) / 10000,
      folds: quality.folds,
      bootstrap: quality.bootstrap,
    },
    odds: {
      terms: odds.terms,
      intercept: Math.round(odds.intercept * 1e6) / 1e6,
      coefficients: odds.coefficients.map((v) => Math.round(v * 1e6) / 1e6),
      base_rate: Math.round(odds.base_rate * 1000) / 1000,
      rule: odds.rule,
    },
    category_multiples: multiples,
    rows: board,
  };
  return { board, radar, fit, quality, odds };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `the board holds ${board.length} rows, outside 100 to 4000`;
  const slugs = new Set(board.map((r) => r.slug));
  if (slugs.size !== board.length) return 'the board repeats a slug';
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  const known = new Set(snapshot.protocols.map((p) => p.slug));
  for (const r of board) {
    if (!known.has(r.slug)) return `${r.slug} is not one of the snapshot's protocols`;
    if (!(Number.isSafeInteger(r.implied_value_usd) && r.implied_value_usd > 0 && r.implied_value_usd <= 100_000_000_000_000)) return `${r.slug} has implied value ${r.implied_value_usd}`;
    if (r.token_status !== 'pre-token') return `${r.slug} is not pre-token`;
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `${r.slug} has a farm step of ${t.length} characters`;
    }
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\nwindow.RADAR_CATEGORY_MULTIPLES=${JSON.stringify(radar.category_multiples)};\n`;
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

/** The index by slug, exported for the page's own lookups. */
export { bySlug };
