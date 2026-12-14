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

  function money(v) {
    if (v === null || v === undefined || !Number.isFinite(v)) return '—';
    return usd.format(v);
  }
  function signed(v) {
    if (v === null || v === undefined || !Number.isFinite(v)) return '—';
    var s = pct.format(v);
    return v > 0 ? '+' + s : s;
  }
  function cls(v) {
    if (v === null || v === undefined || !Number.isFinite(v)) return '';
    return v > 0 ? 'pos' : v < 0 ? 'neg' : '';
  }

  var total = DATA.rows.length;
  var top = DATA.rows[0];
  var tvlSum = 0;
  DATA.rows.forEach(function (r) { tvlSum += Number(r.tvl_usd) || 0; });

  document.getElementById('subtitle').textContent =
    total + ' pre-token protocols on the watchlist, snapshot ' + DATA.as_of + '.';

  var summary = document.getElementById('summary');
  [
    ['Protocols', String(total)],
    ['Top implied value', top ? money(top.implied_value_usd) : '—'],
    ['Watchlist TVL', money(tvlSum)],
    ['Model', 'tvl x multiple x momentum x freshness x spread'],
  ].forEach(function (pair) {
    var card = document.createElement('div');
    card.className = 'card';
    var label = document.createElement('div');
    label.className = 'label';
    label.textContent = pair[0];
    var value = document.createElement('div');
    value.className = 'value';
    value.textContent = pair[1];
    card.appendChild(label);
    card.appendChild(value);
    summary.appendChild(card);
  });

  var tbody = document.querySelector('#table tbody');
  DATA.rows.forEach(function (row) {
    var tr = document.createElement('tr');
    tr.dataset.slug = row.slug;
    tr.tabIndex = 0;
    [
      String(row.rank),
      row.name,
      row.category,
      (row.chains || []).join(', '),
      money(row.implied_value_usd),
      money(row.tvl_usd),
      signed(row.momentum),
      money(row.fee_30d_usd),
      money(row.emissions),
    ].forEach(function (text, i) {
      var td = document.createElement('td');
      td.textContent = text;
      if (i === 0 || i >= 4) td.className = 'num';
      if (i === 6) td.className = 'num ' + cls(row.momentum);
      tr.appendChild(td);
    });
    tbody.appendChild(tr);
  });

  var detail = document.getElementById('detail');
  function show(slug) {
    var row = DATA.rows.find(function (r) { return r.slug === slug; });
    if (!row) return;
    detail.innerHTML = '';
    var h = document.createElement('h2');
    h.textContent = row.name + ' — ' + row.category;
    detail.appendChild(h);
    var meta = document.createElement('p');
    meta.textContent =
      'Rank ' + row.rank + ' · implied ' + money(row.implied_value_usd) +
      ' · TVL ' + money(row.tvl_usd) + ' · chains ' + (row.chains || []).join(', ');
    detail.appendChild(meta);
    var list = document.createElement('ol');
    (row.farm_steps || []).forEach(function (step) {
      var li = document.createElement('li');
      li.textContent = step;
      list.appendChild(li);
    });
    detail.appendChild(list);
  }

  tbody.addEventListener('click', function (e) {
    var tr = e.target.closest('tr');
    if (tr && tr.dataset.slug) show(tr.dataset.slug);
  });
  tbody.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    var tr = e.target.closest('tr');
    if (tr && tr.dataset.slug) {
      e.preventDefault();
      show(tr.dataset.slug);
    }
  });

  document.getElementById('model-note').textContent =
    'Model: ' + DATA.model + '. A board's implied value is the entry's own claim, not make.fun's.';
})();
