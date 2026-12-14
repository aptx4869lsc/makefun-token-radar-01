// Token Radar's plain dashboard. It reads window.RADAR (written beside dashboard/ by main.ts) and
// renders the ranked board, a filterable table, a per-protocol detail drawer with the model's own
// inputs and the protocol's farm plan. No network: every byte it shows is in data.js.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var state = { q: '', category: 'all', sort: 'implied', dir: -1, selected: null };

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  var pct = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else node.setAttribute(k, attrs[k]);
      });
    }
    (children || []).forEach(function (c) { node.appendChild(c); });
    return node;
  }

  function td(text, cls) {
    var cell = el('td', { text: String(text) });
    if (cls) cell.className = cls;
    return cell;
  }

  function num(value) {
    if (value === null || value === undefined || Number.isNaN(Number(value))) return '—';
    return usd.format(value);
  }

  function momentum(value) {
    if (value === null || value === undefined || Number.isNaN(Number(value))) return '—';
    return pct.format(value - 1);
  }

  function visibleRows() {
    var rows = DATA.rows.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.q && r.name.toLowerCase().indexOf(state.q) < 0 && r.slug.indexOf(state.q) < 0) return false;
      return true;
    });
    var key = state.sort;
    rows.sort(function (a, b) {
      var av = a[key], bv = b[key];
      if (typeof av === 'string') return state.dir * av.localeCompare(bv);
      return state.dir * (av - bv);
    });
    return rows;
  }

  function render() {
    app.innerHTML = '';
    app.appendChild(el('h1', { text: 'Token Radar' }));
    app.appendChild(el('p', { class: 'sub', text: DATA.model.formula }));

    var controls = el('div', { class: 'controls' }, [
      el('input', { type: 'search', placeholder: 'Filter by name', value: state.q,
        oninput: function (e) { state.q = e.target.value; render(); } }),
      el('select', { onchange: function (e) { state.category = e.target.value; render(); } }, [
        el('option', { value: 'all', text: 'All categories' }),
      ].concat(DATA.model.category_multiples ? Object.keys(DATA.model.category_multiples).map(function (c) {
        return el('option', { value: c, text: c });
      }) : [])),
    ]);
    app.appendChild(controls);

    var rows = visibleRows();
    var table = el('table', {}, [el('thead', {}, [el('tr', {}, [
      el('th', { text: '#', onclick: function () { state.sort = 'rank'; state.dir = 1; render(); } }),
      el('th', { text: 'Protocol', onclick: function () { state.sort = 'name'; state.dir = 1; render(); } }),
      el('th', { text: 'Category', onclick: function () { state.sort = 'category'; state.dir = 1; render(); } }),
      el('th', { text: 'Implied', onclick: function () { state.sort = 'implied_value_usd'; state.dir = -1; render(); } }),
      el('th', { text: 'TVL', onclick: function () { state.sort = 'tvl_usd'; state.dir = -1; render(); } }),
      el('th', { text: 'Momentum', onclick: function () { state.sort = 'momentum'; state.dir: -1; render(); } }),
      el('th', { text: 'Farm', onclick: function () { state.sort = 'fee_30d_usd'; state.dir = -1; render(); } }),
    ])])]);

    var tbody = el('tbody');
    rows.forEach(function (r) {
      var tr = el('tr', { onclick: function () { openDrawer(r); } }, [
        td(r.rank, 'num'),
        td(r.name),
        td(r.category),
        td(num(r.implied_value_usd), 'num'),
        td(num(r.tvl_usd), 'num'),
        td(momentum(r.momentum), 'num'),
        td(r.farm_steps.length + ' steps', 'farm'),
      ]);
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    app.appendChild(table);
  }

  function openDrawer(row) {
    var drawer = document.getElementById('drawer');
    if (!drawer) {
      drawer = el('div', { id: 'drawer', class: 'drawer' });
      document.body.appendChild(drawer);
    }
    drawer.innerHTML = '';
    drawer.appendChild(el('div', { class: 'panel' }, [
      el('button', { class: 'close', text: 'Close', onclick: function () { drawer.classList.remove('open'); } }),
      el('h2', { text: row.name }),
      el('p', { text: row.category + ' · chains: ' + row.chains.join(', ') }),
      el('p', { text: 'Implied value: ' + num(row.implied_value_usd) + ' · TVL: ' + num(row.tvl_usd) }),
      el('p', { text: 'Momentum: ' + momentum(row.momentum) + ' · fees 30d: ' + num(row.fee_30d_usd) }),
      el('p', { text: 'Emissions: ' + row.emissions }),
      el('h3', { text: 'Farm plan' }),
      el('ol', {}, row.farm_steps.map(function (s) { return el('li', { text: s }); })),
    ]));
    drawer.classList.add('open');
  }

  render();
})();
