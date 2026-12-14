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
    if (Math.abs(v) >= 1e9) return (v / 1e9).toFixed(2) + 'B';
    if (Math.abs(v) >= 1e6) return (v / 1e6).toFixed(2) + 'M';
    if (Math.abs(v) >= 1e3) return (v / 1e3).toFixed(1) + 'K';
    return String(Math.round(v));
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

  function cats() {
    var seen = {};
    DATA.rows.forEach(function (r) { seen[r.category] = 1; });
    return Object.keys(seen).sort();
  }

  function filtered() {
    var q = state.q.toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (q && r.slug.toLowerCase().indexOf(q) < 0 && r.name.toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
  }

  function render() {
    var rows = filtered();
    var html = '';
    html += '<h1>Token Radar</h1>';
    html += '<p class="sub">Pre-token protocols ranked by implied value · as of ' + esc(DATA.as_of || '') + '</p>';
    html += '<div class="model"><b>Model</b> · ' + esc(DATA.model.formula) + '</div>';
    html += '<table><thead><tr>' +
      '<th>#</th><th>Protocol</th><th>Category</th><th>Chains</th>' +
      '<th class="num">Implied</th><th class="num">TVL</th>' +
      '<th class="num">Momentum</th><th class="num">Fees 30d</th>' +
      '</tr></thead><tbody>';
    if (!rows.length) {
      html += '<tr><td colspan="8" class="empty">No protocols match this filter.</td></tr>';
    }
    rows.forEach(function (r) {
      var cls = r.rank === state.selected ? ' class="row selected"' : ' class="row"';
      html += '<tr' + cls + ' data-slug="' + esc(r.slug) + '">' +
        '<td>' + r.rank + '</td>' +
        '<td><b>' + esc(r.name) + '</b><br><small>' + esc(r.slug) + '</small></td>' +
        '<td>' + esc(r.category || '—') + '</td>' +
        '<td>' + (r.chains || []).join(', ') + '</td>' +
        '<td class="num"><b>' + usd(r.implied_value_usd) + '</b></td>' +
        '<td class="num">' + usd(r.tvl_usd) + '</td>' +
        '<td class="num ' + (r.momentum >= 0 ? 'pos' : 'neg') + '">' + pct(r.momentum) + '</td>' +
        '<td class="num">' + usd(r.fee_30d_usd) + '</td>' +
        '</tr>';
    });
    html += '</tbody></table>';

    var sel = DATA.rows.filter(function (r) { return r.slug === state.selected; })[0];
    if (sel) {
      html += '<div class="detail"><h2>' + esc(sel.name) + '</h2>';
      html += '<dl>';
      html += '<dt>Implied value</dt><dd>' + usd(sel.implied_value_usd) + ' USD</dd>';
      html += '<dt>TVL</dt><dd>' + usd(sel.tvl_usd) + ' USD</dd>';
      html += '<dt>Momentum 7d</dt><dd>' + pct(sel.momentum) + '</dd>';
      html += '<dt>Fees 30d</dt><dd>' + usd(sel.fee_30d_usd) + ' USD</dd>';
      html += '<dt>Emissions</dt><dd>' + usd(sel.emissions) + ' USD</dd>';
      html += '<dt>Chains</dt><dd>' + (sel.chains || []).join(', ') + '</dd>';
      html += '</dl>';
      html += '<b>Farm plan</b><ol class="steps">';
      (sel.farm_steps || []).forEach(function (s) {
        html += '<li>' + esc(s) + '</li>';
      });
      html += '</ol></div>';
    }

    app.innerHTML = html;
    app.removeAttribute('aria-busy');
    Array.prototype.forEach.call(app.querySelectorAll('tr.row'), function (tr) {
      tr.addEventListener('click', function () {
        state.selected = tr.getAttribute('data-slug');
        render();
      });
    });
  }

  window.__radarFilter = function (q, cat) {
    state.q = q || '';
    state.category = cat || 'all';
    render();
  };

  render();
})();
