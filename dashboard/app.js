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
    return '$' + Math.round(n).toLocaleString('en-US');
  };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function categories() {
    var seen = {};
    rows.forEach(function (r) { seen[r.category] = true; });
    return Object.keys(seen).sort();
  }

  function visible() {
    return rows.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.q) {
        var q = state.q.toLowerCase();
        if (r.name.toLowerCase().indexOf(q) < 0 && r.slug.toLowerCase().indexOf(q) < 0) return false;
      }
      return true;
    });
  }

  function render() {
    var cats = categories();
    var list = visible();
    var html = '';
    html += '<h1>Token Radar</h1>';
    html += '<p class="sub">Pre-token protocols ranked by implied value. ' + esc(DATA.model || '') + '</p>';
    html += '<div class="panel"><div class="filters">';
    html += '<input id="q" placeholder="Search name or slug" value="' + esc(state.q) + '">';
    html += '<select id="cat"><option value="all">All categories</option>';
    cats.forEach(function (c) { html += '<option value="' + esc(c) + '"' + (state.category === c ? ' selected' : '') + '>' + esc(c) + '</option>'; });
    html += '</select></div></div>';
    html += '<div class="panel"><table><thead><tr>' +
      '<th>Rank</th><th>Protocol</th><th>Category</th><th class="num">Implied value</th>' +
      '<th class="num">TVL</th><th class="num">Momentum</th><th>Farm plan</th></tr></thead><tbody>';
    list.forEach(function (r) {
      var mom = Number(r.momentum || 0);
      var plan = (r.farm_steps || r.farm || ['watch'])[0];
      html += '<tr class="row" data-slug="' + esc(r.slug || r.id) + '">' +
        '<td>' + r.rank + '</td>' +
        '<td><strong>' + esc(r.name) + '</strong><div class="model">' + esc(r.slug || r.id) + '</div></td>' +
        '<td><span class="tag">' + esc(r.category) + '</span></td>' +
        '<td class="num">' + usd(r.implied_value_usd) + '</td>' +
        '<td class="num">' + usd(r.tvl_usd) + '</td>' +
        '<td class="num ' + (mom >= 0 ? 'pos' : 'neg') + '">' + mom.toFixed(2) + '%</td>' +
        '<td>' + esc(plan) + '</td></tr>';
    });
    html += '</tbody></table></div>';
    if (state.selected) {
      var r = rows.filter(function (x) { return (x.slug || x.id) === state.selected; })[0];
      if (r) {
        html += '<div class="panel"><h2>' + esc(r.name) + '</h2>';
        html += '<dl>';
        html += '<dt>Implied value</dt><dd>' + usd(r.implied_value_usd) + '</dd>';
        html += '<dt>TVL</dt><dd>' + usd(r.tvl_usd) + '</dd>';
        html += '<dt>Momentum</dt><dd>' + Number(r.momentum || 0).toFixed(2) + '%</dd>';
        html += '<dt>Category</dt><dd>' + esc(r.category) + '</dd>';
        html += '</dl>';
        var steps = r.farm_steps || (r.farm ? [r.farm] : ['watch this one']);
        html += '<ol class="steps">';
        steps.forEach(function (s) { html += '<li>' + esc(s) + '</li>'; });
        html += '</ol></div>';
      }
    }
    app.innerHTML = html;
    app.setAttribute('aria-busy', 'false');
    var q = document.getElementById('q');
    if (q) q.addEventListener('input', function () { state.q = q.value; render(); });
    var cat = document.getElementById('cat');
    if (cat) cat.addEventListener('change', function () { state.category = cat.value; render(); });
    Array.prototype.forEach.call(document.querySelectorAll('.row'), function (el) {
      el.addEventListener('click', function () {
        state.selected = el.getAttribute('data-slug');
        render();
      });
    });
  }

  render();
})();
