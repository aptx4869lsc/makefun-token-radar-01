// Token Radar dashboard controller (authored rewrite). Reads window.RADAR from
// data.js, renders the ranked board, opens a per-protocol drawer with the farm
// plan, and keeps every interaction local. No framework, no network: same
// data.js in, same DOM out.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA || !DATA.board || !DATA.board.rows) return;

  var app = document.getElementById('board');
  if (!app) return;

  var rows = DATA.board.rows;
  var radar = DATA.radar || {};
  var model = DATA.model || {};

  // ---- helpers ----------------------------------------------------------

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function money(n) {
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + n.toLocaleString('en-US');
  }

  function esc(s) {
    var d = document.createElement('div');
    d.textContent = s == null ? '' : String(s);
    return d.innerHTML;
  }

  function slugify(s) {
    return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  }

  // ---- state ------------------------------------------------------------

  var state = {
    query: '',
    cat: 'all',
    sort: 'value',
    open: null
  };

  var cats = ['all'];
  rows.forEach(function (r) {
    var c = r.category || 'other';
    if (cats.indexOf(c) < 0) cats.push(c);
  });

  // ---- filtering + sorting ----------------------------------------------

  function visible() {
    var q = state.query.trim().toLowerCase();
    var out = rows.filter(function (r) {
      if (state.cat !== 'all' && (r.category || 'other') !== state.cat) return false;
      if (!q) return true;
      var hay = (r.slug + ' ' + (r.name || '') + ' ' + (r.category || '')).toLowerCase();
      return hay.indexOf(q) >= 0;
    });
    out.sort(function (a, b) {
      if (state.sort === 'name') return (a.name || '').localeCompare(b.name || '');
      if (state.sort === 'tvl') return (b.tvl_usd || 0) - (a.tvl_usd || 0);
      return (b.implied_value_usd || 0) - (a.implied_value_usd || 0);
    });
    return out;
  }

  // ---- board rendering ---------------------------------------------------

  function renderBoard() {
    app.innerHTML = '';
    var list = visible();

    var head = el('div', 'row head');
    head.appendChild(el('span', 'c-rank', '#'));
    head.appendChild(el('span', 'c-name', 'Protocol'));
    head.appendChild(el('span', 'c-cat', 'Category'));
    head.appendChild(el('span', 'c-tvl', 'TVL'));
    head.appendChild(el('span', 'c-val', 'Implied value'));
    app.appendChild(head);

    if (!list.length) {
      var empty = el('div', 'empty', 'No protocol matches this filter.');
      app.appendChild(empty);
      return;
    }

    list.forEach(function (r) {
      var row = el('div', 'row' + (state.open === r.slug ? ' open' : ''));
      row.dataset.slug = r.slug;

      var rank = el('span', 'c-rank', String(r.rank));
      rank.classList.add(r.rank <= 3 ? 'top' : '');
      row.appendChild(rank);

      var name = el('span', 'c-name');
      var a = el('a', 'name-link', r.name || r.slug);
      a.href = '#' + encodeURIComponent(r.slug);
      a.dataset.slug = r.slug;
      name.appendChild(a);
      if (r.watchlist) name.appendChild(el('span', 'tag', 'watch'));
      row.appendChild(name);

      row.appendChild(el('span', 'c-cat', r.category || 'other'));
      row.appendChild(el('span', 'c-tvl', money(r.tvl_usd || 0)));
      row.appendChild(el('span', 'c-val', money(r.implied_value_usd || 0)));

      row.addEventListener('click', function (e) {
        if (e.target.classList.contains('name-link')) return;
        toggle(r.slug);
      });
      app.appendChild(row);
    });
  }

  // ---- drawer -----------------------------------------------------------

  function toggle(slug) {
    state.open = state.open === slug ? null : slug;
    renderBoard();
    renderDrawer();
  }

  function renderDrawer() {
    var d = document.getElementById('drawer');
    if (!d) return;
    d.innerHTML = '';
    if (!state.open) {
      d.classList.remove('show');
      return;
    }
    var r = rows.filter(function (x) { return x.slug === state.open; })[0];
    if (!r) { state.open = null; d.classList.remove('show'); return; }

    var body = el('div', 'drawer-body');
    body.appendChild(el('h2', '', r.name || r.slug));
    body.appendChild(el('p', 'sub', r.slug + (r.watchlist ? ' · watchlist' : '')));

    var facts = el('div', 'facts');
    [['Implied value', money(r.implied_value_usd || 0)],
     ['TVL', money(r.tvl_usd || 0)],
     ['Category', r.category || 'other'],
     ['Age (days)', r.age_days || 0]].forEach(function (kv) {
      var line = el('div', 'fact');
      line.appendChild(el('span', 'k', kv[0]));
      line.appendChild(el('span', 'v', kv[1]));
      facts.appendChild(line);
    });
    body.appendChild(facts);

    body.appendChild(el('h3', '', 'Farm plan'));
    var steps = r.farm_steps || [];
    steps.forEach(function (s, i) {
      var li = el('li', '', (i + 1) + '. ' + s);
      body.appendChild(li);
    });
    if (!steps.length) body.appendChild(el('p', 'muted', 'No steps published.'));

    d.appendChild(body);
    d.classList.add('show');
  }

  // ---- controls ---------------------------------------------------------

  function renderControls() {
    var bar = document.getElementById('controls');
    if (!bar) return;
    bar.innerHTML = '';

    var search = document.createElement('input');
    search.type = 'search';
    search.placeholder = 'Filter protocols…';
    search.value = state.query;
    search.addEventListener('input', function () {
      state.query = search.value;
      renderBoard();
    });
    bar.appendChild(search);

    cats.forEach(function (c) {
      var b = el('button', 'chip' + (state.cat === c ? ' on' : ''), c);
      b.addEventListener('click', function () {
        state.cat = c;
        renderControls();
        renderBoard();
      });
      bar.appendChild(b);
    });

    var sortSel = document.createElement('select');
    [['value', 'Value'], ['tvl', 'TVL'], ['name', 'Name']].forEach(function (o) {
      var opt = document.createElement('option');
      opt.value = o[0]; opt.textContent = o[1];
      if (state.sort === o[0]) opt.selected = true;
      sortSel.appendChild(opt);
    });
    sortSel.addEventListener('change', function () {
      state.sort = sortSel.value;
      renderBoard();
    });
    bar.appendChild(sortSel);

    var count = el('span', 'count', visible().length + ' / ' + rows.length);
    bar.appendChild(count);
  }

  // ---- model note -------------------------------------------------------

  function renderModel() {
    var m = document.getElementById('model');
    if (!m) return;
    m.innerHTML = '';
    var bits = [];
    if (model.description) bits.push(model.description);
    if (model.formula) bits.push(model.formula);
    if (model.disclaimer) bits.push(model.disclaimer);
    if (!bits.length) bits.push('Implied value is the entry\'s own claim from the snapshot; it is not a make.fun forecast.');
    m.appendChild(el('p', '', bits.join(' ')));
  }

  // ---- boot -------------------------------------------------------------

  renderControls();
  renderBoard();
  renderDrawer();
  renderModel();

  document.addEventListener('click', function (e) {
    if (e.target.classList && e.target.classList.contains('name-link')) {
      e.preventDefault();
      toggle(e.target.dataset.slug);
    }
    if (e.target.id === 'scrim' || e.target.classList.contains('close')) {
      state.open = null;
      renderBoard();
      renderDrawer();
    }
  });
})();
