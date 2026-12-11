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

  function fmtUsd(n) {
    if (!isFinite(n)) return '—';
    return usd.format(n);
  }

  function pct(n) {
    if (!isFinite(n)) return '—';
    var v = (n * 100).toFixed(1);
    return (n >= 0 ? '+' : '') + v + '%';
  }

  var rows = DATA.rows || [];
  var html = '<h1>Token Radar</h1>';
  html += '<p class="sub">Pre-token protocols ranked by implied value if the record stayed as it is.</p>';
  if (!rows.length) {
    html += '<p>No protocols in the snapshot.</p>';
  } else {
    html += '<table><thead><tr>';
    html += '<th>#</th><th>Protocol</th><th class="num">Implied</th>';
    html += '<th class="num">TVL</th><th class="num">24h TVL Δ</th><th class="num">Fees/TVL</th>';
    html += '</tr></thead><tbody>';
    rows.forEach(function (r, i) {
      html += '<tr>';
      html += '<td>' + (i + 1) + '</td>';
      html += '<td>' + esc(r.name || r.id) + '</td>';
      html += '<td class="num"><strong>' + fmtUsd(r.implied) + '</strong></td>';
      html += '<td class="num">' + fmtUsd(r.tvl) + '</td>';
      html += '<td class="num ' + (r.tvlDelta >= 0 ? 'pos' : 'neg') + '">' + pct(r.tvlDelta) + '</td>';
      html += '<td class="num">' + pct(r.feeRatio) + '</td>';
      html += '</tr>';
    });
    html += '</tbody></table>';
  }
  app.innerHTML = html;
  app.setAttribute('aria-busy', 'false');
})();
