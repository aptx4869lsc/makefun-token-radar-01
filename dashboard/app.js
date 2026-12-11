// Token Radar dashboard. Reads window.RADAR from data.js, renders board + drawer. No network.
(function () {
  'use strict';
  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var state = { q: '', category: 'all', sort: 'implied', dir: -1, selected: null };

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  var num = new Intl.NumberFormat('en-US');

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function visible() {
    return DATA.board.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.q && r.name.toLowerCase().indexOf(state.q) < 0 && r.slug.indexOf(state.q) < 0) return false;
      return true;
    }).slice().sort(function (a, b) {
      var av = a[state.sort], bv = b[state.sort];
      if (typeof av === 'string') return state.dir * av.localeCompare(bv);
      return state.dir * (av - bv);
    });
  }

  function render() {
    var cats = {};
    DATA.board.forEach(function (r) { cats[r.category] = true; });
    var catOpts = Object.keys(cats).sort().map(function (c) {
      return '<option' + (c === state.category ? ' selected' : '') + '>' + esc(c) + '</option>';
    }).join('');

    var rows = visible().map(function (r) {
      var neg = r.growth_7d < 0 ? ' neg' : '';
      return '<tr data-slug="' + esc(r.slug) + '">' +
        '<td>' + r.rank + '</td>' +
        '<td><strong>' + esc(r.name) + '</strong><br><small>' + esc(r.slug) + '</small></td>' +
        '<td class="num">' + usd.format(r.implied_value_usd) + '</td>' +
        '<td class="num' + neg + '">' + (r.growth_7d > 0 ? '+' : '') + r.growth_7d.toFixed(1) + '%</td>' +
        '<td class="num">' + usd.format(r.tvl_usd) + '</td>' +
        '<td>' + (r.watchlisted ? '<span class="badge">watchlist</span>' : '') + '</td>' +
        '</tr>';
    }).join('');

    app.innerHTML =
      '<h1>Token Radar</h1>' +
      '<p class="sub">Pre-token protocols ranked by implied value from the sealed snapshot. ' +
      DATA.totals.pre_token + ' protocols, ' + DATA.totals.watchlisted + ' on the watchlist.</p>' +
      '<div class="panel">' +
        '<div class="filters">' +
          '<input id="q" type="search" placeholder="Search name or slug" value="' + esc(state.q) + '">' +
          '<select id="cat">' + catOpts + '</select>' +
        '</div>' +
        '<table><thead><tr>' +
          '<th>#</th><th>Protocol</th>' +
          '<th data-sort="implied_value_usd">Implied value</th>' +
          '<th data-sort="growth_7d">7d</th>' +
          '<th data-sort="tvl_usd">TVL</th>' +
          '<th>Watchlist</th>' +
        '</tr></thead><tbody>' + rows + '</tbody></table>' +
      '</div>' +
      '<div id="drawer" class="panel drawer"></div>' +
      '<footer>Implied value is this entry\'s own claim from the snapshot\'s figures, not a make.fun forecast.</footer>';

    document.getElementById('q').addEventListener('input', function (e) {
      state.q = e.target.value; render();
    });
    document.getElementById('cat').addEventListener('change', function (e) {
      state.category = e.target.value; render();
    });
    Array.prototype.forEach.call(document.querySelectorAll('th[data-sort]'), function (th) {
      th.addEventListener('click', function () {
        var key = th.getAttribute('data-sort');
        if (state.sort === key) state.dir *= -1; else { state.sort = key; state.dir = -1; }
        render();
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll('tbody tr'), function (tr) {
      tr.addEventListener('click', function () {
        state.selected = tr.getAttribute('data-slug');
        renderDrawer();
      });
    });
    if (state.selected) renderDrawer();
  }

  function renderDrawer() {
    var d = document.getElementById('drawer');
    if (!d) return;
    var r = DATA.board.find(function (x) { return x.slug === state.selected; });
    if (!r) { d.className = 'panel drawer'; d.innerHTML = ''; return; }
    d.className = 'panel drawer open';
    d.innerHTML =
      '<h2>' + esc(r.name) + ' <small>(' + esc(r.slug) + ')</small></h2>' +
      '<dl class="kv">' +
        '<dt>Implied value</dt><dd>' + usd.format(r.implied_value_usd) + '</dd>' +
        '<dt>Implied FDV</dt><dd>' + usd.format(r.implied_fdv_usd) + '</dd>' +
        '<dt>TVL</dt><dd>' + usd.format(r.tvl_usd) + '</dd>' +
        '<dt>7d growth</dt><dd>' + r.growth_7d.toFixed(1) + '%</dd>' +
        '<dt>Liquidity</dt><dd>' + usd.format(r.liquidity_usd) + '</dd>' +
        '<dt>Age (days)</dt><dd>' + num.format(r.age_days) + '</dd>' +
        '<dt>Holders</dt><dd>' + num.format(r.holders) + '</dd>' +
        '<dt>Txns 30d</dt><dd>' + num.format(r.txns_30d) + '</dd>' +
      '</dl>' +
      '<div class="plan"><strong>Farm plan:</strong> ' + esc(r.farm_plan) + '</div>';
  }

  render();
})();
