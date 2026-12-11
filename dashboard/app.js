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

  function rows() {
    var out = DATA.rows.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.q && r.name.toLowerCase().indexOf(state.q) < 0) return false;
      return true;
    });
    var key = state.sort === 'score' ? 'impliedValue' : state.sort === 'risk' ? 'risk' : 'momentum';
    out.sort(function (a, b) {
      var d = (a[key] - b[key]) * state.dir;
      if (d !== 0) return d;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
    return out;
  }

  function render() {
    var list = rows();
    var cats = ['all'].concat(DATA.rows.map(function (r) { return r.category; }).filter(function (v, i, a) { return a.indexOf(v) === i; }));
    var html = '<h1>Token Radar</h1>';
    html += '<p class="sub">Pre-token protocols ranked by implied value. ' + esc(DATA.model) + '.</p>';
    html += '<div class="controls">';
    html += '<input id="q" type="search" placeholder="Filter by name" value="' + esc(state.q) + '">';
    html += '<select id="cat">';
    cats.forEach(function (c) {
      html += '<option value="' + esc(c) + '"' + (state.category === c ? ' selected' : '') + '>' + esc(c) + '</option>';
    });
    html += '</select>';
    html += '<select id="sort">';
    [['score', 'Implied value'], ['momentum', 'Momentum'], ['risk', 'Risk']].forEach(function (s) {
      html += '<option value="' + s[0] + '"' + (state.sort === s[0] ? ' selected' : '') + '>' + s[1] + '</option>';
    });
    html += '</select>';
    html += '</div>';
    html += '<table><thead><tr>';
    ['#', 'Protocol', 'Category', 'Implied', 'Momentum', 'Risk', 'Farm plan'].forEach(function (h) {
      html += '<th>' + h + '</th>';
    });
    html += '</tr></thead><tbody>';
    if (!list.length) {
      html += '<tr><td colspan="7" class="plan">No protocols match.</td></tr>';
    }
    list.forEach(function (r, i) {
      html += '<tr><td>' + (i + 1) + '</td><td>' + esc(r.name) + '</td><td>' + esc(r.category) + '</td>';
      html += '<td>' + r.impliedValue.toFixed(2) + '</td>';
      html += '<td class="' + (r.momentum >= 0 ? 'pos' : 'neg') + '">' + r.momentum.toFixed(1) + '</td>';
      html += '<td class="' + (r.risk > 40 ? 'neg' : '') + '">' + r.risk.toFixed(1) + '</td>';
      html += '<td class="plan">' + esc(r.farmPlan) + '</td></tr>';
    });
    html += '</tbody></table>';
    html += '<div class="model">Model: ' + esc(DATA.model) + '. Implied value is this board\'s own claim, not make.fun\'s.</div>';
    app.setAttribute('aria-busy', 'false');
    app.innerHTML = html;
    document.getElementById('q').addEventListener('input', function (e) { state.q = e.target.value; render(); });
    document.getElementById('cat').addEventListener('change', function (e) { state.category = e.target.value; render(); });
    document.getElementById('sort').addEventListener('change', function (e) { state.sort = e.target.value; render(); });
  }

  render();
})();
