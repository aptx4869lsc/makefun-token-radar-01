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
    if (Math.abs(v) >= 1e3) return (v / 1e3).toFixed(2) + 'K';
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

  function filtered() {
    var q = state.q.toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (q && r.name.toLowerCase().indexOf(q) < 0 && r.slug.toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
  }

  function render() {
    var rows = filtered();
    var html = '<h1>Token Radar</h1>';
    html += '<p class="sub">' + rows.length + ' pre-token protocols ranked by implied value, as of the snapshot.</p>';
    html += '<div class="model"><strong>Model.</strong> <code>' + esc(DATA.model.formula) + '</code> — capped at ' + esc(DATA.model.caps.implied) + '.</div>';
    html += '<table><thead><tr>';
    html += '<th>#</th><th>Protocol</th><th>Category</th><th>Chains</th>';
    html += '<th class="num">Implied</th><th class="num">TVL</th><th class="num">Momentum</th><th class="num">Fees 30d</th>';
    html += '</tr></thead><tbody>';
    rows.forEach(function (r) {
      var mom = r.momentum === null ? '—' : (r.momentum >= 0 ? '<span class="pos">' + pct(r.momentum) + '</span>' : '<span class="neg">' + pct(r.momentum) + '</span>');
      html += '<tr class="row" data-slug="' + esc(r.slug) + '">';
      html += '<td class="num">' + r.rank + '</td>';
      html += '<td>' + esc(r.name) + '</td>';
      html += '<td>' + esc(r.category) + '</td>';
      html += '<td>' + esc((r.chains || []).join(', ')) + '</td>';
      html += '<td class="num">' + usd(r.implied_value_usd) + '</td>';
      html += '<td class="num">' + usd(r.tvl_usd) + '</td>';
      html += '<td class="num">' + mom + '</td>';
      html += '<td class="num">' + usd(r.fee_30d_usd) + '</td>';
      html += '</tr>';
    });
    html += '</tbody></table>';
    html += '<p class="sub" style="margin-top:12px">Filter: ';
    html += '<input id="q" placeholder="search" value="' + esc(state.q) + '" style="padding:6px 8px;border:1px solid var(--border);border-radius:6px"> ';
    html += '<select id="cat" style="padding:6px 8px;border:1px solid var(--border);border-radius:6px">';
    html += '<option value="all">All categories</option>';
    categories().forEach(function (c) {
      html += '<option value="' + esc(c) + '"' + (state.category === c ? ' selected' : '') + '>' + esc(c) + '</option>';
    });
    html += '</select></p>';
    app.innerHTML = html;
    app.removeAttribute('aria-busy');
    var q = document.getElementById('q');
    var cat = document.getElementById('cat');
    if (q) q.addEventListener('input', function () { state.q = q.value; render(); });
    if (cat) cat.addEventListener('change', function () { state.category = cat.value; render(); });
    app.querySelectorAll('tr.row').forEach(function (tr) {
      tr.addEventListener('click', function () { open(tr.getAttribute('data-slug')); });
    });
  }

  function open(slug) {
    var r = DATA.rows.filter(function (x) { return x.slug === slug; })[0];
    if (!r) return;
    state.selected = slug;
    var d = document.getElementById('drawer');
    if (!d) {
      d = document.createElement('aside');
      d.id = 'drawer';
      d.className = 'drawer';
      document.body.appendChild(d);
    }
    var html = '<button class="close" aria-label="close">×</button>';
    html += '<h2>' + esc(r.name) + '</h2>';
    html += '<div class="meta">' + esc(r.slug) + ' · ' + esc(r.category) + ' · rank ' + r.rank + '</div>';
    html += '<div class="meta">Implied ' + usd(r.implied_value_usd) + ' · TVL ' + usd(r.tvl_usd) + ' · Momentum ' + pct(r.momentum) + '</div>';
    html += '<div class="meta">Farm plan:</div>';
    html += '<ol>';
    (r.farm_steps || []).forEach(function (s) { html += '<li>' + esc(s) + '</li>'; });
    html += '</ol>';
    d.innerHTML = html;
    d.querySelector('.close').addEventListener('click', function () { d.remove(); });
  }

  render();
})();
