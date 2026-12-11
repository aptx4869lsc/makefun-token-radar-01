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

  function fmt(n) {
    if (n >= 1e9) return (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K';
    return String(Math.round(n * 100) / 100);
  }

  function filtered() {
    var rows = DATA.board || [];
    return rows.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.q && (r.name + r.slug).toLowerCase().indexOf(state.q) < 0) return false;
      return true;
    }).sort(function (a, b) {
      var av = a[state.sort], bv = b[state.sort];
      if (typeof av === 'string') return av < bv ? -state.dir : av > bv ? state.dir : 0;
      return (av - bv) * state.dir;
    });
  }

  function render() {
    var rows = filtered();
    var cats = {};
    DATA.board.forEach(function (r) { cats[r.category] = 1; });
    var catOpts = Object.keys(cats).sort().map(function (c) {
      return '<option value="' + esc(c) + '"' + (c === state.category ? ' selected' : '') + '>' + esc(c) + '</option>';
    }).join('');
    var sortOpts = ['score', 'tvl', 'growth_30d', 'activity_score', 'implied_value_usd'].map(function (k) {
      return '<option value="' + k + '"' + (k === state.sort ? ' selected' : '') + '>' + k + '</option>';
    }).join('');
    var body = rows.map(function (r) {
      return '<tr>' +
        '<td class="rank">' + r.rank + '</td>' +
        '<td><strong>' + esc(r.name) + '</strong><div class="plan">' + esc(r.slug) + '</div></td>' +
        '<td class="num">' + fmt(r.tvl) + '</td>' +
        '<td class="num' + (r.growth_30d < 0 ? ' negative' : '') + '">' + r.growth_30d.toFixed(1) + '%</td>' +
        '<td class="num">' + r.activity_score.toFixed(0) + '</td>' +
        '<td class="num">' + r.score.toFixed(1) + '</td>' +
        '<td class="num">' + fmt(r.implied_value_usd) + '</td>' +
        '<td class="plan">' + esc(r.farm_plan) + '</td>' +
      '</tr>';
    }).join('');
    app.innerHTML = '<h1>Token Radar</h1>' +
      '<p class="sub">' + (DATA.radar ? DATA.radar.count : 0) + ' protocols &middot; total TVL ' + fmt(DATA.radar ? DATA.radar.total_tvl : 0) + '</p>' +
      '<div class="controls">' +
        '<input type="search" placeholder="Search&hellip;" value="' + esc(state.q) + '" aria-label="Search">' +
        '<select aria-label="Category">' +
          '<option value="all"' + (state.category === 'all' ? ' selected' : '') + '>All categories</option>' +
          catOpts +
        '</select>' +
        '<select aria-label="Sort by">' + sortOpts + '</select>' +
      '</div>' +
      '<table><thead><tr>' +
        '<th>#</th><th>Protocol</th><th class="num">TVL</th><th class="num">30d growth</th>' +
        '<th class="num">Activity</th><th class="num">Score</th><th class="num">Implied</th><th>Farm plan</th>' +
      '</tr></thead><tbody>' + body + '</tbody></table>';
    app.setAttribute('aria-busy', 'false');
  }

  app.addEventListener('click', function (e) {
    var t = e.target;
    if (t.tagName === 'SELECT' || t.tagName === 'INPUT') {
      if (t.getAttribute('aria-label') === 'Category') state.category = t.value;
      if (t.getAttribute('aria-label') === 'Sort by') state.sort = t.value;
      if (t.type === 'search') state.q = t.value;
      render();
    }
  });
  app.addEventListener('input', function (e) {
    if (e.target.type === 'search') { state.q = e.target.value; render(); }
  });

  render();
})();
