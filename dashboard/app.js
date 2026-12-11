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
  var pct = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 0 });

  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  function render() {
    var rows = DATA.board.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.q && r.protocol.toLowerCase().indexOf(state.q) === -1) return false;
      return true;
    });
    var cats = ['all'].concat(Array.from(new Set(DATA.board.map(function (r) { return r.category; }))));
    var html = '<h1>Token Radar</h1>';
    html += '<p class="sub">Pre-token protocols ranked by implied value. Model: ' + esc(DATA.model) + '.</p>';
    html += '<div class="controls"><input id="q" placeholder="Filter by protocol" value="' + esc(state.q) + '">';
    html += '<select id="cat">' + cats.map(function (c) { return '<option value="' + esc(c) + '"' + (c === state.category ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select></div>';
    html += '<table><thead><tr><th>#</th><th>Protocol</th><th>Category</th><th>Implied value</th><th>7d</th><th>Activity</th></tr></thead><tbody>';
    rows.forEach(function (r, i) {
      var cls = r.growth_pct >= 0 ? 'pos' : 'neg';
      html += '<tr class="row' + (state.selected === r.protocol ? ' selected' : '') + '" data-protocol="' + esc(r.protocol) + '"><td>' + (i + 1) + '</td><td><b>' + esc(r.protocol) + '</b></td><td><span class="badge">' + esc(r.category) + '</span></td><td>' + usd.format(r.implied_value_usd) + '</td><td class="' + cls + '">' + pct.format(r.growth_pct / 100) + '</td><td>' + r.activity.toFixed(2) + '</td></tr>';
    });
    if (!rows.length) html += '<tr><td colspan="6">No protocol matches this filter.</td></tr>';
    html += '</tbody></table>';
    app.innerHTML = html;
    app.querySelectorAll('tr.row').forEach(function (tr) {
      tr.addEventListener('click', function () { state.selected = tr.dataset.protocol; render(); renderDetail(); });
    });
    var q = document.getElementById('q');
    if (q) q.addEventListener('input', function () { state.q = q.value; render(); });
    var cat = document.getElementById('cat');
    if (cat) cat.addEventListener('change', function () { state.category = cat.value; render(); });
  }

  function renderDetail() {
    if (!state.selected) { detail.innerHTML = ''; return; }
    var r = DATA.board.find(function (x) { return x.protocol === state.selected; });
    if (!r) { detail.innerHTML = ''; return; }
    detail.innerHTML = '<div class="card"><h2>' + esc(r.protocol) + '</h2>' +
      '<div class="stat"><div><span>Implied value</span><b>' + usd.format(r.implied_value_usd) + '</b></div>' +
      '<div><span>TVL</span><b>' + usd.format(r.tvl_usd) + '</b></div>' +
      '<div><span>7d change</span><b>' + pct.format(r.growth_pct / 100) + '</b></div>' +
      '<div><span>Activity</span><b>' + r.activity.toFixed(2) + '</b></div></div>' +
      '<p class="plan">Farm plan: ' + esc(r.farm_plan) + '</p></div>';
  }

  render();
})();
