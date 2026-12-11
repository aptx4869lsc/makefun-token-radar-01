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
    if (n === null || n === undefined) return '—';
    var neg = n < 0;
    var s = Math.abs(n).toLocaleString('en-US', { maximumFractionDigits: 0 });
    return (neg ? '-$' : '$') + s;
  }

  function cats() {
    var seen = {};
    DATA.rows.forEach(function (r) { seen[r.category] = 1; });
    return Object.keys(seen).sort();
  }

  function visible() {
    return DATA.rows.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.q) {
        var q = state.q.toLowerCase();
        if (r.slug.indexOf(q) < 0 && r.name.toLowerCase().indexOf(q) < 0) return false;
      }
      return true;
    }).sort(function (a, b) {
      var k = state.sort;
      var av = a[k], bv = b[k];
      if (typeof av === 'string') return state.dir * av.localeCompare(bv);
      return state.dir * (av - bv);
    });
  }

  function render() {
    var rows = visible();
    if (!rows.length) {
      app.innerHTML = '<p class="empty">No protocol matches that filter.</p>';
      return;
    }
    var head = '<header><div><h1>Token Radar</h1><p class="sub">Pre-token protocols ranked by implied value if the record stays as it is.</p></div>' +
      '<div class="controls">' +
      '<input id="q" type="search" placeholder="Search slug or name" value="' + esc(state.q) + '">' +
      '<select id="cat"><option value="all">All categories</option>' +
      cats().map(function (c) { return '<option value="' + esc(c) + '"' + (state.category === c ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') +
      '</select></div></header>';

    var stat = '<section class="stat">' +
      '<div><b>' + DATA.protocols + '</b><span>Protocols</span></div>' +
      '<div><b>' + money(DATA.total_implied_value_usd) + '</b><span>Implied value</span></div>' +
      '<div><b>' + money(DATA.floor_usd) + '</b><span>Floor</span></div>' +
      '</section>';

    var body = rows.map(function (r) {
      return '<tr>' +
        '<td class="num">' + r.rank + '</td>' +
        '<td><strong>' + esc(r.name) + '</strong><br><small>' + esc(r.slug) + '</small></td>' +
        '<td>' + esc(r.category) + '</td>' +
        '<td class="num">' + money(r.implied_value_usd) + '</td>' +
        '<td class="num">' + money(r.implied_value_per_token_usd) + '</td>' +
        '<td class="num">' + money(r.tvl_usd) + '</td>' +
        '<td class="num ' + (r.fdv_pct !== null && r.fdv_pct < 0 ? 'neg' : 'pos') + '">' +
          (r.fdv_pct === null ? '—' : r.fdv_pct.toFixed(1) + '%') + '</td>' +
        '<td class="plan">' + esc(r.farm_plan) + '</td>' +
        '</tr>';
    }).join('');

    app.innerHTML = head + stat +
      '<table><thead><tr>' +
      '<th class="num">Rank</th><th>Protocol</th><th>Category</th>' +
      '<th class="num" data-sort="implied_value_usd">Implied value</th>' +
      '<th class="num" data-sort="implied_value_per_token_usd">Per token</th>' +
      '<th class="num" data-sort="tvl_usd">TVL</th>' +
      '<th class="num" data-sort="fdv_pct">FDV %</th><th>Farm plan</th>' +
      '</tr></thead><tbody>' + body + '</tbody></table>';

    document.getElementById('q').addEventListener('input', function (e) {
      state.q = e.target.value; render();
    });
    document.getElementById('cat').addEventListener('change', function (e) {
      state.category = e.target.value; render();
    });
    Array.prototype.forEach.call(app.querySelectorAll('th[data-sort]'), function (th) {
      th.style.cursor = 'pointer';
      th.addEventListener('click', function () {
        var k = th.getAttribute('data-sort');
        if (state.sort === k) state.dir = -state.dir; else { state.sort = k; state.dir = -1; }
        render();
      });
    });
  }

  app.setAttribute('aria-busy', 'false');
  render();
})();
