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

  var body = document.getElementById('radar-body');
  if (!body) return;
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    var tr = document.createElement('tr');
    tr.innerHTML =
      '<td class="num">' + r.rank + '</td>' +
      '<td>' + r.name + '</td>' +
      '<td>' + r.category + '</td>' +
      '<td>' + (r.chains || []).join(', ') + '</td>' +
      '<td class="num">' + usd.format(r.implied_value_usd) + '</td>' +
      '<td class="num">' + usd.format(r.tvl_usd) + '</td>' +
      '<td class="num">' + pct.format((r.momentum - 1) / 0.9) + '</td>' +
      '<td>' + (r.farm_steps || []).length + ' steps</td>';
    body.appendChild(tr);
  }
  document.getElementById('board').setAttribute('aria-busy', 'false');
})();
