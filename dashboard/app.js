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
    return '$' + n.toFixed(0);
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

  function filtered() {
    return rows.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.q && (r.name + ' ' + r.slug).toLowerCase().indexOf(state.q) < 0) return false;
      return true;
    });
  }

  function render() {
    var out = [];
    out.push('<header><h1>Token Radar</h1><p class="sub">Pre-token protocols ranked by implied value. ' + esc(DATA.model || '') + '</p></header>');
    out.push('<div class="controls"><input id="q" placeholder="Search name or slug" value="' + esc(state.q) + '"><select id="cat"><option value="all">All categories</option>' +
      categories().map(function (c) { return '<option' + (state.category === c ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') +
      '</select></div>');
    var f = filtered();
    out.push('<table><thead><tr><th>#</th><th>Protocol</th><th>Category</th><th class="num">TVL</th><th class="num">Implied value</th><th class="num">7d</th><th>Plan</th></tr></thead><tbody>');
    f.forEach(function (r) {
      var cls = r.momentum >= 0 ? 'pos' : 'neg';
      out.push('<tr data-slug="' + esc(r.slug) + '"><td>' + r.rank + '</td><td><strong>' + esc(r.name) + '</strong><br><small>' + esc(r.slug) + '</small></td><td>' + esc(r.category) + '</td><td class="num">' + usd(r.tvl_usd) + '</td><td class="num">' + usd(r.implied_value_usd) + '</td><td class="num ' + cls + '">' + (r.momentum >= 0 ? '+' : '') + r.momentum.toFixed(2) + '%</td><td>' + (r.farm_steps && r.farm_steps[0] ? esc(r.farm_steps[0]) : '') + '</td></tr>');
    });
    out.push('</tbody></table>');
    if (state.selected) {
      var r = rows.filter(function (x) { return x.slug === state.selected; })[0];
      if (r) {
        out.push('<section class="panel"><h2>' + esc(r.name) + ' — farm plan</h2><ol class="farm">' +
          (r.farm_steps || []).map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol></section>');
      }
    }
    out.push('<footer>Implied value is the entry\'s own claim, not make.fun\'s. No token launch is predicted here.</footer>');
    app.innerHTML = out.join('');
    app.setAttribute('aria-busy', 'false');
    document.getElementById('q').addEventListener('input', function (e) { state.q = e.target.value; render(); });
    document.getElementById('cat').addEventListener('change', function (e) { state.category = e.target.value; render(); });
    Array.prototype.forEach.call(app.querySelectorAll('tbody tr'), function (tr) {
      tr.addEventListener('click', function () { state.selected = tr.getAttribute('data-slug'); render(); });
    });
  }

  render();
})();
