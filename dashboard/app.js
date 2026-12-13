// Token Radar's plain dashboard. It reads window.RADAR (written beside dashboard/ by main.ts) and
// renders the ranked board, a per-protocol detail panel with the model's own inputs and the
// protocol's farm plan. No network: every byte it shows is in data.js.
(function () {
  'use strict';
  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var detail = document.getElementById('detail');
  var modelLine = document.getElementById('model-line');
  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  var pct = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });

  modelLine.textContent = 'Model: ' + DATA.model + ' · as of ' + DATA.as_of;

  function usdStr(v) {
    if (v === null || v === undefined || !Number.isFinite(v)) return '—';
    return usd.format(v);
  }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  var tbody = app.querySelector('tbody');
  DATA.rows.forEach(function (r) {
    var tr = document.createElement('tr');
    tr.innerHTML =
      '<td>' + r.rank + '</td>' +
      '<td><strong>' + esc(r.name) + '</strong><br><small>' + esc(r.slug) + '</small></td>' +
      '<td>' + esc(r.category) + '</td>' +
      '<td>' + esc((r.chains || []).join(', ')) + '</td>' +
      '<td class="num">' + usdStr(r.implied_value_usd) + '</td>' +
      '<td class="num">' + usdStr(r.tvl_usd) + '</td>' +
      '<td class="num">' + pct.format(r.momentum - 1) + '</td>' +
      '<td class="num">' + usdStr(r.fee_30d_usd) + '</td>';
    tr.addEventListener('click', function () { show(r); });
    tbody.appendChild(tr);
  });

  function show(r) {
    var body = document.getElementById('detail-body');
    var steps = (r.farm_steps || []).map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('');
    body.innerHTML =
      '<strong>' + esc(r.name) + '</strong> · rank ' + r.rank + ' · implied ' + usdStr(r.implied_value_usd) +
      '<br>TVL ' + usdStr(r.tvl_usd) + ' · momentum ' + pct.format(r.momentum - 1) +
      '<br>Emissions ' + usdStr(r.emissions) +
      '<ol>' + steps + '</ol>';
  }
})();
