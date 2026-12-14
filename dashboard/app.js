// Token Radar's plain dashboard. It reads window.RADAR (written beside dashboard/ by main.ts) and
// renders the ranked board, a filterable table, a per-protocol detail drawer with the model's own
// inputs and the protocol's farm plan. No network: every byte it shows is in data.js.
(function () {
  'use strict';

  var DATA = window.RADAR;
  var app = document.getElementById('board');
  if (!DATA || !DATA.rows || !app) return;

  var state = { q: '', category: 'all', selected: null };

  function usd(v) {
    if (v === null || v === undefined || !isFinite(v)) return '—';
    var a = Math.abs(v);
    if (a >= 1e9) return (v / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return (v / 1e6).toFixed(2) + 'M';
    if (a >= 1e3) return (v / 1e3).toFixed(2) + 'K';
    return v.toFixed(2);
  }

  function pct(v) {
    if (v === null || v === undefined || !isFinite(v)) return '—';
    return (v > 0 ? '+' : '') + v.toFixed(1) + '%';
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
      if (state.q) {
        var q = state.q.toLowerCase();
        if (r.slug.toLowerCase().indexOf(q) < 0 && r.name.toLowerCase().indexOf(q) < 0) return false;
      }
      return true;
    });
  }

  function rowHtml(r) {
    var mom = r.momentum;
    var momClass = mom === null ? '' : (mom >= 0 ? 'pos' : 'neg');
    return '<tr data-slug="' + esc(r.slug) + '">' +
      '<td class="rank">' + r.rank + '</td>' +
      '<td><strong>' + esc(r.name) + '</strong><div class="cat">' + esc(r.category) + '</div></td>' +
      '<td class="num">' + usd(r.implied_value_usd) + '</td>' +
      '<td class="num">' + usd(r.tvl_usd) + '</td>' +
      '<td class="num ' + momClass + '">' + pct(mom) + '</td>' +
      '<td class="num">' + usd(r.fee_30d_usd) + '</td>' +
      '<td>' + esc(r.chains.join(', ')) + '</td>' +
      '</tr>';
  }

  function render() {
    var rows = visible();
    var html = '<h1>Token Radar</h1>' +
      '<p class="model">' + esc(DATA.model) + '</p>' +
      '<div class="filters">' +
      '<input id="q" type="search" placeholder="Filter by name or slug" value="' + esc(state.q) + '">' +
      '<select id="cat"><option value="all">All categories</option>' +
      categories().map(function (c) { return '<option' + (state.category === c ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') +
      '</select></div>';

    if (!rows.length) {
      html += '<p class="loading">No protocol matches that filter.</p>';
    } else {
      html += '<table><thead><tr>' +
        '<th>Rank</th><th>Protocol</th><th class="num">Implied</th>' +
        '<th class="num">TVL</th><th class="num">Momentum</th>' +
        '<th class="num">Fee 30d</th><th>Chains</th>' +
        '</tr></thead><tbody>' +
        rows.map(rowHtml).join('') +
        '</tbody></table>';
    }

    if (state.selected) {
      var r = DATA.rows.filter(function (x) { return x.slug === state.selected; })[0];
      if (r) {
        html += '<details class="farm" open><summary>' + esc(r.name) + ' — farm plan</summary>' +
          '<ol>' + r.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol>' +
          '</details>';
      }
    }

    app.setAttribute('aria-busy', 'false');
    app.innerHTML = html;

    var q = document.getElementById('q');
    var cat = document.getElementById('cat');
    if (q) q.addEventListener('input', function () { state.q = q.value; render(); });
    if (cat) cat.addEventListener('change', function () { state.category = cat.value; render(); });

    app.querySelectorAll('tbody tr').forEach(function (tr) {
      tr.addEventListener('click', function () {
        state.selected = tr.getAttribute('data-slug');
        render();
      });
    });
  }

  render();
}());
