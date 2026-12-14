// Token Radar's plain dashboard. It reads window.RADAR (written beside dashboard/ by main.ts) and
// renders the ranked board, a filterable table, a per-protocol detail drawer with the model's own
// inputs and the protocol's farm plan. No network: every byte it shows is in data.js.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  app.setAttribute('aria-busy', 'false');

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  var pct = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function usdStr(v) {
    if (v === null || v === undefined || Number.isNaN(Number(v))) return '—';
    return usd.format(Number(v));
  }

  function momentumStr(v) {
    if (v === null || v === undefined || Number.isNaN(Number(v))) return '—';
    return pct.format(Number(v) - 1);
  }

  function header() {
    var h = document.createElement('div');
    h.innerHTML = '<h1>Token Radar</h1><p class="sub">Pre-token protocols ranked by implied value. ' +
      'Model: ' + esc(DATA.model.formula) + '.</p>';
    return h;
  }

  function bar() {
    var b = document.createElement('div');
    b.className = 'bar;
    b.innerHTML = '<input id="q" placeholder="Filter by name or slug" aria-label="Filter">' +
      '<select id="cat"><option value="all">All categories</option></select>';
    return b;
  }

  function table(rows) {
    var t = document.createElement('table');
    var h = '<thead><tr><th>#</th><th>Protocol</th><th>Category</th><th>Chains</th>' +
      '<th class="num">Implied</th><th class="num">TVL</th><th class="num">Momentum</th>' +
      '<th class="num">Fee 30d</th></tr></thead><tbody>';
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      var momClass = r.momentum >= 1 ? 'pos' : 'neg';
      h += '<tr data-slug="' + esc(r.slug) + '">' +
        '<td>' + r.rank + '</td>' +
        '<td><strong>' + esc(r.name) + '</strong></td>' +
        '<td>' + esc(r.category) + '</td>' +
        '<td>' + esc(r.chains.join(', ')) + '</td>' +
        '<td class="num">' + usdStr(r.implied_value_usd) + '</td>' +
        '<td class="num">' + usdStr(r.tvl_usd) + '</td>' +
        '<td class="num ' + momClass + '">' + momentumStr(r.momentum) + '</td>' +
        '<td class="num">' + usdStr(r.fee_30d_usd) + '</td>' +
        '</tr>';
    }
    h += '</tbody>';
    t.innerHTML = h;
    return t;
  }

  function detail(slug) {
    var row = DATA.rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return null;
    var d = document.createElement('div');
    d.className = 'detail';
    var steps = row.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('');
    d.innerHTML = '<h2>' + esc(row.name) + ' — farm plan</h2>' +
      '<p class="sub">Category: ' + esc(row.category) + ' · Emissions: ' + esc(row.emissions) + '</p>' +
      '<ol class="steps">' + steps + '</ol>';
    return d;
  }

  function render() {
    app.innerHTML = '';
    app.appendChild(header());
    var q = document.getElementById('q');
    var cat = document.getElementById('cat');
    var qVal = q ? q.value.toLowerCase() : '';
    var catVal = cat ? cat.value : 'all';
    var rows = DATA.rows.filter(function (r) {
      if (catVal !== 'all' && r.category !== catVal) return false;
      if (!qVal) return true;
      return (r.name + ' ' + r.slug).toLowerCase().indexOf(qVal) >= 0;
    });
    app.appendChild(bar());
    app.appendChild(table(rows));
    app.addEventListener('click', function (e) {
      var tr = e.target.closest ? e.target.closest('tr[data-slug]') : null;
      if (!tr) return;
      var slug = tr.getAttribute('data-slug');
      var existing = document.querySelector('.detail');
      if (existing) existing.remove();
      var d = detail(slug);
      if (d) app.appendChild(d);
    });
  }

  function init() {
    var cats = {};
    DATA.rows.forEach(function (r) { cats[r.category] = true; });
    var catSel = document.getElementById('cat');
    Object.keys(cats).sort().forEach(function (c) {
      var o = document.createElement('option');
      o.value = c; o.textContent = c;
      catSel.appendChild(o);
    });
    var q = document.getElementById('q');
    q.addEventListener('input', render);
    catSel.addEventListener('change', render);
    render();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
