// Token Radar's plain dashboard. Reads window.RADAR (written beside dashboard/ by main.ts) and
// renders the ranked board, a filterable table, and a per-protocol detail drawer with the farm plan.
// No network: every byte it shows is in data.js.
(function () {
  'use strict';
  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var detail = document.getElementById('detail');
  var state = { q: '', category: 'all', selected: null };

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function categories() {
    var seen = {};
    DATA.rows.forEach(function (r) { seen[r.category] = true; });
    return Object.keys(seen).sort();
  }

  function filtered() {
    var q = state.q.toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (q && r.name.toLowerCase().indexOf(q) === -1) return false;
      return true;
    });
  }

  function render() {
    var rows = filtered();
    var html = '<h1>Token Radar</h1>';
    html += '<p class="sub">Pre-token protocols ranked by implied value from the snapshot. Live tokens are shown apart.</p>';
    html += '<div class="panel">';
    html += '<div class="filters">';
    html += '<input id="q" type="search" placeholder="Filter by name" value="' + esc(state.q) + '">';
    html += '<select id="cat">';
    html += '<option value="all">All categories</option>';
    categories().forEach(function (c) {
      html += '<option value="' + esc(c) + '"' + (state.category === c ? ' selected' : '') + '>' + esc(c) + '</option>';
    });
    html += '</select>';
    html += '</div>';
    if (DATA.live && DATA.live.length) {
      html += '<p class="meta">Live tokens: ' + DATA.live.map(function (l) { return esc(l.name) + ' (' + usd.format(l.market_cap_usd) + ')'; }).join(', ') + '</p>';
    }
    html += '<table><thead><tr><th>#</th><th>Protocol</th><th>Category</th><th>Implied value</th><th>7d</th></tr></thead><tbody>';
    rows.forEach(function (r, i) {
      var cls = r.growth_7d >= 0 ? 'pos' : 'neg';
      var sign = r.growth_7d >= 0 ? '+' : '';
      html += '<tr data-name="' + esc(r.name) + '"' + (state.selected === r.name ? ' aria-selected="true"' : '') + '>';
      html += '<td>' + (i + 1) + '</td>';
      html += '<td>' + esc(r.name) + '</td>';
      html += '<td>' + esc(r.category) + '</td>';
      html += '<td>' + usd.format(r.implied_value_usd) + '</td>';
      html += '<td class="' + cls + '">' + sign + r.growth_7d.toFixed(1) + '%</td>';
      html += '</tr>';
    });
    html += '</tbody></table>';
    html += '</div>';
    app.innerHTML = html;
    app.setAttribute('aria-busy', 'false');
    document.getElementById('q').addEventListener('input', function (e) {
      state.q = e.target.value; render();
    });
    document.getElementById('cat').addEventListener('change', function (e) {
      state.category = e.target.value; render();
    });
    Array.prototype.forEach.call(app.querySelectorAll('tbody tr'), function (tr) {
      tr.addEventListener('click', function () {
        state.selected = tr.getAttribute('data-name');
        renderDetail();
      });
    });
    renderDetail();
  }

  function renderDetail() {
    if (!state.selected) { detail.innerHTML = ''; return; }
    var r = DATA.rows.filter(function (x) { return x.name === state.selected; })[0];
    if (!r) { detail.innerHTML = ''; return; }
    var html = '<div class="panel">';
    html += '<h2>' + esc(r.name) + '</h2>';
    html += '<p class="meta">' + esc(r.category) + ' &middot; implied value ' + usd.format(r.implied_value_usd) + ' &middot; 7d ' + (r.growth_7d >= 0 ? '+' : '') + r.growth_7d.toFixed(1) + '%</p>';
    html += '<p class="plan"><strong>Farm plan:</strong> ' + esc(r.farm_plan) + '</p>';
    html += '</div>';
    detail.innerHTML = html;
  }

  render();
})();
