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
    if (Math.abs(n) >= 1e3) return '$' + (n / 1e3).toFixed(0) + 'K';
    return '$' + n.toFixed(0);
  };

  var esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };

  var categories = ['all'].concat(rows.map(function (r) { return r.category; }).filter(function (v, i, a) { return a.indexOf(v) === i; }));

  function visible() {
    return rows.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.q && (r.name + ' ' + r.slug).toLowerCase().indexOf(state.q) < 0) return false;
      return true;
    });
  }

  function render() {
    var out = [];
    out.push('<h1>Token Radar</h1>');
    out.push('<p class="model">' + esc(DATA.model || '') + '</p>');
    out.push('<div class="filters">');
    out.push('<input id="q" type="search" placeholder="Search protocol" value="' + esc(state.q) + '">');
    out.push('<select id="cat">');
    categories.forEach(function (c) {
      out.push('<option value="' + esc(c) + '"' + (state.category === c ? ' selected' : '') + '>' + esc(c) + '</option>');
    });
    out.push('</select></div>');
    out.push('<table><thead><tr><th>#</th><th>Protocol</th><th>Category</th><th>Chains</th><th class="num">Implied value</th><th class="num">TVL</th><th class="num">7d</th></tr></thead><tbody>');
    visible().forEach(function (r) {
      var cls = r.momentum >= 0 ? 'pos' : 'neg';
      out.push('<tr data-slug="' + esc(r.slug) + '"><td>' + r.rank + '</td><td><strong>' + esc(r.name) + '</strong></td><td>' + esc(r.category) + '</td><td>' + esc((r.chains || []).join(', ')) + '</td><td class="num">' + usd(r.implied_value_usd) + '</td><td class="num">' + usd(r.tvl_usd) + '</td><td class="num ' + cls + '">' + (r.momentum >= 0 ? '+' : '') + r.momentum.toFixed(2) + '%</td></tr>');
    });
    out.push('</tbody></table>');
    if (state.selected) {
      var r = rows.filter(function (x) { return x.slug === state.selected; })[0];
      if (r) {
        out.push('<section class="detail"><h2>' + esc(r.name) + '</h2>');
        out.push('<p>Implied value ' + usd(r.implied_value_usd) + ' &middot; TVL ' + usd(r.tvl_usd) + ' &middot; rank ' + r.rank + '.</p>');
        out.push('<ol>');
        (r.farm_steps || []).forEach(function (s) { out.push('<li>' + esc(s) + '</li>'); });
        out.push('</ol></section>');
      }
    }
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
