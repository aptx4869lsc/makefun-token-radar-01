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

  function money(v) { return usd.format(v || 0); }

  function rows() {
    var all = (DATA.board && DATA.board.rows) || DATA.rows || [];
    var q = state.q.trim().toLowerCase();
    var out = all.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (!q) return true;
      return (r.name + ' ' + r.slug + ' ' + (r.category || '')).toLowerCase().indexOf(q) >= 0;
    });
    var key = state.sort === 'tvl' ? 'tvl_usd' : 'implied_value_usd';
    out.sort(function (a, b) { return (b[key] - a[key]) * state.dir || (a.slug < b.slug ? -1 : 1); });
    return out;
  }

  function render() {
    app.innerHTML = '';
    app.setAttribute('aria-busy', 'false');
    var bar = el('div', { class: 'toolbar' });
    var search = el('input', { type: 'search', placeholder: 'Search protocols', value: state.q });
    search.addEventListener('input', function () { state.q = search.value; render(); });
    var cats = ['all'].concat(Array.from(new Set(rows().map(function (r) { return r.category; })))).sort();
    var pick = el('select');
    cats.forEach(function (c) { pick.appendChild(el('option', { value: c }, [c])); });
    pick.value = state.category;
    pick.addEventListener('change', function () { state.category = pick.value; render(); });
    var sortSel = el('select');
    [['implied', 'Implied value'], ['tvl', 'TVL']].forEach(function (o) {
      sortSel.appendChild(el('option', { value: o[0] }, [o[1]]));
    });
    sortSel.value = state.sort;
    sortSel.addEventListener('change', function () { state.sort = sortSel.value; render(); });
    bar.appendChild(search); bar.appendChild(pick); bar.appendChild(sortSel);
    app.appendChild(bar);
    var table = el('table');
    var thead = el('thead');
    var headRow = el('tr');
    [['#', 60], ['Protocol', null], ['Category', 130], ['Implied value', 130], ['TVL', 120], ['7d', 80]].forEach(function (c) {
      headRow.appendChild(el('th', { style: c[1] ? 'width:' + c[1] + 'px' : null }));
    });
    thead.appendChild(headRow);
    table.appendChild(thead);
    var tbody = el('tbody');
    rows().forEach(function (r) {
      var tr = el('tr');
      tr.appendChild(el('td', { class: 'num' }, [String(r.rank)]));
      var nameCell = el('td');
      nameCell.appendChild(el('strong', {}, [r.name]));
      var det = el('details', { class: 'farm' });
      det.appendChild(el('summary', {}, ['Farm plan']));
      var ol = el('ol', { class: 'farm' });
      (r.farm_steps || []).forEach(function (s) { ol.appendChild(el('li', {}, [s])); });
      det.appendChild(ol);
      nameCell.appendChild(det);
      tr.appendChild(nameCell);
      tr.appendChild(el('td', {}, [el('span', { class: 'tag' }, [r.category])]));
      tr.appendChild(el('td', { class: 'num' }, [money(r.implied_value_usd)]));
      tr.appendChild(el('td', { class: 'num' }, [money(r.tvl_usd)]));
      var m = el('td', { class: 'num ' + (r.momentum >= 0 ? 'pos' : 'neg') }, [String(r.momentum) + '%']);
      tr.appendChild(m);
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    app.appendChild(table);
  }

  render();
})();
