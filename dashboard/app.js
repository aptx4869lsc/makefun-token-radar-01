(function () {
  'use strict';
  var DATA = window.RADAR;
  var app = document.getElementById('board');
  if (!DATA || !app) return;

  var state = { q: '', category: 'all', sort: 'score', dir: -1 };
  var SORTS = {
    score: 'implied_value_usd',
    momentum: 'momentum',
    tvl: 'tvl_usd',
    fees: 'fee_30d_usd'
  };

  function fmt(n) {
    if (n >= 1e9) return (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K';
    return String(Math.round(n));
  }

  function filtered() {
    return DATA.rows.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.q) {
        var q = state.q.toLowerCase();
        if (r.name.toLowerCase().indexOf(q) < 0 && r.slug.toLowerCase().indexOf(q) < 0) return false;
      }
      return true;
    });
  }

  function sorted(rows) {
    var key = SORTS[state.sort] || SORTS.score;
    return rows.slice().sort(function (a, b) {
      var d = (a[key] - b[key]) * state.dir;
      if (d !== 0) return d;
      return a.slug < b.slug ? -1 : 1;
    });
  }

  function render() {
    var rows = sorted(filtered());
    var cats = ['all'].concat(DATA.rows.map(function (r) { return r.category; }).filter(function (v, i, a) { return a.indexOf(v) === i; }));
    var html = '';
    html += '<header><h1>Token Radar</h1><p class="meta">' + DATA.rows.length + ' pre-token protocols &middot; model: ' + DATA.model + '</p></header>';
    html += '<div class="controls">';
    html += '<input id="q" type="search" placeholder="Search protocols&hellip;" value="' + state.q + '">';
    html += '<select id="cat">';
    cats.forEach(function (c) {
      html += '<option value="' + c + '"' + (c === state.category ? ' selected' : '') + '>' + (c === 'all' ? 'All categories' : c) + '</option>';
    });
    html += '</select></div>';
    if (!rows.length) {
      html += '<p class="empty">No protocols match this view.</p>';
    } else {
      html += '<table><thead><tr>';
      html += '<th data-sort="score">Protocol</th>';
      html += '<th data-sort="tvl">TVL</th>';
      html += '<th data-sort="fees">Fees 30d</th>';
      html += '<th data-sort="momentum">Momentum</th>';
      html += '<th>Implied value</th>';
      html += '<th>Plan</th>';
      html += '</tr></thead><tbody>';
      rows.forEach(function (r) {
        html += '<tr>';
        html += '<td><strong>' + r.name + '</strong><br><span class="tag">' + r.category + '</span></td>';
        html += '<td class="num">' + fmt(r.tvl_usd) + '</td>';
        html += '<td class="num">' + fmt(r.fee_30d_usd) + '</td>';
        html += '<td class="num">' + r.momentum.toFixed(2) + '</td>';
        html += '<td class="num">$' + fmt(r.implied_value_usd) + '</td>';
        html += '<td class="plan">' + r.farm_plan + '</td>';
        html += '</tr>';
      });
      html += '</tbody></table>';
    }
    html += '<footer>Implied value is this entry\'s own model claim, not make.fun\'s. No token issuance is predicted.</footer>';
    app.innerHTML = html;
    app.setAttribute('aria-busy', 'false');
    document.getElementById('q').addEventListener('input', function (e) { state.q = e.target.value; render(); });
    document.getElementById('cat').addEventListener('change', function (e) { state.category = e.target.value; render(); });
    app.querySelectorAll('th[data-sort]').forEach(function (th) {
      th.addEventListener('click', function () {
        var s = th.getAttribute('data-sort');
        if (state.sort === s) state.dir = -state.dir;
        else { state.sort = s; state.dir = -1; }
        render();
      });
    });
  }

  render();
})();
