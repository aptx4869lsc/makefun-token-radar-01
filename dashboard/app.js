// Token Radar's plain dashboard. It reads window.RADAR (written beside dashboard/ by main.ts) and
// renders the ranked board, a filterable table, a per-protocol detail drawer with the model's own
// inputs and the protocol's farm plan. No network: every byte it shows is in data.js.
(function () {
  'use strict';

  var DATA = window.RADAR;
  var app = document.getElementById('board');
  if (!DATA || !app) return;

  var state = { q: '', category: 'all', selected: null };

  function usd(v) {
    if (v === null || v === undefined || !isFinite(v)) return '—';
    return '$' + Math.round(v).toLocaleString('en-US');
  }

  function pct(v) {
    if (v === null || v === undefined || !isFinite(v)) return '—';
    var s = (v * 100).toFixed(1) + '%';
    return v >= 0 ? s : '(' + s + ')';
  }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function categories() {
    var seen = {};
    DATA.rows.forEach(function (r) { seen[r.category] = 1; });
    return Object.keys(seen).sort();
  }

  function visibleRows() {
    return DATA.rows.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.q) {
        var q = state.q.toLowerCase();
        if (r.name.toLowerCase().indexOf(q) < 0 && r.slug.toLowerCase().indexOf(q) < 0) return false;
      }
      return true;
    });
  }

  function render() {
    var rows = visibleRows();
    var html = '';
    html += '<h1>Token Radar</h1>';
    html += '<p class="sub">Pre-token protocols ranked by implied value. The board is data, not advice.</p>';
    html += '<div class="model"><strong>Model.</strong> <code>' + esc(DATA.model.formula) + '</code></div>';
    html += '<div class="controls">';
    html += '<input id="q" type="search" placeholder="Filter by name or slug" value="' + esc(state.q) + '">';
    html += '<select id="cat">';
    html += '<option value="all">All categories</option>';
    categories().forEach(function (c) {
      html += '<option' + (state.category === c ? ' selected' : '') + '>' + esc(c) + '</option>';
    });
    html += '</select></div>';
    if (!rows.length) {
      html += '<p class="empty">No protocol matches this filter.</p>';
    } else {
      html += '<table><thead><tr>';
      html += '<th>#</th><th>Protocol</th><th>Category</th><th>Chains</th>';
      html += '<th class="num">Implied</th><th class="num">TVL</th><th class="num">Momentum</th>';
      html += '<th class="num">Fees 30d</th><th class="num">Emissions</th>';
      html += '</tr></thead><tbody>';
      rows.forEach(function (r) {
        var mom = r.momentum === null ? '—' : (r.momentum >= 0 ? '+' : '') + (r.momentum * 100).toFixed(1) + '%';
        html += '<tr data-slug="' + esc(r.slug) + '">';
        html += '<td>' + r.rank + '</td>';
        html += '<td><a href="#' + esc(r.slug) + '">' + esc(r.name) + '</a></td>';
        html += '<td>' + esc(r.category) + '</td>';
        html += '<td>' + esc(r.chains.join(', ')) + '</td>';
        html += '<td class="num"><strong>' + usd(r.implied_value_usd) + '</strong></td>';
        html += '<td class="num">' + usd(r.tvl_usd) + '</td>';
        html += '<td class="num ' + (r.momentum >= 0 ? 'pos' : 'neg') + '">' + mom + '</td>';
        html += '<td class="num">' + usd(r.fee_30d_usd) + '</td>';
        html += '<td class="num">' + usd(r.emissions) + '</td>';
        html += '</tr>';
      });
      html += '</tbody></table>';
    }
    if (state.selected) {
      var r = DATA.rows.filter(function (x) { return x.slug === state.selected; })[0];
      if (r) {
        html += '<section class="detail" id="' + esc(r.slug) + '">';
        html += '<h2>' + esc(r.name) + '</h2>';
        html += '<p class="sub">' + esc(r.category) + ' · ' + esc(r.chains.join(', ')) + ' · rank ' + r.rank + '</p>';
        html += '<ol>';
        r.farm_steps.forEach(function (s) { html += '<li>' + esc(s) + '</li>'; });
        html += '</ol></section>';
      }
    }
    app.innerHTML = html;
    app.setAttribute('aria-busy', 'false');
    document.getElementById('q').addEventListener('input', function (e) {
      state.q = e.target.value; render();
    });
    document.getElementById('cat').addEventListener('change', function (e) {
      state.category = e.target.value; render();
    });
    Array.prototype.forEach.call(app.querySelectorAll('tbody tr'), function (tr) {
      tr.addEventListener('click', function () {
        state.selected = tr.getAttribute('data-slug');
        render();
      });
    });
  }

  render();
})();
