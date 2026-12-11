// Token launch radar dashboard controller (authored rewrite, round 8).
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

  // --- tiny helpers -------------------------------------------------------
  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else node.setAttribute(k, attrs[k]);
      });
    }
    (children || []).forEach(function (c) { if (c) node.appendChild(c); });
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

  // --- model blurb --------------------------------------------------------
  function modelBlurb() {
    var parts = [];
    if (model.tvl_weight != null) parts.push('TVL ' + Math.round(model.tvl_weight * 100) + '%');
    if (model.age_weight != null) parts.push('age ' + Math.round(model.age_weight * 100) + '%');
    if (model.category_weight != null) parts.push('category ' + Math.round(model.category_weight * 100) + '%');
    if (model.watchlist_bonus != null) parts.push('watchlist +' + model.watchlist_bonus);
    return parts.length ? parts.join(' / ') : 'sealed snapshot';
  }

  // --- board rendering ----------------------------------------------------
  function visibleRows() {
    var q = state.query.trim().toLowerCase();
    return rows.filter(function (r) {
      if (state.filter === 'watchlist' && !r.watchlist) return false;
      if (state.filter === 'farm' && !(r.farm_steps && r.farm_steps.length)) return false;
      if (!q) return true;
      return (r.name + ' ' + r.slug + ' ' + (r.category || '')).toLowerCase().indexOf(q) >= 0;
    });
  }

  function rowCard(r) {
    var rank = el('span', { class: 'rank', text: String(r.rank) });
    var main = el('div', { class: 'row-main' }, [
      el('div', { class: 'row-name' }, [
        el('span', { class: 'name', text: r.name }),
        r.watchlist ? el('span', { class: 'tag watch', text: 'watchlist' }) : null,
        r.category ? el('span', { class: 'tag cat', text: r.category }) : null
      ]),
      el('div', { class: 'row-sub', text: r.slug + (r.tvl ? '  ·  TVL ' + money(r.tvl) : '') })
    ]);
    var val = el('div', { class: 'row-val' }, [
      el('span', { class: 'val', text: money(r.implied_value_usd) }),
      el('span', { class: 'val-note', text: 'implied' })
    ]);
    var card = el('article', { class: 'row', role: 'button', tabindex: '0' }, [rank, main, val]);
    card.addEventListener('click', function () { openDrawer(r); });
    card.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDrawer(r); }
    });
    return card;
  }

  function renderBoard() {
    app.innerHTML = '';
    var list = el('div', { class: 'rows' });
    var seen = visibleRows();
    if (!seen.length) {
      app.appendChild(el('p', { class: 'empty', text: 'No protocol matches that filter.' }));
      return;
    }
    seen.forEach(function (r) { list.appendChild(rowCard(r)); });
    app.appendChild(list);
    var note = el('p', { class: 'count', text: seen.length + ' of ' + rows.length + ' protocols shown' });
    app.appendChild(note);
  }

  // --- drawer (farm plan) -------------------------------------------------
  var drawer = document.getElementById('drawer');
  var backdrop = document.getElementById('backdrop');

  function openDrawer(r) {
    state.open = r.slug;
    document.title = r.name + ' — token launch radar';
    var body = document.getElementById('drawer-body');
    body.innerHTML = '';
    body.appendChild(el('h2', { text: r.name }));
    body.appendChild(el('p', { class: 'drawer-sub', text: r.slug + ' · rank ' + r.rank + ' · ' + money(r.implied_value_usd) + ' implied' }));

    var steps = r.farm_steps || [];
    if (steps.length) {
      body.appendChild(el('h3', { text: 'Farm plan' }));
      var ol = el('ol', { class: 'steps' });
      steps.forEach(function (s) {
        ol.appendChild(el('li', { text: s }));
      });
      body.appendChild(ol);
    } else {
      body.appendChild(el('p', { class: 'muted', text: 'No farm plan recorded for this protocol.' }));
    }

    if (r.tags && r.tags.length) {
      body.appendChild(el('div', { class: 'tags' },
        r.tags.map(function (t) { return el('span', { class: 'tag', text: t }); })));
    }

    drawer.classList.add('open');
    backdrop.classList.add('open');
    var close = document.getElementById('drawer-close');
    if (close) close.focus();
  }

  function closeDrawer() {
    state.open = null;
    drawer.classList.remove('open');
    backdrop.classList.remove('open');
    document.title = 'Token launch radar';
  }

  // --- controls -----------------------------------------------------------
  function bindControls() {
    var search = document.getElementById('search');
    if (search) {
      search.addEventListener('input', function () {
        state.query = search.value;
        renderBoard();
      });
    }

    document.querySelectorAll('[data-filter]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.filter = btn.getAttribute('data-filter');
        document.querySelectorAll('[data-filter]').forEach(function (b) { b.classList.remove('active'); });
        btn.classList.add('active');
        renderBoard();
      });
    });

    var close = document.getElementById('drawer-close');
    if (close) close.addEventListener('click', closeDrawer);
    if (backdrop) backdrop.addEventListener('click', closeDrawer);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && state.open) closeDrawer();
    });
  }

  // --- header summary -----------------------------------------------------
  function renderSummary() {
    var host = document.getElementById('summary');
    if (!host) return;
    host.innerHTML = '';
    var total = rows.reduce(function (a, r) { return a + (Number(r.implied_value_usd) || 0); }, 0);
    var watched = rows.filter(function (r) { return r.watchlist; }).length;
    host.appendChild(el('div', { class: 'stat' }, [
      el('span', { class: 'stat-n', text: String(rows.length) }),
      el('span', { class: 'stat-l', text: 'protocols ranked' })
    ]));
    host.appendChild(el('div', { class: 'stat' }, [
      el('span', { class: 'stat-n', text: money(total) }),
      el('span', { class: 'stat-l', text: 'implied value' })
    ]));
    host.appendChild(el('div', { class: 'stat' }, [
      el('span', { class: 'stat-n', text: String(watched) }),
      el('span', { class: 'stat-l', text: 'watchlist' })
    ]));
    host.appendChild(el('div', { class: 'stat' }, [
      el('span', { class: 'stat-n', text: modelBlurb() }),
      el('span', { class: 'stat-l', text: 'model' })
    ]));
  }

  // --- boot ---------------------------------------------------------------
  function boot() {
    renderSummary();
    bindControls();
    renderBoard();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
}());
