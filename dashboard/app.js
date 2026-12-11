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

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k.slice(0, 2) === 'on' && typeof attrs[k] === 'function') {
          node.addEventListener(k.slice(2).toLowerCase(), attrs[k]);
        } else if (attrs[k] != null) node.setAttribute(k, attrs[k]);
      });
    }
    (children || []).forEach(function (c) { node.appendChild(c); });
    return node;
  }

  function money(n) {
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + n;
  }

  function slugOf(s) {
    return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  }

  // ---- state -------------------------------------------------------------

  var state = {
    filter: 'all',
    query: '',
    sort: 'rank',
    open: null
  };

  // ---- board rendering ---------------------------------------------------

  function visibleRows() {
    var q = state.query.trim().toLowerCase();
    var out = rows.filter(function (r) {
      if (state.filter === 'watchlist' && !r.watchlist) return false;
      if (state.filter === 'farmable' && !r.farmable) return false;
      if (!q) return true;
      return (r.name || '').toLowerCase().indexOf(q) >= 0 ||
             (r.slug || '').toLowerCase().indexOf(q) >= 0 ||
             (r.category || '').toLowerCase().indexOf(q) >= 0;
    });
    return out;
  }

  function renderBoard() {
    app.innerHTML = '';
    var list = visibleRows();

    if (!list.length) {
      app.appendChild(el('p', { class: 'empty', text: 'No protocol matches that filter.' }));
      return;
    }

    var table = el('table', { class: 'board' });
    var thead = el('thead');
    var headRow = el('tr');
    [['#', 60], ['Protocol', null], ['Category', null], ['TVL', null], ['Implied value', null], ['Farm', null]].forEach(function (c) {
      headRow.appendChild(el('th', { text: c[0] }));
    });
    thead.appendChild(headRow);
    table.appendChild(thead);

    var tbody = el('tbody');
    list.forEach(function (r) {
      var tr = el('tr', {
        class: r.watchlist ? 'row watch' : 'row',
        onclick: function () { toggleDrawer(r.slug); }
      });
      tr.appendChild(el('td', { class: 'rank', text: String(r.rank) }));
      tr.appendChild(el('td', { class: 'name' }, [
        el('span', { class: 'pname', text: r.name || r.slug }),
        r.watchlist ? el('span', { class: 'tag', text: 'watch' }) : null
      ].filter(Boolean)));
      tr.appendChild(el('td', { class: 'cat', text: r.category || '—' }));
      tr.appendChild(el('td', { class: 'tvl', text: money(r.tvl_usd || 0) }));
      tr.appendChild(el('td', { class: 'value', text: money(r.implied_value_usd || 0) }));
      tr.appendChild(el('td', { class: 'farm', text: (r.farm_steps || []).length + ' steps' }));
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    app.appendChild(table);
  }

  // ---- drawer ------------------------------------------------------------

  function toggleDrawer(slug) {
    state.open = state.open === slug ? null : slug;
    renderDrawer();
  }

  function renderDrawer() {
    var existing = document.getElementById('drawer');
    if (existing) existing.remove();
    if (state.open == null) return;

    var r = rows.filter(function (x) { return x.slug === state.open; })[0];
    if (!r) return;

    var drawer = el('aside', { id: 'drawer', class: 'drawer open' });
    var close = el('button', { class: 'close', text: '×', onclick: function () { state.open = null; renderDrawer(); } });

    drawer.appendChild(el('header', {}, [
      el('h2', { text: r.name || r.slug }),
      el('p', { class: 'sub', text: r.slug + ' · ' + (r.category || 'uncategorized') }),
      close
    ]));

    drawer.appendChild(el('div', { class: 'metrics' }, [
      metric('Implied value', money(r.implied_value_usd || 0)),
      metric('TVL', money(r.tvl_usd || 0)),
      metric('Rank', '#' + r.rank),
      metric('Farm steps', String((r.farm_steps || []).length))
    ]));

    var steps = r.farm_steps || [];
    if (steps.length) {
      drawer.appendChild(el('h3', { text: 'Farm plan' }));
      var ol = el('ol', { class: 'steps' });
      steps.forEach(function (s) {
        ol.appendChild(el('li', { text: s }));
      });
      drawer.appendChild(ol);
    }

    document.body.appendChild(drawer);
  }

  function metric(label, value) {
    return el('div', { class: 'metric' }, [
      el('span', { class: 'mlabel', text: label }),
      el('span', { class: 'mvalue', text: value })
    ]);
  }

  // ---- controls ---------------------------------------------------------

  function renderControls() {
    var bar = document.getElementById('controls');
    if (!bar) return;
    bar.innerHTML = '';

    var filters = [
      ['all', 'All protocols'],
      ['watchlist', 'Watchlist only'],
      ['farmable', 'Farmable']
    ];
    filters.forEach(function (f) {
      var b = el('button', {
        class: state.filter === f[0] ? 'chip on' : 'chip',
        text: f[1],
        onclick: function () { state.filter = f[0]; renderControls(); renderBoard(); }
      });
      bar.appendChild(b);
    });

    var search = el('input', {
      class: 'search',
      type: 'search',
      placeholder: 'Search name or slug…',
      value: state.query,
      oninput: function (e) { state.query = e.target.value; renderBoard(); }
    });
    bar.appendChild(search);
  }

  // ---- model note --------------------------------------------------------

  function renderModel() {
    var note = document.getElementById('model-note');
    if (!note) return;
    note.innerHTML = '';
    var lines = [];
    if (model.description) lines.push(model.description);
    if (model.formula) lines.push('Formula: ' + model.formula);
    if (model.caveat) lines.push(model.caveat);
    if (!lines.length) lines.push('Implied value is the entry\'s own claim from the sealed snapshot; it is not a make.fun claim.');
    lines.forEach(function (l) {
      note.appendChild(el('p', { text: l }));
    });
  }

  // ---- boot -------------------------------------------------------------

  renderControls();
  renderModel();
  renderBoard();
  renderDrawer();
})();
