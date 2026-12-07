// The board view: the ranked, sortable, filterable table of pre-token protocols. It reads the
// filtered rows the shell hands it and draws one row per protocol, with the implied value, the
// TVL multiple and the fitted token odds in line so the board is readable at a glance.
(function () {
  'use strict';

  function render(list) {
    var T = window.TR;
    if (!list || list.length === 0) {
      return T.el('div', { class: 'panel' },
        T.el('div', { class: 'empty' },
          T.el('h2', { text: 'No protocol matches that filter' }),
          T.el('p', { text: 'Clear the search or pick another category, TVL band or confidence to see the board again.' }),
          T.el('button', { class: 'button primary', type: 'button', text: 'Reset filters', onclick: function () {
            T.state.q = ''; T.state.category = 'all'; T.state.tvlBand = 'all'; T.state.confidence = 'all'; T.writeHash(); T.render();
          } })
        ));
    }

    var max = list[0].implied_value_usd || 1;
    for (var i = 1; i < list.length; i++) if (list[i].implied_value_usd > max) max = list[i].implied_value_usd;

    var tbody = T.el('tbody');
    list.forEach(function (r) {
      var growth = r.change_7d === null ? 'n/a' : T.fmtPct(r.change_7d);
      var growthClass = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      var oddsPct = T.pct(r.token_odds, 1);
      var tr = T.el('tr', {
        'data-selected': T.state.selected === r.slug ? true : null,
        tabindex: '0',
        onclick: function () { T.openDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); T.openDetail(r.slug); } },
      },
        T.el('td', { class: 'num', text: String(r.rank) }),
        T.el('td', null, T.el('div', { class: 'name' },
          T.el('b', null, r.name, r.in_watchlist ? T.el('span', { class: 'tag', text: 'watchlist' }) : null),
          T.el('span', { class: 'sub', text: (r.category || 'Other') + ' \u00b7 ' + ((r.chains && r.chains.length) ? r.chains.slice(0, 3).join(', ') + (r.chains.length > 3 ? ' +' + (r.chains.length - 3) : '') : 'an unnamed chain') })
        )),
        T.el('td', { class: 'num', text: T.fmtUsd(r.tvl_usd) }),
        T.el('td', { class: 'num ' + growthClass, text: growth }),
        T.el('td', { class: 'num', text: T.fmtAge(r.age_days) }),
        T.el('td', null, T.el('div', { class: 'implied' },
          T.el('div', { class: 'bar', 'aria-hidden': 'true' }, T.el('i', { style: 'width:' + Math.max(3, T.pct(r.implied_value_usd, max)) + '%' })),
          T.el('span', { class: 'num', text: T.fmtUsd(r.implied_value_usd) })
        )),
        T.el('td', { class: 'num', text: T.fmtMultiple(r.base_multiple) }),
        T.el('td', null, T.el('span', { class: 'chip ' + r.confidence.level, text: r.confidence.level })),
        T.el('td', { class: 'num' }, T.el('span', { class: 'odds' },
          T.el('span', { class: 'track', 'aria-hidden': 'true' }, T.el('i', { style: 'width:' + oddsPct + '%' })),
          T.el('span', { text: T.fmtOdds(r.token_odds) })
        ))
      );
      tbody.appendChild(tr);
    });

    function sortHeader(key, label, num) {
      return T.el('th', { scope: 'col', class: num ? 'num' : null },
        T.el('button', { type: 'button', onclick: function () {
          if (T.state.sort === key) T.state.dir = -T.state.dir; else { T.state.sort = key; T.state.dir = key === 'name' ? 1 : -1; }
          T.render();
        } },
          label,
          T.state.sort === key ? T.el('span', { 'aria-hidden': 'true', text: T.state.dir < 0 ? ' \u25be' : ' \u25b4' }) : null
        )
      );
    }

    return T.el('div', { class: 'panel' },
      T.el('div', { class: 'table-wrap' },
        T.el('table', null,
          T.el('caption', { class: 'sub', text: 'Pre-token protocols, strongest implied value first. Select any row for its fitted terms, its comparables and its farm plan. ' + list.length + ' rows shown.' }),
          T.el('thead', null, T.el('tr', null,
            sortHeader('implied', 'Rank', true),
            sortHeader('name', 'Protocol', false),
            sortHeader('tvl', 'TVL', true),
            sortHeader('growth', '7d', true),
            sortHeader('age', 'Age', true),
            sortHeader('implied', 'Implied value', true),
            sortHeader('multiple', 'Mult.', true),
            sortHeader('confidence', 'Conf.', false),
            sortHeader('odds', 'Token odds', true)
          )),
          tbody
        )
      )
    );
  }

  window.TRBoard = { render: render };
})();
