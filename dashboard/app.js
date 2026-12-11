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
  var state = { filter: 'all', query: '', open: null };

  // --- helpers -------------------------------------------------------------

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k.slice(0, 2) === 'on' && typeof attrs[k] === 'function') {
          node.addEventListener(k.slice(2).toLowerCase(), attrs[k]);
        } else node.setAttribute(k, attrs[k]);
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

  function slugOf(row) { return row.slug || ''; }

  function matches(row) {
    if (state.filter !== 'all') {
      var f = state.filter;
      if (f === 'watchlist' && !row.watchlist) return false;
      if (f === 'defi' && row.category !== 'defi') return false;
      if (f === 'lending' && row.category !== 'lending') return false;
      if (f === 'bridge' && row.category !== 'bridge') return false;
      if (f === 'other' && ['defi', 'lending', 'bridge'].indexOf(row.category) >= 0) return false;
    }
    if (state.query) {
      var q = state.query.toLowerCase();
      var hay = (row.name + ' ' + slugOf(row) + ' ' + (row.category || '')).toLowerCase();
      if (hay.indexOf(q) < 0) return false;
    }
    return true;
  }

  // --- model blurb ---------------------------------------------------------

  function modelBlurb() {
    var bits = [];
    if (radar.model) bits.push(radar.model);
    if (radar.formula) bits.push(radar.formula);
    if (radar.disclaimer) bits.push(radar.disclaimer);
    return bits.join(' ');
  }

  function renderModel() {
    var host = document.getElementById('model');
    if (!host) return;
    host.innerHTML = '';
    host.appendChild(el('p', { class: 'model-blurb', text: modelBlurb() }));
    if (radar.generated_at) {
      host.appendChild(el('p', { class: 'model-meta', text: 'Snapshot: ' + radar.generated_at }));
    }
  }

  // --- board ---------------------------------------------------------------

  function renderRow(row, rank) {
    var slug = slugOf(row);
    var steps = Array.isArray(row.farm_steps) ? row.farm_steps : [];
    var stepCount = steps.length;
    var tr = el('tr', { class: 'row' + (row.watchlist ? ' watch' : '') }, [
      el('td', { class: 'rank', text: String(rank) }),
      el('td', { class: 'name' }, [
        el('div', { class: 'name-main', text: row.name || slug }),
        el('div', { class: 'name-sub', text: slug })
      ]),
      el('td', { class: 'cat', text: row.category || '—' }),
      el('td', { class: 'value', text: money(row.implied_value_usd) }),
      el('td', { class: 'steps', text: stepCount + ' steps' }),
      el('td', { class: 'open-cell' }, [
        el('button', {
          class: 'open-btn',
          text: 'Plan',
          title: 'Open the farm plan for ' + (row.name || slug),
          onclick: function () { openDrawer(slug); }
        })
      ])
    ]);
    tr.dataset.slug = slug;
    return tr;
  }

  function renderBoard() {
    var tbody = document.getElementById('rows');
    if (!tbody) return;
    tbody.innerHTML = '';
    var shown = 0;
    rows.forEach(function (row, i) {
      if (!matches(row)) return;
      tbody.appendChild(renderRow(row, i + 1));
      shown++;
    });
    var count = document.getElementById('count');
    if (count) count.textContent = shown + ' of ' + rows.length + ' protocols';
    var empty = document.getElementById('empty');
    if (empty) empty.hidden = shown !== 0;
  }

  // --- drawer --------------------------------------------------------------

  function findRow(slug) {
    for (var i = 0; i < rows.length; i++) {
      if (slugOf(rows[i]) === slug) return rows[i];
    }
    return null;
  }

  function openDrawer(slug) {
    var drawer = document.getElementById('drawer');
    var overlay = document.getElementById('overlay');
    if (!drawer || !overlay) return;
    var row = findRow(slug);
    if (!row) return;
    state.open = slug;
    drawer.innerHTML = '';
    drawer.appendChild(el('div', { class: 'drawer-head' }, [
      el('h2', { text: row.name || slug }),
      el('div', { class: 'drawer-sub', text: slug + ' · rank ' + row.rank + ' · ' + (row.category || '—') }),
      el('button', { class: 'close', text: 'Close', onclick: closeDrawer })
    ]));
    var body = el('div', { class: 'drawer-body' });
    body.appendChild(el('div', { class: 'drawer-value', text: 'Implied value: ' + money(row.implied_value_usd) }));
    var steps = Array.isArray(row.farm_steps) ? row.farm_steps : [];
    steps.forEach(function (step, idx) {
      body.appendChild(el('div', { class: 'step' }, [
        el('div', { class: 'step-num', text: String(idx + 1) }),
        el('div', { class: 'step-text', text: step })
      ]));
    });
    if (!steps.length) body.appendChild(el('p', { class: 'muted', text: 'No farm plan recorded.' }));
    drawer.appendChild(body);
    drawer.classList.add('open');
    overlay.classList.add('open');
  }

  function closeDrawer() {
    state.open = null;
    var drawer = document.getElementById('drawer');
    var overlay = document.getElementById('overlay');
    if (drawer) drawer.classList.remove('open');
    if (overlay) overlay.classList.remove('open');
  }

  // --- filters -------------------------------------------------------------

  function renderFilters() {
    var host = document.getElementById('filters');
    if (!host) return;
    host.innerHTML = '';
    var defs = [
      ['all', 'All'],
      ['watchlist', 'Watchlist'],
      ['defi', 'DeFi'],
      ['lending', 'Lending'],
      ['bridge', 'Bridge'],
      ['other', 'Other']
    ];
    defs.forEach(function (d) {
      host.appendChild(el('button', {
        class: 'chip' + (state.filter === d[0] ? ' active' : ''),
        text: d[1],
        onclick: function () {
          state.filter = d[0];
          renderFilters();
          renderBoard();
        }
      }));
    });
  }

  function bindSearch() {
    var input = document.getElementById('search');
    if (!input) return;
    input.addEventListener('input', function () {
      state.query = input.value.trim();
      renderBoard();
    });
  }

  // --- boot ----------------------------------------------------------------

  function boot() {
    renderModel();
    renderFilters();
    renderBoard();
    bindSearch();
    var overlay = document.getElementById('overlay');
    if (overlay) overlay.addEventListener('click', closeDrawer);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeDrawer();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
}());
