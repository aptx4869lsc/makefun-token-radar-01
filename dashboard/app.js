// Token Radar's plain dashboard. It reads window.RADAR (written beside dashboard/ by main.ts) and
// renders the ranked board, a summary, and a per-protocol detail panel with the model's own inputs
// and the protocol's farm plan. No network: every byte it shows is in data.js.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA || !DATA.rows) return;
  var app = document.getElementById('board');
  app.setAttribute('aria-busy', 'false');

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  document.getElementById('model').textContent = 'Model: ' + DATA.model + ' · as of ' + DATA.as_of;

  function usdOrDash(v) {
    if (v === null || v === undefined || !isFinite(v)) return '—';
    return usd.format(v);
  }

  function pct(v) {
    if (v === null || v === undefined || !isFinite(v)) return '—';
    return (v > 0 ? '+' : '') + (v * 100).toFixed(1) + '%';
  }

  var tbody = document.getElementById('rows');
  DATA.rows.forEach(function (row) {
    var tr = document.createElement('tr');
    tr.tabIndex = 0;
    tr.dataset.slug = row.slug;
    var cells = [
      String(row.rank),
      row.name,
      row.category,
      '<span class="num">' + usdOrDash(row.implied_value_usd) + '</span>',
      '<span class="num">' + usdOrDash(row.tvl_usd) + '</span>',
      '<span class="num ' + (row.momentum >= 1 ? 'pos' : 'neg') + '">' + pct(row.momentum - 1) + '</span>',
      row.farm_steps.length + ' steps'
    ];
    cells.forEach(function (html, i) {
      var td = document.createElement('td');
      if (i === 0) td.className = 'num';
      td.innerHTML = html;
      tr.appendChild(td);
    });
    tr.addEventListener('click', function () { show(row.slug); });
    tr.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); show(row.slug); } });
    tbody.appendChild(tr);
  });

  function show(slug) {
    var row = DATA.rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    var detail = document.getElementById('detail');
    var chips = row.chains.map(function (c) { return '<span class="chip">' + c + '</span>'; }).join('');
    detail.innerHTML =
      '<h2>' + row.rank + '. ' + row.name + ' — ' + row.category + '</h2>' +
      '<div class="chips">' + chips + '</div>' +
      '<p>Implied value ' + usdOrDash(row.implied_value_usd) + ' on TVL ' + usdOrDash(row.tvl_usd) + '.</p>' +
      '<p>Farm plan:</p>' +
      '<ol>' + row.farm_steps.map(function (s) { return '<li>' + s + '</li>'; }).join('') + '</ol>';
    detail.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
})();
