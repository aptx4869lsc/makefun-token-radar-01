// Token Radar dashboard controller (authored rewrite, round 13). Reads window.RADAR
// from data.js, renders the ranked board, opens a per-protocol drawer with the
// farm plan, and keeps every interaction local. No framework, no network: same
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

  // ---- tiny helpers ------------------------------------------------------

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k === 'html') node.innerHTML = attrs[k];
        else if (k.slice(0, 2) === 'on' && typeof attrs[k] === 'function') {
          node.addEventListener(k.slice(2).toLowerCase(), attrs[k]);
        } else if (attrs[k] != null) node.setAttribute(k, attrs[k]);
      });
    }
    (children || []).forEach(function (c) {
      if (c == null) return;
      node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    });
    return node;
  }

  function money(n) {
    if (n == null || isNaN(n)) return '—';
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(n).toLocaleString('en-US');
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  // ---- state -------------------------------------------------------------

  var state = { filter: 'all', query: '', open: null };

  function matches(row) {
    if (state.filter !== 'all') {
      var cat = row.category || row.tags || 'other';
      if (String(cat) !== state.filter) return false;
    }
    if (state.query) {
      var q = state.query.toLowerCase();
      var hay = (row.name + ' ' + row.slug + ' ' + (row.category || '')).toLowerCase();
      if (hay.indexOf(q) < 0) return false;
    }
    return true;
  }

  // ---- board render ------------------------------------------------------

  function renderBoard() {
    app.innerHTML = '';
    var shown = rows.filter(matches);

    if (!shown.length) {
      app.appendChild(el('p', { class: 'empty' }, [
        'No protocol matches ' + (state.query || state.filter) + '.',
      ]));
      return;
    }

    var head = el('thead', null, [
      el('tr', null, [
        el('th', { text: '#' }),
        el('th', { text: 'Protocol' }),
        el('th', { text: 'Category' }),
        el('th', { class: 'num', text: 'Implied value' }),
        el('th', { class: 'num', text: 'TVL' }),
        el('th', { text: 'Farm plan' }),
      ]),
    ]);

    var body = el('tbody', null, shown.map(function (row, i) {
      var steps = row.farm_steps || [];
      var stepTxt = steps.length
        ? steps[0].slice(0, 48) + (steps[0].length > 48 ? '…' : '')
        : '—';
      return el('tr', {
        class: state.open === row.slug ? 'open' : '',
        onclick: function () { toggle(row.slug); },
      }, [
        el('td', { class: 'rank', text: String(row.rank) }),
        el('td', { class: 'name' }, [
          el('strong', { text: row.name || row.slug }),
          el('span', { class: 'slug', text: row.slug }),
        ]),
        el('td', { text: row.category || '—' }),
        el('td', { class: 'num value', text: money(row.implied_value_usd) }),
        el('td', { class: 'num', text: money(row.tvl_usd) }),
        el('td', { class: 'steps', text: stepTxt }),
      ]);
    }));

    app.appendChild(el('table', null, [head, body]));
  }

  // ---- drawer ------------------------------------------------------------

  function toggle(slug) {
    state.open = state.open === slug ? null : slug;
    renderBoard();
    renderDrawer();
  }

  function renderDrawer() {
    var drawer = document.getElementById('drawer');
    if (!drawer) return;
    drawer.innerHTML = '';
    if (!state.open) {
      drawer.className = 'drawer closed';
      return;
    }
    var row = rows.filter(function (r) { return r.slug === state.open; })[0];
    if (!row) return;

    drawer.className = 'drawer open';

    var steps = row.farm_steps || [];
    var stepNodes = steps.map(function (s, i) {
      return el('li', null, [
        el('span', { class: 'step-n', text: String(i + 1) }),
        el('span', { class: 'step-t', text: s }),
      ]);
    });

    drawer.appendChild(el('div', { class: 'd-head' }, [
      el('h2', { text: row.name || row.slug }),
      el('p', { class: 'd-sub', text: row.slug + ' · rank ' + row.rank }),
      el('button', {
        class: 'close', text: '×',
        onclick: function () { state.open = null; renderBoard(); renderDrawer(); },
      }),
    ]));

    drawer.appendChild(el('div', { class: 'd-grid' }, [
      el('div', { class: 'd-cell' }, [
        el('span', { class: 'd-label', text: 'Implied value' }),
        el('span', { class: 'd-value', text: money(row.implied_value_usd) }),
      ]),
      el('div', { class: 'd-cell' }, [
        el('span', { class: 'd-label', text: 'TVL' }),
        el('span', { class: 'd-value', text: money(row.tvl_usd) }),
      ]),
      el('div', { class: 'd-cell' }, [
        el('span', { class: 'd-label', text: 'Category' }),
        el('span', { class: 'd-value', text: row.category || '—' }),
      ]),
      el('div', { class: 'd-cell' }, [
        el('span', { class: 'd-label', text: 'Watchlist' }),
        el('span', { class: 'd-value', text: row.watchlist ? 'yes' : 'no' }),
      ]),
    ]));

    drawer.appendChild(el('h3', { class: 'd-h', text: 'Farm plan (' + steps.length + ' steps)' }));
    drawer.appendChild(el('ol', { class: 'steps' }, stepNodes));

    if (row.notes) {
      drawer.appendChild(el('p', { class: 'd-notes', html: esc(row.notes) }));
    }
  }

  // ---- controls ----------------------------------------------------------

  function renderControls() {
    var bar = document.getElementById('controls');
    if (!bar) return;
    bar.innerHTML = '';

    var cats = {};
    rows.forEach(function (r) {
      var c = r.category || 'other';
      cats[c] = (cats[c] || 0) + 1;
    });
    var catNames = Object.keys(cats).sort();

    bar.appendChild(el('input', {
      type: 'search', class: 'search', placeholder: 'Filter by name or slug…',
      value: state.query,
      oninput: function (e) { state.query = e.target.value; renderBoard(); },
    }));

    bar.appendChild(el('select', {
      class: 'filter', onchange: function (e) {
        state.filter = e.target.value; renderBoard();
      },
    }, [
      el('option', { value: 'all', text: 'All categories' }),
    ].concat(catNames.map(function (c) {
      return el('option', {
        value: c, text: c + ' (' + cats[c] + ')',
        selected: state.filter === c ? '' : null,
      });
    }))));

    bar.appendChild(el('span', { class: 'count', text: rows.length + ' protocols' }));
  }

  // ---- model note --------------------------------------------------------

  function renderModel() {
    var note = document.getElementById('model-note');
    if (!note) return;
    var bits = [];
    if (model.name) bits.push(model.name);
    if (model.weights) {
      var w = model.weights;
      bits.push(
        'tvl ' + (w.tvl || 0).toFixed(2) +
        ' · age ' + (w.age || 0).toFixed(2) +
        ' · watch ' + (w.watch || 0).toFixed(2)
      );
    }
    if (model.formula) bits.push(model.formula);
    note.textContent = bits.join(' — ');
  }

  // ---- boot --------------------------------------------------------------

  renderControls();
  renderBoard();
  renderDrawer();
  renderModel();

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && state.open) {
      state.open = null; renderBoard(); renderDrawer();
    }
  });
})();
