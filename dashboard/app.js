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

  // ---- helpers ----------------------------------------------------------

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

  // ---- state ------------------------------------------------------------

  var state = {
    query: '',
    category: 'all',
    watchlistOnly: false,
    sort: 'rank',
    limit: 100
  };

  // ---- derived data ----------------------------------------------------

  var categories = {};
  rows.forEach(function (r) {
    var c = r.category || 'other';
    if (!categories[c]) categories[c] = { name: c, count: 0, total: 0 };
    categories[c].count++;
    categories[c].total += (r.implied_value_usd || 0);
  });
  var catList = Object.keys(categories).sort(function (a, b) {
    return categories[b].total - categories[a].total;
  });

  function visibleRows() {
    var q = state.query.trim().toLowerCase();
    var out = rows.filter(function (r) {
      if (state.watchlistOnly && !r.watchlist) return false;
      if (state.category !== 'all' && (r.category || 'other') !== state.category) return false;
      if (q) {
        var hay = (r.slug + ' ' + (r.name || '') + ' ' + (r.category || '')).toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
    out.sort(function (a, b) {
      var va = a[state.sort] || 0, vb = b[state.sort] || 0;
      if (typeof va === 'string' || typeof vb === 'string') {
        return String(va).localeCompare(String(vb));
      }
      return vb - va;
    });
    return out.slice(0, state.limit);
  }

  // ---- board rendering --------------------------------------------------

  function renderBoard() {
    var frag = document.createDocumentFragment();
    frag.appendChild(el('caption', { class: 'sr-only' }, 'Ranked pre-token protocols by implied value'));

    var head = el('thead', null, [
      el('tr', null, [
        el('th', { scope: 'col', text: '#' }),
        el('th', { scope: 'col', text: 'Protocol' }),
        el('th', { scope: 'col', text: 'Category' }),
        el('th', { scope: 'col', class: 'num', text: 'Implied value' }),
        el('th', { scope: 'col', class: 'num', text: 'TVL' }),
        el('th', { scope: 'col', text: 'Farm plan' })
      ])
    ]);

    var body = el('tbody');
    var shown = visibleRows();
    shown.forEach(function (r) {
      var tr = el('tr', { tabindex: '0', role: 'button', 'data-slug': r.slug },
        [
          el('td', { class: 'rank', text: String(r.rank) }),
          el('td', { class: 'name' }, [
            el('span', { class: 'slug', text: r.slug }),
            r.name ? el('span', { class: 'label', text: r.name }) : null
          ]),
          el('td', { class: 'cat' }, [
            el('span', { class: 'tag', text: r.category || 'other' }),
            r.watchlist ? el('span', { class: 'tag watch', text: 'watchlist' }) : null
          ]),
          el('td', { class: 'num value', text: money(r.implied_value_usd) }),
          el('td', { class: 'num', text: money(r.tvl_usd) }),
          el('td', { class: 'steps', text: (r.farm_steps || []).length + ' steps' })
        ]);
      tr.addEventListener('click', function () { openDrawer(r); });
      tr.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDrawer(r); }
      });
      body.appendChild(tr);
    });

    if (!shown.length) {
      body.appendChild(el('tr', null, [
        el('td', { colspan: '6', class: 'empty', text: 'No protocols match this filter.' })
      ]));
    }

    frag.appendChild(el('table', null, [head, body]));
    app.innerHTML = '';
    app.appendChild(frag);
  }

  // ---- drawer -----------------------------------------------------------

  var drawer = document.getElementById('drawer');
  var backdrop = document.getElementById('backdrop');

  function openDrawer(r) {
    if (!drawer) return;
    var steps = r.farm_steps || [];
    var body = drawer.querySelector('.drawer-body');
    if (!body) return;
    body.innerHTML = '';
    body.appendChild(el('h2', { text: r.name || r.slug }));
    body.appendChild(el('p', { class: 'sub', text: r.slug + ' · rank ' + r.rank }));
    body.appendChild(el('dl', null, [
      el('dt', { text: 'Implied value' }),
      el('dd', { text: money(r.implied_value_usd) }),
      el('dt', { text: 'TVL' }),
      el('dd', { text: money(r.tvl_usd) }),
      el('dt', { text: 'Category' }),
      el('dd', { text: r.category || 'other' }),
      el('dt', { text: 'Watchlist' }),
      el('dd', { text: r.watchlist ? 'yes' : 'no' })
    ]));
    body.appendChild(el('h3', { text: 'Farm plan' }));
    steps.forEach(function (s, i) {
      body.appendChild(el('li', { class: 'step' }, [
        el('span', { class: 'step-n', text: String(i + 1) }),
        el('span', { class: 'step-t', text: s })
      ]));
    });
    if (!steps.length) body.appendChild(el('p', { class: 'muted', text: 'No farm plan recorded.' }));
    drawer.classList.add('open');
    if (backdrop) backdrop.classList.add('open');
  }

  function closeDrawer() {
    if (drawer) drawer.classList.remove('open');
    if (backdrop) backdrop.classList.remove('open');
  }

  // ---- controls ---------------------------------------------------------

  function wireControls() {
    var search = document.getElementById('search');
    if (search) {
      search.addEventListener('input', function () {
        state.query = search.value;
        renderBoard();
      });
    }

    var catSel = document.getElementById('cat-filter');
    if (catSel) {
      catSel.innerHTML = '';
      catSel.appendChild(el('option', { value: 'all', text: 'All categories' }));
      catList.forEach(function (c) {
        catSel.appendChild(el('option', { value: c, text: categories[c].name + ' (' + categories[c].count + ')' }));
      });
      catSel.addEventListener('change', function () {
        state.category = catSel.value;
        renderBoard();
      });
    }

    var watch = document.getElementById('watch-filter');
    if (watch) {
      watch.addEventListener('change', function () {
        state.watchlistOnly = watch.checked;
        renderBoard();
      });
    }

    var sortSel = document.getElementById('sort');
    if (sortSel) {
      sortSel.addEventListener('change', function () {
        state.sort = sortSel.value;
        renderBoard();
      });
    }

    var limitSel = document.getElementById('limit');
    if (limitSel) {
      limitSel.addEventListener('change', function () {
        state.limit = parseInt(limitSel.value, 10) || 100;
        renderBoard();
      });
    }

    var closeBtn = document.getElementById('drawer-close');
    if (closeBtn) closeBtn.addEventListener('click', closeDrawer);
    if (backdrop) backdrop.addEventListener('click', closeDrawer);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeDrawer();
    });
  }

  // ---- summary strip ----------------------------------------------------

  function renderSummary() {
    var strip = document.getElementById('summary');
    if (!strip) return;
    var total = rows.reduce(function (a, r) { return a + (r.implied_value_usd || 0); }, 0);
    var watch = rows.filter(function (r) { return r.watchlist; }).length;
    strip.innerHTML = '';
    strip.appendChild(el('div', { class: 'stat' }, [
      el('span', { class: 'stat-n', text: rows.length }),
      el('span', { class: 'stat-l', text: 'protocols' })
    ]));
    strip.appendChild(el('div', { class: 'stat' }, [
      el('span', { class: 'stat-n', text: money(total) }),
      el('span', { class: 'stat-l', text: 'implied value' })
    ]));
    strip.appendChild(el('div', { class: 'stat' }, [
      el('span', { class: 'stat-n', text: watch }),
      el('span', { class: 'stat-l', text: 'watchlist' })
    ]));
    strip.appendChild(el('div', { class: 'stat' }, [
      el('span', { class: 'stat-n', text: catList.length }),
      el('span', { class: 'stat-l', text: 'categories' })
    ]));
  }

  // ---- model note -------------------------------------------------------

  function renderModel() {
    var note = document.getElementById('model-note');
    if (!note) return;
    var bits = [];
    if (model.description) bits.push(model.description);
    if (model.formula) bits.push('Formula: ' + model.formula);
    if (model.caps) bits.push('Caps: ' + esc(JSON.stringify(model.caps)));
    note.innerHTML = bits.map(function (b) { return '<p>' + esc(b) + '</p>'; }).join('');
  }

  // ---- boot -------------------------------------------------------------

  function boot() {
    renderSummary();
    renderModel();
    wireControls();
    renderBoard();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
