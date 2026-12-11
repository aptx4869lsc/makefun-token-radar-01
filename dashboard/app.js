// Token launch radar dashboard controller (authored rewrite, round 18).
// Reads window.RADAR from data.js, renders the ranked board, opens a per-protocol
// drawer with the farm plan, and keeps every interaction local. No framework,
// no network, no build step. Pure DOM + a tiny state machine.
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
        else if (k === 'html') node.innerHTML = attrs[k];
        else node.setAttribute(k, attrs[k]);
      });
    }
    if (children) {
      (Array.isArray(children) ? children : [children]).forEach(function (c) {
        if (c == null) return;
        node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
      });
    }
    return node;
  }

  function money(n) {
    n = Number(n) || 0;
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(n);
  }

  function slugSet() {
    var s = {};
    rows.forEach(function (r) { s[r.slug] = true; });
    return s;
  }

  // ---- state --------------------------------------------------------------
  var state = {
    query: '',
    category: 'all',
    sort: 'rank',
    open: null
  };

  var categories = ['all'];
  rows.forEach(function (r) {
    var c = r.category || 'uncategorized';
    if (categories.indexOf(c) < 0) categories.push(c);
  });

  // ---- filtering + sorting ------------------------------------------------
  function visibleRows() {
    var q = state.query.trim().toLowerCase();
    var out = rows.filter(function (r) {
      if (state.category !== 'all' && (r.category || 'uncategorized') !== state.category) return false;
      if (!q) return true;
      var hay = (r.slug + ' ' + (r.name || '') + ' ' + (r.category || '')).toLowerCase();
      return hay.indexOf(q) >= 0;
    });
    out.sort(function (a, b) {
      if (state.sort === 'value') return (b.implied_value_usd || 0) - (a.implied_value_usd || 0);
      if (state.sort === 'name') return (a.name || a.slug).localeCompare(b.name || b.slug);
      return (a.rank || 0) - (b.rank || 0);
    });
    return out;
  }

  // ---- board rendering ----------------------------------------------------
  function renderBoard() {
    app.innerHTML = '';
    var list = visibleRows();

    var head = el('thead', null, [
      el('tr', null, [
        el('th', { text: '#' }),
        el('th', { text: 'Protocol' }),
        el('th', { text: 'Category' }),
        el('th', { text: 'Implied value' }),
        el('th', { text: 'Farm plan' })
      ])
    ]);
    var body = el('tbody');
    if (!list.length) {
      body.appendChild(el('tr', null, [
        el('td', { colspan: '5', class: 'empty', text: 'No protocol matches that filter.' })
      ]));
    }
    list.forEach(function (r) {
      var tr = el('tr', { class: 'row' + (state.open === r.slug ? ' open' : '') });
      tr.dataset.slug = r.slug;
      tr.appendChild(el('td', { class: 'rank', text: String(r.rank) }));
      tr.appendChild(el('td', { class: 'name' }, [
        el('a', { class: 'slug', href: '#' + r.slug, text: r.name || r.slug }),
        el('span', { class: 'sub', text: r.slug })
      ]));
      tr.appendChild(el('td', { class: 'cat', text: r.category || 'uncategorized' }));
      tr.appendChild(el('td', { class: 'val', text: money(r.implied_value_usd) }));
      tr.appendChild(el('td', { class: 'steps', text: String((r.farm_steps || []).length) }));
      tr.addEventListener('click', function () { toggle(r.slug); });
      body.appendChild(tr);
    });

    var table = el('table', { class: 'board' }, [head, body]);
    app.appendChild(table);
    renderDrawer();
  }

  // ---- drawer -------------------------------------------------------------
  function renderDrawer() {
    var d = document.getElementById('drawer');
    if (!d) return;
    d.innerHTML = '';
    if (!state.open) {
      d.appendChild(el('div', { class: 'drawer-empty', text: 'Pick a protocol to read its farm plan.' }));
      return;
    }
    var r = rows.filter(function (x) { return x.slug === state.open; })[0];
    if (!r) { state.open = null; renderDrawer(); return; }

    var steps = r.farm_steps || [];
    var stepNodes = steps.map(function (s, i) {
      return el('li', { class: 'step' }, [
        el('span', { class: 'step-n', text: String(i + 1) }),
        el('span', { class: 'step-t', text: s })
      ]);
    });

    d.appendChild(el('div', { class: 'drawer-head' }, [
      el('h2', { text: r.name || r.slug }),
      el('div', { class: 'drawer-sub' }, [
        el('span', { class: 'badge', text: r.category || 'uncategorized' }),
        el('span', { class: 'badge', text: 'rank ' + r.rank }),
        el('span', { class: 'badge val', text: money(r.implied_value_usd) })
      ])
    ]));
    d.appendChild(el('p', { class: 'drawer-note', text: r.note || '' }));
    d.appendChild(el('ol', { class: 'steps' }, stepNodes));
  }

  function toggle(slug) {
    state.open = state.open === slug ? null : slug;
    renderBoard();
  }

  // ---- controls ----------------------------------------------------------
  function wireControls() {
    var q = document.getElementById('q');
    if (q) q.addEventListener('input', function () { state.query = q.value; renderBoard(); });

    var cat = document.getElementById('cat');
    if (cat) {
      categories.forEach(function (c) {
        cat.appendChild(el('option', { value: c, text: c === 'all' ? 'All categories' : c }));
      });
      cat.value = state.category;
      cat.addEventListener('change', function () { state.category = cat.value; renderBoard(); });
    }

    var sort = document.getElementById('sort');
    if (sort) {
      sort.value = state.sort;
      sort.addEventListener('change', function () { state.sort = sort.value; renderBoard(); });
    }

    var close = document.getElementById('drawer-close');
    if (close) close.addEventListener('click', function () { state.open = null; renderBoard(); });
  }

  // ---- model blurb --------------------------------------------------------
  function renderModel() {
    var m = document.getElementById('model');
    if (!m || !model) return;
    var bits = [];
    if (model.tvl_weight != null) bits.push('TVL weight ' + model.tvl_weight);
    if (model.age_weight != null) bits.push('age weight ' + model.age_weight);
    if (model.watch_weight != null) bits.push('watch weight ' + model.watch_weight);
    if (model.base_cap_usd != null) bits.push('cap ' + money(model.base_cap_usd));
    m.innerHTML = '';
    m.appendChild(el('p', { text: bits.join(' · ') || 'Scoring model' }));
    if (model.note) m.appendChild(el('p', { class: 'muted', text: model.note }));
  }

  // ---- boot --------------------------------------------------------------
  wireControls();
  renderModel();
  renderBoard();
})();
