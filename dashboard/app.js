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

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) {
      for (var k in attrs) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else node.setAttribute(k, attrs[k]);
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
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(n);
  }

  function slugify(s) {
    return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // ---- state -----------------------------------------------------------

  var state = { filter: 'all', query: '', open: null };

  function visibleRows() {
    var q = state.query.trim().toLowerCase();
    return rows.filter(function (r) {
      if (state.filter === 'watchlist' && !r.watchlist) return false;
      if (state.filter === 'top' && r.rank > 10) return false;
      if (q &&
        String(r.name || '').toLowerCase().indexOf(q) < 0 &&
        String(r.slug || '').toLowerCase().indexOf(q) < 0 &&
        String(r.category || '').toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
  }

  // ---- board -----------------------------------------------------------

  function renderBoard() {
    app.innerHTML = '';
    var list = visibleRows();

    if (!list.length) {
      app.appendChild(el('p', { class: 'empty', text: 'No protocol matches that filter.' }));
      return;
    }

    var head = el('tr', {}, [
      el('th', { text: '#' }),
      el('th', { text: 'Protocol' }),
      el('th', { class: 'num', text: 'Implied value' }),
      el('th', { text: 'Category' }),
      el('th', { text: 'Farm plan' })
    ]);
    var thead = el('thead', {}, [head]);
    var tbody = el('tbody');

    list.forEach(function (r) {
      var slug = r.slug || slugify(r.name);
      var tr = el('tr', { class: 'row' + (state.open === slug ? ' open' : ''), onclick: function () { toggle(slug); } }, [
        el('td', { class: 'rank', text: String(r.rank) }),
        el('td', {}, [
          el('span', { class: 'name', text: r.name || slug }),
          r.watchlist ? el('span', { class: 'tag', text: 'watchlist' }) : null
        ]),
        el('td', { class: 'num', text: money(r.implied_value_usd) }),
        el('td', { text: r.category || '—' }),
        el('td', { class: 'steps', text: (r.farm_steps || []).length + ' steps' })
      ]);
      tbody.appendChild(tr);
    });

    var table = el('table', {}, [thead, tbody]);
    app.appendChild(table);
  }

  // ---- drawer ----------------------------------------------------------

  var drawer = document.getElementById('drawer');
  var backdrop = document.getElementById('backdrop');

  function toggle(slug) {
    state.open = state.open === slug ? null : slug;
    renderBoard();
    if (state.open && drawer) renderDrawer(slug);
    if (state.open && backdrop) backdrop.className = 'show';
    if (!state.open && drawer) drawer.className = '';
  }

  function renderDrawer(slug) {
    if (!drawer) return;
    drawer.innerHTML = '';
    var r = rows.filter(function (x) { return (x.slug || slugify(x.name)) === slug; })[0];
    if (!r) return;

    var steps = r.farm_steps || [];
    var body = el('div', { class: 'drawer-body' }, [
      el('h2', { text: r.name || r.slug }),
      el('p', { class: 'sub', text: (r.category || 'protocol') + ' · rank ' + r.rank + ' · ' + money(r.implied_value_usd) }),
      el('h3', { text: 'Farm plan' }),
      el('ol', { class: 'plan' }, steps.map(function (s, i) {
        return el('li', {}, [
          el('span', { class: 'step-no', text: String(i + 1) }),
          el('span', { class: 'step-text', html: esc(s) })
        ]);
      }))
    ]);
    drawer.appendChild(body);
    var close = el('button', { class: 'close', text: 'Close', onclick: function () { toggle(slug); } });
    drawer.appendChild(close);
  }

  // ---- controls --------------------------------------------------------

  function wireControls() {
    var search = document.getElementById('search');
    if (search) {
      search.addEventListener('input', function () {
        state.query = search.value || '';
        renderBoard();
      });
    }

    var filters = document.querySelectorAll('.filter');
    Array.prototype.forEach.call(filters, function (btn) {
      btn.addEventListener('click', function () {
        state.filter = btn.getAttribute('data-filter') || 'all';
        Array.prototype.forEach.call(filters, function (b) { b.className = 'filter'; });
        btn.className = 'filter active';
        renderBoard();
      });
    });

    if (backdrop) backdrop.addEventListener('click', function () {
      if (state.open) toggle(state.open);
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && state.open) toggle(state.open);
    });
  }

  // ---- model card ------------------------------------------------------

  function renderModel() {
    var card = document.getElementById('model-card');
    if (!card) return;
    var bits = [];
    if (model.description) bits.push(model.description);
    if (model.formula) bits.push(model.formula);
    if (model.caveat) bits.push(model.caveat);
    card.innerHTML = '';
    bits.forEach(function (b) {
      card.appendChild(el('p', { class: 'model-line', text: b }));
    });
  }

  // ---- boot ------------------------------------------------------------

  function boot() {
    wireControls();
    renderModel();
    renderBoard();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
