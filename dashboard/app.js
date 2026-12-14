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
  var pct = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });

  function money(v) { return v === null || v === undefined || Number.isNaN(v) ? '—' : usd.format(v); }
  function signed(v) {
    if (v === null || v === undefined || Number.isNaN(v)) return '—';
    var n = usd.format(Math.abs(v));
    return (v < 0 ? '−' : '+') + n;
  }
  function momentum(v) {
    if (v === null || v === undefined || Number.isNaN(v)) return '—';
    return pct.format(v);
  }

  var rows = DATA.rows;
  var totalTvl = rows.reduce(function (s, r) { return s + (r.tvl_usd || 0); }, 0);
  var totalImplied = rows.reduce(function (s, r) { return s + r.implied_value_usd; }, 0);
  var categories = {};
  rows.forEach(function (r) { categories[r.category] = (categories[r.category] || 0) + 1; });

  var summary = document.getElementById('summary');
  summary.innerHTML = '';
  [
    ['Protocols', rows.length],
    ['Total TVL', money(totalTvl)],
    ['Implied value', money(totalImplied)],
    ['Categories', Object.keys(categories).length],
  ].forEach(function (pair) {
    var card = document.createElement('div');
    card.className = 'card';
    var k = document.createElement('div');
    k.className = 'k';
    k.textContent = pair[0];
    var v = document.createElement('div');
    v.className = 'v';
    v.textContent = String(pair[1]);
    card.appendChild(k);
    card.appendChild(v);
    summary.appendChild(card);
  });

  var tbody = document.querySelector('#table tbody');
  rows.forEach(function (r) {
    var tr = document.createElement('tr');
    tr.setAttribute('data-slug', r.slug);
    var cells = [
      String(r.rank),
      r.name + ' <span class="tag">' + r.category + '</span>',
      r.chains.join(', '),
      money(r.implied_value_usd),
      money(r.tvl_usd),
      momentum(r.momentum),
    ];
    cells.forEach(function (text, i) {
      var td = document.createElement(i === 0 ? 'th' : 'td');
      if (i === 0) td.setAttribute('scope', 'row');
      td.innerHTML = text;
      if (i >= 3) td.className = 'num' + (i === 5 && r.momentum < 0 ? ' neg' : '');
      tr.appendChild(td);
    });
    tr.addEventListener('click', function () { show(r); });
    tbody.appendChild(tr);
  });

  var detail = document.getElementById('detail');
  function show(r) {
    detail.innerHTML = '';
    var h = document.createElement('h2');
    h.textContent = r.rank + '. ' + r.name + ' — ' + r.category;
    detail.appendChild(h);
    var meta = document.createElement('p');
    meta.textContent = 'Chains: ' + r.chains.join(', ') + ' · TVL: ' + money(r.tvl_usd) +
      ' · Momentum: ' + momentum(r.momentum) + ' · Fees 30d: ' + money(r.fee_30d_usd) +
      ' · Emissions: ' + money(r.emissions);
    detail.appendChild(meta);
    var list = document.createElement('ol');
    r.farm_steps.forEach(function (step) {
      var li = document.createElement('li');
      li.textContent = step;
      list.appendChild(li);
    });
    detail.appendChild(list);
    detail.scrollIntoView({ block: 'nearest' });
  }
  if (rows.length) show(rows[0]);
})();
