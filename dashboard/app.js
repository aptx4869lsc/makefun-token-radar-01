// Token Radar dashboard controller. Reads window.RADAR from data.js, renders the
// ranked board, opens a per-protocol drawer with the farm plan, and keeps every
// interaction local. No framework, no network: same data.js in, same DOM out.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA || !DATA.board || !DATA.board.rows) return;

  var app = document.getElementById('board');
  if (!app) return;

  var rows = DATA.board.rows;
  var radar = DATA.radar || {};
  var model = DATA.model || {};

  // ---- helpers ---------------------------------------------------------------

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) {
      for (var k in attrs) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k === 'html') node.innerHTML = attrs[k];
        else if (k.slice(0, 2) === 'on' && typeof attrs[k] === 'function') {
          node.addEventListener(k.slice(2).toLowerCase(), attrs[k]);
        } else if (attrs[k] != null) node.setAttribute(k, attrs[k]);
      }
    }
    if (children) {
      if (!Array.isArray(children)) children = [children];
      children.forEach(function (c) {
        if (c == null) return;
        node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
      });
    }
    return node;
  }

  function money(n) {
    if (n == null || isNaN(n)) return '—';
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(n).toLocaleString();
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // ---- state -----------------------------------------------------------------

  var state = {
    query: '',
    category: 'all',
    watchlistOnly: false,
    sort: 'rank',
    page: 1,
    perPage: 40,
    openSlug: null
  };

  var categories = [];
  rows.forEach(function (r) {
    if (r.category && categories.indexOf(r.category) < 0) categories.push(r.category);
  });
  categories.sort();

  // ---- filtering + sorting ---------------------------------------------------

  function visibleRows() {
    var q = state.query.trim().toLowerCase();
    var out = rows.filter(function (r) {
      if (state.watchlistOnly && !r.watchlist) return false;
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (!q) return true;
      return (r.slug || '').toLowerCase().indexOf(q) >= 0 ||
             (r.name || '').toLowerCase().indexOf(q) >= 0;
    });
    out.sort(function (a, b) {
      if (state.sort === 'value') return b.implied_value_usd - a.implied_value_usd;
      if (state.sort === 'name') return (a.name || '').localeCompare(b.name || '');
      return a.rank - b.rank;
    });
    return out;
  }

  // ---- board rendering --------------------------------------------------------

  function renderBoard() {
    app.innerHTML = '';
    var list = visibleRows();
    var pages = Math.max(1, Math.ceil(list.length / state.perPage));
    if (state.page > pages) state.page = pages;
    var start = (state.page - 1) * state.perPage;
    var slice = list.slice(start, start + state.perPage);

    var head = el('thead', {}, [
      el('tr', {}, [
        el('th', { text: '#' }),
        el('th', { text: 'Protocol' }),
        el('th', { text: 'Category' }),
        el('th', { class: 'num', text: 'Implied value' }),
        el('th', { class: 'num', text: 'TVL' }),
        el('th', { text: 'Farm plan' })
      ])
    ]);

    var body = el('tbody', {}, slice.map(function (r) {
      return el('tr', { class: 'row', 'data-slug': r.slug }, [
        el('td', { class: 'rank', text: String(r.rank) }),
        el('td', {}, [
          el('div', { class: 'name', text: r.name || r.slug }),
          el('div', { class: 'slug', text: r.slug })
        ]),
        el('td', { text: r.category || '—' }),
        el('td', { class: 'num value', text: money(r.implied_value_usd) }),
        el('td', { class: 'num', text: money(r.tvl_usd) }),
        el('td', { class: 'steps', text: (r.farm_steps || []).length + ' steps' })
      ]);
    }));

    var table = el('table', {}, [head, body]);
    app.appendChild(table);

    // pagination
    if (pages > 1) {
      var nav = el('div', { class: 'pager' }, [
        el('button', {
          text: '‹ Prev', disabled: state.page <= 1,
          onclick: function () { state.page--; renderBoard(); }
        }),
        el('span', { class: 'pager-info', text: 'page ' + state.page + ' / ' + pages + ' · ' + list.length + ' rows' }),
        el('button', {
          text: 'Next ›', disabled: state.page >= pages,
          onclick: function () { state.page++; renderBoard(); }
        })
      ]);
      app.appendChild(nav);
    }
  }

  // ---- drawer (farm plan) ----------------------------------------------------

  function openDrawer(r) {
    state.openSlug = r.slug;
    var drawer = document.getElementById('drawer');
    if (!drawer) return;
    drawer.innerHTML = '';
    drawer.setAttribute('aria-hidden', 'false');

    var steps = r.farm_steps || [];
    var stepNodes = steps.map(function (s, i) {
      return el('li', { class: 'step' }, [
        el('div', { class: 'step-n', text: String(i + 1) }),
        el('div', { class: 'step-body', text: s })
      ]);
    });

    drawer.appendChild(el('div', { class: 'drawer-head' }, [
      el('h2', { text: r.name || r.slug }),
      el('div', { class: 'drawer-sub', text: r.slug + ' · rank ' + r.rank }),
      el('button', { class: 'close', text: '×', onclick: closeDrawer })
    ]));

    drawer.appendChild(el('div', { class: 'drawer-grid' }, [
      el('div', { class: 'kv', text: 'Implied value: ' + money(r.implied_value_usd) }),
      el('div', { class: 'kv', text: 'TVL: ' + money(r.tvl_usd) }),
      el('div', { class: 'kv', text: 'Category: ' + (r.category || '—') }),
      el('div', { class: 'kv', text: 'Watchlist: ' + (r.watchlist ? 'yes' : 'no') })
    ]));

    drawer.appendChild(el('h3', { class: 'steps-title', text: 'Farm plan (' + steps.length + ')' }));
    drawer.appendChild(el('ol', { class: 'steps' }, stepNodes));

    document.body.classList.add('drawer-open');
  }

  function closeDrawer() {
    state.openSlug = null;
    var drawer = document.getElementById('drawer');
    if (drawer) {
      drawer.innerHTML = '';
      drawer.setAttribute('aria-hidden', 'true');
    }
    document.body.classList.remove('drawer-open');
  }

  // ---- toolbar ---------------------------------------------------------------

  function renderToolbar() {
    var bar = document.getElementById('toolbar');
    if (!bar) return;
    bar.innerHTML = '';

    bar.appendChild(el('input', {
      id: 'q', type: 'search', placeholder: 'Filter by name or slug…',
      value: state.query,
      oninput: function (e) { state.query = e.target.value; state.page = 1; renderBoard(); }
    }));

    var catSel = el('select', {
      onchange: function (e) { state.category = e.target.value; state.page = 1; renderBoard(); }
    });
    catSel.appendChild(el('option', { value: 'all', text: 'All categories' }));
    categories.forEach(function (c) {
      catSel.appendChild(el('option', { value: c, text: c, selected: state.category === c }));
    });
    bar.appendChild(catSel);

    bar.appendChild(el('button', {
      class: state.watchlistOnly ? 'on' : '',
      text: 'Watchlist only',
      onclick: function () { state.watchlistOnly = !state.watchlistOnly; state.page = 1; renderToolbar(); renderBoard(); }
    }));

    var sortSel = el('select', {
      onchange: function (e) { state.sort = e.target.value; state.page = 1; renderBoard(); }
    });
    [['rank', 'Rank'], ['value', 'Value'], ['name', 'Name']].forEach(function (o) {
      sortSel.appendChild(el('option', { value: o[0], text: o[1], selected: state.sort === o[0] }));
    });
    bar.appendChild(sortSel);
  }

  // ---- model note ------------------------------------------------------------

  function renderModelNote() {
    var note = document.getElementById('model-note');
    if (!note) return;
    note.innerHTML = '';
    var lines = [];
    if (model.description) lines.push(model.description);
    if (model.formula) lines.push('Formula: ' + model.formula);
    if (model.caps) lines.push('Caps: ' + JSON.stringify(model.caps));
    if (!lines.length && radar.model) lines.push(radar.model);
    lines.forEach(function (l) { note.appendChild(el('p', { text: l })); });
  }

  // ---- wiring ----------------------------------------------------------------

  app.addEventListener('click', function (e) {
    var tr = e.target.closest('tr.row');
    if (!tr) return;
    var slug = tr.getAttribute('data-slug');
    var r = rows.filter(function (x) { return x.slug === slug; })[0];
    if (r) openDrawer(r);
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') closeDrawer();
  });

  var overlay = document.getElementById('overlay');
  if (overlay) overlay.addEventListener('click', closeDrawer);

  renderToolbar();
  renderModelNote();
  renderBoard();
}());
