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

  var categories = ['all'];
  rows.forEach(function (r) {
    if (categories.indexOf(r.category) < 0) categories.push(r.category);
  });

  function visible() {
    return rows.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.q) {
        var q = state.q.toLowerCase();
        if (r.name.toLowerCase().indexOf(q) < 0 && r.slug.toLowerCase().indexOf(q) < 0) return false;
      }
      return true;
    });
  }

  function render() {
    var out = [];
    out.push('<h1>Token launch radar</h1>');
    out.push('<p class="sub">Pre-token protocols ranked by implied value. ' + rows.length + ' rows on the board.</p>');
    out.push('<div class="model">Model: ' + esc(DATA.model) + '</div>');
    out.push('<div class="controls">');
    out.push('<input id="q" type="search" placeholder="Filter by name or slug" value="' + esc(state.q) + '">');
    out.push('<select id="cat">' + categories.map(function (c) {
      return '<option value="' + esc(c) + '"' + (c === state.category ? ' selected' : '') + '>' + esc(c) + '</option>';
    }).join('') + '</select>');
    out.push('</div>');
    var v = visible();
    if (!v.length) {
      out.push('<div class="empty">No protocol matches this filter.</div>');
    } else {
      out.push('<table><thead><tr><th>#</th><th>Protocol</th><th>Category</th><th>Chains</th><th class="num">Implied value</th><th class="num">TVL</th><th class="num">7d</th><th class="num">Fees 30d</th></tr></thead><tbody>');
      v.forEach(function (r) {
        out.push('<tr class="row" data-slug="' + esc(r.slug) + '" aria-selected="false">' +
          '<td class="num">' + r.rank + '</td>' +
          '<td><strong>' + esc(r.name) + '</strong><br><small style="color:var(--muted)">' + esc(r.slug) + '</small></td>' +
          '<td>' + esc(r.category) + '</td>' +
          '<td>' + esc((r.chains || []).join(', ')) + '</td>' +
          '<td class="num">' + usd(r.implied_value_usd) + '</td>' +
          '<td class="num">' + usd(r.tvl_usd) + '</td>' +
          '<td class="num ' + (r.momentum >= 0 ? 'pos' : 'neg') + '">' + (r.momentum >= 0 ? '+' : '') + r.momentum.toFixed(2) + '%</td>' +
          '<td class="num">' + usd(r.fee_30d_usd) + '</td>' +
          '</tr>');
      });
      out.push('</tbody></table>');
      if (state.selected) {
        var r = rows.filter(function (x) { return x.slug === state.selected; })[0];
        if (r) {
          out.push('<div class="detail"><h2>' + esc(r.name) + ' — farm plan</h2>');
          out.push('<ol>' + (r.farm_steps || []).map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol>');
          out.push('</div>');
        }
      }
    }
    app.innerHTML = out.join('');
    app.setAttribute('aria-busy', 'false');
    var q = document.getElementById('q');
    if (q) q.addEventListener('input', function () { state.q = q.value; render(); });
    var cat = document.getElementById('cat');
    if (cat) cat.addEventListener('change', function () { state.category = cat.value; render(); });
    Array.prototype.forEach.call(document.querySelectorAll('tr.row'), function (tr) {
      tr.addEventListener('click', function () {
        state.selected = tr.getAttribute('data-slug');
        render();
      });
    });
  }

  render();
})();
