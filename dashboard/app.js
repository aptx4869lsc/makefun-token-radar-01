// Token Radar's plain dashboard. It reads window.RADAR (written beside dashboard/ by main.ts) and
// renders the ranked board. No network: every byte it shows is in data.js.
(function () {
  'use strict';
  var DATA = window.RADAR;
  if (!DATA) return;
  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  var app = document.getElementById('board');
  var rows = DATA.board.rows;
  var html = '<table><thead><tr><th>#</th><th>Protocol</th><th class="num">TVL</th><th class="num">Implied value</th><th>Farm plan</th></tr></thead><tbody>';
  rows.forEach(function (r, i) {
    html += '<tr><td class="num">' + (i + 1) + '</td><td>' + esc(r.name) +
      '</td><td class="num">' + usd(r.tvl_usd) +
      '</td><td class="num">' + usd(r.implied_value_usd) +
      '</td><td><span class="tag">' + esc(r.farm) + '</span></td></tr>';
  });
  html += '</tbody></table>';
  app.innerHTML = html;
  app.setAttribute('aria-busy', 'false');
  document.getElementById('model').textContent = DATA.model;
  document.title = 'Token Radar: ' + rows.length + ' protocols';
})();
