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
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function money(v) {
    if (v === null || v === undefined || Number.isNaN(v)) return '—';
    return usd.format(v);
  }

  function momentum(v) {
    if (v === null || v === undefined || Number.isNaN(v)) return '—';
    return pct.format(v);
  }

  function visible() {
    return DATA.rows.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.q) {
        var q = state.q.toLowerCase();
        if (r.slug.indexOf(q) < 0 && r.name.toLowerCase().indexOf(q) < 0) return false;
      }
      return true;
    }).slice().sort(function (a, b) {
      var av = a[state.sort], bv = b[state.sort];
      if (typeof av === 'string') return state.dir * av.localeCompare(bv);
      if (av === null) return 1;
      if (bv === null) return -1;
      return state.dir * (av - bv);
    });
  }

  function rowHtml(r) {
    var mom = r.momentum;
    var cls = mom === null ? '' : (mom >= 0 ? ' pos' : ' neg');
    return '<tr data-slug="' + esc(r.slug) + '">' +
      '<td>' + r.rank + '</td>' +
      '<td><strong>' + esc(r.name) + '</strong><div class="tag">' + esc(r.slug) + '</div></td>' +
      '<td>' + esc(r.category) + '</td>' +
      '<td class="num">' + money(r.implied_value_usd) + '</td>' +
      '<td class="num">' + money(r.tvl_usd) + '</td>' +
      '<td class="num' + cls + '">' + momentum(mom) + '</td>' +
      '<td class="num">' + money(r.fee_30d_usd) + '</td>' +
      '</tr>';
  }

  function detailHtml(r) {
    var steps = r.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('');
    return '<div class="detail" id="detail-' + esc(r.slug) + '">' +
      '<h2>' + esc(r.name) + ' <span class="tag">' + esc(r.category) + '</span></h2>' +
      '<div class="meta">chains: ' + esc(r.chains.join(', ')) + ' · rank ' + r.rank + ' · implied ' + money(r.implied_value_usd) + '</div>' +
      '<ol class="steps">' + steps + '</ol>' +
      '</div>';
  }

  function render() {
    var rows = visible();
    var cats = {};
    DATA.rows.forEach(function (r) { cats[r.category] = true; });
    var catOpts = Object.keys(cats).sort().map(function (c) {
      return '<option value="' + esc(c) + '"' + (state.category === c ? ' selected' : '') + '>' + esc(c) + '</option>';
    }).join('');

    app.innerHTML =
      '<h1>Token Radar</h1>' +
      '<p class="sub">Pre-token protocols ranked by implied value. ' + esc(DATA.model.formula) + '</p>' +
      '<div class="controls">' +
        '<input id="q" type="search" placeholder="Filter by name or slug…" value="' + esc(state.q) + '">' +
        '<select id="cat"><option value="all">All categories</option>' + catOpts + '</select>' +
      '</div>' +
      '<table id="tbl"><thead><tr>' +
        '<th data-sort="rank">Rank</th>' +
        '<th data-sort="name">Protocol</th>' +
        '<th data-sort="category">Category</th>' +
        '<th data-sort="implied_value_usd">Implied</th>' +
        '<th data-sort="tvl_usd">TVL</th>' +
        '<th data-sort="momentum">Momentum</th>' +
        '<th data-sort="fee_30d_usd">Fees 30d</th>' +
      '</tr></thead><tbody>' +
      rows.map(rowHtml).join('') +
      '</tbody></table>' +
      rows.map(detailHtml).join('');

    document.getElementById('q').addEventListener('input', function (e) {
      state.q = e.target.value; render();
    });
    document.getElementById('cat').addEventListener('change', function (e) {
      state.category = e.target.value; render();
    });
    Array.prototype.forEach.call(document.querySelectorAll('th[data-sort]'), function (th) {
      th.addEventListener('click', function () {
        var key = th.getAttribute('data-sort');
        if (state.sort === key) state.dir = -state.dir;
        else { state.sort = key; state.dir = -1; }
        render();
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll('tbody tr'), function (tr) {
      tr.addEventListener('click', function () {
        var slug = tr.getAttribute('data-slug');
        var d = document.getElementById('detail-' + slug);
        if (d) d.classList.toggle('open');
      });
    });
  }

  render();
})();
