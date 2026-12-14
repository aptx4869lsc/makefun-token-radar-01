// Token Radar's plain dashboard. It reads window.RADAR (written beside dashboard/ by main.ts) and
// renders the ranked board, a filterable table, a per-protocol detail drawer with the model's own
// inputs and the protocol's farm plan. No network: every byte it shows is in data.js.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var state = { q: '', category: 'all', tab: 'pre-token', sort: 'implied', dir: -1, selected: null };

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  var pct = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });

  function money(v) { return v === null || v === undefined || Number.isNaN(v) ? '—' : usd.format(v); }
  function signed(v) { return v === null || v === undefined || Number.isNaN(v) ? '—' : pct.format(v); }

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) for (var k in attrs) node.setAttribute(k, attrs[k]);
    if (children) node.textContent = children;
    return node;
  }

  function header() {
    var h = el('h1', null, 'Token Radar');
    var s = el('p', { class: 'sub' }, 'Pre-token protocols ranked by implied value, as of ' + DATA.as_of + '.');
    var m = el('div', { class: 'model' }, 'Model: ' + DATA.model + '.');
    return [h, s, m];
  }

  function rows() {
    return DATA.rows.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.q && r.name.toLowerCase().indexOf(state.q) < 0 && r.slug.indexOf(state.q) < 0) return false;
      return true;
    });
  }

  function render() {
    app.innerHTML = '';
    header().forEach(function (n) { app.appendChild(n); });

    var bar = el('div', null);
    bar.appendChild(el('input', { type: 'search', placeholder: 'Search name or slug', value: state.q }));
    bar.appendChild(el('button', null, 'All categories'));
    app.appendChild(bar);

    var table = el('table');
    var thead = el('thead');
    var head = el('tr');
    [['Rank', 'rank'], ['Protocol', 'name'], ['Category', 'category'], ['Implied', 'implied'], ['TVL', 'tvl'], ['Momentum', 'momentum']].forEach(function (c) {
      head.appendChild(el('th', null, c[0]));
    });
    thead.appendChild(head);
    table.appendChild(thead);

    var tbody = el('tbody');
    rows().forEach(function (r) {
      var tr = el('tr');
      tr.appendChild(el('td', null, String(r.rank)));
      tr.appendChild(el('td', null, r.name));
      tr.appendChild(el('td', null, r.category));
      tr.appendChild(el('td', { class: 'num' }, money(r.implied_value_usd)));
      tr.appendChild(el('td', { class: 'num' }, money(r.tvl_usd)));
      tr.appendChild(el('td', { class: 'num ' + (r.momentum < 0 ? 'neg' : '') }, signed(r.momentum)));
      tr.addEventListener('click', function () { openDrawer(r); });
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    app.appendChild(table);

    var drawer = document.createElement('aside');
    drawer.className = 'drawer';
    app.appendChild(drawer);
  }

  function openDrawer(r) {
    var drawer = document.querySelector('.drawer');
    if (!drawer) return;
    drawer.innerHTML = '';
    drawer.appendChild(el('h2', null, r.name));
    drawer.appendChild(el('p', { class: 'sub' }, r.category + ' · ' + r.chains.join(', ') + ' · rank ' + r.rank));
    var dl = el('dl');
    [['Implied value', money(r.implied_value_usd)], ['TVL', money(r.tvl_usd)], ['Momentum', signed(r.momentum)], ['Fee 30d', money(r.fee_30d_usd)], ['Emissions', money(r.emissions)]].forEach(function (kv) {
      dl.appendChild(el('dt', null, kv[0]));
      dl.appendChild(el('dd', null, kv[1]));
    });
    drawer.appendChild(dl);
    var ol = el('ol');
    r.farm_steps.forEach(function (s) { ol.appendChild(el('li', null, s)); });
    drawer.appendChild(ol);
    drawer.classList.add('open');
  }

  render();
})();
