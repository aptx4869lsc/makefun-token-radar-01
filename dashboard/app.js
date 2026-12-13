// Token Radar's plain dashboard. It reads window.RADAR (written beside dashboard/ by main.ts) and
// renders the ranked board, a per-protocol detail drawer with the model's own inputs and the
// protocol's farm plan. No network: every byte it shows is in data.js.
(function () {
  'use strict';
  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  var pct = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });

  function money(n) { return n == null || !isFinite(n) ? '—' : usd.format(n); }
  function chainList(chains) { return (chains || []).join(', ') || '—'; }

  app.innerHTML = '';
  var h = document.createElement('h1');
  h.textContent = 'Token Radar';
  app.appendChild(h);
  var lede = document.createElement('p');
  lede.className = 'lede';
  lede.textContent = DATA.rows.length + ' pre-token protocols ranked by implied value';
  app.appendChild(lede);

  var model = document.createElement('div');
  model.className = 'model';
  var m = DATA.model || {};
  model.innerHTML = '<b>Model.</b> ' + (m.formula || '') +
    ' &nbsp; cap ' + (m.cap_multiple || '') + 'x TVL';
  app.appendChild(model);

  var wrap = document.createElement('div');
  wrap.style.overflowX = 'auto';
  var table = document.createElement('table');
  var thead = '<thead><tr>' +
    '<th class="rank">#</th><th>Protocol</th><th>Category</th>' +
    '<th class="num">Implied</th><th class="num">TVL</th>' +
    '<th class="num">Momentum</th><th class="num">Fees 30d</th></tr></thead>';
  var tbody = document.createElement('tbody');
  DATA.rows.forEach(function (r) {
    var tr = document.createElement('tr');
    tr.dataset.slug = r.slug;
    var mom = r.momentum == null ? '—' : pct.format(r.momentum);
    tr.innerHTML =
      '<td class="rank">' + r.rank + '</td>' +
      '<td><span class="slug">' + r.slug + '</span></td>' +
      '<td><span class="tag">' + (r.category || '—') + '</span></td>' +
      '<td class="num">' + money(r.implied_value_usd) + '</td>' +
      '<td class="num">' + money(r.tvl_usd) + '</td>' +
      '<td class="num' + (r.momentum < 0 ? ' neg' : '') + '">' + mom + '</td>' +
      '<td class="num">' + money(r.fee_30d_usd) + '</td>';
    tr.addEventListener('click', function () { openDrawer(r); });
    tbody.appendChild(tr);
  });
  table.innerHTML = thead;
  table.appendChild(tbody);
  wrap.appendChild(table);
  app.appendChild(wrap);

  var drawer = document.createElement('div');
  drawer.className = 'drawer';
  var panel = document.createElement('div');
  panel.className = 'panel';
  drawer.appendChild(panel);
  document.body.appendChild(drawer);
  drawer.addEventListener('click', function (e) { if (e.target === drawer) drawer.classList.remove('open'); });

  function openDrawer(r) {
    panel.innerHTML = '';
    var h2 = document.createElement('h2');
    h2.textContent = r.name || r.slug;
    panel.appendChild(h2);
    var sub = document.createElement('div');
    sub.className = 'sub';
    sub.textContent = r.slug + ' · ' + (r.category || '—') + ' · chains: ' + chainList(r.chains) +
      ' · rank ' + r.rank;
    panel.appendChild(sub);
    var steps = document.createElement('ol');
    steps.className = 'steps';
    (r.farm_steps || []).forEach(function (s) {
      var li = document.createElement('li');
      li.textContent = s;
      steps.appendChild(li);
    });
    panel.appendChild(steps);
    var close = document.createElement('button');
    close.className = 'close';
    close.textContent = 'Close';
    close.addEventListener('click', function () { drawer.classList.remove('open'); });
    panel.appendChild(close);
    drawer.classList.add('open');
  }
})();
