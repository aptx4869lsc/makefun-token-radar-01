// Token Radar dashboard. Reads window.RADAR from data.js, renders board + drawer. No network.
(function () {
  'use strict';
  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var drawer = document.getElementById('drawer');
  var state = { q: '', category: 'all', sort: 'implied', dir: -1, selected: null };

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  var num = new Intl.NumberFormat('en-US');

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

  function visible() {
    var rows = DATA.rows.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.q && r.name.toLowerCase().indexOf(state.q) < 0 && r.slug.toLowerCase().indexOf(state.q) < 0) return false;
      return true;
    });
    var key = state.sort === 'tvl' ? 'tvl_usd' : 'implied_value_usd';
    rows.sort(function (a, b) { return (a[key] - b[key]) * state.dir; });
    return rows;
  }

  function render() {
    var rows = visible();
    var html = '<p class="filter"><input id="q" type="search" placeholder="Search protocols" value="' + esc(state.q) + '">' +
      '<select id="cat">' +
      '<option value="all"' + (state.category === 'all' ? ' selected' : '') + '>All categories</option>' +
      categories().map(function (c) {
        return '<option value="' + esc(c) + '"' + (state.category === c ? ' selected' : '') + '>' + esc(c) + '</option>';
      }).join('') +
      '</select>' +
      '<select id="sort">' +
      '<option value="implied"' + (state.sort === 'implied' ? ' selected' : '') + '>Implied value</option>' +
      '<option value="tvl"' + (state.sort === 'tvl' ? ' selected' : '') + '>TVL</option>' +
      '</select></p>';
    html += '<table><thead><tr><th>Protocol</th><th>Category</th><th class="num">TVL</th><th class="num">Implied value</th><th class="num">Score</th></tr></thead><tbody>';
    rows.forEach(function (r) {
      var cls = r.watched ? ' class="watched"' : '';
      html += '<tr data-slug="' + esc(r.slug) + '"' + cls + '><td><strong>' + esc(r.name) + '</strong></td>' +
        '<td>' + esc(r.category) + '</td>' +
        '<td class="num">' + usd.format(r.tvl_usd) + '</td>' +
        '<td class="num">' + usd.format(r.implied_value_usd) + '</td>' +
        '<td class="num">' + num.format(r.score) + '</td></tr>';
    });
    if (!rows.length) html += '<tr><td colspan="5">No protocols match this view.</td></tr>';
    html += '</tbody></table>';
    app.innerHTML = html;
    app.setAttribute('aria-busy', 'false');
    document.getElementById('q').addEventListener('input', function (e) { state.q = e.target.value; render(); });
    document.getElementById('cat').addEventListener('change', function (e) { state.category = e.target.value; render(); });
    document.getElementById('sort').addEventListener('change', function (e) { state.sort = e.target.value; render(); });
    Array.prototype.forEach.call(app.querySelectorAll('tbody tr[data-slug]'), function (tr) {
      tr.addEventListener('click', function () { select(tr.getAttribute('data-slug')); });
    });
  }

  function select(slug) {
    state.selected = slug;
    var r = DATA.rows.filter(function (x) { return x.slug === slug; })[0];
    if (!r) return;
    drawer.innerHTML = '<h2>' + esc(r.name) + '</h2><dl>' +
      '<dt>Slug</dt><dd>' + esc(r.slug) + '</dd>' +
      '<dt>Category</dt><dd>' + esc(r.category) + '</dd>' +
      '<dt>TVL</dt><dd>' + usd.format(r.tvl_usd) + '</dd>' +
      '<dt>Implied value</dt><dd>' + usd.format(r.implied_value_usd) + '</dd>' +
      '<dt>Watched</dt><dd>' + (r.watched ? 'yes' : 'no') + '</dd>' +
      '</dl><p class="plan"><strong>Farm plan:</strong> ' + esc(r.farm_plan) + '</p>';
    drawer.hidden = false;
  }

  render();
})();
