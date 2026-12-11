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

  // ---- helpers -----------------------------------------------------------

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
    return '$' + n.toFixed(0);
  }

  function slugify(s) {
    return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  }

  function esc(s) {
    var d = document.createElement('div');
    d.textContent = String(s == null ? '' : s);
    return d.innerHTML;
  }

  // ---- state -------------------------------------------------------------

  var state = {
    filter: 'all',
    query: '',
    sort: 'rank',
    open: null
  };

  var filters = [
    { key: 'all', label: 'All protocols' },
    { key: 'watchlist', label: 'Watchlist' },
    { key: 'defi', label: 'DeFi' },
    { key: 'lending', label: 'Lending' },
    { key: 'dex', label: 'DEX' },
    { key: 'bridge', label: 'Bridge' },
    { key: 'other', label: 'Other' }
  ];

  // ---- rendering: board ---------------------------------------------------

  function categoryOf(row) {
    var c = String(row.category || 'other').toLowerCase();
    if (c === 'lending' || c === 'dex' || c === 'bridge' || c === 'defi') return c;
    return 'other';
  }

  function visibleRows() {
    var q = state.query.trim().toLowerCase();
    var out = rows.filter(function (r) {
      if (state.filter === 'watchlist' && !r.watchlist) return false;
      if (state.filter !== 'all' && state.filter !== 'watchlist' && categoryOf(r) !== state.filter) return false;
      if (!q) return true;
      return (r.slug || '').toLowerCase().indexOf(q) >= 0 ||
        (r.name || '').toLowerCase().indexOf(q) >= 0;
    });
    if (state.sort === 'value') {
      out.sort(function (a, b) { return b.implied_value_usd - a.implied_value_usd; });
    } else if (state.sort === 'name') {
      out.sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); });
    }
    return out;
  }

  function renderBoard() {
    app.innerHTML = '';
    var list = visibleRows();

    if (!list.length) {
      app.appendChild(el('p', 'empty', 'No protocol matches this filter.'));
      return;
    }

    var head = el('div', 'row head');
    head.appendChild(el('span', 'c-rank', '#'));
    head.appendChild(el('span', 'c-name', 'Protocol'));
    head.appendChild(el('span', 'c-cat', 'Category'));
    head.appendChild(el('span', 'c-tvl', 'TVL'));
    head.appendChild(el('span', 'c-val', 'Implied value'));
    head.appendChild(el('span', 'c-farm', 'Farm plan'));
    app.appendChild(head);

    list.forEach(function (r) {
      var row = el('div', 'row' + (r.watchlist ? ' watch' : '') + (state.open === r.slug ? ' open' : ''));
      row.dataset.slug = r.slug;

      var rankCell = el('span', 'c-rank', String(r.rank));
      if (r.watchlist) rankCell.appendChild(el('i', 'dot', '●'));
      row.appendChild(rankCell);

      var nameCell = el('span', 'c-name');
      nameCell.appendChild(el('strong', null, r.name || r.slug));
      nameCell.appendChild(el('small', 'slug', r.slug));
      row.appendChild(nameCell);

      row.appendChild(el('span', 'c-cat', r.category || 'other'));
      row.appendChild(el('span', 'c-tvl', money(r.tvl_usd || 0)));
      row.appendChild(el('span', 'c-val', money(r.implied_value_usd)));

      var farmCell = el('span', 'c-farm');
      var steps = r.farm_steps || [];
      farmCell.textContent = steps.length + ' steps';
      row.appendChild(farmCell);

      row.addEventListener('click', function () { toggleRow(r.slug); });
      app.appendChild(row);
    });
  }

  // ---- rendering: drawer -------------------------------------------------

  function toggleRow(slug) {
    state.open = state.open === slug ? null : slug;
    renderBoard();
    renderDrawer();
  }

  function renderDrawer() {
    var drawer = document.getElementById('drawer');
    if (!drawer) return;
    drawer.innerHTML = '';
    if (!state.open) {
      drawer.appendChild(el('p', 'hint', 'Pick a protocol to read its farm plan.'));
      return;
    }
    var r = rows.filter(function (x) { return x.slug === state.open; })[0];
    if (!r) return;

    var card = el('div', 'card');
    card.appendChild(el('h2', null, r.name || r.slug));
    card.appendChild(el('p', 'sub', r.slug + ' · rank ' + r.rank + ' · ' + (r.category || 'other')));

    var stats = el('div', 'stats');
    stats.appendChild(stat('Implied value', money(r.implied_value_usd)));
    stats.appendChild(stat('TVL', money(r.tvl_usd || 0)));
    stats.appendChild(stat('Age', (r.age_days || 0) + ' days'));
    stats.appendChild(stat('Watchlist', r.watchlist ? 'yes' : 'no'));
    card.appendChild(stats);

    var h = el('h3', null, 'Farm plan');
    card.appendChild(h);
    var steps = r.farm_steps || [];
    steps.forEach(function (s, i) {
      var li = el('li', null, (i + 1) + '. ' + s));
      card.appendChild(li);
    });
    if (!steps.length) card.appendChild(el('p', 'empty', 'No plan published.'));

    var note = el('p', 'note', 'Implied value is this board\'s own claim from the snapshot record; it is not a prediction of issuance.');
    card.appendChild(note);

    drawer.appendChild(card);
  }

  function stat(label, value) {
    var box = el('div', 'stat');
    box.appendChild(el('span', 'k', label));
    box.appendChild(el('span', 'v', value));
    return box;
  }

  // ---- rendering: model card ---------------------------------------------

  function renderModel() {
    var host = document.getElementById('model');
    if (!host) return;
    host.innerHTML = '';
    var m = model;
    if (!m) return;
    var items = [
      ['Snapshot', m.snapshot || '—'],
      ['Protocols', String(m.protocols || 0)],
      ['Ranked', String(m.ranked || 0)],
      ['Watchlist', String(m.watchlist || 0)],
      ['Value basis', m.value_basis || 'record'],
      ['Farm plan', m.farm_basis || 'record']
    ];
    items.forEach(function (kv) {
      var d = el('div', 'mrow');
      d.appendChild(el('span', 'k', kv[0]));
      d.appendChild(el('span', 'v', kv[1]));
      host.appendChild(d);
    });
  }

  // ---- controls ----------------------------------------------------------

  function renderControls() {
    var bar = document.getElementById('controls');
    if (!bar) return;
    bar.innerHTML = '';

    filters.forEach(function (f) {
      var b = el('button', 'chip' + (state.filter === f.key ? ' on' : ''), f.label);
      b.type = 'button';
      b.addEventListener('click', function () {
        state.filter = f.key;
        renderControls();
        renderBoard();
      });
      bar.appendChild(b);
    });

    var search = document.getElementById('search');
    if (search) {
      search.value = state.query;
      search.addEventListener('input', function () {
        state.query = search.value;
        renderBoard();
      });
    }

    var sortSel = document.getElementById('sort');
    if (sortSel) {
      sortSel.value = state.sort;
      sortSel.addEventListener('change', function () {
        state.sort = sortSel.value;
        renderBoard();
      });
    }
  }

  // ---- boot --------------------------------------------------------------

  function boot() {
    renderControls();
    renderBoard();
    renderDrawer();
    renderModel();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
