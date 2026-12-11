(function () {
  'use strict';
  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var state = { q: '', category: 'all', sort: 'score', dir: -1 };

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function money(n) {
    if (!Number.isFinite(n)) return '—';
    if (Math.abs(n) >= 1e9) return (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return (n / 1e6).toFixed(2) + 'M';
    if (Math.abs(n) >= 1e3) return (n / 1e3).toFixed(1) + 'K';
    return String(Math.round(n));
  }

  function rows() {
    var all = (DATA.rows || []);
    var q = state.q.toLowerCase();
    var out = all.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (!q) return true;
      return (r.name + ' ' + r.id).toLowerCase().indexOf(q) >= 0;
    });
    out.sort(function (a, b) {
      var d = a[state.sort] - b[state.sort];
      if (d === 0) d = a.id < b.id ? -1 : 1;
      return d * state.dir;
    });
    return out;
  }

  function catOptions() {
    var cats = DATA.categories || [];
    return ['all'].concat(cats).map(function (c) {
      return '<option value="' + esc(c) + '">' + esc(c) + '</option>';
    }).join('');
  }

  function render() {
    var list = rows();
    var head = '<h1>Token Radar</h1>' +
      '<p class="sub">Pre-token protocols ranked by implied value. Floor: $' + money(DATA.floor_usd) + '.</p>' +
      '<div class="panel controls">' +
      '<input id="q" type="search" placeholder="Filter by name or id" value="' + esc(state.q) + '">' +
      '<select id="cat">' + catOptions() + '</select>' +
      '<select id="sort">' +
      '<option value="score">Sort: score</option>' +
      '<option value="implied_value_usd">Sort: implied value</option>' +
      '<option value="tvl_usd">Sort: TVL</option>' +
      '</select>' +
      '<button id="flip">Flip order</button>' +
      '</div>';
    if (!list.length) {
      app.innerHTML = head + '<p class="empty">No protocols match.</p>';
      bind();
      return;
    }
    var body = list.map(function (r) {
      return '<tr>' +
        '<td><strong>' + esc(r.name) + '</strong><br><span class="plan">' + esc(r.id) + '</span></td>' +
        '<td><span class="tag">' + esc(r.category) + '</span></td>' +
        '<td class="num">' + money(r.tvl_usd) + '</td>' +
        '<td class="num">' + money(r.implied_value_usd) + '</td>' +
        '<td class="num">' + r.score.toFixed(2) + '</td>' +
        '<td class="plan">' + esc(r.farm_plan) + '</td>' +
        '</tr>';
    }).join('');
    app.innerHTML = head +
      '<div class="panel"><table><thead><tr>' +
      '<th>Protocol</th><th>Category</th><th class="num">TVL</th>' +
      '<th class="num">Implied value</th><th class="num">Score</th><th>Farm plan</th>' +
      '</tr></thead><tbody>' + body + '</tbody></table></div>';
    bind();
  }

  function bind() {
    var q = document.getElementById('q');
    var cat = document.getElementById('cat');
    var sort = document.getElementById('sort');
    var flip = document.getElementById('flip');
    if (q) q.addEventListener('input', function () { state.q = q.value; render(); });
    if (cat) cat.addEventListener('change', function () { state.category = cat.value; render(); });
    if (sort) sort.addEventListener('change', function () { state.sort = sort.value; render(); });
    if (flip) flip.addEventListener('click', function () { state.dir = -state.dir; render(); });
  }

  render();
})();
