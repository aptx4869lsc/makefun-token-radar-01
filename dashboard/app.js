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

  var head = '<header><h1>Token Radar</h1><div class="sub">Pre-token protocols ranked by implied value from the sealed snapshot.</div></header>';
  var totals = '<section class="panel"><strong>' + DATA.totals.protocols + ' protocols</strong> · implied value ' +
    usd(DATA.totals.implied_value_usd) + ' · TVL ' + usd(DATA.totals.tvl_usd) + '</section>';

  var rows = DATA.board.rows.map(function (r) {
    return '<tr><td>' + esc(r.name) + '</td><td class="num">' + usd(r.implied_value_usd) +
      '</td><td class="num">' + usd(r.implied_per_token_usd) + '</td><td class="plan">' + esc(r.farm_plan) + '</td></tr>';
  }).join('');

  var table = '<section class="panel"><table><thead><tr><th>Protocol</th><th class="num">Implied value</th>' +
    '<th class="num">Per token</th><th>Farm plan</th></tr></thead><tbody>' + rows + '</tbody></table></section>';

  app.innerHTML = head + totals + table;
  app.setAttribute('aria-busy', 'false');
})();
