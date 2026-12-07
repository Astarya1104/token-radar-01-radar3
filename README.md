# Token Radar

A radar for **pre-token** DeFi protocols: it ranks the protocols in a sealed DefiLlama snapshot that
record **no token** by an **implied value** — what a liquid market cap would be if the protocol's
record stayed as it is — and gives each one a concrete farm plan and a fitted token-launch
probability. It ships a static dashboard the judge can browse: a sortable board, a per-protocol
detail view, and a method view that shows every number's origin.

Standalone TypeScript, run by **Node 22** with `--experimental-strip-types`. **No dependencies** beyond
Node's standard library and the kit's own vendor helper. **No network calls at run time.**

## The model

The implied value is **not** a fixed multiplier. It follows from the snapshot's own figures:

1. **Comparables.** The protocols in the snapshot that already trade (`mcap_usd > 0`) are the only
   ones a liquid market has priced. They teach the model what the market pays.
2. **The fit.** `ln(mcap_usd)` is fitted by **ridge regression** on a small set of **named terms**,
   each standardised:
   - `ln_tvl` — log of `tvl_usd`
   - `ln_age` — log of days since `listed_at`
   - `change_7d` — the seven-day TVL change
   - `ln_chains` — log of the number of chains
   - one indicator column per category with at least **8 comparables**, plus a shared `other`
3. **The penalty.** `lambda` is chosen by **generalised cross-validation** over a grid.
4. **The honest score.** The model's quality is the **out-of-fold rank correlation (rho)**: each
   fold's model is fitted without that fold, then asked to rank the rows it never saw. A **bootstrap
   confidence interval** is reported alongside. The higher **in-sample** correlation is printed too,
   clearly **labelled in-sample**, and never presented as the model's quality.
5. **The application.** The fitted model is applied to every pre-token protocol to get its implied
   value. The board is ranked by it.

A **second, small model** fits the **token odds**: the probability a pre-token protocol launches a
token, from the same population (age, TVL band, category, chains) — a ridge-penalised logistic
regression on the same named terms. The rule is published in the method view and the probability is
a field on every row.

Every number is deterministic: a fixed seed drives the fold split and the bootstrap, so two runs
write byte-identical output.

### Which protocols are on the board

Every row is **pre-token**: it records no `mcap_usd`, no `gecko_id`, no `symbol`. The board covers
**every watchlist slug** and, beyond it, every other pre-token protocol that is not a wrapped,
staked or bridged product of a token that already trades (a version-marker name, a "wrapped/staked"
name, a `Bridge`/`Liquid Staking`/`CEX`-style category, or a product of a named exchange). That
keeps the board a genuine pre-token radar, not a list of derivatives of live tokens.

## Files

```
main.ts                      program entry: fits the model, writes everything into $MAKEFUN_OUTPUT_DIR
lib/model.ts                 the fit (ridge + GCV), the honest quality (out-of-fold rho + CI), the radar, the odds model
vendor/makefun-board.ts      the kit's own helper, copied in unchanged
dashboard/index.html         board + detail + method views
dashboard/app.css            the stylesheet
dashboard/app.js             the shell: helpers, state, router, detail drawer
dashboard/board.js           the board view
dashboard/model.js           the model panel under the board
dashboard/method.js          the method view
README.md                    this file
LICENSE                      MIT
```

## How to run

```bash
rm -rf out && MAKEFUN_OUTPUT_DIR=out node --experimental-strip-types main.ts \
  --input /c/Users/User/qwork/kitTR/token-radar-01-kit/input/snapshot.json
```

- `--input <snapshot.json|directory>` — the sealed snapshot (default the kit's `input/snapshot.json`).
- `--output <dir>` / `MAKEFUN_OUTPUT_DIR` — where the output goes (default `out`).

It writes into the output directory:

- `board.json` — the ranked board (100 to 4000 rows, every row pre-token).
- `data.js` — the dashboard's whole dataset, assigned to a global (`window.RADAR`) that the page reads.
- `dashboard/` — the copied static page.
- `screenshots/` — the three images copied from this repository's `screenshots/`.
- `dossier.json` — the summary the judge reads, written by `buildDossier` from `vendor/makefun-board.ts`.

It prints a short report: the row count, the watchlist coverage, the fit's intercept and every named
coefficient, the chosen `lambda`, and the out-of-fold rho with its confidence interval.

## The dashboard

A single static page, no framework and no network. It reads `../data.js` and nothing else.

- **Board** — sortable and filterable table: live search, category, TVL band and confidence filters;
  columns for rank, protocol, TVL, seven-day change, age, implied value, base multiple, confidence
  and token odds.
- **Detail** (select any row) — the protocol's implied value, the named terms that produced it, the
  comparables that priced it, and its farm plan.
- **Method** — the model, every named term's coefficient, the chosen lambda, the honest out-of-fold
  rho with its interval, the token-odds rule, and the category multiple table.

## Reading the numbers

- `implied_value_usd` — what the fitted model says a liquid market cap would be.
- `base_multiple` — `implied_value_usd / tvl_usd`: how far the model is stretching.
- `confidence` — how many comparables priced the row and how tightly they cluster.
- `token_odds` — the fitted probability the protocol launches a token.

Implied value is a **model, not a promise**. The out-of-fold rank correlation is modest and honest;
the page reports it as such.

## License

MIT. See `LICENSE`.

## Live status

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Astarya1104/token-radar-01-radar3/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Astarya1104/token-radar-01-radar3/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Built for [make.fun](https://make.fun), the radar compiles it in [readme.md](README.md).
