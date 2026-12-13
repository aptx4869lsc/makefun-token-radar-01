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

  if (modelLine && DATA.model) {
    modelLine.textContent = 'Model: ' + DATA.model.formula + ' — capped at 3x TVL.';
  }

  var head = '<tr><th class="rank">#</th><th>Protocol</th><th>Category</th><th>Chains</th>' +
    '<th class="num">Implied</th><th class="num">TVL</th><th class="num">Momentum</th></tr>';
  var body = DATA.rows.map(function (r) {
    return '<tr data-slug="' + r.slug + '">' +
      '<td class="rank">' + r.rank + '</td>' +
      '<td><strong>' + r.name + '</strong></td>' +
      '<td>' + r.category + '</td>' +
      '<td>' + (r.chains || []).join(', ') + '</td>' +
      '<td class="num">' + usd(r.implied_value_usd) + '</td>' +
      '<td class="num">' + usd(r.tvl_usd) + '</td>' +
      '<td class="num">' + pct(r.momentum / 100) + '</td>' +
      '</tr>';
  }).join('');
  app.innerHTML = '<table><thead>' + head + '</thead><tbody>' + body + '</tbody></table>';

  function show(row) {
    if (!row) { detail.innerHTML = ''; return; }
    var steps = (row.farm_steps || []).map(function (s) { return '<li>' + s + '</li>'; }).join('');
    detail.innerHTML =
      '<h2>' + row.name + ' <span class="rank">#' + row.rank + '</span></h2>' +
      '<p class="meta">' + row.category + ' · ' + (row.chains || []).join(', ') + '</p>' +
      '<p>Implied value ' + usd(row.implied_value_usd) + ' on TVL ' + usd(row.tvl_usd) +
      ' · momentum ' + pct(row.momentum / 100) + ' · fees 30d ' + (row.fee_30d_usd == null ? '—' : usd(row.fee_30d_usd)) + '</p>' +
      '<ol>' + steps + '</ol>';
  }

  app.addEventListener('click', function (e) {
    var tr = e.target.closest('tr[data-slug]');
    if (!tr) return;
    var row = DATA.rows.find(function (r) { return r.slug === tr.getAttribute('data-slug'); });
    show(row);
  });
})();
