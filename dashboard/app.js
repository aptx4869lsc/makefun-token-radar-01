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
  function txt(s) { return document.createTextNode(s); }

  function categories() {
    var seen = {};
    DATA.board.rows.forEach(function (r) { seen[r.category] = true; });
    return Object.keys(seen).sort();
  }

  function visible() {
    var rows = DATA.board.rows.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.q && (r.name + ' ' + r.slug).toLowerCase().indexOf(state.q) < 0) return false;
      return true;
    });
    var key = state.sort === 'value' ? 'implied_value_usd' : state.sort === 'tvl' ? 'tvl_usd' : 'rank';
    rows.sort(function (a, b) {
      var d = a[key] - b[key];
      if (d === 0) d = a.slug < b.slug ? -1 : 1;
      return d * state.dir;
    });
    return rows;
  }

  function rowNode(r) {
    var tr = el('tr');
    tr.appendChild(el('td', {}, [txt(String(r.rank))]));
    tr.appendChild(el('td', {}, [el('span', { class: 'tag' }, [txt(r.category)]), txt(' ' + r.name)]));
    tr.appendChild(el('td', { class: 'num' }, [txt(usd.format(r.implied_value_usd))]));
    tr.appendChild(el('td', { class: 'num' }, [txt(usd.format(r.tvl_usd))]));
    var mom = el('td', { class: 'num ' + (r.momentum >= 0 ? 'pos' : 'neg') }, [txt((r.momentum >= 0 ? '+' : '') + r.momentum.toFixed(2) + '%')]);
    tr.appendChild(mom);
    return tr;
  }

  function render() {
    app.textContent = '';
    app.setAttribute('aria-busy', 'false');
    app.appendChild(el('h1', {}, [txt('Token launch radar')]));
    app.appendChild(el('p', { class: 'sub' }, [txt('Pre-token protocols ranked by implied value if the launch prices like its peers. ' + DATA.board.rows.length + ' protocols on the board.')]));

    var model = el('div', { class: 'panel model' }, [
      txt('Model: '),
      el('code', {}, [txt(DATA.model || 'implied value')]),
    ]);
    app.appendChild(model);

    var controls = el('div', { class: 'controls' }, [
      el('input', { type: 'search', placeholder: 'Filter name or slug', value: state.q, 'aria-label': 'Filter' }),
      el('select', { 'aria-label': 'Category' }, [el('option', { value: 'all' }, [txt('All categories')])].concat(categories().map(function (c) { return el('option', { value: c }, [txt(c)]); }))),
      el('select', { 'aria-label': 'Sort' }, [
        el('option', { value: 'value' }, [txt('Implied value')]),
        el('option', { value: 'tvl' }, [txt('TVL')]),
        el('option', { value: 'rank' }, [txt('Rank')]),
      ]),
    ]);
    controls.children[0].addEventListener('input', function () { state.q = this.value; render(); });
    controls.children[1].addEventListener('change', function () { state.category = this.value; render(); });
    controls.children[2].addEventListener('change', function () { state.sort = this.value; render(); });
    app.appendChild(controls);

    var table = el('table', {}, [el('thead', {}, [el('tr', {}, [
      el('th', {}, [txt('#')]),
      el('th', {}, [txt('Protocol')]),
      el('th', { class: 'num' }, [txt('Implied value')]),
      el('th', { class: 'num' }, [txt('TVL')]),
      el('th', { class: 'num' }, [txt('7d')]),
    ])])]);
    var tbody = el('tbody');
    visible().forEach(function (r) { tbody.appendChild(rowNode(r)); });
    table.appendChild(tbody);
    app.appendChild(table);
  }

  render();
})();
