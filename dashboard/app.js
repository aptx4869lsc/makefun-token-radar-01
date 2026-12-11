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
    if (!isFinite(n)) return '—';
    if (Math.abs(n) >= 1e9) return (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return (n / 1e6).toFixed(2) + 'M';
    if (Math.abs(n) >= 1e3) return (n / 1e3).toFixed(1) + 'K';
    return n.toFixed(0);
  }

  var rows = DATA.rows || [];

  function visible() {
    return rows.filter(function (r) {
      if (state.category !== 'all' && String(r.category) !== state.category) return false;
      if (!state.q) return true;
      var q = state.q.toLowerCase();
      return (r.name + ' ' + r.slug).toLowerCase().indexOf(q) >= 0;
    }).slice();
  }

  function render() {
    var list = visible();
    list.sort(function (a, b) {
      var av = a[state.sort], bv = b[state.sort];
      if (typeof av === 'string') return state.dir * av.localeCompare(bv);
      return state.dir * (av - bv);
    });
    var html = '<h1>Token Radar</h1>';
    html += '<p class="lede">Pre-token protocols ranked by implied value against a ' +
      money(DATA.floor) + ' USD floor. A board's claim, not make.fun's.</p>';
    html += '<div class="panel"><div class="controls">' +
      '<input id="q" placeholder="Search name or slug" value="' + esc(state.q) + '">' +
      '<select id="sort">' +
      ['score', 'tvl_usd', 'implied_value_usd', 'name'].map(function (k) {
        return '<option value="' + k + '"' + (state.sort === k ? ' selected' : '') + '>' + k + '</option>';
      }).join('') +
      '</select><button id="dir">direction</button>' +
      '</div></div>';
    if (!list.length) {
      html += '<p class="empty">No protocols match.</p>';
    } else {
      html += '<div class="panel"><table><thead><tr>' +
        '<th>#</th><th>Protocol</th><th class="num">TVL</th>' +
        '<th class="num">Implied value</th><th class="num">Score</th>' +
        '<th>Farm plan</th></tr></thead><tbody>';
      list.forEach(function (r, i) {
        html += '<tr><td class="num">' + (i + 1) + '</td>' +
          '<td><strong>' + esc(r.name) + '</strong><br><small>' + esc(r.slug) + '</small></td>' +
          '<td class="num">' + money(r.tvl_usd) + '</td>' +
          '<td class="num">' + money(r.implied_value_usd) + '</td>' +
          '<td class="num">' + (r.score || 0).toFixed(3) + '</td>' +
          '<td>' + esc(r.farm_plan) + '</td></tr>';
      });
      html += '</tbody></table></div>';
    }
    app.innerHTML = html;
    app.removeAttribute('aria-busy');
    var q = document.getElementById('q');
    if (q) q.addEventListener('input', function () { state.q = q.value; render(); });
    var s = document.getElementById('sort');
    if (s) s.addEventListener('change', function () { state.sort = s.value; render(); });
    var d = document.getElementById('dir');
    if (d) d.addEventListener('click', function () { state.dir = -state.dir; render(); });
  }

  render();
})();
