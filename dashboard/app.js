// Token Radar's plain dashboard. It reads window.RADAR (written beside dashboard/ by main.ts) and
// renders the ranked board, the model summary and a per-protocol detail drawer with the farm plan.
// No network: every byte it shows is in data.js.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var rows = DATA.rows || [];
  var model = DATA.model || {};

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  var pct = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });

  document.getElementById('model-text').textContent = model.formula || 'Model unavailable.';

  var tbody = document.querySelector('#rows tbody');
  rows.forEach(function (row) {
    var tr = document.createElement('tr');
    tr.dataset.slug = row.slug;
    tr.innerHTML =
      '<td>' + row.rank + '</td>' +
      '<td>' + row.name + '</td>' +
      '<td>' + row.category + '</td>' +
      '<td>' + usd.format(row.implied_value_usd) + '</td>' +
      '<td>' + usd.format(row.tvl_usd) + '</td>' +
      '<td>' + pct.format((row.momentum - 1)) + '</td>';
    tr.addEventListener('click', function () { showDetail(row); });
    tbody.appendChild(tr);
  });

  function showDetail(row) {
    document.getElementById('detail').hidden = false;
    document.getElementById('detail-name').textContent = row.name + ' (' + row.category + ')';
    document.getElementById('detail-meta').textContent =
      'Chains: ' + row.chains.join(', ') + ' · Emissions: ' + row.emissions;
    var ol = document.getElementById('farm-steps');
    ol.innerHTML = '';
    (row.farm_steps || []).forEach(function (step) {
      var li = document.createElement('li');
      li.textContent = step;
      ol.appendChild(li);
    });
  }
})();
