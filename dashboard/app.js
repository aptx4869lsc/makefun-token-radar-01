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

  function fmtUsd(v) {
    if (v === null || v === undefined || !isFinite(v)) return '—';
    return usd.format(v);
  }

  function fmtPct(v) {
    if (v === null || v === undefined || !isFinite(v)) return '—';
    return (v > 0 ? '+' : '') + v + '%';
  }

  if (modelLine && DATA.model) {
    modelLine.textContent = DATA.model.formula + ' (as_of ' + DATA.model.as_of + ')';
  }

  DATA.rows.forEach(function (row) {
    var tr = document.createElement('tr');
    tr.dataset.slug = row.slug;
    var cells = [
      String(row.rank),
      row.name,
      row.category,
      row.chains.join(', '),
      fmtUsd(row.implied_value_usd),
      fmtUsd(row.tvl_usd),
      fmtPct(row.momentum),
      fmtUsd(row.fee_30d_usd),
    ];
    cells.forEach(function (text) {
      var td = document.createElement('td');
      td.textContent = text;
      if (text === '—') td.className = 'neg';
      tr.appendChild(td);
    });
    tr.addEventListener('click', function () { select(row); });
    tbody.appendChild(tr);
  });

  function select(row) {
    document.querySelectorAll('tr[aria-selected="true"]').forEach(function (el) {
      el.setAttribute('aria-selected', 'false');
    });
    var tr = document.querySelector('tr[data-slug="' + row.slug + '"]');
    if (tr) tr.setAttribute('aria-selected', 'true');
    farm.textContent = row.name + ' — ' + row.category + ' — implied ' + fmtUsd(row.implied_value_usd);
    steps.innerHTML = '';
    row.farm_steps.forEach(function (step) {
      var li = document.createElement('li');
      li.textContent = step;
      steps.appendChild(li);
    });
  }

  if (DATA.rows.length) select(DATA.rows[0]);
})();
