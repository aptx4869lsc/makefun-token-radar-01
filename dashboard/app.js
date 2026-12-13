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

  function fmtUsd(v) {
    if (v === null || v === undefined || !isFinite(v)) return '—';
    return usd.format(v);
  }

  function fmtPct(v) {
    if (v === null || v === undefined || !isFinite(v)) return '—';
    return (v * 100).toFixed(1) + '%';
  }

  function render() {
    var tbody = app.querySelector('tbody');
    tbody.innerHTML = '';
    DATA.rows.forEach(function (r) {
      var tr = document.createElement('tr');
      tr.innerHTML =
        '<td>' + r.rank + '</td>' +
        '<td>' + r.name + '</td>' +
        '<td>' + r.category + '</td>' +
        '<td>' + fmtUsd(r.implied_value_usd) + '</td>' +
        '<td>' + fmtUsd(r.tvl_usd) + '</td>' +
        '<td>' + fmtPct(r.momentum - 1) + '</td>';
      tr.addEventListener('click', function () { show(r); });
      tbody.appendChild(tr);
    });
    if (DATA.model && DATA.model.formula) {
      modelLine.textContent = 'The model: ' + DATA.model.formula + '.';
    }
  }

  function show(r) {
    detail.querySelector('#farm-steps').innerHTML = '';
    (r.farm_steps || []).forEach(function (s) {
      var li = document.createElement('li');
      li.textContent = s;
      detail.querySelector('#farm-steps').appendChild(li);
    });
    detail.scrollIntoView({ behavior: 'smooth' });
  }

  render();
})();
