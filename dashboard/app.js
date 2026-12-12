(function () {
  'use strict';
  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var state = { q: '', category: 'all', tab: 'pre-token', sort: 'implied', dir: -1, selected: null };
  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

  function el(tag, attrs, children) {
    var n = document.createElement(tag);
    if (attrs) for (var k in attrs) n.setAttribute(k, attrs[k]);
    if (children) children.forEach(function (c) { n.appendChild(c); });
    return n;
  }
  function txt(s) { return document.createTextNode(s); }

  function render() {
    app.innerHTML = '';
    app.removeAttribute('aria-busy');
    var rows = (DATA.board && DATA.board.rows) || DATA.rows || [];
    var cats = {};
    rows.forEach(function (r) { cats[r.category || 'protocol'] = 1; });
    var catList = Object.keys(cats).sort();

    app.appendChild(el('h1', null, [txt('Token Radar')]));
    app.appendChild(el('p', { class: 'sub' }, [txt('Pre-token protocols ranked by implied value. ' + (DATA.model || ''))]));

    var controls = el('div', { class: 'controls' });
    var search = el('input', { type: 'search', placeholder: 'Search name or slug', value: state.q });
    search.addEventListener('input', function () { state.q = search.value; render(); });
    var catSel = el('select');
    catSel.appendChild(el('option', { value: 'all' }, [txt('All categories')]));
    catList.forEach(function (c) { catSel.appendChild(el('option', { value: c }, [txt(c)])); });
    catSel.addEventListener('change', function () { state.category = catSel.value; render(); });
    controls.appendChild(search);
    controls.appendChild(catSel);
    app.appendChild(controls);

    var filtered = rows.filter(function (r) {
      if (state.category !== 'all' && (r.category || 'protocol') !== state.category) return false;
      if (!state.q) return true;
      var q = state.q.toLowerCase();
      return (r.name || '').toLowerCase().indexOf(q) >= 0 || (r.slug || '').toLowerCase().indexOf(q) >= 0;
    });
    filtered.sort(function (a, b) {
      var av = a[state.sort], bv = b[state.sort];
      if (typeof av === 'string') return state.dir * (av < bv ? -1 : av > bv ? 1 : 0);
      return state.dir * (av - bv);
    });

    var panel = el('div', { class: 'panel' });
    var table = el('table');
    var thead = el('thead');
    var headRow = el('tr');
    [['rank', '#'], ['name', 'Protocol'], ['category', 'Category'], ['implied_value_usd', 'Implied value'], ['tvl_usd', 'TVL'], ['momentum', '7d']].forEach(function (c) {
      var th = el('th', null, [txt(c[1])]);
      th.style.cursor = 'pointer';
      th.addEventListener('click', function () {
        if (state.sort === c[0]) state.dir = -state.dir;
        else { state.sort = c[0]; state.dir = (c[0] === 'name' || c[0] === 'category') ? 1 : -1; }
        render();
      });
      headRow.appendChild(th);
    });
    thead.appendChild(headRow);
    table.appendChild(thead);
    var tbody = el('tbody');
    filtered.slice(0, 200).forEach(function (r) {
      var tr = el('tr', { class: 'row' });
      tr.appendChild(el('td', null, [txt(String(r.rank || ''))]));
      tr.appendChild(el('td', null, [txt(r.name || r.slug || '')]));
      tr.appendChild(el('td', null, [el('span', { class: 'badge' }, [txt(r.category || 'protocol')])]));
      tr.appendChild(el('td', { class: 'num' }, [txt(usd.format(r.implied_value_usd || 0))]));
      tr.appendChild(el('td', { class: 'num' }, [txt(usd.format(r.tvl_usd || 0))]));
      var m = el('td', { class: 'num' });
      var pct = (r.momentum || 0);
      m.appendChild(txt((pct > 0 ? '+' : '') + pct.toFixed(2) + '%'));
      if (pct < 0) m.className += ' neg';
      tr.appendChild(m);
      tr.addEventListener('click', function () { state.selected = r; render(); });
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    panel.appendChild(table);
    app.appendChild(panel);

    if (state.selected) {
      var d = state.selected;
      var dp = el('div', { class: 'panel' });
      dp.appendChild(el('h2', null, [txt(d.name || d.slug)]));
      dp.appendChild(el('p', { class: 'model' }, [txt((d.category || '') + ' · rank ' + (d.rank || '') + ' · implied ' + usd.format(d.implied_value_usd || 0))]));
      if (d.farm_steps && d.farm_steps.length) {
        var det = el('details', { class: 'farm' });
        det.appendChild(el('summary', null, [txt('Farm plan')]));
        var ol = el('ol');
        d.farm_steps.forEach(function (s) { ol.appendChild(el('li', null, [txt(s)])); });
        det.appendChild(ol);
        dp.appendChild(det);
      }
      app.appendChild(dp);
    }

    app.appendChild(el('footer', null, [txt('Static dashboard, no network. Data from data.js.')]));
  }

  render();
})();
