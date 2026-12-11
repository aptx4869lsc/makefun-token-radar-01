(function () {
  'use strict';
  var DATA = window.RADAR;
  var board = [];
  if (!DATA || !document.getElementById('board')) return;

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  var num = new Intl.NumberFormat('en-US');

  function el(tag, attrs, body) {
    var n = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    if (body) n.textContent = body;
    return n;
  }

  var main = document.getElementById('board');
  main.setAttribute('aria-busy', 'false');
  main.appendChild(el('h1', null, 'Token Radar'));
  main.appendChild(el('p', { class: 'lede' }, 'Pre-token protocols ranked by implied value if the record stayed as it is.'));

  var maxScore = 1;
  DATA.rows.forEach(function (r) { if (r.score > maxScore) maxScore = r.score; });

  var table = el('table', null);
  var thead = el('thead', null);
  var headRow = el('tr', null);
  ['#', 'Protocol', 'State', 'Implied', 'TVL', 'Score', 'Farm plan'].forEach(function (t) {
    headRow.appendChild(el('th', null, t));
  });
  thead.appendChild(headRow);
  table.appendChild(thead);

  var tbody = el('tbody', null);
  DATA.rows.forEach(function (r) {
    var tr = el('tr', null);
    tr.appendChild(el('td', { class: 'num rank' }, String(r.rank)));
    tr.appendChild(el('td', { class: 'name' }, r.name));
    tr.appendChild(el('td', { class: 'state' }, r.state));
    tr.appendChild(el('td', { class: 'num' }, usd.format(r.implied_value_usd)));
    tr.appendChild(el('td', { class: 'num' }, usd.format(r.tvl_usd)));
    var scoreCell = el('td', { class: 'num' }, r.score.toFixed(2));
    var bar = el('div', { class: 'bar' });
    bar.appendChild(el('i', null));
    bar.firstChild.style.width = Math.round((r.score / maxScore) * 100) + '%';
    scoreCell.appendChild(bar);
    tr.appendChild(scoreCell);
    var farmCell = el('td', { class: 'farm' });
    farmCell.appendChild(el('div', null, r.farm_plan));
    var ol = el('ol', { class: 'steps' });
    (r.farm_steps || []).forEach(function (s) { ol.appendChild(el('li', null, s)); });
    farmCell.appendChild(ol);
    tr.appendChild(farmCell);
    tbody.appendChild(tr);
  });
  table.appendChild(tbody);
  main.appendChild(table);

  var model = document.getElementById('model');
  var panel = el('div', { class: 'panel' });
  panel.appendChild(el('h2', null, 'Model'));
  var dl = el('dl', null);
  [['Protocols', DATA.count], ['Total implied', usd.format(DATA.total_implied)], ['Implied value', 'tvl x 0.35 + fdv x 0.25 + supply ratio x 0.15, emissions up to +25%'], ['Score', 'log10(TVL) x 12 + emissions + staking + implied / 1e6'], ['Farm plan', 'deposit, stake, claim, exit before the unlock cliff']].forEach(function (kv) {
    dl.appendChild(el('dt', null, kv[0]));
    dl.appendChild(el('dd', null, String(kv[1])));
  });
  panel.appendChild(dl);
  model.appendChild(panel);
})();
