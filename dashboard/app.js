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

  function money(n) { return n == null || !isFinite(n) ? '—' : usd.format(n); }
  function pct(n) {
    if (n == null || !isFinite(n)) return '—';
    return (n > 0 ? '+' : '') + (n * 100).toFixed(1) + '%';
  }
  function cls(n) { return n == null || !isFinite(n) ? 'dash' : n >= 0 ? 'pos' : 'neg'; }

  if (modelLine) modelLine.textContent = DATA.model || '';

  var head = document.createElement('table');
  var thead = document.createElement('thead');
  var headRow = document.createElement('tr');
  [['#', 'rank'], ['Protocol', 'name'], ['Category', 'category'], ['Implied', 'implied'], ['TVL', 'tvl'], ['Momentum', 'momentum'], ['Fees 30d', 'fees']].forEach(function (c) {
    var th = document.createElement('th');
    th.textContent = c[0];
    headRow.appendChild(th);
  });
  thead.appendChild(headRow);
  head.appendChild(thead);

  var tbody = document.createElement('tbody');
  DATA.rows.forEach(function (r) {
    var tr = document.createElement('tr');
    tr.dataset.slug = r.slug;
    function td(text, kind) {
      var cell = document.createElement('td');
      cell.textContent = text;
      if (kind) cell.className = kind;
      tr.appendChild(cell);
    }
    td(String(r.rank), 'rank');
    td(r.name, 'slug');
    td(r.category, 'cat');
    td(money(r.implied_value_usd), 'num');
    td(money(r.tvl_usd), 'num');
    var mom = document.createElement('td');
    mom.textContent = pct(r.momentum);
    mom.className = 'num ' + cls(r.momentum);
    tr.appendChild(mom);
    td(money(r.fee_30d_usd), 'num');
    tr.addEventListener('click', function () { show(r); });
    tbody.appendChild(tr);
  });
  head.appendChild(tbody);
  app.appendChild(head);

  function show(r) {
    if (!detail) return;
    detail.innerHTML = '';
    var panel = document.createElement('section');
    panel.className = 'panel';
    var h2 = document.createElement('h2');
    h2.textContent = r.name + ' — rank ' + r.rank;
    panel.appendChild(h2);
    var meta = document.createElement('p');
    meta.className = 'meta';
    var chains = (r.chains || []).join(', ');
    meta.textContent = r.category + ' · chains: ' + (chains || '—') + ' · implied ' + money(r.implied_value_usd) + ' · TVL ' + money(r.tvl_usd);
    panel.appendChild(meta);
    var tags = document.createElement('p');
    tags.className = 'meta';
    (r.chains || []).forEach(function (c) {
      var tag = document.createElement('span');
      tag.className = 'tag';
      tag.textContent = c;
      tags.appendChild(tag);
    });
    panel.appendChild(tags);
    var steps = document.createElement('ol');
    steps.className = 'steps';
    (r.farm_steps || []).forEach(function (s) {
      var li = document.createElement('li');
      li.textContent = s;
      steps.appendChild(li);
    });
    panel.appendChild(steps);
    detail.appendChild(panel);
  }
})();
