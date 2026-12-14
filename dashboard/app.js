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
  function percent(v) { return v === null || v === undefined || Number.isNaN(v) ? '—' : pct.format(v / 100); }

  var total = DATA.rows.reduce(function (s, r) { return s + (r.implied_value_usd || 0); }, 0);
  var tvl = DATA.rows.reduce(function (s, r) { return s + (r.tvl_usd || 0); }, 0);
  var summary = document.getElementById('summary');
  summary.innerHTML = '';
  [['Protocols', DATA.rows.length], ['Implied total', money(total)], ['TVL total', money(tvl)], ['Model', DATA.model]].forEach(function (kv) {
    var div = document.createElement('div');
    div.className = 'stat';
    var k = document.createElement('span'); k.className = 'k'; k.textContent = kv[0];
    var v = document.createElement('span'); v.className = 'v'; v.textContent = kv[1];
    div.appendChild(k); div.appendChild(v); summary.appendChild(div);
  });

  var tbody = document.querySelector('#rows tbody');
  DATA.rows.forEach(function (r) {
    var tr = document.createElement('tr');
    tr.innerHTML = '<td class="num">' + r.rank + '</td>' +
      '<td><strong>' + r.name + '</strong><div class="meta">' + r.slug + '</div></td>' +
      '<td>' + r.category + '</td>' +
      '<td class="num">' + money(r.implied_value_usd) + '</td>' +
      '<td class="num">' + money(r.tvl_usd) + '</td>' +
      '<td class="num ' + (r.momentum < 0 ? 'neg' : '') + '">' + percent(r.momentum) + '</td>' +
      '<td>' + r.farm_steps.length + ' steps</td>';
    tr.addEventListener('click', function () { renderDetail(r); });
    tbody.appendChild(tr);
  });

  function renderDetail(r) {
    var d = document.getElementById('detail');
    d.innerHTML = '';
    var h = document.createElement('h2'); h.textContent = r.name + ' — ' + r.category;
    var meta = document.createElement('p'); meta.className = 'meta';
    meta.textContent = r.slug + ' · chains: ' + (r.chains.join(', ') || '—') + ' · TVL ' + money(r.tvl_usd) + ' · 30d fees ' + money(r.fee_30d_usd) + ' · emissions ' + money(r.emissions);
    var list = document.createElement('ol');
    r.farm_steps.forEach(function (s) { var li = document.createElement('li'); li.textContent = s; list.appendChild(li); });
    d.appendChild(h); d.appendChild(meta); d.appendChild(list);
  }

  if (DATA.rows.length) renderDetail(DATA.rows[0]);
})();
