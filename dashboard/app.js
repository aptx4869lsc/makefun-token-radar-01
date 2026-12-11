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
  var model = radar.model || 'implied value model';
  var watchlist = radar.watchlist || [];

  // ---- helpers ----------------------------------------------------------

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) {
      for (var k in attrs) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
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
    if (typeof n !== 'number' || !isFinite(n)) return '—';
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(n).toLocaleString('en-US');
  }

  function slugSet() {
    var s = {};
    (watchlist || []).forEach(function (w) { s[w] = true; });
    return s;
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // ---- board render -----------------------------------------------------

  var watch = slugSet();
  var filter = 'all';

  function visibleRows() {
    if (filter === 'watch') return rows.filter(function (r) { return watch[r.slug]; });
    if (filter === 'rest') return rows.filter(function (r) { return !watch[r.slug]; });
    return rows;
  }

  function renderBoard() {
    app.innerHTML = '';
    var shown = visibleRows();
    if (!shown.length) {
      app.appendChild(el('p', { class: 'empty', text: 'No protocols match this filter.' }));
      return;
    }
    var head = el('thead', null, [
      el('tr', null, [
        el('th', { text: '#' }),
        el('th', { text: 'Protocol' }),
        el('th', { text: 'Category' }),
        el('th', { class: 'num', text: 'Implied value' }),
        el('th', { text: 'Farm plan' })
      ])
    ]);
    var body = el('tbody');
    shown.forEach(function (r) {
      var tr = el('tr', { 'data-slug': r.slug }, [
        el('td', { class: 'rank', text: String(r.rank) }),
        el('td', { class: 'name' }, [
          el('span', { class: 'pname', text: r.name || r.slug }),
          r.slug && r.slug !== r.name ? el('span', { class: 'slug', text: r.slug }) : null
        ]),
        el('td', { class: 'cat', text: r.category || '—' }),
        el('td', { class: 'num val', text: money(r.implied_value_usd) }),
        el('td', { class: 'steps', text: (r.farm_steps || []).length + ' steps' })
      ]);
      tr.addEventListener('click', function () { openDrawer(r); });
      body.appendChild(tr);
    });
    var table = el('table', { class: 'board-table' }, [head, body]);
    app.appendChild(table);
    var note = el('p', { class: 'foot', text: shown.length + ' of ' + rows.length + ' protocols ranked. Click a row for the farm plan.' });
    app.appendChild(note);
  }

  // ---- drawer -----------------------------------------------------------

  var drawer = document.getElementById('drawer');
  var backdrop = document.getElementById('backdrop');

  function openDrawer(r) {
    if (!drawer) return;
    drawer.innerHTML = '';
    var steps = r.farm_steps || [];
    var list = steps.map(function (s, i) {
      return el('li', { class: 'step' }, [
        el('span', { class: 'idx', text: String(i + 1) }),
        el('span', { class: 'txt', text: s })
      ]);
    });
    drawer.appendChild(el('header', { class: 'd-head' }, [
      el('h2', { text: r.name || r.slug }),
      el('p', { class: 'd-sub', text: (r.category || 'protocol') + ' · rank ' + r.rank + ' · ' + money(r.implied_value_usd) })
    ]));
    drawer.appendChild(el('section', { class: 'd-body' }, [
      el('h3', { text: 'Farm plan' }),
      el('ol', { class: 'steps' }, list),
      steps.length ? null : el('p', { class: 'empty', text: 'No farm plan recorded.' })
    ]));
    drawer.classList.add('open');
    if (backdrop) backdrop.classList.add('open');
  }

  function closeDrawer() {
    if (drawer) drawer.classList.remove('open');
    if (backdrop) backdrop.classList.remove('open');
  }

  // ---- filters ----------------------------------------------------------

  function bindFilters() {
    var bar = document.getElementById('filters');
    if (!bar) return;
    var groups = [
      { id: 'all', label: 'All' },
      { id: 'watch', label: 'Watchlist' },
      { id: 'rest', label: 'Off watchlist' }
    ];
    groups.forEach(function (g) {
      var b = el('button', {
        class: 'chip' + (filter === g.id ? ' active' : ''),
        text: g.label,
        onclick: function () {
          filter = g.id;
          bar.querySelectorAll('.chip').forEach(function (c) { c.classList.remove('active'); });
          b.classList.add('active');
          renderBoard();
        }
      });
      bar.appendChild(b);
    });
  }

  // ---- boot -------------------------------------------------------------

  function boot() {
    bindFilters();
    renderBoard();
    var closeBtn = document.getElementById('close');
    if (closeBtn) closeBtn.addEventListener('click', closeDrawer);
    if (backdrop) backdrop.addEventListener('click', closeDrawer);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeDrawer();
    });
    var m = document.getElementById('model-note');
    if (m) m.textContent = 'Model: ' + model + '. Implied value is this board\'s own claim, not make.fun\'s.';
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
