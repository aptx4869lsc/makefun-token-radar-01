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
    return '$' + Number(n).toLocaleString('en-US');
  }

  function rows() {
    var out = DATA.rows.slice();
    if (state.category !== 'all') out = out.filter(function (r) { return r.category === state.category; });
    if (state.q) {
      var q = state.q.toLowerCase();
      out = out.filter(function (r) { return (r.name + ' ' + r.id + ' ' + r.farm_plan).toLowerCase().indexOf(q) >= 0; });
    }
    var key = state.sort === 'score' ? 'implied_value_usd' : state.sort === 'tvl' ? 'tvl' : 'risk_score';
    out.sort(function (a, b) {
      var d = (a[key] - b[key]) * state.dir;
      if (d !== 0) return d;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
    return out;
  }

  function render() {
    var list = rows();
    if (!list.length) {
      app.innerHTML = '<p class="empty">No protocol matches this filter.</p>';
      return;
    }
    var html = '<header><h1>Token Radar</h1><p class="sub">Pre-token protocols ranked by implied value. ' + DATA.count + ' protocols, ' + money(DATA.total_implied_usd) + ' total.</p></header>';
    html += '<div class="controls">';
    html += '<input id="q" type="search" placeholder="Search name or id" value="' + esc(state.q) + '">';
    html += '<select id="cat">';
    html += '<option value="all">All categories</option>';
    DATA.categories.forEach(function (c) {
      html += '<option value="' + esc(c) + '"' + (c === state.category ? ' selected' : '') + '>' + esc(c) + '</option>';
    });
    html += '</select>';
    html += '<select id="sort">';
    [['score', 'Implied value'], ['tvl', 'TVL'], ['risk', 'Risk']].forEach(function (pair) {
      html += '<option value="' + pair[0] + '"' + (pair[0] === state.sort ? ' selected' : '') + '>' + pair[1] + '</option>';
    });
    html += '</select>';
    html += '<button id="dir">Sort ' + (state.dir < 0 ? 'desc' : 'asc') + '</button>';
    html += '</div>';
    html += '<table><thead><tr><th>Protocol</th><th class="num">Implied value</th><th class="num">TVL</th><th class="num">Risk</th><th>Farm plan</th></tr></thead><tbody>';
    list.forEach(function (r) {
      html += '<tr><td><strong>' + esc(r.name) + '</strong><br><small>' + esc(r.id) + '</small></td>';
      html += '<td class="num">' + esc(r.implied_value_text) + '</td>';
      html += '<td class="num">' + money(r.tvl) + '</td>';
      html += '<td class="num' + (r.risk_score > 70 ? ' negative' : '') + '">' + r.risk_score + '</td>';
      html += '<td><span class="plan">' + esc(r.farm_plan) + '</span></td></tr>';
    });
    html += '</tbody></table>';
    app.innerHTML = html;
    app.setAttribute('aria-busy', 'false');
    document.getElementById('q').addEventListener('input', function (e) { state.q = e.target.value; render(); });
    document.getElementById('cat').addEventListener('change', function (e) { state.category = e.target.value; render(); });
    document.getElementById('sort').addEventListener('change', function (e) { state.sort = e.target.value; render(); });
    document.getElementById('dir').addEventListener('click', function () { state.dir = -state.dir; render(); });
  }

  render();
})();
