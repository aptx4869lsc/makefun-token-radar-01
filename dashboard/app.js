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
  var num = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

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

  function header() {
    var h = el('header', null, [
      el('h1', { text: 'Token Radar' }),
      el('span', { class: 'sub', text: DATA.count + ' pre-token protocols ranked by implied value' }),
    ]);
    return h;
  }

  function modelCard() {
    var m = DATA.model || {};
    var card = el('div', { class: 'model' }, [
      el('strong', { text: m.name || 'record-value' }),
      el('div', { text: m.formula || '' }),
    ]);
    if (m.claim) card.appendChild(el('div', { class: 'sub', text: m.claim }));
    return card;
  }

  function filters() {
    var wrap = el('div', { class: 'filters' });
    var search = el('input', { type: 'search', placeholder: 'Search name or id', value: state.q });
    search.addEventListener('input', function () { state.q = search.value; render(); });
    var cats = el('select');
    cats.appendChild(el('option', { value: 'all', text: 'All categories' }));
    var seen = {};
    DATA.rows.forEach(function (r) { seen[r.category] = 1; });
    Object.keys(seen).sort().forEach(function (c) {
      cats.appendChild(el('option', { value: c, text: c }));
    });
    cats.value = state.category;
    cats.addEventListener('change', function () { state.category = cats.value; render(); });
    wrap.appendChild(search);
    wrap.appendChild(cats);
    return wrap;
  }

  function visibleRows() {
    var rows = DATA.rows.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.q) {
        var q = state.q.toLowerCase();
        if (r.name.toLowerCase().indexOf(q) < 0 && r.id.toLowerCase().indexOf(q) < 0) return false;
      }
      return true;
    });
    var key = state.sort;
    rows.sort(function (a, b) {
      var av = a[key], bv = b[key];
      if (typeof av === 'string') return state.dir * (av < bv ? -1 : av > bv ? 1 : 0);
      return state.dir * (av - bv);
    });
    return rows;
  }

  function cell(value, cls) {
    var td = el('td', null, [el('span', { class: cls || '', text: value == null ? '—' : String(value) })]);
    return td;
  }

  function table() {
    var rows = visibleRows();
    var head = el('thead', null, [
      el('tr', null, [
        el('th', { text: '#', 'data-sort': 'rank' }),
        el('th', { text: 'Protocol', 'data-sort': 'name' }),
        el('th', { text: 'Category', 'data-sort': 'category' }),
        el('th', { text: 'Implied value', 'data-sort': 'implied_value_usd' }),
        el('th', { text: 'TVL', 'data-sort': 'tvl_usd' }),
        el('th', { text: 'Fees 24h', 'data-sort': 'fees24h_usd' }),
        el('th', { text: 'Momentum', 'data-sort': 'momentum_pct' }),
      ]),
    ]);
    var body = el('tbody');
    rows.forEach(function (r, i) {
      var tr = el('tr', null, [
        cell(i + 1),
        cell(r.name),
        cell(r.category),
        cell(usd.format(r.implied_value_usd), 'pos'),
        cell(usd.format(r.tvl_usd)),
        cell(usd.format(r.fees24h_usd)),
        cell((r.momentum_pct > 0 ? '+' : '') + num.format(r.momentum_pct) + '%', r.momentum_pct >= 0 ? 'pos' : 'neg'),
      ]);
      tr.addEventListener('click', function () { openDetail(r); });
      body.appendChild(tr);
    });
    var t = el('table', null, [head, body]);
    t.addEventListener('click', function (e) {
      if (e.target.tagName === 'TH') {
        var key = e.target.getAttribute('data-sort');
        if (key) {
          state.sort = key === 'rank' ? 'implied_value_usd' : key;
          state.dir = state.sort === state.sort && state.dir === -1 ? 1 : -1;
          render();
        }
      }
    });
    return t;
  }

  function openDetail(r) {
    state.selected = r;
    var panel = el('div', { class: 'panel' }, [
      el('button', { class: 'close', text: '×' }),
      el('h2', { text: r.name }),
      el('dl', null, [
        el('dt', { text: 'ID' }), el('dd', { text: r.id }),
        el('dt', { text: 'Implied value' }), el('dd', { text: usd.format(r.implied_value_usd) }),
        el('dt', { text: 'TVL' }), el('dd', { text: usd.format(r.tvl_usd) }),
        el('dt', { text: 'FDV' }), el('dd', { text: usd.format(r.fdv_usd) }),
        el('dt', { text: 'Fees 24h' }), el('dd', { text: usd.format(r.fees24h_usd) }),
        el('dt', { text: 'Holders' }), el('dd', { text: num.format(r.holders) }),
        el('dt', { text: 'Transfers 24h' }), el('dd', { text: num.format(r.transfers24h) }),
        el('dt', { text: 'Age (days)' }), el('dd', { text: num.format(r.age_days) }),
        el('dt', { text: 'Momentum' }), el('dd', { text: (r.momentum_pct > 0 ? '+' : '') + num.format(r.momentum_pct) + '%' }),
      ]),
      el('div', { class: 'plan', text: r.farm_plan }),
    ]);
    var detail = el('div', { class: 'detail open' }, [panel]);
    detail.addEventListener('click', function (e) {
      if (e.target === detail || e.target.className === 'close') {
        detail.remove();
        state.selected = null;
      }
    });
    document.body.appendChild(detail);
  }

  function render() {
    app.innerHTML = '';
    app.setAttribute('aria-busy', 'false');
    app.appendChild(header());
    app.appendChild(modelCard());
    app.appendChild(filters());
    app.appendChild(table());
    app.appendChild(el('footer', { text: 'Implied value is this entry\'s own claim about what the record is worth, not make.fun\'s.' }));
  }

  render();
})();
