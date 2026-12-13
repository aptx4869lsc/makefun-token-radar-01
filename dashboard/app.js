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

  modelLine.textContent = 'Model: ' + DATA.model;

  function fmtUsd(v) { return v === null || v === undefined || !isFinite(v) ? '—' : usd.format(v); }
  function fmtPct(v) { return v === null || v === undefined || !isFinite(v) ? '—' : pct.format(v / 100); }

  var tbody = app.querySelector('tbody');
  DATA.rows.forEach(function (row) {
    var tr = document.createElement('tr');
    tr.innerHTML =
      '<td>' + row.rank + '</td>' +
      '<td><strong>' + row.name + '</strong><br><small>' + row.slug + '</small></td>' +
      '<td>' + row.category + '</td>' +
      '<td>' + (row.chains || []).join(', ') + '</td>' +
      '<td class="num">' + fmtUsd(row.implied_value_usd) + '</td>' +
      '<td class="num">' + fmtUsd(row.tvl_usd) + '</td>' +
      '<td class="num' + (row.momentum < 0 ? ' neg' : '') + '">' + fmtPct(row.momentum) + '</td>';
    tr.addEventListener('click', function () { show(row); });
    tbody.appendChild(tr);
  });

  function show(row) {
    document.getElementById('detail-name').textContent = row.name + ' (' + row.slug + ')';
    document.getElementById('detail-meta').textContent =
      row.category + ' · ' + (row.chains || []).join(', ') + ' · implied ' + fmtUsd(row.implied_value_usd) +
      ' · TVL ' + fmtUsd(row.tvl_usd) + ' · momentum ' + fmtPct(row.momentum);
    farm.innerHTML = '';
    (row.farm_steps || []).forEach(function (step) {
      var li = document.createElement('li');
      li.textContent = step;
      farm.appendChild(li);
    });
    detail.hidden = false;
  }
})();
