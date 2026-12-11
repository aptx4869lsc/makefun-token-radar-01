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
    return '$' + Number(n).toLocaleString(undefined, { maximumFractionDigits: 0 });
  }

  function visible() {
    var rows = DATA.rows.slice();
    if (state.q) {
      var q = state.q.toLowerCase();
      rows = rows.filter(function (r) {
        return r.slug.toLowerCase().indexOf(q) >= 0 || r.name.toLowerCase().indexOf(q) >= 0;
      });
    }
    if (state.category !== 'all') {
      rows = rows.filter(function (r) { return r.category === state.category; });
    }
    var key = state.sort === 'momentum' ? 'momentum' : 'implied_value_usd';
    rows.sort(function (a, b) {
      var d = a[key] - b[key];
      if (d === 0) d = a.slug < b.slug ? -1 : 1;
      return d * state.dir;
    });
    return rows;
  }

  function categories() {
    var seen = {};
    DATA.rows.forEach(function (r) { seen[r.category] = true; });
    return Object.keys(seen).sort();
  }

  function render() {
    var rows = visible();
    if (!rows.length) {
      app.innerHTML = '<p class="empty">No protocol matches this filter.</p>';
      return;
    }
    var html = '<h1>Token Radar</h1>';
    html += '<p class="model">Model: ' + esc(DATA.model) + ' &middot; floor ' + money(DATA.floor_usd) + '</p>';
    html += '<div class="controls">';
    html += '<input id="q" type="search" placeholder="Filter by slug or name" value="' + esc(state.q) + '">';
    html += '<select id="cat">';
    html += '<option value="all">All categories</option>';
    categories().forEach(function (c) {
      html += '<option value="' + esc(c) + '"' + (state.category === c ? ' selected' : '') + '>' + esc(c) + '</option>';
    });
    html += '</select>';
    html += '<select id="sort">';
    html += '<option value="score"' + (state.sort === 'score' ? ' selected' : '') + '>Implied value</option>';
    html += '<option value="momentum"' + (state.sort === 'momentum' ? ' selected' : '') + '>Momentum</option>';
    html += '</select>';
    html += '</div>';
    html += '<table><thead><tr><th>Protocol</th><th class="num">Implied value</th><th class="num">Momentum</th><th>Farm plan</th></tr></thead><tbody>';
    rows.forEach(function (r) {
      var cls = r.momentum >= 0 ? 'pos' : 'neg';
      html += '<tr><td><strong>' + esc(r.name) + '</strong><br><small>' + esc(r.slug) + '</small></td>';
      html += '<td class="num">' + money(r.implied_value_usd) + '</td>';
      html += '<td class="num ' + cls + '">' + (r.momentum >= 0 ? '+' : '') + r.momentum.toFixed(2) + '%</td>';
      html += '<td class="plan">' + esc(r.farm_plan) + '</td></tr>';
    });
    html += '</tbody></table>';
    app.innerHTML = html;
    app.setAttribute('aria-busy', 'false');
    document.getElementById('q').addEventListener('input', function (e) {
      state.q = e.target.value; render();
    });
    document.getElementById('cat').addEventListener('change', function (e) {
      state.category = e.target.value; render();
    });
    document.getElementById('sort').addEventListener('change', function (e) {
      state.sort = e.target.value; render();
    });
  }

  render();
})();
