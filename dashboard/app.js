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
    if (v === null || v === undefined || Number.isNaN(Number(v))) return '—';
    return '$' + Number(v).toLocaleString();
  }

  function pct(v) {
    if (v === null || v === undefined || Number.isNaN(Number(v))) return '—';
    var n = Number(v);
    return (n >= 0 ? '+' : '') + n.toFixed(1) + '%';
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

  function visible() {
    return DATA.rows.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.q && String(r.name).toLowerCase().indexOf(state.q) < 0 &&
          String(r.slug).toLowerCase().indexOf(state.q) < 0) return false;
      return true;
    });
  }

  function render() {
    var rows = visible();
    var html = '<h1>Token Radar</h1>';
    html += '<p class="sub">Pre-token protocols ranked by implied value. The board is a claim, not a prediction.</p>';
    html += '<div class="model"><strong>The model.</strong> <code>' + esc(DATA.model.formula) + '</code><br>' +
      DATA.model.category_multiple + ' · momentum ' + esc(DATA.model.momentum) +
      ' · freshness ' + esc(DATA.model.freshness) + ' · spread ' + esc(DATA.model.spread) +
      ' · cap ' + esc(DATA.model.cap) + '</div>';
    html += '<div class="filters">' +
      '<input id="q" placeholder="Search name or slug…" value="' + esc(state.q) + '">' +
      '<select id="cat"><option value="all">All categories</option>' +
      categories().map(function (c) { return '<option' + (c === state.category ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') +
      '</select></div>';
    html += '<table><thead><tr>' +
      '<th>#</th><th>Protocol</th><th>Category</th><th>Chains</th>' +
      '<th class="num">Implied</th><th class="num">TVL</th><th class="num">Momentum</th>' +
      '<th class="num">Fees 30d</th><th class="num">Emissions</th>' +
      '</tr></thead><tbody>';
    rows.forEach(function (r) {
      var neg = Number(r.momentum) < 0 ? ' neg' : '';
      html += '<tr data-slug="' + esc(r.slug) + '"><td>' + r.rank + '</td>' +
        '<td><strong>' + esc(r.name) + '</strong></td>' +
        '<td>' + esc(r.category) + '</td>' +
        '<td>' + esc((r.chains || []).join(', ')) + '</td>' +
        '<td class="num">' + usd(r.implied_value_usd) + '</td>' +
        '<td class="num">' + usd(r.tvl_usd) + '</td>' +
        '<td class="num' + neg + '">' + pct(r.momentum) + '</td>' +
        '<td class="num">' + usd(r.fee_30d_usd) + '</td>' +
        '<td class="num">' + usd(r.emissions) + '</td></tr>';
    });
    html += '</tbody></table>';
    if (state.selected) {
      var r = DATA.rows.filter(function (x) { return x.slug === state.selected; })[0];
      if (r) {
        html += '<section class="detail" id="detail"><h2>' + esc(r.name) + ' — farm plan</h2>' +
          '<p>Implied ' + usd(r.implied_value_usd) + ' on TVL ' + usd(r.tvl_usd) +
          ' · momentum ' + pct(r.momentum) + ' · fees ' + usd(r.fee_30d_usd) + '</p>' +
          '<ol class="steps">' +
          r.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') +
          '</ol></section>';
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
    Array.prototype.forEach.call(document.querySelectorAll('tbody tr'), function (tr) {
      tr.addEventListener('click', function () {
        state.selected = tr.getAttribute('data-slug');
        render();
      });
    });
  }

  render();
})();
