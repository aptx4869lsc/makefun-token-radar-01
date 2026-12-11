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
  var num = new Intl.NumberFormat('en-US');

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function categories() {
    var seen = {};
    DATA.board.forEach(function (r) { seen[r.category] = true; });
    return Object.keys(seen).sort();
  }

  function visible() {
    return DATA.board.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.q && r.name.toLowerCase().indexOf(state.q) < 0 && r.slug.toLowerCase().indexOf(state.q) < 0) return false;
      return true;
    });
  }

  function render() {
    var rows = visible();
    var html = '<h1>Token Radar</h1>';
    html += '<p class="model">' + esc(DATA.model) + '</p>';
    html += '<div class="filters">';
    html += '<input id="q" type="search" placeholder="Search protocol" value="' + esc(state.q) + '">';
    html += '<select id="cat">';
    html += '<option value="all">All categories</option>';
    categories().forEach(function (c) {
      html += '<option value="' + esc(c) + '"' + (state.category === c ? ' selected' : '') + '>' + esc(c) + '</option>';
    });
    html += '</select></div>';
    html += '<table><thead><tr><th>Protocol</th><th>Category</th><th class="num">Implied value</th><th class="num">TVL</th><th class="num">7d</th><th>Plan</th></tr></thead><tbody>';
    rows.forEach(function (r) {
      html += '<tr class="row" data-slug="' + esc(r.slug) + '">';
      html += '<td><strong>' + esc(r.name) + '</strong><br><span class="badge">' + esc(r.slug) + '</span></td>';
      html += '<td>' + esc(r.category) + '</td>';
      html += '<td class="num">' + usd.format(r.implied_value_usd) + '</td>';
      html += '<td class="num">' + usd.format(r.tvl_usd) + '</td>';
      html += '<td class="num">' + (r.change_7d >= 0 ? '+' : '') + r.change_7d + '%</td>';
      html += '<td>' + esc(r.farm_plan) + '</td>';
      html += '</tr>';
    });
    html += '</tbody></table>';
    if (rows.length === 0) html += '<p>No protocols match.</p>';
    app.innerHTML = html;
    app.setAttribute('aria-busy', 'false');
    bind();
  }

  function bind() {
    var q = document.getElementById('q');
    var cat = document.getElementById('cat');
    if (q) q.addEventListener('input', function () { state.q = q.value; render(); });
    if (cat) cat.addEventListener('change', function () { state.category = cat.value; render(); });
    Array.prototype.forEach.call(document.querySelectorAll('tr.row'), function (tr) {
      tr.addEventListener('click', function () { open(tr.getAttribute('data-slug')); });
    });
  }

  function open(slug) {
    var r = DATA.board.filter(function (x) { return x.slug === slug; })[0];
    if (!r) return;
    state.selected = slug;
    detail.innerHTML = '<div class="card">' +
      '<button class="close" aria-label="Close">&times;</button>' +
      '<h2>' + esc(r.name) + '</h2>' +
      '<dl>' +
      '<dt>Slug</dt><dd>' + esc(r.slug) + '</dd>' +
      '<dt>Category</dt><dd>' + esc(r.category) + '</dd>' +
      '<dt>Implied value</dt><dd>' + usd.format(r.implied_value_usd) + '</dd>' +
      '<dt>TVL</dt><dd>' + usd.format(r.tvl_usd) + '</dd>' +
      '<dt>7d change</dt><dd>' + (r.change_7d >= 0 ? '+' : '') + r.change_7d + '%</dd>' +
      '<dt>Activity</dt><dd>' + num.format(r.activity) + '</dd>' +
      '</dl>' +
      '<div class="plan"><strong>Farm plan:</strong> ' + esc(r.farm_plan) + '</div>' +
      '</div>';
    detail.classList.add('open');
    Array.prototype.forEach.call(detail.querySelectorAll('.close'), function (b) {
      b.addEventListener('click', close);
    });
  }

  function close() {
    detail.classList.remove('open');
    state.selected = null;
  }

  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') close(); });
  render();
})();
