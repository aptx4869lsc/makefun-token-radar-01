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
      el('p', null, [document.createTextNode('Pre-token protocols ranked by implied value; the model is the entry\'s own claim, not make.fun\'s.')]),
    ]);
    return h;
  }

  function controls(onSearch) {
    var q = el('input', { type: 'search', placeholder: 'Filter by name or slug', value: state.q });
    q.addEventListener('input', function () { state.q = q.value; onSearch(); });
    var cat = el('select', null, [el('option', { value: 'all' }, ['All categories'])]);
    var cats = {};
    DATA.board.rows.forEach(function (r) { cats[r.category] = 1; });
    Object.keys(cats).sort().forEach(function (c) {
      cat.appendChild(el('option', { value: c }, [c]));
    });
    cat.value = state.category;
    cat.addEventListener('change', function () { state.category = cat.value; onSearch(); });
    var sort = el('select', null, [
      el('option', { value: 'implied' }, ['Sort: implied value']),
      el('option', { value: 'tvl' }, ['Sort: TVL']),
      el('option', { value: 'momentum' }, ['Sort: momentum']),
    ]);
    sort.value = state.sort;
    sort.addEventListener('change', function () { state.sort = sort.value; state.dir *= -1; onSearch(); });
    return el('div', { class: 'controls' }, [q, cat, sort]);
  }

  function row(r) {
    var mom = r.momentum >= 0 ? 'pos' : 'neg';
    var cells = [
      el('td', null, [el('span', { class: 'tag' }, [String(r.rank)])]),
      el('td', null, [document.createTextNode(r.name)]),
      el('td', null, [document.createTextNode(r.category)]),
      el('td', { class: 'num' }, [document.createTextNode(usd.format(r.tvl_usd))]),
      el('td', { class: 'num' }, [document.createTextNode(usd.format(r.implied_value_usd))]),
      el('td', { class: 'num ' + mom }, [document.createTextNode((r.momentum >= 0 ? '+' : '') + r.momentum.toFixed(2) + '%')]),
    ];
    var tr = el('tr', null, cells);
    return tr;
  }

  function render() {
    var rows = DATA.board.rows.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.q) {
        var q = state.q.toLowerCase();
        if (r.name.toLowerCase().indexOf(q) < 0 && r.slug.toLowerCase().indexOf(q) < 0) return false;
      }
      return true;
    });
    rows.sort(function (a, b) {
      var k = state.sort === 'tvl' ? a.tvl_usd - b.tvl_usd
        : state.sort === 'momentum' ? a.momentum - b.momentum
        : a.implied_value_usd - b.implied_value_usd;
      return state.dir * (k || (a.slug < b.slug ? -1 : 1));
    });
    app.innerHTML = '';
    app.appendChild(header());
    app.appendChild(controls(render));
    var table = el('table', null, [
      el('thead', null, [el('tr', null, [
        el('th', null, ['#']), el('th', null, ['Protocol']),
        el('th', null, ['Category']), el('th', null, ['TVL']),
        el('th', null, ['Implied value']), el('th', null, ['7d']),
      ])]),
      el('tbody', null, rows.map(row)),
    ]);
    app.appendChild(table);
    app.appendChild(el('footer', null, [
      document.createTextNode('Model: ' + DATA.model + '. Farm plans live in board.json.'),
    ]));
    app.setAttribute('aria-busy', 'false');
  }

  render();
})();
