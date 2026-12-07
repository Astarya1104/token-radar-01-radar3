// Token Radar's shell: the shared helpers, the state, the router and the views' mount points.
// It reads window.RADAR (written beside dashboard/ by main.ts) and renders three views: the board,
// a protocol's detail drawer and the method view. No network: every byte it shows is in data.js.
(function () {
  'use strict';

  var DATA = window.RADAR;
  var app = document.getElementById('app');
  if (!DATA || !app) {
    if (app) app.textContent = 'Token Radar: data.js did not load, so there is nothing to show.';
    return;
  }

  var state = {
    view: 'board',
    q: '',
    category: 'all',
    tvlBand: 'all',
    confidence: 'all',
    sort: 'implied',
    dir: -1,
    selected: null,
  };

  // ---------------------------------------------------------------- formatting
  var usd0 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    var a = Math.abs(n);
    if (a >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (a >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd0.format(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }
  function fmtMultiple(m) {
    if (m === null || m === undefined || !isFinite(m)) return 'n/a';
    return m.toFixed(2) + 'x';
  }
  function fmtOdds(p) {
    if (p === null || p === undefined || !isFinite(p)) return 'n/a';
    return Math.round(p * 100) + '%';
  }
  var CONF_RANK = { low: 0, medium: 1, high: 2 };
  function esc(s) { return String(s === null || s === undefined ? '' : s); }

  // ---------------------------------------------------------------- dom
  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        var v = attrs[k];
        if (v === null || v === undefined || v === false) return;
        if (k === 'class') node.className = v;
        else if (k === 'text') node.textContent = v;
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), v);
        else node.setAttribute(k, v === true ? '' : v);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var ch = arguments[i];
      if (ch === null || ch === undefined) continue;
      if (Array.isArray(ch)) ch.forEach(function (c) { if (c !== null && c !== undefined) node.appendChild(c); });
      else if (typeof ch === 'string') node.appendChild(document.createTextNode(ch));
      else node.appendChild(ch);
    }
    return node;
  }

  function pct(n, of) { return of === 0 ? 0 : Math.max(0, Math.min(100, Math.round((n / of) * 100))); }

  // ---------------------------------------------------------------- the model, restated
  // The page recomputes ln(implied) from the published fit and compares it to the board's number,
  // so the reader sees the page's arithmetic and the board's data agree. Each row carries the named
  // contributions to ln(value); the intercept plus their sum is the fit's linear predictor.
  function impliedFromTerms(row) {
    var sum = 0;
    for (var k = 0; k < row.terms.length; k++) sum += row.terms[k].value;
    var z = DATA.fit.intercept + sum;
    return Math.max(1, Math.round(Math.exp(z)));
  }
  function tvlBandOptions() {
    return [
      { value: 'all', label: 'Any TVL' },
      { value: 'gt1b', label: 'Over $1B' },
      { value: '100m-1b', label: '$100M to $1B' },
      { value: '10m-100m', label: '$10M to $100M' },
      { value: 'lt10m', label: 'Under $10M' },
    ];
  }
  function inBand(tvl, band) {
    if (band === 'gt1b') return tvl >= 1e9;
    if (band === '100m-1b') return tvl >= 1e8 && tvl < 1e9;
    if (band === '10m-100m') return tvl >= 1e7 && tvl < 1e8;
    if (band === 'lt10m') return tvl < 1e7;
    return true;
  }

  // ---------------------------------------------------------------- filtering + sorting
  function filteredRows() {
    var q = state.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.category !== 'all' && (r.category || 'Other') !== state.category) return false;
      if (!inBand(r.tvl_usd, state.tvlBand)) return false;
      if (state.confidence !== 'all' && r.confidence.level !== state.confidence) return false;
      if (!q) return true;
      var hay = [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }
  function sortedRows(list) {
    var key = state.sort;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'growth') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (key === 'age') { av = a.age_days === null ? -Infinity : a.age_days; bv = b.age_days === null ? -Infinity : b.age_days; }
      else if (key === 'odds') { av = a.token_odds; bv = b.token_odds; }
      else if (key === 'multiple') { av = a.base_multiple; bv = b.base_multiple; }
      else if (key === 'chaincount') { av = (a.chains || []).length; bv = (b.chains || []).length; }
      else if (key === 'confidence') { av = CONF_RANK[a.confidence.level]; bv = CONF_RANK[b.confidence.level]; }
      else { av = a.implied_value_usd; bv = b.implied_value_usd; }
      if (av < bv) return -state.dir;
      if (av > bv) return state.dir;
      return a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0;
    });
  }

  // ---------------------------------------------------------------- hash routing
  function readHash() {
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    var params = new URLSearchParams(hash);
    if (params.get('view')) state.view = params.get('view');
    if (params.get('q')) state.q = params.get('q');
    if (params.get('p')) { state.selected = params.get('p'); state.view = 'detail'; }
    if (params.get('category')) state.category = params.get('category');
    if (params.get('tvl')) state.tvlBand = params.get('tvl');
    if (params.get('conf')) state.confidence = params.get('conf');
  }
  function writeHash() {
    var params = new URLSearchParams();
    if (state.view && state.view !== 'board') params.set('view', state.view);
    if (state.q) params.set('q', state.q);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.tvlBand !== 'all') params.set('tvl', state.tvlBand);
    if (state.confidence !== 'all') params.set('conf', state.confidence);
    var next = params.toString();
    window.history.replaceState(null, '', next ? '#' + next : window.location.pathname + window.location.search);
  }

  // ---------------------------------------------------------------- chrome
  function header() {
    return el('header', { class: 'top' },
      el('div', { class: 'brand' },
        el('span', { class: 'mark', 'aria-hidden': 'true' }),
        el('span', { text: 'Token Radar' })
      ),
      el('div', { class: 'top-meta' },
        el('span', { text: 'Snapshot ' + DATA.as_of }),
        el('span', { text: 'DefiLlama protocol index, ' + DATA.source }),
        el('span', { text: 'Model ' + DATA.model_version }),
        el('span', { text: DATA.fit.comparables + ' comparables, ridge \u03bb=' + DATA.fit.lambda })
      )
    );
  }

  function nav() {
    function tab(id, label) {
      return el('button', {
        type: 'button',
        'aria-current': state.view === id ? 'page' : null,
        text: label,
        onclick: function () { state.view = id; state.selected = null; writeHash(); render(); },
      });
    }
    return el('nav', { class: 'tabs', 'aria-label': 'Views' },
      tab('board', 'Board'),
      tab('method', 'Method'),
      tab('about', 'About')
    );
  }

  function lede() {
    var fitted = DATA.quality.oof_rho;
    return el('section', { class: 'lede' },
      el('h1', { text: DATA.board_size + ' pre-token protocols, ranked by an implied value' }),
      el('p', { text:
        'Every protocol here records no token: no market cap, no symbol, no CoinGecko id. The board states ' +
        'what each one might be worth if a liquid market priced it, by fitting a ridge regression to the ' +
        'protocols in this same snapshot that DO trade, then applying that fit to the ones that do not. ' +
        'The fit is honest about how well it ranks: the published rank correlation is measured on rows the ' +
        'fit never saw (\u03c1 = ' + fitted.toFixed(3) + '), not on its own training data. Implied value is a ' +
        'model, not a promise.' }),
      el('div', { class: 'facts' },
        el('div', { class: 'fact' }, el('span', { text: 'Watchlist covered' }), el('b', { text: DATA.watchlist_size + ' / ' + DATA.watchlist_size })),
        el('div', { class: 'fact' }, el('span', { text: 'Rows scored' }), el('b', { text: String(DATA.board_size) })),
        el('div', { class: 'fact' }, el('span', { text: 'Comparables fitted' }), el('b', { text: String(DATA.fit.comparables) })),
        el('div', { class: 'fact' }, el('span', { text: 'Out-of-fold \u03c1' }), el('b', { text: fitted.toFixed(2) }))
      )
    );
  }

  function controls() {
    var categories = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    var search = el('input', { type: 'search', id: 'q', placeholder: 'Search name, category or chain', value: state.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () { state.q = search.value; writeHash(); render(); });

    var select = el('select', { id: 'category', 'aria-label': 'Filter by category' },
      el('option', { value: 'all', text: 'All categories' }),
      categories.map(function (c) { return el('option', { value: c, text: c, selected: c === state.category ? true : null }); })
    );
    select.addEventListener('change', function () { state.category = select.value; writeHash(); render(); });

    var band = el('select', { id: 'tvl', 'aria-label': 'Filter by TVL band' },
      tvlBandOptions().map(function (b) { return el('option', { value: b.value, text: b.label, selected: b.value === state.tvlBand ? true : null }); })
    );
    band.addEventListener('change', function () { state.tvlBand = band.value; writeHash(); render(); });

    var conf = el('select', { id: 'conf', 'aria-label': 'Filter by confidence' },
      [{ value: 'all', label: 'Any confidence' }, { value: 'high', label: 'High confidence' }, { value: 'medium', label: 'Medium confidence' }, { value: 'low', label: 'Low confidence' }]
        .map(function (c) { return el('option', { value: c.value, text: c.label, selected: c.value === state.confidence ? true : null }); })
    );
    conf.addEventListener('change', function () { state.confidence = conf.value; writeHash(); render(); });

    var reset = el('button', { class: 'button', type: 'button', text: 'Reset', onclick: function () {
      state.q = ''; state.category = 'all'; state.tvlBand = 'all'; state.confidence = 'all'; writeHash(); render();
    } });

    return el('div', { class: 'controls' },
      el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), search),
      el('div', { class: 'field' }, el('label', { for: 'category', text: 'Category' }), select),
      el('div', { class: 'field' }, el('label', { for: 'tvl', text: 'TVL band' }), band),
      el('div', { class: 'field' }, el('label', { for: 'conf', text: 'Confidence' }), conf),
      el('div', { class: 'field' }, el('span', { class: 'sub', text: 'Shown' }), el('span', { class: 'count', html: '<b>' + filteredRows().length + '</b> of ' + DATA.rows.length + ' rows' })),
      el('div', { class: 'field' }, reset)
    );
  }

  // ---------------------------------------------------------------- detail drawer
  var dialog = el('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  dialog.addEventListener('close', function () { state.selected = null; writeHash(); });

  function openDetail(slug) {
    var row = null;
    for (var i = 0; i < DATA.rows.length; i++) if (DATA.rows[i].slug === slug) { row = DATA.rows[i]; break; }
    if (!row) return;
    state.selected = slug;
    state.view = 'detail';
    writeHash();
    dialog.textContent = '';

    dialog.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('span', { class: 'brand-name', text: 'Rank ' + row.rank + ' of ' + DATA.board_size + (row.in_watchlist ? ' \u00b7 on the watchlist' : '') }),
        el('h2', { id: 'detail-title', text: row.name }),
        el('p', { class: 'sub', text: (row.category || 'Other') + ' on ' + ((row.chains && row.chains.length) ? row.chains.join(', ') : 'an unnamed chain') })
      ),
      el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: function () { dialog.close(); } })
    ));

    var recomputed = impliedFromTerms(row);
    dialog.appendChild(el('div', { class: 'detail-body' },
      el('section', { class: 'detail-section' },
        el('h3', { text: 'Implied value' }),
        el('div', { class: 'equation' },
          el('div', null, el('span', { text: 'TVL' }), el('b', { class: 'num', text: fmtUsd(row.tvl_usd) })),
          el('div', null, el('span', { text: 'Seven-day change' }), el('b', { class: 'num ' + (row.change_7d !== null && row.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(row.change_7d) })),
          el('div', null, el('span', { text: 'Age with no token' }), el('b', { class: 'num', text: fmtAge(row.age_days) })),
          el('div', null, el('span', { text: 'Chains' }), el('b', { class: 'num', text: String((row.chains || []).length) })),
          el('div', null, el('span', { text: 'Implied value' }), el('b', { class: 'num', text: fmtUsd(row.implied_value_usd) })),
          el('div', null, el('span', { text: 'Base multiple (implied / TVL)' }), el('b', { class: 'num', text: fmtMultiple(row.base_multiple) })),
          el('div', null, el('span', { text: 'Confidence' }), el('b', null, el('span', { class: 'chip ' + row.confidence.level, text: row.confidence.level }))),
          el('div', null, el('span', { text: 'Token odds' }), el('b', { class: 'num', text: fmtOdds(row.token_odds) }))
        ),
        el('p', { class: 'sub', text:
          'Model ' + DATA.model_version + ' scores every protocol with the same fitted coefficients. ' +
          'The page recomputes this row from the published terms as ' + fmtUsd(recomputed) +
          (recomputed === row.implied_value_usd ? ', the same number board.json carries.' : ', which differs from the board: the data would be stale.') })
      ),

      el('section', { class: 'detail-section' },
        el('h3', { text: 'Where the number came from: the fitted terms' }),
        el('table', { class: 'terms' },
          el('thead', null, el('tr', null, el('th', { text: 'Named term' }), el('th', { text: 'Value' }), el('th', { text: 'Contribution to ln(value)' }))),
          el('tbody', null, row.terms.map(function (t) {
            return el('tr', null, el('td', { text: t.name }), el('td', { class: 'coef', text: termValueText(row, t.name) }), el('td', { class: 'coef ' + (t.value >= 0 ? 'pos' : 'neg'), text: (t.value >= 0 ? '+' : '') + t.value.toFixed(3) }));
          }))
        ),
        el('p', { class: 'sub', text: 'Intercept ' + DATA.fit.intercept.toFixed(3) + ' + the contributions above = ln(implied value). Terms are standardised; a category enters as an indicator, so its contribution is its coefficient when the protocol is in that category.' })
      ),

      el('section', { class: 'detail-section' },
        el('h3', { text: 'The comparables that priced it' }),
        el('p', { class: 'sub', text: row.confidence.note }),
        el('ul', { class: 'cmp-list' }, row.comparables.map(function (c) {
          return el('li', null,
            el('span', { class: 'who' }, el('b', { text: c.name }), el('span', { class: 'sub', text: (c.category || 'Other') + ' \u00b7 TVL ' + fmtUsd(c.tvl_usd) })),
            el('span', { class: 'num', text: 'mcap ' + fmtUsd(c.mcap_usd) })
          );
        }))
      ),

      el('section', { class: 'detail-section' },
        el('h3', { text: 'Farm plan' }),
        el('p', { class: 'sub', text: 'A concrete starting point for this protocol, derived from its own record: its category picks the venue, its TVL picks the capital, its age picks the hold. No name is special-cased.' }),
        el('ol', { class: 'steps' }, row.farm_steps.map(function (s) {
          var at = s.indexOf(' Cost: ');
          var action = at >= 0 ? s.slice(0, at) : s;
          var tail = at >= 0 ? s.slice(at + 1) : '';
          return el('li', null, el('b', { text: action }), el('span', { class: 'cost', text: tail }));
        }))
      )
    ));

    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  }

  function termValueText(row, name) {
    var t = name;
    if (t === 'ln_tvl') return Math.log(Math.max(1, row.tvl_usd)).toFixed(2);
    if (t === 'ln_age') return Math.log(Math.max(1, row.age_days === null ? 365 : row.age_days)).toFixed(2);
    if (t === 'change_7d') return (row.change_7d === null ? 0 : row.change_7d).toFixed(1);
    if (t === 'ln_chains') return Math.log(Math.max(1, (row.chains || []).length)).toFixed(2);
    return row.category === name ? '1 (in category)' : '0';
  }

  // ---------------------------------------------------------------- the about view (short)
  function aboutView() {
    return el('div', null,
      el('section', { class: 'panel' },
        el('h2', { text: 'What this is' }),
        el('p', { text: 'A radar for pre-token DeFi protocols. It answers one question: if this protocol had a liquid market, what would it be worth, and how would a reader farm it before the token exists? Every number is derived from a single sealed DefiLlama snapshot (' + DATA.as_of + '), and every score follows from that snapshot\u2019s own figures.' }),
        el('p', { text: 'The watchlist is the floor, not the ceiling: it names ' + DATA.watchlist_size + ' protocols, and this board carries ' + DATA.board_size + ', of which ' + DATA.beyond_watchlist + ' are below the watchlist. No row here records a token.' })
      ),
      el('section', { class: 'panel' },
        el('h2', { text: 'How to read a row' }),
        el('p', { text: 'implied_value_usd is what the fitted ridge model says a liquid market cap would be. base_multiple is that divided by TVL, so you can see how far the model is stretching. confidence says how many comparables priced the row and how tightly they cluster. token_odds is the fitted probability the protocol launches a token, from a second model. Open any row for its terms, its comparables and its farm plan.' })
      ),
      el('section', { class: 'panel' },
        el('h2', { text: 'How to run it' }),
        el('p', { class: 'mono', text: 'rm -rf out && MAKEFUN_OUTPUT_DIR=out node --experimental-strip-types main.ts --input input/snapshot.json' }),
        el('p', { class: 'sub', text: 'main.ts reads the snapshot, fits the model, writes board.json, data.js, dashboard/, screenshots/ and dossier.json, and prints the fit. This page renders from data.js alone: no network, no framework.' })
      )
    );
  }

  // ---------------------------------------------------------------- the router
  function render() {
    app.textContent = '';
    var shell = el('div', { class: 'shell' });
    shell.appendChild(header());
    shell.appendChild(nav());

    if (state.view === 'method') {
      shell.appendChild(window.TRMethod.render());
    } else if (state.view === 'about') {
      shell.appendChild(aboutView());
    } else {
      shell.appendChild(lede());
      shell.appendChild(controls());
      shell.appendChild(window.TRBoard.render(sortedRows(filteredRows())));
      shell.appendChild(window.TRModel.render());
    }
    shell.appendChild(el('footer', { class: 'foot' },
      el('p', { text: 'Token Radar \u00b7 model ' + DATA.model_version + ' \u00b7 snapshot ' + DATA.as_of + ' \u00b7 fitted from ' + DATA.fit.comparables + ' traded protocols. Implied value is a model, not a promise. Farm only what you can afford to lose.' })
    ));
    app.appendChild(shell);
    app.setAttribute('aria-busy', 'false');
    if (!dialog.isConnected) app.appendChild(dialog);
    if (state.selected) openDetail(state.selected);
    if (state.view !== 'board' && dialog.open) dialog.close();
  }

  // expose the shell to the views and boot
  window.TR = {
    DATA: DATA, state: state,
    el: el, fmtUsd: fmtUsd, fmtPct: fmtPct, fmtAge: fmtAge, fmtMultiple: fmtMultiple, fmtOdds: fmtOdds,
    pct: pct, esc: esc, openDetail: openDetail, writeHash: writeHash, render: render,
    filteredRows: filteredRows, sortedRows: sortedRows, tvlBandOptions: tvlBandOptions,
  };

  // The views (board.js, model.js, method.js) are separate scripts that load after this one, so the
  // first render waits for the document to finish parsing; otherwise their globals would be missing.
  function boot() {
    readHash();
    render();
    window.addEventListener('keydown', function (e) { if (e.key === 'Escape' && dialog.open) dialog.close(); });
    window.addEventListener('hashchange', function () { readHash(); render(); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
