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

  // ---- helpers -----------------------------------------------------------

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
    append(node, children);
    return node;
  }

  function append(parent, children) {
    if (children == null) return;
    if (!Array.isArray(children)) children = [children];
    for (var i = 0; i < children.length; i++) {
      var c = children[i];
      if (c == null) continue;
      parent.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    }
  }

  function money(n) {
    if (n == null || isNaN(n)) return '—';
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(n).toLocaleString('en-US');
  }

  function pct(n) {
    if (n == null || isNaN(n)) return '—';
    var v = n * 100;
    return (v >= 0 ? '+' : '') + v.toFixed(1) + '%';
  }

  function slugOf(s) {
    return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  }

  // ---- state -------------------------------------------------------------

  var state = {
    query: '',
    category: 'all',
    watchlistOnly: false,
    sort: 'rank',
    page: 1,
    perPage: 40,
    openSlug: null
  };

  // ---- derived data ------------------------------------------------------

  var categories = {};
  for (var i = 0; i < rows.length; i++) {
    var c = rows[i].category || 'other';
    if (!categories[c]) categories[c] = 0;
    categories[c]++;
  }
  var catList = Object.keys(categories).sort();

  function visibleRows() {
    var q = state.query.trim().toLowerCase();
    var out = [];
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      if (state.watchlistOnly && !r.watchlist) continue;
      if (state.category !== 'all' && (r.category || 'other') !== state.category) continue;
      if (q) {
        var hay = (r.name + ' ' + r.slug + ' ' + (r.category || '')).toLowerCase();
        if (hay.indexOf(q) < 0) continue;
      }
      out.push(r);
    }
    if (state.sort === 'value') {
      out.sort(function (a, b) { return b.implied_value_usd - a.implied_value_usd; });
    } else if (state.sort === 'tvl') {
      out.sort(function (a, b) { return (b.tvl_usd || 0) - (a.tvl_usd || 0); });
    } else {
      out.sort(function (a, b) { return a.rank - b.rank; });
    }
    return out;
  }

  function paginate(list) {
    var start = (state.page - 1) * state.perPage;
    return list.slice(start, start + state.perPage);
  }

  // ---- render: model banner ---------------------------------------------

  function renderModel() {
    var host = document.getElementById('model-banner');
    if (!host) return;
    host.innerHTML = '';
    var bits = [];
    if (model.name) bits.push(model.name);
    if (model.version) bits.push('v' + model.version);
    if (model.description) bits.push(model.description);
    if (model.formula) bits.push(model.formula);
    if (!bits.length) return;
    append(host, [
      el('strong', { text: bits[0] }),
      bits.slice(1).map(function (b) { return el('span', { class: 'sep', text: ' · ' + b }); })
    ]);
    var note = document.getElementById('model-note');
    if (note && model.caveat) note.textContent = model.caveat;
  }

  // ---- render: filters ---------------------------------------------------

  function renderFilters() {
    var host = document.getElementById('filters');
    if (!host) return;
    host.innerHTML = '';

    var search = el('input', {
      type: 'search', id: 'q', placeholder: 'Search name or slug…',
      value: state.query, 'aria-label': 'Search protocols'
    });
    search.addEventListener('input', function () {
      state.query = search.value; state.page = 1; renderBoard();
    });
    append(host, [search]);

    var cats = el('select', { id: 'cat', 'aria-label': 'Filter by category' });
    cats.appendChild(el('option', { value: 'all', text: 'All categories (' + rows.length + ')' }));
    catList.forEach(function (c) {
      cats.appendChild(el('option', { value: c, text: c + ' (' + categories[c] + ')' }));
    });
    cats.value = state.category;
    cats.addEventListener('change', function () {
      state.category = cats.value; state.page = 1; renderBoard();
    });
    append(host, [cats]);

    var sortSel = el('select', { id: 'sort', 'aria-label': 'Sort order' });
    [['rank', 'Rank'], ['value', 'Implied value'], ['tvl', 'TVL']].forEach(function (o) {
      sortSel.appendChild(el('option', { value: o[0], text: o[1] }));
    });
    sortSel.value = state.sort;
    sortSel.addEventListener('change', function () {
      state.sort = sortSel.value; state.page = 1; renderBoard();
    });
    append(host, [sortSel]);

    var watch = el('input', { type: 'checkbox', id: 'watch', 'aria-label': 'Watchlist only' });
    watch.checked = state.watchlistOnly;
    watch.addEventListener('change', function () {
      state.watchlistOnly = watch.checked; state.page = 1; renderBoard();
    });
    append(host, [el('label', { class: 'chk', text: 'Watchlist only ' }, [watch])]);
  }

  // ---- render: board -----------------------------------------------------

  function renderBoard() {
    var host = document.getElementById('tbody');
    if (!host) return;
    host.innerHTML = '';

    var all = visibleRows();
    var page = paginate(all);
    var start = (state.page - 1) * state.perPage;

    if (!page.length) {
      append(host, [el('tr', { class: 'empty' }, [
        el('td', { colspan: '7', text: 'No protocols match the current filters.' })
      ])]);
    }

    page.forEach(function (r, idx) {
      var rank = all[start + idx] ? all[start + idx].rank : start + idx + 1;
      var tr = el('tr', {
        class: 'row' + (r.watchlist ? ' watch' : '') + (state.openSlug === r.slug ? ' open' : ''),
        tabindex: '0',
        'data-slug': r.slug
      }, [
        el('td', { class: 'rank', text: String(rank) }),
        el('td', { class: 'name' }, [
          el('span', { class: 'nm', text: r.name || r.slug }),
          r.watchlist ? el('span', { class: 'tag', text: 'watch' }) : null,
          el('span', { class: 'slug', text: r.slug })
        ]),
        el('td', { class: 'cat', text: r.category || 'other' }),
        el('td', { class: 'tvl num', text: money(r.tvl_usd) }),
        el('td', { class: 'val num', text: money(r.implied_value_usd) }),
        el('td', { class: 'delta num', text: pct(r.value_delta_pct) }),
        el('td', { class: 'steps', text: (r.farm_steps || []).length + ' steps' })
      ]);
      tr.addEventListener('click', function () { toggleDrawer(r.slug); });
      tr.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleDrawer(r.slug); }
      });
      host.appendChild(tr);
    });

    renderPager(all.length, page.length);
    renderSummary(all.length);
  }

  function renderPager(total, shown) {
    var host = document.getElementById('pager');
    if (!host) return;
    host.innerHTML = '';
    var pages = Math.max(1, Math.ceil(total / state.perPage));
    if (pages <= 1) return;
    append(host, [
      el('button', {
        class: 'btn', text: '‹ Prev',
        disabled: state.page <= 1 ? '' : null,
        onclick: function () { if (state.page > 1) { state.page--; renderBoard(); } }
      }),
      el('span', { class: 'pager-info', text: 'Page ' + state.page + ' / ' + pages + ' · ' + total + ' rows' }),
      el('button', {
        class: 'btn', text: 'Next ›',
        disabled: state.page >= pages ? '' : null,
        onclick: function () { if (state.page < pages) { state.page++; renderBoard(); } }
      })
    ]);
  }

  function renderSummary(total) {
    var host = document.getElementById('summary');
    if (!host) return;
    var top = rows[0];
    var watchN = rows.filter(function (r) { return r.watchlist; }).length;
    host.innerHTML = '';
    append(host, [
      el('span', { text: total + ' protocols on the board' }),
      el('span', { text: '· ' + watchN + ' on the watchlist' }),
      el('span', { text: '· top: ' + (top ? top.name + ' at ' + money(top.implied_value_usd) : '—') })
    ]);
  }

  // ---- render: drawer ----------------------------------------------------

  function toggleDrawer(slug) {
    state.openSlug = state.openSlug === slug ? null : slug;
    renderBoard();
    renderDrawer();
  }

  function renderDrawer() {
    var host = document.getElementById('drawer');
    if (!host) return;
    host.innerHTML = '';
    if (!state.openSlug) {
      host.className = 'drawer closed';
      return;
    }
    var r = null;
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].slug === state.openSlug) { r = rows[i]; break; }
    }
    if (!r) return;

    host.className = 'drawer open';
    append(host, [
      el('header', {}, [
        el('h2', { text: r.name || r.slug }),
        el('div', { class: 'sub' }, [
          el('code', { text: r.slug }),
          el('span', { text: ' · rank ' + r.rank + ' · ' + (r.category || 'other') })
        ])
      ]),
      el('section', { class: 'kv' }, [
        kv('Implied value', money(r.implied_value_usd)),
        kv('TVL', money(r.tvl_usd)),
        kv('Value delta', pct(r.value_delta_pct)),
        kv('Watchlist', r.watchlist ? 'yes' : 'no'),
        kv('Farm steps', (r.farm_steps || []).length)
      ]),
      el('section', { class: 'plan' }, [
        el('h3', { text: 'Farm plan' }),
        el('p', { class: 'lede', text: (r.farm_plan || r.plan || 'No plan recorded.') })
      ]),
      el('ol', { class: 'steps' },
        (r.farm_steps || []).map(function (s) {
          return el('li', {}, [el('p', { text: s })]);
        }))
    ]);

    var close = el('button', { class: 'close', text: '×', 'aria-label': 'Close drawer',
      onclick: function () { state.openSlug = null; renderBoard(); renderDrawer(); } });
    host.appendChild(close);
  }

  function kv(k, v) {
    return el('div', { class: 'kv-row' }, [
      el('dt', { text: k }), el('dd', { text: v })
    ]);
  }

  // ---- boot --------------------------------------------------------------

  function boot() {
    renderModel();
    renderFilters();
    renderBoard();
    renderDrawer();
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && state.openSlug) {
        state.openSlug = null; renderBoard(); renderDrawer();
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
