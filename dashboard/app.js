// Token Radar's plain dashboard. It reads window.RADAR (written beside dashboard/ by main.ts) and
// renders the ranked board, a per-protocol detail panel with the model's own inputs and the
// protocol's farm plan. No network: every byte it shows is in data.js.
(function () {
  'use strict';
  var DATA = window.RADAR;
  if (!DATA) return;
  var tbody = document.querySelector('#rows tbody');
  var steps = document.getElementById('steps');
  var farm = document.getElementById('farm');
  var modelLine = document.getElementById('model-line');
  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  var pct = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });

  if (modelLine) modelLine.textContent = 'Model: ' + DATA.model;

  function fmtUsd(v) {
    if (v === null || v === undefined || Number.isNaN(Number(v))) return '—';
    return usd.format(Number(v));
  }
  function fmtPct(v) {
    if (v === null || v === undefined || Number.isNaN(Number(v))) return '—';
    return pct.format(Number(v));
  }

  (DATA.rows || []).forEach(function (row) {
    var tr = document.createElement('tr');
    tr.innerHTML =
      '<td>' + row.rank + '</td>' +
      '<td><strong>' + row.name + '</strong><br><small>' + row.slug + '</small></td>' +
      '<td>' + row.category + '</td>' +
      '<td class="num">' + fmtUsd(row.implied_value_usd) + '</td>' +
      '<td class="num">' + fmtUsd(row.tvl_usd) + '</td>' +
      '<td class="num' + (Number(row.momentum) < 0 ? ' neg' : '') + '">' + fmtPct(row.momentum) + '</td>' +
      '<td><button type="button" data-slug="' + row.slug + '">Show plan</button></td>';
    tbody.appendChild(tr);
  });

  function show(row) {
    if (!steps) return;
    steps.innerHTML = '<h3>' + row.name + ' (' + row.category + ')</h3>' +
      '<p>TVL ' + fmtUsd(row.tvl_usd) + ' · momentum ' + fmtPct(row.momentum) +
      ' · fees 30d ' + fmtUsd(row.fee_30d_usd) + ' · emissions ' + fmtUsd(row.emissions) + '</p>';
    farm.innerHTML = '<h4>Farm plan</h4><ol>' +
      row.farm_steps.map(function (s) { return '<li>' + s + '</li>'; }).join('') +
      '</ol>';
  }

  document.querySelectorAll('#rows button').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var slug = btn.getAttribute('data-slug');
      var row = DATA.rows.find(function (r) { return r.slug === slug; });
      if (row) show(row);
    });
  });

  if (DATA.rows && DATA.rows.length) show(DATA.rows[0]);
})();
