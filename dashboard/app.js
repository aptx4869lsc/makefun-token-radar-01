(function () {
  'use strict';
  var DATA = window.RADAR;
  if (!DATA || !document.getElementById('board')) return;
  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  var num = new Intl.NumberFormat('en-US');
  function el(tag, attrs, body) {
    var n = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    if (body) n.textContent = body;
    return n;
  }
  function money(v) { return usd.format(v); }
  function fmt(v) { return num.format(v); }

  var main = document.getElementById('board');
  main.setAttribute('aria-busy', 'false');

  var header = el('header');
  header.appendChild(el('h1', null, 'Token Radar: pre-token launch board'));
  header.appendChild(el('p', { class: 'sub' }, 'Implied value if the protocol issues a token today, ranked by the model. No issuance prediction.'));
  main.appendChild(header);

  var stats = el('div', { class: 'stats' });
  [['Protocols', DATA.count], ['Implied total', money(DATA.total_implied)]].forEach(function (pair) {
    var s = el('div', { class: 'stat' });
    s.appendChild(el('div', { class: 'k' }, pair[0]));
    s.appendChild(el('div', { class: 'v' }, pair[1]));
    stats.appendChild(s);
  });
  main.appendChild(stats);

  var state = { q: '', category: 'all', sort: 'score', dir: -1 };

  var controls = el('div', { class: 'controls' });
  var search = el('input', { type: 'search', placeholder: 'Search protocols', value: state.q });
  search.addEventListener('input', function () { state.q = search.value; render(); });
  var catSel = el('select');
  catSel.appendChild(el('option', { value: 'all' }, 'All categories'));
  var cats = {};
  DATA.rows.forEach(function (r) { cats[r.category] = 1; });
  Object.keys(cats).sort().forEach(function (c) { catSel.appendChild(el('option', { value: c }, c)); });
  catSel.addEventListener('change', function () { state.category = catSel.value; render(); });
  controls.appendChild(search);
  controls.appendChild(catSel);
  main.appendChild(controls);

  var table = el('table');
  var thead = el('thead');
  var headRow = el('tr');
  [['#', 'rank'], ['Protocol', 'name'], ['Category', 'category'], ['TVL', 'tvl'], ['Implied', 'implied_value_usd'], ['Score', 'score'], ['30d growth', 'growth_30d']].forEach(function (col) {
    var th = el('th', null, col[0]);
    th.addEventListener('click', function () {
      if (state.sort === col[1]) state.dir = -state.dir; else { state.sort = col[1]; state.dir = -1; }
      render();
    });
    headRow.appendChild(th);
  });
  thead.appendChild(headRow);
  table.appendChild(thead);
  var tbody = el('tbody');
  table.appendChild(tbody);
  main.appendChild(table);

  var detail = el('details');
  detail.appendChild(el('h2', null, 'Selected protocol'));
  var detailBody = el('div');
  detail.appendChild(detailBody);
  main.appendChild(detail);

  function filtered() {
    return DATA.rows.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.q && r.name.toLowerCase().indexOf(state.q.toLowerCase()) < 0) return false;
      return true;
    });
  }

  function render() {
    var rows = filtered().slice();
    rows.sort(function (a, b) {
      var av = a[state.sort], bv = b[state.sort];
      if (typeof av === 'string') return state.dir * av.localeCompare(bv);
      return state.dir * (av - bv);
    });
    tbody.textContent = '';
    rows.forEach(function (r) {
      var tr = el('tr');
      tr.appendChild(el('td', null, String(r.rank)));
      tr.appendChild(el('td', null, r.name));
      tr.appendChild(el('td', null, r.category));
      var tvl = el('td', { class: 'num' }, money(r.tvl));
      var imp = el('td', { class: 'num' }, money(r.implied_value_usd));
      var sc = el('td', { class: 'num' }, String(r.score));
      var gr = el('td', { class: 'num ' + (r.growth_30d >= 0 ? 'pos' : 'neg') }, (r.growth_30d >= 0 ? '+' : '') + r.growth_30d.toFixed(1) + '%');
      tr.appendChild(tvl);
      tr.appendChild(imp);
      tr.appendChild(sc);
      tr.appendChild(gr);
      tr.addEventListener('click', function () { show(r); });
      tbody.appendChild(tr);
    });
    if (!rows.length) tbody.appendChild(el('tr', null, 'No protocols match this filter.'));
  }

  function show(r) {
    detailBody.textContent = '';
    detail.open = true;
    detail.replaceChild(el('h2', null, r.name + ' — farm plan'), detail.firstChild);
    var plan = el('ul', { class: 'plan' });
    r.farm_plan.forEach(function (p) { plan.appendChild(el('li', null, p)); });
    detailBody.appendChild(plan);
    var mi = el('div', { class: 'model' });
    mi.appendChild(document.createTextNode('Model inputs: '));
    Object.keys(r.model_inputs).forEach(function (k) {
      var code = el('code', null, k + '=' + fmt(r.model_inputs[k]));
      mi.appendChild(code);
      mi.appendChild(document.createTextNode(' '));
    });
    detailBody.appendChild(mi);
  }

  render();
  main.appendChild(el('footer', null, 'Static dashboard, no network. Data from data.js written by main.ts.'));
})();
