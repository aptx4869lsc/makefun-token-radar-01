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

  var tbody = document.querySelector('#rows tbody');
  var detail = document.getElementById('detail');
  var detailName = document.getElementById('detail-name');
  var farmList = document.getElementById('farm-steps');

  function fmtUsd(v) { return v == null || isNaN(v) ? '—' : usd.format(v); }
  function fmtPct(v) { return v == null || isNaN(v) ? '—' : pct.format(v); }

  rows.forEach(function (row, i) {
    var tr = document.createElement('tr');
    tr.innerHTML =
      '<td>' + row.rank + '</td>' +
      '<td>' + String(row.name || row.slug) + '</td>' +
      '<td>' + String(row.category || '') + '</td>' +
      '<td>' + (row.chains || []).join(', ') + '</td>' +
      '<td class="num">' + fmtUsd(row.tvl_usd) + '</td>' +
      '<td class="num">' + fmtUsd(row.implied_value_usd) + '</td>' +
      '<td class="num">' + fmtPct(row.momentum - 1) + '</td>';
    tr.addEventListener('click', function () {
      detail.hidden = false;
      detailName.textContent = row.name + ' — ' + row.category;
      farmList.innerHTML = '';
      (row.farm_steps || []).forEach(function (s) {
        var li = document.createElement('li');
        li.textContent = s;
        farmList.appendChild(li);
      });
      detail.scrollIntoView({ behavior: 'smooth' });
    });
    tbody.appendChild(tr);
  });

  document.getElementById('board').setAttribute('aria-busy', 'false');
})();
