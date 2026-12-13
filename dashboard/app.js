// Token Radar's plain dashboard. It reads window.RADAR (written beside dashboard/ by main.ts) and
// renders the ranked board, a per-protocol detail panel with the model's own inputs and the
// protocol's farm plan. No network: every byte it shows is in data.js.
(function () {
  'use strict';
  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('rows');
  var detail = document.getElementById('detail');
  var modelLine = document.getElementById('model-line');
  var farm = document.getElementById('farm');
  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  var pct = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function momentumText(m) {
    if (m === null || m === undefined || !Number.isFinite(m)) return '—';
    return pct.format(m - 1);
  }

  function render() {
    if (!app) return;
    var html = '';
    DATA.rows.forEach(function (r) {
      html += '<tr data-slug="' + esc(r.slug) + '">' +
        '<td>' + r.rank + '</td>' +
        '<td>' + esc(r.name) + '</td>' +
        '<td>' + esc(r.category) + '</td>' +
        '<td>' + usd(r.implied_value_usd) + '</td>' +
        '<td>' + usd(r.tvl_usd) + '</td>' +
        '<td>' + momentumText(r.momentum) + '</td>' +
        '</tr>';
    });
    app.innerHTML = html;
    if (modelLine && DATA.model) modelLine.textContent = DATA.model.formula;
    if (DATA.rows.length) select(DATA.rows[0]);
  }

  function select(r) {
    var rows = document.querySelectorAll('#rows tr');
    for (var i = 0; i < rows.length; i++) {
      rows[i].setAttribute('aria-selected', rows[i].getAttribute('data-slug') === r.slug ? 'true' : 'false');
    }
    if (!detail) return;
    var html = '<h2>' + esc(r.name) + ' · ' + esc(r.category) + '</h2>';
    html += '<p class="model">Chains: ' + esc((r.chains || []).join(', ') || '—') + '</p>';
    html += '<p class="model">Implied ' + usd(r.implied_value_usd) + ' · TVL ' + usd(r.tvl_usd) + ' · fees ' + (r.fee_30d_usd === null ? '—' : usd(r.fee_30d_usd)) + '</p>';
    html += '<ol class="farm">';
    (r.farm_steps || []).forEach(function (s) { html += '<li>' + esc(s) + '</li>'; });
    html += '</ol>';
    detail.innerHTML = html;
  }

  document.addEventListener('click', function (e) {
    var tr = e.target.closest ? e.target.closest('#rows tr') : null;
    if (!tr) return;
    var slug = tr.getAttribute('data-slug');
    var hit = DATA.rows.filter(function (r) { return r.slug === slug; })[0];
    if (hit) select(hit);
  });

  render();
})();
