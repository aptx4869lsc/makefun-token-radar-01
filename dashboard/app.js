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
  var pct = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });

  if (modelLine) modelLine.textContent = 'Model: ' + DATA.model;

  function money(v) { return v === null || v === undefined || Number.isNaN(v) ? '—' : usd.format(v); }
  function momentum(v) { return v === null || v === undefined || Number.isNaN(v) ? '—' : pct.format(v / 100); }

  var tbody = app.querySelector('tbody');
  DATA.rows.forEach(function (row) {
    var tr = document.createElement('tr');
    tr.dataset.slug = row.slank || row.slug;
    tr.innerHTML =
      '<td class="num">' + row.rank + '</td>' +
      '<td>' + row.name + '</td>' +
      '<td>' + row.category + '</td>' +
      '<td>' + row.chains.join(', ') + '</td>' +
      '<td class="num">' + money(row.implied_value_usd) + '</td>' +
      '<td class="num">' + money(row.tvl_usd) + '</td>' +
      '<td class="num' + (row.momentum < 0 ? ' neg' : '') + '">' + momentum(row.momentum) + '</td>';
    tr.addEventListener('click', function () { select(row, tr); });
    tbody.appendChild(tr);
  });

  function select(row, tr) {
    var all = app.querySelectorAll('tr');
    all.forEach(function (r) { r.setAttribute('aria-selected', 'false'); });
    tr.setAttribute('aria-selected', 'true');
    document.getElementById('detail-name').textContent = row.name + ' — ' + row.category;
    farm.innerHTML = '';
    row.farm_steps.forEach(function (step) {
      var li = document.createElement('li');
      li.textContent = step;
      farm.appendChild(li);
    });
    detail.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
})();
