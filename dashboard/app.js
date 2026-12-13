// Token Radar's plain dashboard. It reads window.RADAR (written beside dashboard/ by main.ts) and
// renders the ranked board, a filterable table, a per-protocol detail drawer with the model's own
// inputs and the protocol's farm plan. No network: every byte it shows is in data.js.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var state = { q: '', category: 'all', sort: 'implied', dir: -1, selected: null };

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  var pct = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function money(n) {
    if (n == null || !isFinite(n)) return '—';
    return usd.format(n);
  }

  function momentum(v) {
    if (v == null || !isFinite(v)) return '—';
    return pct.format(v / 100);
  }

  function categories() {
    var seen = {};
    DATA.rows.forEach(function (r) { seen[r.category] = 1; });
    return Object.keys(seen).sort();
  }

  function visible() {
    var q = state.q.toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (!q) return true;
      return (r.slug + ' ' + r.name + ' ' + r.category).toLowerCase().indexOf(q) >= 0;
    });
  }

  function sorted(rows) {
    var key = state.sort;
    var dir = state.dir;
    return rows.slice().sort(function (a, b) {
      var av = a[key], bv = b[key];
      if (typeof av === 'string') return dir * av.localeCompare(bv);
      return dir * (av - bv);
    });
  }

  function rowHtml(r, i) {
    var neg = r.momentum < 0;
    return '<tr data-slug="' + esc(r.slug) + '">' +
      '<td class="rank">' + r.rank + '</td>' +
      '<td class="name">' + esc(r.name) + '</td>' +
      '<td>' + esc(r.category) + '</td>' +
      '<td class="num">' + money(r.implied_value_usd) + '</td>' +
      '<td class="num">' + money(r.tvl_usd) + '</td>' +
      '<td class="num ' + (neg ? 'neg' : '') + '">' + momentum(r.momentum) + '</td>' +
      '<td class="num">' + money(r.fee_30d_usd) + '</td>' +
      '</tr>';
  }

  function drawer(r) {
    if (!r) return '';
    var steps = (r.farm_steps || []).map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('');
    var chains = (r.chains || []).map(function (c) { return '<span class="tag">' + esc(c) + '</span>'; }).join('');
    return '<section class="drawer">' +
      '<h2>' + esc(r.name) + ' <span class="muted">· ' + esc(r.slug) + '</span></h2>' +
      '<p class="muted">' + esc(r.category) + ' · ' + chains + '</p>' +
      '<p>Implied value <strong>' + money(r.implied_value_usd) + '</strong> vs TVL ' + money(r.tvl_usd) +
      ' · momentum ' + momentum(r.momentum) + ' · fees ' + money(r.fee_30d_usd) + ' · emissions ' + money(r.emissions) + '</p>' +
      '<ol class="steps">' + steps + '</ol>' +
      '</section>';
  }

  function render() {
    var rows = sorted(visible());
    var cats = ['<option value="all">all categories</option>'].concat(
      categories().map(function (c) { return '<option' + (c === state.category ? ' selected' : '') + '>' + esc(c) + '</option>'; })
    );
    var head = '<h1>Token Radar</h1>' +
      '<p class="sub">Pre-token protocols ranked by implied value. The board is a claim, not a promise of a token.</p>' +
      '<div class="panel">' +
      '<div class="controls">' +
      '<input id="q" placeholder="filter by name, slug or category" value="' + esc(state.q) + '" aria-label="filter">' +
      '<select id="cat" aria-label="category">' + cats.join('') + '</select>' +
      '<select id="sort" aria-label="sort">' +
      '<option value="implied">sort: implied value</option>' +
      '<option value="tvl_usd">sort: TVL</option>' +
      '<option value="momentum">sort: momentum</option>' +
      '<option value="fee_30d_usd">sort: fees</option>' +
      '</select>' +
      '<button id="flip">flip direction</button>' +
      '</div>' +
      '<table><thead><tr>' +
      '<th class="rank">#</th><th>Protocol</th><th>Category</th>' +
      '<th class="num">Implied</th><th class="num">TVL</th>' +
      '<th class="num">Momentum</th><th class="num">Fees 30d</th>' +
      '</tr></thead><tbody>' +
      rows.map(rowHtml).join('') +
      '</tbody></table>' +
      '<p class="model">Model: ' + esc(DATA.model.cap) + '; ' + esc(DATA.model.momentum) + '; ' + esc(DATA.model.freshness) + '; ' + esc(DATA.model.breadth) + '</p>' +
      '</div>' +
      drawer(DATA.rows.find(function (r) { return r.slug === state.selected; }) || null);
    app.innerHTML = head;
    app.setAttribute('aria-busy', 'false');
    document.getElementById('q').addEventListener('input', function (e) { state.q = e.target.value; render(); });
    document.getElementById('cat').addEventListener('change', function (e) { state.category = e.target.value; render(); });
    document.getElementById('sort').addEventListener('change', function (e) { state.sort = e.target.value; render(); });
    document.getElementById('flip').addEventListener('click', function () { state.dir = -state.dir; render(); });
    Array.prototype.forEach.call(app.querySelectorAll('tbody tr'), function (tr) {
      tr.addEventListener('click', function () {
        state.selected = tr.getAttribute('data-slug');
        render();
      });
    });
  }

  render();
})();
