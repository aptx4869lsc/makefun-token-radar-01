(function () {
  'use strict';
  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var state = { q: '', category: 'all', sort: 'implied', dir: -1 };
  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

  function el(tag, attrs, children) {
    var n = document.createElement(tag);
    if (attrs) for (var k in attrs) n.setAttribute(k, attrs[k]);
    if (children) children.forEach(function (c) { n.appendChild(c); });
    return n;
  }

  function txt(s) { return document.createTextNode(String(s)); }

  function rows() {
    var all = (DATA.board && DATA.board.rows) || DATA.rows || [];
    var out = all.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (!state.q) return true;
      var q = state.q.toLowerCase();
      return (r.name || r.slug || '').toLowerCase().indexOf(q) >= 0 || (r.category || '').toLowerCase().indexOf(q) >= 0;
    });
    var key = state.sort;
    out.sort(function (a, b) {
      var av = a[key], bv = b[key];
      if (typeof av === 'string' || typeof bv === 'string') {
        return state.dir * String(av).localeCompare(String(bv));
      }
      return state.dir * (Number(av) - Number(bv));
    });
    return out;
  }

  function categories() {
    var seen = {};
    ((DATA.board && DATA.board.rows) || DATA.rows || []).forEach(function (r) {
      if (r.category) seen[r.category] = true;
    });
    return Object.keys(seen).sort();
  }

  function render() {
    if (!app) return;
    app.innerHTML = '';
    var cats = categories();
    var controls = el('div', { class: 'controls' }, [
      el('input', { type: 'search', placeholder: 'Search protocol or category', value: state.q, 'aria-label': 'Search' }),
      el('select', { 'aria-label': 'Category' }, [el('option', { value: 'all' }, 'All categories')].concat(cats.map(function (c) { return el('option', { value: c }, c); }))),
      el('select', { 'aria-label': 'Sort' }, [
        el('option', { value: 'implied' }, 'Implied value'),
        el('option', { value: 'tvl_usd' }, 'TVL'),
        el('option', { value: 'momentum' }, 'Momentum'),
      ]),
    ]);
    controls.children[0].addEventListener('input', function (e) { state.q = e.target.value; render(); });
    controls.children[1].addEventListener('change', function (e) { state.category = e.target.value; render(); });
    controls.children[2].addEventListener('change', function (e) { state.sort = e.target.value; render(); });
    app.appendChild(el('section', { class: 'panel' }, [el('h2', {}, [txt('Watchlist')]), controls]));

    var table = el('table', {}, [el('thead', {}, [el('tr', {}, [
      el('th', {}, [txt('#')]), el('th', {}, [txt('Protocol')]), el('th', {}, [txt('Category')]),
      el('th', { class: 'num' }, [txt('Implied value')]), el('th', { class: 'num' }, [txt('TVL')]),
      el('th', { class: 'num' }, [txt('Momentum')]), el('th', {}, [txt('Farm plan')]),
    ])])]);
    var tbody = el('tbody');
    rows().forEach(function (r) {
      var mom = Number(r.momentum || 0);
      var tr = el('tr', {}, [
        el('td', { class: 'rank' }, [txt(r.rank)]),
        el('td', {}, [el('strong', {}, [txt(r.name)]), el('div', { class: 'model' }, [txt(r.slug)])]),
        el('td', {}, [el('span', { class: 'tag' }, [txt(r.category)])]),
        el('td', { class: 'num' }, [txt(usd(r.implied_value_usd))]),
        el('td', { class: 'num' }, [txt(usd(r.tvl_usd))]),
        el('td', { class: 'num ' + (mom >= 0 ? 'pos' : 'neg') }, [txt((mom >= 0 ? '+' : '') + mom.toFixed(2) + '%')]),
        el('td', {}, [el('ol', { class: 'steps' }, (r.farm_steps || []).map(function (s) { return el('li', {}, [txt(s)]); })))]),
      ]);
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    app.appendChild(el('section', { class: 'panel' }, [table]));

    var model = DATA.model || (DATA.board && DATA.board.model) || '';
    app.appendChild(el('section', { class: 'panel' }, [el('h2', {}, [txt('Model')]), el('p', { class: 'model' }, [txt(model)])]));
    app.appendChild(el('footer', {}, [txt('Implied values are this entry\'s own claim, not make.fun\'s.')]));
  }

  render();
})();
