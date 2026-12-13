// Token Radar's plain dashboard. Reads window.RADAR written beside dashboard/ by main.ts.
(function () {
  'use strict';
  var DATA = window.RADAR;
  if (!DATA) return;
  var rows = DATA.rows || [];
  var model = DATA.model || {};
  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  var pct = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });

  document.getElementById('model-text').textContent = model.formula || '';
  document.getElementById('as-of').textContent = 'as of ' + (model.as_of || 'n/a');

  var tbody = document.querySelector('#rows tbody');
  var detail = document.getElementById('detail');
  var detailName = document.getElementById('detail-name');
  var detailMeta = document.getElementById('detail-meta');
  var detailSteps = document.getElementById('detail-steps');

  function show(row) {
    detail.hidden = false;
    detailName.textContent = row.name + ' (' + row.slug + ')';
    detailMeta.textContent = row.category + ' · chains: ' + (row.chains || []).join(', ') +
      ' · implied ' + usd.format(row.implied_value_usd) + ' · TVL ' + usd.format(row.tvl_usd) +
      ' · momentum ' + pct.format(row.momentum - 1) + ' · fee_30d ' + usd.format(row.fee_30d_usd);
    detailSteps.innerHTML = '';
    (row.farm_steps || []).forEach(function (step) {
      var li = document.createElement('li');
      li.textContent = step;
      detailSteps.appendChild(li);
    });
  }

  rows.forEach(function (row) {
    var tr = document.createElement('tr');
    tr.innerHTML = '<td>' + row.rank + '</td>' +
      '<td>' + row.name + '</td>' +
      '<td>' + row.category + '</td>' +
      '<td class="num">' + usd.format(row.implied_value_usd) + '</td>' +
      '<td class="num">' + usd.format(row.tvl_usd) + '</td>' +
      '<td class="num">' + pct.format(row.momentum - 1) + '</td>';
    tr.addEventListener('click', function () { show(row); });
    tbody.appendChild(tr);
  });

  document.getElementById('board').setAttribute('aria-busy', 'false');
})();
