(function () {
  'use strict';
  var DATA = window.RADAR;
  var app = document.getElementById('board');
  if (!DATA || !app) return;

  var state = { q: '', category: 'all', sort: 'score', dir: -1 };
  var SORTS = {
    score: 'implied_value_usd',
    momentum: 'momentum',
    tvl: 'tvl_usd',
    fees: 'fee_30d_usd'
  };

  function money(n) {
    if (n >= 1e9) return (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K';
    return n.toFixed(0);
  }

  function rows() {
    var out = DATA.rows.slice();
    if (state.category !== 'all') out = out.filter(function (r) { return r.category === state.category; });
    if (state.q) {
      var q = state.q.toLowerCase();
      out = out.filter(function (r) { return (r.slug + r.name).toLowerCase().indexOf(q) >= 0; });
    }
    var key = SORTS[state.sort];
    out.sort(function (a, b) {
      var d = (a[key] < b[key] ? -1 : a[key] > b[key] ? 1 : 0);
      return d * state.dir || (a.slug < b.slug ? -1 : 1);
    });
    return out;
  }

  function render() {
    var cats = ['all'].concat(Array.from(new Set(DATA.rows.map(function (r) { return r.category; })))).sort();
    var html = '<header><h1>Token Radar</h1><p class="meta">as of ' + DATA.as_of + ' &middot; floor $' + money(DATA.floor_usd) + '</p></header>';
    html += '<div class="controls"><input id="q" placeholder="Filter by name or slug" value="' + state.q + '">';
    html += '<select id="cat">';
    cats.forEach(function (c) { html += '<option value="' + c + '"' + (c === state.category ? ' selected' : '') + '>' + c + '</option>'; });
    html += '</select><select id="sort">';
    Object.keys(SORTS).forEach(function (s) { html += '<option value="' + s + '"' + (s === state.sort ? ' selected' : '') + '>' + s + '</option>'; });
    html += '</select></div>';
    html += '<table><thead><tr><th>Protocol</th><th>Category</th><th class="num">Implied value</th><th class="num">Momentum</th><th class="num">TVL</th><th class="num">Fees 30d</th><th>Farm plan</th></tr></thead><tbody>';
    rows().forEach(function (r) {
      html += '<tr><td><strong>' + r.name + '</strong><div class="plan">' + r.slug + '</div></td>';
      html += '<td>' + r.category + '</td>';
      html += '<td class="num">$' + money(r.implied_value_usd) + '</td>';
      html += '<td class="num">' + r.momentum.toFixed(2) + '</td>';
      html += '<td class="num">$' + money(r.tvl_usd) + '</td>';
      html += '<td class="num ' + (r.fee_30d_usd >= 0 ? 'pos' : 'neg') + '">$' + money(r.fee_30d_usd) + '</td>';
      html += '<td class="plan">' + r.farm_plan + '</td></tr>';
    });
    html += '</tbody></table>';
    app.innerHTML = html;
    app.setAttribute('aria-busy', 'false');
    document.getElementById('q').addEventListener('input', function (e) { state.q = e.target.value; render(); });
    document.getElementById('cat').addEventListener('change', function (e) { state.category = e.target.value; render(); });
    document.getElementById('sort').addEventListener('change', function (e) { state.sort = e.target.value; render(); });
  }

  render();
})();
