// Token Radar dashboard controller (authored rewrite, round 23). Reads window.RADAR
// from data.js, renders the ranked board, opens a per-protocol drawer with the
// farm plan, and keeps every interaction local. No framework, no network.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA || !DATA.board || !DATA.board.rows) return;

  var app = document.getElementById('board');
  if (!app) return;

  var rows = DATA.board.rows;
  var radar = DATA.radar || {};
  var model = DATA.model || {};

  // ---- tiny helpers -------------------------------------------------------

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
    n = Number(n) || 0;
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + n.toFixed(0);
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function slugify(s) {
    return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  }

  // ---- state --------------------------------------------------------------

  var state = { filter: 'all', query: '', open: null };

  var filters = ['all', 'watchlist', 'defi', 'game', 'ai', 'infra'];

  function matches(row) {
    if (state.filter !== 'all' && String(row.category || '').toLowerCase() !== state.filter &&
        !(state.filter === 'watchlist' && row.watchlist)) return false;
    if (state.query) {
      var q = state.query.toLowerCase();
      var hay = (row.name + ' ' + row.slug + ' ' + (row.category || '')).toLowerCase();
      if (hay.indexOf(q) < 0) return false;
    }
    return true;
  }

  // ---- board rendering -----------------------------------------------------

  function renderBoard() {
    app.innerHTML = '';
    var visible = rows.filter(matches);

    var head = el('thead', {}, [
      el('tr', {}, [
        el('th', { text: '#' }),
        el('th', { text: 'Protocol' }),
        el('th', { text: 'Category' }),
        el('th', { class: 'num', text: 'Implied value' }),
        el('th', { class: 'num', text: 'TVL' }),
        el('th', { class: 'num', text: 'Watch' })
      ])
    ]);

    var body = el('tbody', {});
    visible.forEach(function (row) {
      var tr = el('tr', {
        class: 'row' + (row.watchlist ? ' watched' : ''),
        onclick: function () { toggleDrawer(row.slug); }
      }, [
        el('td', { class: 'rank', text: String(row.rank) }),
        el('td', {}, [
          el('div', { class: 'pname', text: row.name || row.slug }),
          el('div', { class: 'pslug', text: row.slug })
        ]),
        el('td', { text: row.category || '—' }),
        el('td', { class: 'num val', text: money(row.implied_value_usd) }),
        el('td', { class: 'num', text: money(row.tvl_usd) }),
        el('td', { class: 'num', text: row.watchlist ? 'yes' : 'no' })
      ]);
      body.appendChild(tr);
    });

    if (!visible.length) {
      body.appendChild(el('tr', {}, [
        el('td', { colspan: 6, class: 'empty', text: 'No protocol matches this filter.' })
      ]));
    }

    var table = el('table', {}, [head, body]);
    app.appendChild(table);

    var foot = el('div', { class: 'foot' }, [
      el('span', { text: visible.length + ' of ' + rows.length + ' protocols' }),
      el('span', { text: 'Total implied value: ' + money(visible.reduce(function (a, r) { return a + (r.implied_value_usd || 0); }, 0)) })
    ]);
    app.appendChild(foot);
  }

  // ---- drawer -------------------------------------------------------------

  function toggleDrawer(slug) {
    state.open = state.open === slug ? null : slug;
    renderDrawer();
  }

  function renderDrawer() {
    var drawer = document.getElementById('drawer');
    if (!drawer) return;
    drawer.innerHTML = '';
    if (!state.open) { drawer.className = 'drawer closed'; return; }

    var row = rows.filter(function (r) { return r.slug === state.open; })[0];
    if (!row) { drawer.className = 'drawer closed'; return; }

    var steps = row.farm_steps || [];
    var stepNodes = steps.map(function (s, i) {
      return el('li', { class: 'step' }, [
        el('span', { class: 'step-n', text: String(i + 1) }),
        el('span', { class: 'step-t', text: s })
      ]);
    });

    drawer.className = 'drawer open';
    drawer.appendChild(el('div', { class: 'dhead' }, [
      el('button', { class: 'close', text: '×', onclick: function () { state.open = null; renderDrawer(); } }),
      el('h2', { text: row.name || row.slug }),
      el('div', { class: 'dsub', text: row.slug + ' · rank ' + row.rank })
    ]));

    drawer.appendChild(el('div', { class: 'dgrid' }, [
      el('div', { class: 'dcell' }, [el('span', { class: 'dl', text: 'Implied value' }), el('span', { class: 'dv', text: money(row.implied_value_usd) })]),
      el('div', { class: 'dcell' }, [el('span', { class: 'dl', text: 'TVL' }), el('span', { class: 'dv', text: money(row.tvl_usd) })]),
      el('div', { class: 'dcell' }, [el('span', { class: 'dl', text: 'Category' }), el('span', { class: 'dv', text: row.category || '—' })]),
      el('div', { class: 'dcell' }, [el('span', { class: 'dl', text: 'Watchlist' }), el('span', { class: 'dv', text: row.watchlist ? 'yes' : 'no' })])
    ]));

    drawer.appendChild(el('h3', { class: 'plan-h', text: 'Farm plan' }));
    drawer.appendChild(el('ol', { class: 'steps' }, stepNodes));
    drawer.appendChild(el('p', { class: 'disclaimer', text: 'Implied value is this board\'s own claim from the sealed snapshot; it is not a prediction of issuance.' }));
  }

  // ---- controls -----------------------------------------------------------

  function renderControls() {
    var bar = document.getElementById('controls');
    if (!bar) return;
    bar.innerHTML = '';

    var chips = filters.map(function (f) {
      return el('button', {
        class: 'chip' + (state.filter === f ? ' active' : ''),
        text: f,
        onclick: function () { state.filter = f; renderBoard(); renderControls(); }
      });
    });
    bar.appendChild(el('div', { class: 'chips' }, chips));

    var search = el('input', {
      class: 'search',
      type: 'search',
      placeholder: 'Search protocol or slug…',
      value: state.query,
      oninput: function (e) { state.query = e.target.value; renderBoard(); }
    });
    bar.appendChild(search);
  }

  // ---- model note ---------------------------------------------------------

  function renderModel() {
    var note = document.getElementById('model-note');
    if (!note) return;
    note.innerHTML = '';
    var lines = [];
    if (model.description) lines.push(model.description);
    if (model.weights) {
      Object.keys(model.weights).forEach(function (k) {
        lines.push(k + ': ' + model.weights[k]);
      });
    }
    if (radar.watchlist) lines.push('Watchlist: ' + radar.watchlist.length + ' protocols');
    lines.forEach(function (l) { note.appendChild(el('p', { text: l })); });
  }

  // ---- boot ---------------------------------------------------------------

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
