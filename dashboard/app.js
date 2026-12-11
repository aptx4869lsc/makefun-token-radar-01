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
    return DATA.rows.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.q && (r.name + r.slug).toLowerCase().indexOf(state.q) < 0) return false;
      return true;
    }).sort(function (a, b) {
      var av = a[state.sort], bv = b[state.sort];
      if (typeof av === 'string') return state.dir * av.localeCompare(bv);
      return state.dir * (av - bv);
    });
  }

  function render() {
    var rows = visible();
    var html = '<h1>Token Radar</h1>';
    html += '<p class="sub">' + rows.length + ' pre-token protocols ranked by implied value. Click a row for the farm plan.</p>';
    html += '<div class="controls">';
    html += '<input id="q" type="search" placeholder="Search protocols…" value="' + esc(state.q) + '">';
    html += '<select id="cat"><option value="all">All categories</option>';
    DATA.categories.forEach(function (c) {
      html += '<option value="' + esc(c) + '"' + (state.category === c ? ' selected' : '') + '>' + esc(c) + '</option>';
    });
    html += '</select></div>';
    html += '<table><thead><tr>';
    [['name', 'Protocol'], ['category', 'Category'], ['tvl_usd', 'TVL'], ['implied_value_usd', 'Implied value'], ['score', 'Score']].forEach(function (col) {
      html += '<th data-sort="' + col[0] + '">' + col[1] + '</th>';
    });
    html += '</tr></thead><tbody>';
    rows.forEach(function (r) {
      html += '<tr class="row' + (state.selected === r.slug ? ' selected' : '') + '" data-slug="' + esc(r.slug) + '">';
      html += '<td><strong>' + esc(r.name) + '</strong><br><small>' + esc(r.slug) + '</small></td>';
      html += '<td>' + esc(r.category) + '</td>';
      html += '<td>' + usd.format(r.tvl_usd) + '</td>';
      html += '<td>' + usd.format(r.implied_value_usd) + '</td>';
      html += '<td>' + num.format(r.score) + '</td>';
      html += '</tr>';
    });
    html += '</tbody></table>';
    app.innerHTML = html;
    app.setAttribute('aria-busy', 'false');
    renderDrawer();
  }

  function renderDrawer() {
    var d = document.getElementById('drawer');
    if (!d) return;
    if (!state.selected) { d.className = 'drawer'; d.innerHTML = ''; return; }
    var r = DATA.rows.find(function (x) { return x.slug === state.selected; });
    if (!r) return;
    d.className = 'drawer open';
    d.innerHTML = '<h2>' + esc(r.name) + '</h2>';
    d.innerHTML += '<div class="kv"><span>Category</span><span>' + esc(r.category) + '</span></div>';
    d.innerHTML += '<div class="kv"><span>TVL</span><span>' + usd.format(r.tvl_usd) + '</span></div>';
    d.innerHTML += '<div class="kv"><span>24h volume</span><span>' + usd.format(r.volume_24h_usd) + '</span></div>';
    d.innerHTML += '<div class="kv"><span>Fee bps</span><span>' + num.format(r.fee_bps) + '</span></div>';
    d.innerHTML += '<div class="kv"><span>Implied value</span><span>' + usd.format(r.implied_value_usd) + '</span></div>';
    d.innerHTML += '<div class="kv"><span>Score</span><span>' + num.format(r.score) + '</span></div>';
    d.innerHTML += '<div class="plan"><strong>Farm plan:</strong> ' + esc(r.farm_plan) + '</div>';
  }

  app.addEventListener('click', function (e) {
    var th = e.target.closest('th');
    if (th) {
      var s = th.dataset.sort;
      if (state.sort === s) state.dir *= -1; else { state.sort = s; state.dir = -1; }
      render();
      return;
    }
    var tr = e.target.closest('tr.row');
    if (tr) { state.selected = tr.dataset.slug; render(); }
  });

  document.addEventListener('DOMContentLoaded', function () {
    var q = document.getElementById('q');
    var cat = document.getElementById('cat');
    if (q) q.addEventListener('input', function () { state.q = q.value; render(); });
    if (cat) cat.addEventListener('change', function () { state.category = cat.value; render(); });
    var d = document.createElement('aside');
    d.id = 'drawer';
    document.body.appendChild(d);
    render();
  });
})();
