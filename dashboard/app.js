// Token Radar's plain dashboard. It reads window.RADAR (written beside dashboard/ by main.ts) and
// renders the ranked board, a filterable table, a per-protocol detail drawer with the model's own
// inputs and the protocol's farm plan. No network: every byte it shows is in data.js.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var state = { q: '', category: 'all', selected: null };

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

  function money(n) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    return usd.format(n);
  }

  function pct(n) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    return (n >= 0 ? '+' : '') + (n * 100).toFixed(1) + '%';
  }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function categories() {
    var seen = {};
    DATA.rows.forEach(function (r) { seen[r.category] = true; });
    return Object.keys(seen).sort();
  }

  function visibleRows() {
    return DATA.rows.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.q && r.name.toLowerCase().indexOf(state.q) < 0 && r.slug.toLowerCase().indexOf(state.q) < 0) return false;
      return true;
    });
  }

  function render() {
    var rows = visibleRows();
    var html = '<h1>Token Radar</h1>';
    html += '<p class="model">' + esc(DATA.model) + '</p>';
    html += '<div class="controls">';
    html += '<input id="q" type="search" placeholder="Filter by name or slug" value="' + esc(state.q) + '">';
    html += '<select id="cat">';
    html += '<option value="all">All categories</option>';
    categories().forEach(function (c) {
      html += '<option value="' + esc(c) + '"' + (state.category === c ? ' selected' : '') + '>' + esc(c) + '</option>';
    });
    html += '</select></div>';
    html += '<table><thead><tr><th class="rank">Rank</th><th>Protocol</th><th>Category</th><th class="num">Implied</th><th class="num">TVL</th><th class="num">Momentum</th><th class="num">Fees 30d</th></tr></thead><tbody>';
    rows.forEach(function (r) {
      html += '<tr data-slug="' + esc(r.slug) + '">';
      html += '<td class="rank">' + r.rank + '</td>';
      html += '<td><strong>' + esc(r.name) + '</strong><div class="meta">' + esc(r.slug) + '</div></td>';
      html += '<td>' + esc(r.category) + '</td>';
      html += '<td class="num">' + money(r.implied_value_usd) + '</td>';
      html += '<td class="num">' + money(r.tvl_usd) + '</td>';
      html += '<td class="num ' + (r.momentum >= 1 ? 'pos' : 'neg') + '">' + pct(r.momentum - 1) + '</td>';
      html += '<td class="num">' + money(r.fee_30d_usd) + '</td>';
      html += '</tr>';
    });
    html += '</tbody></table>';
    if (state.selected) {
      var row = DATA.rows.filter(function (r) { return r.slug === state.selected; })[0];
      if (row) {
        html += '<details open><h2>' + esc(row.name) + ' — farm plan</h2>';
        html += '<p class="meta">Chains: ' + esc(row.chains.join(', ')) + ' · Emissions: ' + esc(row.emissions) + '</p>';
        html += '<ol>';
        row.farm_steps.forEach(function (s) { html += '<li>' + esc(s) + '</li>'; });
        html += '</ol></details>';
      }
    }
    app.innerHTML = html;
    app.removeAttribute('aria-busy');
    document.getElementById('q').addEventListener('input', function (e) {
      state.q = e.target.value;
      render();
    });
    document.getElementById('cat').addEventListener('change', function (e) {
      state.category = e.target.value;
      render();
    });
    Array.prototype.forEach.call(document.querySelectorAll('tbody tr'), function (tr) {
      tr.addEventListener('click', function () {
        state.selected = tr.getAttribute('data-slug');
        render();
      });
    });
  }

  render();
})();
