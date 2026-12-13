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

  var body = document.querySelector('#rows tbody');
  if (!body) return;
  for (var i = 0; i < rows.length; i++) {
    var row = rows[i];
    var tr = document.createElement('tr');
    tr.appendChild(cell(String(row.rank)));
    tr.appendChild(cell(row.name));
    tr.appendChild(cell(row.category));
    tr.appendChild(cell(usd.format(row.implied_value_usd || 0), 'implied'));
    tr.appendChild(cell(usd.format(row.tvl_usd || 0)));
    tr.appendChild(cell(pct.format((row.momentum || 1) - 1)));
    body.appendChild(tr);
  }

  function cell(text, cls) {
    var td = document.createElement('td');
    td.textContent = text;
    if (cls) td.className = cls;
    return td;
  }
})();
