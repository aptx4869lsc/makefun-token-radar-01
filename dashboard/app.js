(function () {
  'use strict';
  var DATA = window.RADAR;
  if (!DATA || !DATA.board) return;
  var app = document.getElementById('board');
  var rows = DATA.board.rows || [];
  var state = { q: '', category: 'all', selected: null };

  var usd = function (n) {
    n = Number(n) || 0;
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + (n / 1e3).toFixed(0) + 'K';
    return '$' + n.toFixed(0);
  };

  var categories = rows.map(function (r) { return r.category; }).filter(function (v, i, a) { return a.indexOf(v) === i; });

  function visible() {
    return rows.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.q && (r.name + ' ' + r.slug).toLowerCase().indexOf(state.q) < 0) return false;
      return true;
    });
  }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function render() {
    var out = '';
    out += '<h1>Token Radar</h1>';
    out += '<p class="model">' + esc(DATA.model || '') + '</p>';
    out += '<div class="panel">';
    out += '<h2>Filter the board</h2>';
    out += '<input id="q" placeholder="Search name or slug" value="' + esc(state.q) + '">';
    out += '<select id="cat">';
    out += '<option value="all">All categories</option>';
    categories.forEach(function (c) {
      out += '<option value="' + esc(c) + '"' + (state.category === c ? ' selected' : '') + '>' + esc(c) + '</option>';
    });
    out += '</select>';
    out += '</div>';

    var sel = visible().filter(function (r) { return state.selected === r.slug; })[0];
    if (sel) {
      out += '<div class="panel"><h2>Farm plan: ' + esc(sel.name) + '</h2>';
      out += '<ol class="steps">';
      (sel.farm_steps || []).forEach(function (s) { out += '<li>' + esc(s) + '</li>'; });
      out += '</ol></div>';
    }

    out += '<div class="panel"><table><thead><tr>';
    out += '<th>#</th><th>Protocol</th><th>Category</th><th>Implied value</th><th>TVL</th><th>7d</th>';
    out += '</tr></thead><tbody>';
    visible().forEach(function (r) {
      var cls = r.momentum >= 0 ? 'pos' : 'neg';
      out += '<tr data-slug="' + esc(r.slug) + '">';
      out += '<td>' + r.rank + '</td>';
      out += '<td><strong>' + esc(r.name) + '</strong></td>';
      out += '<td class="muted">' + esc(r.category) + '</td>';
      out += '<td>' + usd(r.implied_value_usd) + '</td>';
      out += '<td>' + usd(r.tvl_usd) + '</td>';
      out += '<td class="' + cls + '">' + (r.momentum >= 0 ? '+' : '') + r.momentum.toFixed(2) + '%</td>';
      out += '</tr>';
    });
    out += '</tbody></table></div>';

    app.innerHTML = out;
    app.setAttribute('aria-busy', 'false');
    document.getElementById('q').addEventListener('input', function (e) {
      state.q = e.target.value; render();
    });
    document.getElementById('cat').addEventListener('change', function (e) {
      state.category = e.target.value; render();
    });
    Array.prototype.forEach.call(app.querySelectorAll('tr[data-slug]'), function (tr) {
      tr.addEventListener('click', function () {
        state.selected = tr.getAttribute('data-slug');
        render();
      });
    });
  }

  render();
})();
