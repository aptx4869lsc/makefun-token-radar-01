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
  var body = app ? app.tBodies[0] : null;
  if (!body) return;

  function money(n) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    return usd.format(n);
  }

  DATA.rows.forEach(function (row) {
    var tr = document.createElement('tr');
    tr.dataset.slug = row.slug;
    tr.innerHTML =
      '<td class="num">' + row.rank + '</td>' +
      '<td><strong>' + row.name + '</strong><div class="muted">' + row.slug + '</div></td>' +
      '<td>' + row.category + '</td>' +
      '<td class="num">' + money(row.implied_value_usd) + '</td>' +
      '<td class="num">' + money(row.tvl_usd) + '</td>' +
      '<td class="num">' + (row.momentum * 100).toFixed(1) + '%</td>';
    tr.addEventListener('click', function () { show(row); });
    body.appendChild(tr);
  });

  function show(row) {
    detail.innerHTML =
      '<h2>' + row.name + ' <span class="muted">(' + row.slug + ')</span></h2>' +
      '<p class="muted">' + row.category + ' · chains: ' + row.chains.join(', ') + '</p>' +
      '<p>Implied value ' + money(row.implied_value_usd) + ' on TVL ' + money(row.tvl_usd) +
      ' · momentum ' + (row.momentum * 100).toFixed(1) + '% · fees 30d ' + money(row.fee_30d_usd) +
      ' · emissions ' + money(row.emissions) + '</p>';
    farm.innerHTML = '<h3>The farm plan</h3><ol>' +
      row.farm_steps.map(function (s) { return '<li>' + s + '</li>'; }).join('') +
      '</ol>';
  }

  if (modelLine && DATA.model) {
    modelLine.textContent = 'implied = tvl × category multiple × momentum × freshness × chain spread, capped at 3 × tvl · as of ' + DATA.model.as_of;
  }
  if (DATA.rows[0]) show(DATA.rows[0]);
})();
