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

  function header() {
    var h = el('header', null, [
      el('h1', null, [document.createTextNode('Token Radar')]),
      el('p', { class: 'sub' }, [document.createTextNode('Pre-token protocols ranked by implied value: ' + (DATA.model || ''))]),
    ]);
    return h;
  }

  function controls(onSearch, onSort) {
    var q = el('input', { type: 'search', placeholder: 'Filter by name or slug', value: state.q });
    q.addEventListener('input', function () { state.q = q.value; onSearch(); });
    var sel = el('select', null, ['all'].concat(Array.from(new Set((DATA.rows || []).map(function (r) { return r.category; })))).map(function (c) {
      var o = el('option', { value: c }, [document.createTextNode(c === 'all' ? 'All categories' : c)]);
      if (c === state.category) o.selected = true;
      return o;
    }));
    sel.addEventListener('change', function () { state.category = sel.value; onSearch(); });
    return el('div', { class: 'controls' }, [q, sel]);
  }

  function rows() {
    var rs = (DATA.rows || []).filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.q) {
        var q = state.q.toLowerCase();
        if (r.name.toLowerCase().indexOf(q) < 0 && r.slug.toLowerCase().indexOf(q) < 0) return false;
      }
      return true;
    });
    var key = state.sort;
    rs.sort(function (a, b) {
      var av = a[key], bv = b[key];
      if (typeof av === 'string') return state.dir * av.localeCompare(bv);
      return state.dir * (av - bv);
    });
    return rs;
  }

  function render() {
    app.innerHTML = '';
    app.appendChild(header());
    app.appendChild(controls(render, render));
    var rs = rows();
    if (!rs.length) { app.appendChild(el('p', { class: 'sub' }, [document.createTextNode('No protocols match.')])); return; }
    var cols = [['rank', 'Rank'], ['name', 'Protocol'], ['category', 'Category'], ['tvl_usd', 'TVL'], ['implied_value_usd', 'Implied'], ['momentum', '7d %']];
    var thead = el('thead', null, [el('tr', null, cols.map(function (c) {
      var th = el('th', { class: c[0] === 'tvl_usd' || c[0] === 'implied_value_usd' || c[0] === 'momentum' ? 'num' : '' }, [document.createTextNode(c[1])]);
      th.addEventListener('click', function () {
        if (state.sort === c[0]) state.dir = -state.dir; else { state.sort = c[0]; state.dir = 1; }
        render();
      });
      return th;
    }))]);
    var tbody = el('tbody', null, rs.map(function (r) {
      return el('tr', null, [
        el('td', { class: 'num' }, [document.createTextNode(String(r.rank))]),
        el('td', null, [document.createTextNode(r.name)]),
        el('td', null, [document.createTextNode(r.category)]),
        el('td', { class: 'num' }, [document.createTextNode(usd.format(r.tvl_usd))]),
        el('td', { class: 'num' }, [document.createTextNode(usd.format(r.implied_value_usd))]),
        el('td', { class: 'num ' + (r.momentum >= 0 ? 'pos' : 'neg') }, [document.createTextNode((r.momentum >= 0 ? '+' : '') + r.momentum.toFixed(2) + '%')]),
      ]);
    }));
    app.appendChild(el('table', null, [thead, tbody]));
  }

  render();
})();
