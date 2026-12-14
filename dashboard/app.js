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

  function money(n) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    return usd.format(n);
  }

  function momentum(n) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    return pct.format(n);
  }

  function el(tag, text, cls) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  var summary = document.getElementById('summary');
  var total = DATA.rows.reduce(function (acc, r) { return acc + r.implied_value_usd; }, 0);
  var top = DATA.rows[0];
  var stats = [
    ['Protocols', DATA.rows.length],
    ['Implied value', money(total)],
    ['Top protocol', top ? top.name : '—'],
    ['Model', DATA.model],
  ];
  stats.forEach(function (pair) {
    var box = el('div', '', 'stat');
    box.appendChild(el('dt', pair[0]));
    box.appendChild(el('dd', pair[1]));
    summary.appendChild(box);
  });

  var body = document.querySelector('#rows tbody');
  DATA.rows.forEach(function (row) {
    var tr = document.createElement('tr');
    tr.appendChild(el('td', String(row.rank), 'num'));
    tr.appendChild(el('td', row.name));
    tr.appendChild(el('td', row.category));
    tr.appendChild(el('td', money(row.implied_value_usd), 'num'));
    tr.appendChild(el('td', money(row.tvl_usd), 'num'));
    var mom = el('td', momentum(row.momentum), 'num ' + (row.momentum >= 0 ? 'pos' : 'neg'));
    tr.appendChild(mom);
    tr.appendChild(el('td', row.farm_steps.length + ' steps'));
    body.appendChild(tr);
  });

  var detail = document.getElementById('detail');
  detail.appendChild(el('h2', 'Farm plan: ' + (top ? top.name : 'none')));
  if (top) {
    detail.appendChild(el('p', top.category + ' · chains ' + top.chains.join(', ') + ' · TVL ' + money(top.tvl_usd)));
    var list = el('ol', '', 'steps');
    top.farm_steps.forEach(function (step) { list.appendChild(el('li', step)); });
    detail.appendChild(list);
  }
})();
