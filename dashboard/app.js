// Token Radar's plain dashboard. It reads window.RADAR (written beside dashboard/ by main.ts) and
// renders the ranked board, a per-protocol detail panel with the model's own inputs and the
// protocol's farm plan. No network: every byte it shows is in data.js.
(function () {
  'use strict';
  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var detail = document.getElementById('detail');
  var modelLine = document.getElementById('model-line');
  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  var pct = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });

  if (modelLine) {
    modelLine.textContent = 'Model: ' + DATA.model + ' (as of ' + DATA.as_of + ')';
  }

  var tbody = app.querySelector('tbody');
  var rows = DATA.rows || [];
  rows.forEach(function (row) {
    var tr = document.createElement('tr');
    tr.dataset.slug = row.slug;
    tr.innerHTML =
      '<td class="num">' + row.rank + '</td>' +
      '<td>' + row.name + '</td>' +
      '<td>' + row.category + '</td>' +
      '<td class="num">' + usd(row.implied_value_usd) + '</td>' +
      '<td class="num">' + usd(row.tvl_usd) + '</td>' +
      '<td class="num">' + pct((row.momentum - 1) / 100) + '</td>';
    tr.addEventListener('click', function () { select(row.slug); });
    tbody.appendChild(tr);
  });

  function select(slug) {
    var picked = null;
    rows.forEach(function (r) { if (r.slug === slug) picked = r; });
    if (!picked) return;
    Array.prototype.forEach.call(tbody.rows, function (r) {
      r.setAttribute('aria-selected', r.dataset.slug === slug ? 'true' : 'false');
    });
    detail.querySelector('h2').textContent = picked.name + ' — ' + picked.category;
    var list = document.getElementById('farm-steps');
    list.innerHTML = '';
    (picked.farm_steps || []).forEach(function (step) {
      var li = document.createElement('li');
      li.textContent = step;
      list.appendChild(li);
    });
  }

  if (rows.length) select(rows[0].slug);
})();
