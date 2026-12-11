// Token Radar's plain dashboard. It reads window.RADAR (written beside dashboard/ by main.ts) and
// renders the ranked board. No network: every byte it shows is in data.js.
(function () {
  'use strict';
  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  var h = '<h1>Token Radar</h1>';
  h += '<p class="sub">' + esc(DATA.count) + ' pre-token protocols, ' + usd.format(DATA.total_implied_usd) + ' implied value</p>';
  h += '<table><thead><tr><th>#</th><th>Protocol</th><th>TVL</th><th>Fees (30d)</th><th>Implied value</th><th>Farm plan</th></tr></thead><tbody>';
  DATA.rows.forEach(function (r, i) {
    h += '<tr><td>' + (i + 1) + '</td><td>' + esc(r.name) + '</td>';
    h += '<td class="num">' + usd.format(r.tvl_usd) + '</td>';
    h += '<td class="num">' + usd.format(r.fee_30d_usd) + '</td>';
    h += '<td class="num">' + usd.format(r.implied_value_usd) + '</td>';
    h += '<td class="plan">' + esc(r.farm_plan) + '</td></tr>';
  });
  h += '</tbody></table>';
  app.innerHTML = h;
  app.setAttribute('aria-busy', 'false');
})();
