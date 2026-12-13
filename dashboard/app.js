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

  function show(row) {
    detail.innerHTML = '';
    var h = document.createElement('h2');
    h.textContent = row.name + ' — farm plan';
    detail.appendChild(h);
    var p = document.createElement('p');
    p.textContent = 'Category: ' + row.category + ' · Chains: ' + row.chains.join(', ');
    detail.appendChild(p);
    var ol = document.createElement('ol');
    row.farm_steps.forEach(function (s) {
      var li = document.createElement('li');
      li.textContent = s;
      ol.appendChild(li);
    });
    detail.appendChild(ol);
  }

  rows.forEach(function (row) {
    var tr = document.createElement('tr');
    function td(text, cls) {
      var c = document.createElement('td');
      if (cls) c.className = cls;
      c.textContent = text;
      return c;
    }
    tr.appendChild(td(String(row.rank)));
    tr.appendChild(td(row.name));
    tr.appendChild(td(row.category));
    tr.appendChild(td(usd.format(row.implied_value_usd), 'num'));
    tr.appendChild(td(usd.format(row.tvl_usd), 'num'));
    tr.appendChild(td(pct.format(row.momentum - 1)), 'num'));
    tr.appendChild(td(row.fee_30d_usd === null ? '—' : usd.format(row.fee_30d_usd), 'num'));
    tr.addEventListener('click', function () { show(row); });
    tbody.appendChild(tr);
  });

  document.getElementById('board').setAttribute('aria-busy', 'false');
  if (rows.length) show(rows[0]!);
})();
