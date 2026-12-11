(function () {
  'use strict';
  var DATA = window.RADAR;
  var app = document.getElementById('board');
  if (!DATA || !app) return;

  var state = { q: '', category: 'all', sort: 'score', dir: -1 };

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function money(n) {
    if (n >= 1e9) return (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K';
    return String(Math.round(n));
  }

  function rows() {
    var out = DATA.rows.slice();
    if (state.category !== 'all') out = out.filter(function (r) { return r.category === state.category; });
    if (state.q) {
      var q = state.q.toLowerCase();
      out = out.filter(function (r) { return (r.name + ' ' + r.slug).toLowerCase().indexOf(q) >= 0; });
    }
    out.sort(function (a, b) {
      var d = a[state.sort] - b[state.sort];
      if (d === 0) d = a.slug < b.slug ? -1 : 1;
      return d * state.dir;
    });
    return out;
  }

  function render() {
    var list = rows();
    if (!list.length) {
      app.innerHTML = '<p class="empty">No protocols match.</p>';
      return;
    }
    var head = '<header><h1>Token Radar</h1><p class="sub">Pre-token protocols ranked by implied value from the sealed snapshot.</p></header>';
    var cats = ['all'].concat(DATA.categories);
    var controls =
      '<div class="controls">' +
      '<input id="q" type="search" placeholder="Search protocols&hellip;" value="' + esc(state.q) + '">' +
      '<select id="cat">' +
      cats.map(function (c) { return '<option value="' + esc(c) + '"' + (c === state.category ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') +
      '</select>' +
      '<select id="sort">' +
      [['score', 'Score'], ['implied_value_usd', 'Implied value'], ['momentum', 'Momentum'], ['activity', 'Activity']].map(function (p) {
        return '<option value="' + p[0] + '"' + (p[0] === state.sort ? ' selected' : '') + '>' + p[1] + '</option>';
      }).join('') +
      '</select>' +
      '</div>';
    var body = '<table><thead><tr><th>#</th><th>Protocol</th><th>Category</th><th class="num">TVL</th><th class="num">Implied</th><th class="num">Mult</th><th>Farm plan</th></tr></thead><tbody>';
    list.forEach(function (r, i) {
      body += '<tr><td class="num">' + (i + 1) + '</td><td><strong>' + esc(r.name) + '</strong><br><small>' + esc(r.slug) + '</small></td>' +
        '<td>' + esc(r.category) + '</td>' +
        '<td class="num">' + money(r.tvl_usd) + '</td>' +
        '<td class="num">' + money(r.implied_value_usd) + '</td>' +
        '<td class="num">' + r.implied_multiple + 'x</td>' +
        '<td class="plan">' + esc(r.farm_plan) + '</td></tr>';
    });
    body += '</tbody></table>';
    app.innerHTML = head + controls + body;
    document.getElementById('q').addEventListener('input', function (e) { state.q = e.target.value; render(); });
    document.getElementById('cat').addEventListener('change', function (e) { state.category = e.target.value; render(); });
    document.getElementById('sort').addEventListener('change', function (e) { state.sort = e.target.value; render(); });
    app.setAttribute('aria-busy', 'false');
  }

  render();
})();
