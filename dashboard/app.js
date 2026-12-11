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

  // ---- helpers --------------------------------------------------------------

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) {
      for (var k in attrs) {
        if (!Object.prototype.hasOwnProperty.call(attrs, k)) continue;
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k.slice(0, 2) === 'on' && typeof attrs[k] === 'function') {
          node.addEventListener(k.slice(2).toLowerCase(), attrs[k]);
        } else if (k === 'html') node.innerHTML = attrs[k];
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
    if (n == null || isNaN(n)) return '—';
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(n).toLocaleString();
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function slugify(s) {
    return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  }

  // ---- state ---------------------------------------------------------------

  var state = {
    query: '',
    category: 'all',
    watchlistOnly: false,
    sort: 'rank',
    page: 1,
    perPage: 40,
    openSlug: null
  };

  var categories = (radar.categories || []).slice();
  if (categories.indexOf('all') < 0) categories.unshift('all');

  // ---- filtering -----------------------------------------------------------

  function visibleRows() {
    var q = state.query.trim().toLowerCase();
    var out = rows.filter(function (r) {
      if (state.watchlistOnly && !r.watchlist) return false;
      if (state.category !== 'all' && (r.category || 'other') !== state.category) return false;
      if (!q) return true;
      var hay = (r.slug + ' ' + r.name + ' ' + (r.category || '') + ' ' +
        (r.tags || []).join(' ')).toLowerCase();
      return hay.indexOf(q) >= 0;
    });
    if (state.sort === 'value') {
      out.sort(function (a, b) { return b.implied_value_usd - a.implied_value_usd; });
    } else if (state.sort === 'name') {
      out.sort(function (a, b) { return a.name.localeCompare(b.name); });
    }
    return out;
  }

  // ---- board rendering -----------------------------------------------------

  function renderBoard() {
    app.innerHTML = '';
    var list = visibleRows();
    var start = (state.page - 1) * state.perPage;
    var slice = list.slice(start, start + state.perPage);

    if (!slice.length) {
      app.appendChild(el('div', { class: 'empty' }, 'No protocol matches that filter.'));
      renderPager(list.length);
      return;
    }

    slice.forEach(function (r) {
      var rank = r.rank;
      var badge = r.watchlist
        ? el('span', { class: 'badge badge-watch', text: 'watchlist' })
        : el('span', { class: 'badge', text: r.category || 'other' });

      var row = el('article', { class: 'row' + (state.openSlug === r.slug ? ' row-open' : ''),
        onclick: function () { toggleDrawer(r.slug); } }, [
        el('div', { class: 'rank', text: String(rank) }),
        el('div', { class: 'main' }, [
          el('div', { class: 'name' }, [
            el('span', { class: 'title', text: r.name }),
            el('span', { class: 'slug', text: r.slug })
          ]),
          el('div', { class: 'meta' }, [
            badge,
            el('span', { class: 'sep', text: '·' }),
            el('span', { class: 'tvl', text: 'TVL ' + money(r.tvl_usd) }),
            el('span', { class: 'sep', text: '·' }),
            el('span', { class: 'age', text: r.age_days + 'd old' })
          ])
        ]),
        el('div', { class: 'value' }, [
          el('span', { class: 'value-num', text: money(r.implied_value_usd) }),
          el('span', { class: 'value-label', text: 'implied' })
        ])
      ]);
      app.appendChild(row);
    });

    renderPager(list.length);
  }

  function renderPager(total) {
    var pages = Math.max(1, Math.ceil(total / state.perPage));
    if (state.page > pages) state.page = pages;
    if (state.page < 1) state.page = 1;
    var bar = el('div', { class: 'pager' });
    bar.appendChild(el('button', {
      class: 'pager-btn' + (state.page <= 1 ? ' disabled' : ''),
      text: '‹ prev',
      disabled: state.page <= 1 ? '' : null,
      onclick: function () { if (state.page > 1) { state.page--; renderBoard(); } }
    }));
    bar.appendChild(el('span', { class: 'pager-info', text: 'page ' + state.page + ' / ' + pages + ' · ' + total + ' protocols' }));
    bar.appendChild(el('button', {
      class: 'pager-btn' + (state.page >= pages ? ' disabled' : ''),
      text: 'next ›',
      disabled: state.page >= pages ? '' : null,
      onclick: function () { if (state.page < pages) { state.page++; renderBoard(); } }
    }));
    app.appendChild(bar);
  }

  // ---- drawer / farm plan --------------------------------------------------

  function findRow(slug) {
    for (var i = 0; i < rows.length; i++) if (rows[i].slug === slug) return rows[i];
    return null;
  }

  function toggleDrawer(slug) {
    state.openSlug = state.openSlug === slug ? null : slug;
    renderBoard();
    renderDrawer();
  }

  function renderDrawer() {
    var drawer = document.getElementById('drawer');
    if (!drawer) return;
    if (!state.openSlug) {
      drawer.className = 'drawer closed';
      drawer.innerHTML = '';
      return;
    }
    var r = findRow(state.openSlug);
    if (!r) { state.openSlug = null; renderDrawer(); return; }

    drawer.innerHTML = '';
    drawer.className = 'drawer open';

    var steps = r.farm_steps || [];
    var stepNodes = steps.map(function (s, i) {
      return el('li', { class: 'step' }, [
        el('span', { class: 'step-n', text: String(i + 1) }),
        el('div', { class: 'step-body' }, [
          el('div', { class: 'step-title', text: s.title || s.step || ('Step ' + (i + 1)) }),
          el('div', { class: 'step-detail', text: s.detail || s.text || '' })
        ])
      ]);
    });

    drawer.appendChild(el('div', { class: 'drawer-head' }, [
      el('button', { class: 'drawer-close', text: '×',
        onclick: function () { state.openSlug = null; renderBoard(); renderDrawer(); } }),
      el('div', { class: 'drawer-title' }, [
        el('h2', { text: r.name }),
        el('div', { class: 'drawer-sub', text: r.slug + ' · rank ' + r.rank + ' · ' + money(r.implied_value_usd) + ' implied' })
      ])
    ]));

    drawer.appendChild(el('div', { class: 'drawer-stats' }, [
      stat('TVL', money(r.tvl_usd)),
      stat('Age', r.age_days + ' days'),
      stat('Category', r.category || 'other'),
      stat('Implied', money(r.implied_value_usd))
    ]));

    drawer.appendChild(el('h3', { class: 'steps-h', text: 'Farm plan — ' + steps.length + ' steps' }));
    drawer.appendChild(el('ol', { class: 'steps' }, stepNodes));

    if (r.note) drawer.appendChild(el('p', { class: 'note', text: r.note }));
  }

  function stat(label, value) {
    return el('div', { class: 'stat' }, [
      el('div', { class: 'stat-label', text: label }),
      el('div', { class: 'stat-value', text: value })
    ]);
  }

  // ---- controls -------------------------------------------------------------

  function bindControls() {
    var search = document.getElementById('search');
    if (search) {
      search.value = state.query;
      search.addEventListener('input', function () {
        state.query = search.value;
        state.page = 1;
        renderBoard();
      });
    }

    var catBar = document.getElementById('cats');
    if (catBar) {
      categories.forEach(function (c) {
        catBar.appendChild(el('button', {
          class: 'chip' + (state.category === c ? ' chip-on' : ''),
          text: c,
          onclick: function () {
            state.category = c;
            state.page = 1;
            syncControls();
            renderBoard();
          }
        }));
      });
    }

    var watch = document.getElementById('watch');
    if (watch) {
      watch.checked = state.watchlistOnly;
      watch.addEventListener('change', function () {
        state.watchlistOnly = watch.checked;
        state.page = 1;
        renderBoard();
      });
    }

    var sortSel = document.getElementById('sort');
    if (sortSel) {
      sortSel.value = state.sort;
      sortSel.addEventListener('change', function () {
        state.sort = sortSel.value;
        renderBoard();
      });
    }
  }

  function syncControls() {
    var chips = document.querySelectorAll('#cats .chip');
    chips.forEach(function (c) {
      c.className = 'chip' + (c.textContent === state.category ? ' chip-on' : '');
    });
  }

  // ---- model blurb ---------------------------------------------------------

  function renderModel() {
    var box = document.getElementById('model');
    if (!box) return;
    var lines = [];
    if (model.description) lines.push(model.description);
    if (model.formula) lines.push(model.formula);
    if (model.caveat) lines.push(model.caveat);
    box.innerHTML = lines.map(function (l) {
      return '<p>' + esc(l) + '</p>';
    }).join('');
  }

  // ---- boot ----------------------------------------------------------------

  function boot() {
    bindControls();
    renderModel();
    renderBoard();
    renderDrawer();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
