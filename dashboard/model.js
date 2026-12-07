// The model panel under the board: a short, honest restatement of how a row's implied value is
// built, with the fitted coefficients' shape and the out-of-fold rank correlation. The full
// derivation lives in the Method view; this is the glance a reader gets on the board.
(function () {
  'use strict';

  function termCoefficient(name) {
    var D = window.TR.DATA;
    for (var j = 0; j < D.fit.terms.length; j++) if (D.fit.terms[j] === name) return D.fit.coefficients[j];
    return null;
  }

  function render() {
    var T = window.TR;
    var D = T.DATA;
    var q = D.quality;

    var numeric = ['ln_tvl', 'ln_age', 'change_7d', 'ln_chains'];
    var rows = numeric.map(function (name) {
      var c = termCoefficient(name);
      return T.el('tr', null,
        T.el('td', { text: name }),
        T.el('td', { class: 'coef ' + (c >= 0 ? 'pos' : 'neg'), text: (c >= 0 ? '+' : '') + c.toFixed(3) })
      );
    });

    return T.el('section', { class: 'panel' },
      T.el('h2', { text: 'How implied value is computed' }),
      T.el('p', { class: 'sub', text: 'Every row is scored by one fitted function of the snapshot\u2019s own figures. No protocol name is special-cased, no row is hand-picked, and no fixed multiplier is used.' }),
      T.el('div', { class: 'formula', text:
        'ln(implied value) = ' + D.fit.intercept.toFixed(3) + '                          (intercept)\n' +
        numeric.map(function (n) {
          var c = termCoefficient(n);
          return '                 ' + (c >= 0 ? '+ ' : '\u2212 ') + Math.abs(c).toFixed(3) + ' \u00b7 ' + pad(n, 10) + ' (standardised)';
        }).join('\n') + '\n' +
        '                 + (category) \u00b7 one indicator column per category with \u2265 8 comparables\n' +
        'implied value    = exp( ln(implied value) ), floored at $1'
      }),
      T.el('p', { class: 'sub', text: 'The coefficients come from ' + D.fit.comparables + ' protocols in this snapshot that already trade, fitted to their log market cap. The penalty \u03bb = ' + D.fit.lambda + ' is chosen by generalised cross-validation; larger \u03bb shrinks the coefficients more.' }),
      T.el('div', { class: 'grid2' },
        T.el('div', null,
          T.el('h3', { text: 'The numeric terms' }),
          T.el('table', { class: 'terms' },
            T.el('thead', null, T.el('tr', null, T.el('th', { text: 'Term' }), T.el('th', { class: 'num', text: 'Coefficient' }))),
            T.el('tbody', null, rows)
          )
        ),
        T.el('div', null,
          T.el('h3', { text: 'How well it ranks (honest)' }),
          T.el('div', { class: 'kv' },
            T.el('div', { class: 'fact' }, T.el('span', { text: 'Out-of-fold \u03c1' }), T.el('b', { text: q.oof_rho.toFixed(3) })),
            T.el('div', { class: 'fact' }, T.el('span', { text: '95% CI' }), T.el('b', { text: q.rho_ci_low.toFixed(2) + '\u2013' + q.rho_ci_high.toFixed(2) }))
          ),
          T.el('p', { class: 'sub', text: 'The rank correlation is measured on rows the fit never saw (' + q.folds + ' folds, ' + q.bootstrap + ' bootstraps), so it is a fair, modest signal, not a claim of accuracy. The in-sample figure (' + q.in_sample_rho.toFixed(3) + ') is labelled in-sample and is not the model\u2019s quality.' })
        )
      ),
      T.el('p', { class: 'sub' },
        'The token-odds field on each row is a second model: ',
        T.el('span', { text: D.odds.rule })
      ),
      T.el('p', { class: 'sub' },
        'Open the ',
        T.el('button', { class: 'button', type: 'button', text: 'Method', onclick: function () { T.state.view = 'method'; T.writeHash(); T.render(); } }),
        ' view for the full table of coefficients, the category multiples and the whole derivation.'
      )
    );
  }

  function pad(s, n) { while (s.length < n) s += ' '; return s; }

  window.TRModel = { render: render };
})();
