// The method view: the whole derivation, so a reader can see where every number comes from. It
// states the model, every named term's coefficient, the chosen penalty, the honest out-of-fold rank
// correlation with its interval, the token-odds rule, and the category multiple table taken from
// the snapshot's own traded protocols.
(function () {
  'use strict';

  function render() {
    var T = window.TR;
    var D = T.DATA;
    var f = D.fit;
    var q = D.quality;

    // ---------------------------------------------------------------- coefficients
    var header = T.el('thead', null, T.el('tr', null,
      T.el('th', { text: 'Named term' }),
      T.el('th', { text: 'Kind' }),
      T.el('th', { class: 'num', text: 'Coefficient' }),
      T.el('th', { text: 'Reads as' })
    ));
    var body = T.el('tbody');
    for (var j = 0; j < f.terms.length; j++) {
      var name = f.terms[j];
      var c = f.coefficients[j];
      var kind = ['ln_tvl', 'ln_age', 'change_7d', 'ln_chains'].indexOf(name) >= 0 ? 'numeric' : 'indicator';
      body.appendChild(T.el('tr', null,
        T.el('td', { class: 'mono', text: name }),
        T.el('td', { class: 'sub', text: kind }),
        T.el('td', { class: 'coef ' + (c >= 0 ? 'pos' : 'neg'), text: (c >= 0 ? '+' : '\u2212') + Math.abs(c).toFixed(4) }),
        T.el('td', { class: 'sub', text: readsAs(name, c) })
      ));
    }

    // ---------------------------------------------------------------- category multiples
    var mBody = T.el('tbody');
    D.category_multiples.forEach(function (m) {
      mBody.appendChild(T.el('tr', null,
        T.el('td', { text: m.category }),
        T.el('td', { class: 'num', text: String(m.comparables) }),
        T.el('td', { class: 'coef', text: m.median_multiple.toFixed(2) + 'x' }),
        T.el('td', { class: 'num', text: T.fmtUsd(m.median_mcap) }),
        T.el('td', { class: 'num', text: T.fmtUsd(m.median_tvl) })
      ));
    });

    // ---------------------------------------------------------------- odds coefficients
    var oBody = T.el('tbody');
    for (var k = 0; k < D.odds.terms.length; k++) {
      if (k === 0) continue;
      var oc = D.odds.coefficients[k - 1];
      oBody.appendChild(T.el('tr', null,
        T.el('td', { class: 'mono', text: D.odds.terms[k] }),
        T.el('td', { class: 'coef ' + (oc >= 0 ? 'pos' : 'neg'), text: (oc >= 0 ? '+' : '\u2212') + Math.abs(oc).toFixed(4) })
      ));
    }

    return T.el('div', null,
      T.el('section', { class: 'panel' },
        T.el('h2', { text: 'The model' }),
        T.el('p', { text: 'This radar ranks pre-token protocols by an implied value: what a liquid market cap would be if the protocol\u2019s record stayed as it is. The implied value is never a fixed multiplier. It is a ridge regression fitted on the snapshot\u2019s own already-trading protocols, then applied to the ones that do not trade.' }),
        T.el('ol', { class: 'steps' },
          T.el('li', null, T.el('b', { text: 'Comparables.' }), T.el('span', { class: 'cost', text: 'The ' + f.comparables + ' protocols in the snapshot that record a market cap (mcap_usd > 0). They are the only protocols a liquid market has priced, so they teach the model what the market pays.' })),
          T.el('li', null, T.el('b', { text: 'The fitted quantity.' }), T.el('span', { class: 'cost', text: 'ln(mcap_usd), regressed on the named terms below, each standardised so its coefficient is comparable.' })),
          T.el('li', null, T.el('b', { text: 'The penalty.' }), T.el('span', { class: 'cost', text: 'Ridge, with \u03bb chosen by generalised cross-validation over a grid, so the fit is not over-confident on the small comparable set.' })),
          T.el('li', null, T.el('b', { text: 'The honest score.' }), T.el('span', { class: 'cost', text: 'A rank correlation measured on rows the fit did not see, with a bootstrap interval. No in-sample number is passed off as quality.' })),
          T.el('li', null, T.el('b', { text: 'The application.' }), T.el('span', { class: 'cost', text: 'The fitted model is applied to every pre-token protocol, and the board is ranked by the result.' }))
        ),
        T.el('div', { class: 'formula', text:
          'ln(mcap_usd) \u2248 ' + f.intercept.toFixed(4) + '  +  \u03a3  \u03b2_term \u00b7 standardise(term)'
        })
      ),

      T.el('section', { class: 'panel' },
        T.el('h2', { text: 'The named terms and their fitted coefficients' }),
        T.el('p', { class: 'sub', text: 'The terms are fixed and named before the fit; nothing is discovered post hoc. Numeric terms are standardised (mean 0, unit variance over the comparables). A category earns its own indicator column only when at least 8 comparables fall in it; the rest share one ' }),
        T.el('table', { class: 'terms' }, header, body),
        T.el('p', { class: 'sub', text: 'A positive coefficient means the term raises the implied market cap. The category indicators are relative to the shared other baseline.' })
      ),

      T.el('section', { class: 'panel' },
        T.el('h2', { text: 'The fit, and how well it ranks (honestly)' }),
        T.el('div', { class: 'kv' },
          T.el('div', { class: 'fact' }, T.el('span', { text: 'Comparables' }), T.el('b', { text: String(f.comparables) })),
          T.el('div', { class: 'fact' }, T.el('span', { text: 'Chosen \u03bb' }), T.el('b', { text: String(f.lambda) })),
          T.el('div', { class: 'fact' }, T.el('span', { text: 'GCV at \u03bb' }), T.el('b', { text: f.gcv.toFixed(4) })),
          T.el('div', { class: 'fact' }, T.el('span', { text: 'Intercept' }), T.el('b', { text: f.intercept.toFixed(3) }))
        ),
        T.el('div', { class: 'kv' },
          T.el('div', { class: 'fact' }, T.el('span', { text: 'Out-of-fold \u03c1' }), T.el('b', { text: q.oof_rho.toFixed(3) })),
          T.el('div', { class: 'fact' }, T.el('span', { text: '95% CI' }), T.el('b', { text: q.rho_ci_low.toFixed(3) + ' \u2013 ' + q.rho_ci_high.toFixed(3) })),
          T.el('div', { class: 'fact' }, T.el('span', { text: 'Folds' }), T.el('b', { text: String(q.folds) })),
          T.el('div', { class: 'fact' }, T.el('span', { text: 'Bootstraps' }), T.el('b', { text: String(q.bootstrap) }))
        ),
        T.el('div', { class: 'callout' },
          T.el('p', null,
            'The headline rank correlation is out-of-fold: each fold\u2019s model is fitted without that fold, then asked to rank the rows it never saw. Over ',
            T.el('b', { text: q.folds + ' folds' }),
            ' that \u03c1 is ',
            T.el('b', { class: 'num', text: q.oof_rho.toFixed(3) }),
            ', with a bootstrap 95% interval of ',
            T.el('b', { class: 'num', text: q.rho_ci_low.toFixed(3) + ' to ' + q.rho_ci_high.toFixed(3) }),
            '. That is a real but modest signal: the model ranks better than chance, not perfectly.'
          )
        ),
        T.el('div', { class: 'callout warn' },
          T.el('p', null,
            'For honesty we also print the in-sample correlation: ',
            T.el('b', { class: 'num', text: q.in_sample_rho.toFixed(3) }),
            '. It is higher, and it is ',
            T.el('b', { text: 'in-sample' }),
            ' \u2014 measured on the same rows the fit used \u2014 so it is not the model\u2019s quality and is never presented as such.'
          )
        ),
        T.el('p', { class: 'sub', text: 'A rank correlation well above zero with an interval clear of zero says the model orders protocols sensibly. It is a ranking device, not a price target.' })
      ),

      T.el('section', { class: 'panel' },
        T.el('h2', { text: 'The category multiple table' }),
        T.el('p', { class: 'sub', text: 'Straight from the snapshot\u2019s own traded protocols: the median market-cap-to-TVL multiple the market already pays each kind of protocol. This is where a reader can see, in plain terms, what the model\u2019s category indicator is standing in for.' }),
        T.el('div', { class: 'table-wrap' },
          T.el('table', { class: 'terms' },
            T.el('thead', null, T.el('tr', null,
              T.el('th', { text: 'Category' }),
              T.el('th', { class: 'num', text: 'Comparables' }),
              T.el('th', { class: 'num', text: 'Median multiple' }),
              T.el('th', { class: 'num', text: 'Median mcap' }),
              T.el('th', { class: 'num', text: 'Median TVL' })
            )),
            mBody
          )
        )
      ),

      T.el('section', { class: 'panel' },
        T.el('h2', { text: 'The token-odds model' }),
        T.el('p', { class: 'sub', text: D.odds.rule }),
        T.el('p', { class: 'sub', text: 'Base rate across the population: ' + (D.odds.base_rate * 100).toFixed(1) + '% of non-CEX protocols in this snapshot record a token. The odds field on each row is the fitted probability that protocol launches one.' }),
        T.el('div', { class: 'grid2' },
          T.el('div', null,
            T.el('h3', { text: 'Odds coefficients' }),
            T.el('table', { class: 'terms' },
              T.el('thead', null, T.el('tr', null, T.el('th', { text: 'Term' }), T.el('th', { class: 'num', text: 'Coefficient' }))),
              oBody
            )
          ),
          T.el('div', null,
            T.el('h3', { text: 'Reading it' }),
            T.el('p', { class: 'sub', text: 'The rule is a ridge-penalised logistic fit of whether a protocol records a token, over the whole population, on the same named terms as the value model. Odds rise with TVL and chain count, and fall slightly for older or faster-growing protocols. It is a published field, not a filter on the board.' })
          )
        )
      ),

      T.el('section', { class: 'panel' },
        T.el('h2', { text: 'Reproducing every number' }),
        T.el('p', { class: 'sub', text: 'All of the above is written into data.js, which this page reads and nothing else. The program is deterministic: a fixed seed drives the fold split and the bootstrap, so two runs write the same dossier bytes.' }),
        T.el('div', { class: 'formula', text:
          'snapshot ' + D.as_of + ' \u00b7 source ' + D.source + '\n' +
          'protocols scored ' + D.board_size + ' \u00b7 comparables ' + f.comparables + ' \u00b7 model ' + D.model_version + '\n' +
          'fit: ln(mcap) = ' + f.intercept.toFixed(3) + ' + \u03a3 \u03b2\u00b7term, \u03bb = ' + f.lambda + ', GCV = ' + f.gcv.toFixed(4) + '\n' +
          'quality: oof \u03c1 = ' + q.oof_rho.toFixed(4) + ' [' + q.rho_ci_low.toFixed(4) + ', ' + q.rho_ci_high.toFixed(4) + '] \u00b7 in-sample \u03c1 = ' + q.in_sample_rho.toFixed(4) + ' (labelled)'
        })
      )
    );
  }

  function readsAs(name, c) {
    var up = c >= 0;
    if (name === 'ln_tvl') return up ? 'Higher TVL \u2192 higher implied value' : 'Higher TVL \u2192 lower implied value';
    if (name === 'ln_age') return up ? 'Longer track record \u2192 higher value' : 'Longer track record \u2192 slightly lower value';
    if (name === 'change_7d') return up ? 'Faster growth \u2192 higher value' : 'Faster growth \u2192 slightly lower value in this snapshot';
    if (name === 'ln_chains') return up ? 'More chains \u2192 higher value' : 'More chains \u2192 lower value';
    if (name === 'other') return 'Baseline for categories with fewer than 8 comparables';
    return 'Category effect relative to the other baseline';
  }

  window.TRMethod = { render: render };
})();
