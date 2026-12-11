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

  function money(v) { return usd.format(Math.round(v)); }

  var main = document.getElementById('board');
  main.setAttribute('aria-busy', 'false');

  var h1 = el('h1', null, 'Token launch radar');
  var sub = el('p', { class: 'sub' }, 'Pre-token protocols ranked by implied value if the record stayed as it is.');
  main.appendChild(h1);
  main.appendChild(sub);

  var table = el('table', null);
  var thead = el('thead', null);
  var headRow = el('tr', null);
  [['#', 'rank'], ['Protocol', 'name'], ['Implied', 'implied_value_usd'], ['TVL', 'tvl'], ['FDV/TVL', 'fdv_tvl'], ['Plan', 'farm_plan']].forEach(function (c) {
    headRow.appendChild(el('th', null, c[0]));
  });
  thead.appendChild(headRow);
  table.appendChild(thead);

  var tbody = el('tbody', null);
  DATA.rows.forEach(function (r) {
    var tr = el('tr', null);
    tr.appendChild(el('td', { class: 'num' }, String(r.rank)));
    tr.appendChild(el('td', null, r.name));
    tr.appendChild(el('td', { class: 'num pos' }, money(r.implied_value_usd)));
    tr.appendChild(el('td', { class: 'num' }, money(r.tvl)));
    tr.appendChild(el('td', { class: 'num' }, num.format(r.fdv_tvl)));
    tr.appendChild(el('td', null, r.farm_plan));
    tbody.appendChild(tr);
  });
  table.appendChild(tbody);
  main.appendChild(table);

  var model = document.getElementById('model');
  if (model) {
    model.appendChild(el('h2', null, 'Model'));
    model.appendChild(el('p', null, DATA.model || 'implied-value v1'));
  }
})();
