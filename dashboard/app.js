(function () {
  'use strict';
  var DATA = window.RADAR;
  var app = document.getElementById('board');
  if (!DATA || !app) return;

  var state = { q: '', category: 'all', sort: 'score', dir: -1 };
  var SORTS = {
    score: 'implied_value_usd',
    momentum: 'momentum',
    tvl: 'tvl_usd',
    fees: 'fee_30d_usd'
  };

  function money(n) {
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + n.toFixed(0);
  }

  function rows() {
    var out = DATA.rows.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.q && (r.name + r.slug).toLowerCase().indexOf(state.q) < 0) return false;
      return true;
    });
    var key = SORTS[state.sort];
    out.sort(function (a, b) {
      var d = (a[key] - b[key]) * state.dir;
      if (d !== 0) return d;
      return a.slug < b.slug ? -1 : 1;
    });
    return out;
  }

  function render() {
    var cats = ['all'];
    DATA.rows.forEach(function (r) { if (cats.indexOf(r.category) < 0) cats.push(r.category); });
    app.innerHTML = '';
    var h = document.createElement('h1');
    h.textContent = 'Token Launch Radar';
    app.appendChild(h);
    var m = document.createElement('p');
    m.className = 'model';
    m.textContent = DATA.model + ' · floor ' + money(DATA.floor_usd);
    app.appendChild(m);

    var f = document.createElement('div');
    f.className = 'filters';
    var q = document.createElement('input');
    q.placeholder = 'Search protocol…';
    q.value = state.q;
    q.oninput = function () { state.q = q.value; render(); };
    var sel = document.createElement('select');
    cats.forEach(function (c) {
      var o = document.createElement('option');
      o.value = c; o.textContent = c === 'all' ? 'All categories' : c;
      sel.appendChild(o);
    });
    sel.value = state.category;
    sel.onchange = function () { state.category = sel.value; render(); };
    var ssel = document.createElement('select');
    Object.keys(SORTS).forEach(function (k) {
      var o = document.createElement('option');
      o.value = k; o.textContent = k;
      ssel.appendChild(o);
    });
    ssel.value = state.sort;
    ssel.onchange = function () { state.sort = ssel.value; render(); };
    f.appendChild(q); f.appendChild(sel); f.appendChild(ssel);
    app.appendChild(f);

    var list = rows();
    if (!list.length) {
      var p = document.createElement('p');
      p.textContent = 'No protocols match.';
      app.appendChild(p);
      return;
    }
    var t = document.createElement('table');
    var thead = document.createElement('thead');
    var hr = document.createElement('tr');
    ['#', 'Protocol', 'Category', 'Implied', 'Momentum', 'Farm plan'].forEach(function (x) {
      var th = document.createElement('th'); th.textContent = x; hr.appendChild(th);
    });
    thead.appendChild(hr); t.appendChild(thead);
    var tb = document.createElement('tbody');
    list.forEach(function (r, i) {
      var tr = document.createElement('tr');
      [[i + 1, 'num'], [r.name, ''], [r.category, ''], [money(r.implied_value_usd), 'num'], [r.momentum.toFixed(1) + '%', 'num ' + (r.momentum < 0 ? 'neg' : '')], [r.farm_plan, 'plan']].forEach(function (cell) {
        var td = document.createElement('td');
        td.className = cell[1];
        td.textContent = cell[0];
        tr.appendChild(td);
      });
      tb.appendChild(tr);
    });
    t.appendChild(tb);
    app.appendChild(t);
  }

  render();
})();
