(function () {
  'use strict';
  var DATA = window.RADAR;
  if (!DATA || !DATA.rows) return;
  var app = document.getElementById('board');
  var detail = document.getElementById('detail');
  var state = { q: '', category: 'all', sort: 'implied', dir: -1, selected: null };

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  var pct = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });

  function money(v) { return v == null || !isFinite(v) ? '—' : usd.format(v); }
  function momentum(v) { return v == null || !isFinite(v) ? '—' : pct.format(v / 100); }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function rows() {
    var out = DATA.rows.slice();
    if (state.category !== 'all') out = out.filter(function (r) { return r.category === state.category; });
    if (state.q) {
      var q = state.q.toLowerCase();
      out = out.filter(function (r) { return (r.slug + r.name + r.category).toLowerCase().indexOf(q) >= 0; });
    }
    out.sort(function (a, b) {
      var x = a[state.sort], y = b[state.sort];
      if (x == null) return 1;
      if (y == null) return -1;
      return (x - y) * state.dir || (a.slug < b.slug ? -1 : 1);
    });
    return out;
  }

  function render() {
    var cats = {};
    DATA.rows.forEach(function (r) { cats[r.category] = 1; });
    var head = '<tr><th data-sort="rank">Rank</th><th>Protocol</th><th>Category</th>' +
      '<th class="num" data-sort="tvl_usd">TVL</th>' +
      '<th class="num" data-sort="implied_value_usd">Implied</th>' +
      '<th class="num" data-sort="momentum">Momentum</th>' +
      '<th class="num" data-sort="fee_30d_usd">Fees 30d</th></tr>';
    var body = rows().map(function (r) {
      return '<tr data-slug="' + esc(r.slug) + '">' +
        '<td class="num">' + r.rank + '</td>' +
        '<td><strong>' + esc(r.name) + '</strong><div class="muted">' + esc(r.slug) + '</div></td>' +
        '<td><span class="tag">' + esc(r.category) + '</span></td>' +
        '<td class="num">' + money(r.tvl_usd) + '</td>' +
        '<td class="num"><strong>' + money(r.implied_value_usd) + '</strong></td>' +
        '<td class="num ' + (r.momentum < 0 ? 'neg' : '') + '">' + momentum(r.momentum) + '</td>' +
        '<td class="num">' + money(r.fee_30d_usd) + '</td></tr>';
    }).join('');
    app.innerHTML = '<table><thead>' + head + '</thead><tbody>' + body + '</tbody></table>';
    Array.prototype.forEach.call(app.querySelectorAll('th[data-sort]'), function (th) {
      th.addEventListener('click', function () {
        var key = th.getAttribute('data-sort');
        state.sort = key;
        state.dir = state.dir === -1 && state.sort === key ? 1 : -1;
        render();
      });
    });
    Array.prototype.forEach.call(app.querySelectorAll('tbody tr'), function (tr) {
      tr.addEventListener('click', function () {
        state.selected = tr.getAttribute('data-slug');
        renderDetail();
      });
    });
    renderDetail();
  }

  function renderDetail() {
    if (!state.selected) { detail.innerHTML = '<p class="muted">Pick a row to read its farm plan.</p>'; return; }
    var r = DATA.rows.filter(function (x) { return x.slug === state.selected; })[0];
    if (!r) return;
    var steps = (r.farm_steps || []).map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('');
    detail.innerHTML = '<h2>' + esc(r.name) + '</h2>' +
      '<p class="muted">' + esc(r.category) + ' · ' + esc((r.chains || []).join(', ')) + '</p>' +
      '<p>Implied value ' + money(r.implied_value_usd) + ' on TVL ' + money(r.tvl_usd) + '.</p>' +
      '<ol>' + steps + '</ol>';
  }

  window.addEventListener('DOMContentLoaded', render);
})();
