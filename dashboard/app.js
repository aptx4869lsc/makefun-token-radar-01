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

  function fmt(n) {
    if (n >= 1e9) return (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K';
    return String(n);
  }

  function rows() {
    var out = DATA.board.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.q) {
        var q = state.q.toLowerCase();
        if (r.slug.toLowerCase().indexOf(q) < 0 && r.name.toLowerCase().indexOf(q) < 0) return false;
      }
      return true;
    });
    out.sort(function (a, b) {
      var av = a[state.sort], bv = b[state.sort];
      if (typeof av === 'string') return state.dir * av.localeCompare(bv);
      return state.dir * (av - bv);
    });
    return out;
  }

  function render() {
    var rs = rows();
    if (!rs.length) {
      app.innerHTML = '<p class="empty">No protocols match.</p>';
      return;
    }
    var cats = ['all'].concat(Array.from(new Set(DATA.board.map(function (r) { return r.category; }))));
    var html = '<header><h1>Token Launch Radar</h1><p>Pre-token protocols ranked by implied value.</p></header>';
    html += '<div class="filters">';
    html += '<input type="search" placeholder="Filter&hellip;" value="' + esc(state.q) + '">';
    html += '<select data-filter="category">';
    cats.forEach(function (c) {
      html += '<option value="' + esc(c) + '"' + (state.category === c ? ' selected' : '') + '>' + esc(c) + '</option>';
    });
    html += '</select>';
    html += '<select data-filter="sort">';
    [['score', 'Implied value'], ['momentum', 'Momentum'], ['slug', 'Slug']].forEach(function (pair) {
      html += '<option value="' + pair[0] + '"' + (state.sort === pair[0] ? ' selected' : '') + '>' + pair[1] + '</option>';
    });
    html += '</select>';
    html += '</div>';
    html += '<table><thead><tr><th>#</th><th>Protocol</th><th>Category</th><th class="num">Implied</th><th class="num">Momentum</th><th>Farm plan</th></tr></thead><tbody>';
    rs.forEach(function (r, i) {
      html += '<tr><td class="num">' + (i + 1) + '</td>';
      html += '<td><strong>' + esc(r.name) + '</strong><br><small>' + esc(r.slug) + '</small></td>';
      html += '<td><span class="tag">' + esc(r.category) + '</span></td>';
      html += '<td class="num">$' + fmt(r.implied_value_usd) + '</td>';
      html += '<td class="num">' + r.momentum + '</td>';
      html += '<td class="plan">' + esc(r.farm_plan) + '</td>';
      html += '</tr>';
    });
    html += '</tbody></table>';
    app.innerHTML = html;
    app.removeAttribute('aria-busy');
    app.querySelectorAll('[data-filter]').forEach(function (el) {
      el.addEventListener(el.dataset.filter === 'category' ? 'change' : 'change', function () {
        state[el.dataset.filter] = el.value;
        render();
      });
    });
    app.querySelector('input[type=search]').addEventListener('input', function (e) {
      state.q = e.target.value;
      render();
    });
  }

  render();
})();
