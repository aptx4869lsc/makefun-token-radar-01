// Token launch radar dashboard controller (authored rewrite, round 13).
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
  var model = radar.model || {};
  var state = { filter: 'all', query: '', open: null };

  // ---- helpers ----------------------------------------------------------

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k.slice(0, 2) === 'on' && typeof attrs[k] === 'function') {
          node.addEventListener(k.slice(2), attrs[k]);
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
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + String(Math.round(n));
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function slugSet() {
    var set = {};
    (radar.watchlist || []).forEach(function (s) { set[s] = true; });
    return set;
  }

  function visibleRows() {
    var q = state.query.trim().toLowerCase();
    var wl = slugSet();
    return rows.filter(function (r) {
      if (state.filter === 'watchlist' && !wl[r.slug]) return false;
      if (q && (r.name || '').toLowerCase().indexOf(q) < 0 &&
          (r.slug || '').toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
  }

  // ---- board rendering --------------------------------------------------

  function rowNode(r, i) {
    var wl = slugSet()[r.slug];
    var cells = [
      el('td', { class: 'rank' }, [String(r.rank)]),
      el('td', { class: 'name' }, [
        el('span', { class: 'nm' }, [r.name || r.slug]),
        el('span', { class: 'slug' }, [r.slug])
      ]),
      el('td', { class: 'val' }, [money(r.implied_value_usd)]),
      el('td', { class: 'cat' }, [r.category || '—']),
      el('td', { class: 'tvl' }, [money(r.tvl_usd || 0)]),
      el('td', { class: 'age' }, [String(r.age_days || 0) + 'd'])
    ];
    if (wl) cells.push(el('td', { class: 'wl' }, ['★']));
    var tr = el('tr', { class: 'row' + (wl ? ' watched' : '') }, cells);
    tr.addEventListener('click', function () { openDrawer(r); });
    return tr;
  }

  function renderBoard() {
    app.innerHTML = '';
    var head = el('thead', {}, [el('tr', {}, [
      el('th', { class: 'rank' }, ['#']),
      el('th', { class: 'name' }, ['Protocol']),
      el('th', { class: 'val' }, ['Implied']),
      el('th', { class: 'cat' }, ['Category']),
      el('th', { class: 'tvl' }, ['TVL']),
      el('th', { class: 'age' }, ['Age']),
      el('th', { class: 'wl' }, [''])
    ])]);
    var body = el('tbody', { id: 'rows' }, []);
    var list = visibleRows();
    if (!list.length) {
      body.appendChild(el('tr', {}, [el('td', { class: 'empty', colspan: '7' }, ['No protocol matches that filter.'])]));
    }
    list.forEach(function (r) { body.appendChild(rowNode(r, r.rank)); });
    app.appendChild(head);
    app.appendChild(body);
    var note = document.getElementById('count');
    if (note) note.textContent = list.length + ' of ' + rows.length + ' protocols';
  }

  // ---- drawer -----------------------------------------------------------

  function openDrawer(r) {
    var d = document.getElementById('drawer');
    if (!d) return;
    var steps = r.farm_steps || [];
    var body = d.querySelector('.d-body');
    if (!body) return;
    body.innerHTML = '';
    body.appendChild(el('h2', {}, [r.name || r.slug]));
    body.appendChild(el('p', { class: 'd-slug' }, [r.slug]));
    body.appendChild(el('dl', {}, [
      el('dt', {}, ['Implied value']),
      el('dd', {}, [money(r.implied_value_usd)]),
      el('dt', {}, ['TVL']),
      el('dd', {}, [money(r.tvl_usd || 0)]),
      el('dt', {}, ['Age']),
      el('dd', {}, [(r.age_days || 0) + ' days']),
      el('dt', {}, ['Category']),
      el('dd', {}, [r.category || '—'])
    ]));
    body.appendChild(el('h3', {}, ['Farm plan']));
    steps.forEach(function (s, i) {
      body.appendChild(el('div', { class: 'step' }, [
        el('span', { class: 'step-n' }, [String(i + 1)]),
        el('p', { class: 'step-t' }, [s])
      ]));
    });
    if (!steps.length) body.appendChild(el('p', { class: 'muted' }, ['No farm plan recorded.']));
    d.classList.add('open');
    d.setAttribute('aria-hidden', 'false');
    state.open = r.slug;
  }

  function closeDrawer() {
    var d = document.getElementById('drawer');
    if (d) { d.classList.remove('open'); d.setAttribute('aria-hidden', 'true'); }
    state.open = null;
  }

  // ---- model card -------------------------------------------------------

  function renderModel() {
    var m = document.getElementById('model');
    if (!m) return;
    m.innerHTML = '';
    var bits = [];
    if (model.tvl_weight != null) bits.push('TVL ' + Math.round(model.tvl_weight * 100) + '%');
    if (model.age_weight != null) bits.push('age ' + Math.round(model.age_weight * 100) + '%');
    if (model.category_weight != null) bits.push('category ' + Math.round(model.category_weight * 100) + '%');
    if (model.watchlist_bonus != null) bits.push('watchlist +' + model.watchlist_bonus + '×');
    m.appendChild(el('p', {}, ['Scoring: ' + (bits.join(', ') || 'see README')));
    m.appendChild(el('p', { class: 'muted' }, [
      'Implied value is what the record is worth if it stayed as it is; it is not a prediction of a token.'
    ]));
  }

  // ---- wiring ----------------------------------------------------------

  function bind() {
    var f = document.getElementById('filter');
    if (f) f.addEventListener('change', function () {
      state.filter = f.value || 'all';
      renderBoard();
    });
    var q = document.getElementById('search');
    if (q) q.addEventListener('input', function () {
      state.query = q.value || '';
      renderBoard();
    });
    var x = document.getElementById('drawer-close');
    if (x) x.addEventListener('click', closeDrawer);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeDrawer();
    });
  }

  renderModel();
  bind();
  renderBoard();
}());
