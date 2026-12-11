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

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function money(n) {
    n = Number(n) || 0;
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + n.toFixed(0);
  }

  function pad(n, w) {
    n = String(n);
    while (n.length < (w || 2)) n = '0' + n;
    return n;
  }

  // ---- state ------------------------------------------------------------

  var state = {
    query: '',
    category: 'all',
    watchlistOnly: false,
    sort: 'value',
    page: 1,
    perPage: 25,
    openSlug: null
  };

  var categories = [];
  rows.forEach(function (r) {
    var c = r.category || 'other';
    if (categories.indexOf(c) < 0) categories.push(c);
  });
  categories.sort();

  // ---- filtering --------------------------------------------------------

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
      if (state.sort === 'name') return (a.name || a.slug).localeCompare(b.name || b.slug);
      if (state.sort === 'tvl') return (b.tvl_usd || 0) - (a.tvl_usd || 0);
      return (b.implied_value_usd || 0) - (a.implied_value_usd || 0);
    });
    return out;
  }

  // ---- board rendering --------------------------------------------------

  function renderBoard() {
    var list = visibleRows();
    var pages = Math.max(1, Math.ceil(list.length / state.perPage));
    if (state.page > pages) state.page = pages;
    if (state.page < 1) state.page = 1;
    var slice = list.slice((state.page - 1) * state.perPage, state.page * state.perPage);

    var html = '';
    slice.forEach(function (r, i) {
      var rank = (state.page - 1) * state.perPage + i + 1;
      var open = state.openSlug === r.slug;
      html += '<tr class="' + (open ? 'open ' : '') + (r.watchlist ? 'watch' : '') + '" data-slug="' + esc(r.slug) + '">' +
        '<td class="rank">' + pad(rank) + '</td>' +
        '<td><div class="name"><span class="slug">' + esc(r.slug) + '</span>' +
        (r.watchlist ? '<span class="tag">watchlist</span>' : '') + '</div></td>' +
        '<td class="cat">' + esc(r.category || 'other') + '</td>' +
        '<td class="num">' + money(r.implied_value_usd) + '</td>' +
        '<td class="num muted">' + money(r.tvl_usd) + '</td>' +
        '<td class="num muted">' + (r.age_days || 0) + 'd</td>' +
        '<td class="arrow" aria-hidden="true">' + (open ? '▾' : '▸') + '</td>' +
        '</tr>';
    });
    if (!slice.length) {
      html = '<tr><td colspan="7" class="empty">No protocol matches this filter.</td></tr>';
    }
    app.innerHTML = html;
    renderMeta(list.length, pages);
    renderDrawer();
  }

  function renderMeta(count, pages) {
    var meta = document.getElementById('meta');
    if (!meta) return;
    var shown = Math.min(state.perPage * state.page, count);
    meta.textContent = count + ' protocol' + (count === 1 ? '' : 's') +
      ' · showing ' + shown + ' · page ' + state.page + '/' + pages;
  }

  // ---- drawer / farm plan ----------------------------------------------

  function renderDrawer() {
    var drawer = document.getElementById('drawer');
    if (!drawer) return;
    if (!state.openSlug) {
      drawer.innerHTML = '<p class="hint">Pick a protocol to see its farm plan.</p>';
      drawer.setAttribute('aria-hidden', 'true');
      return;
    }
    var r = rows.filter(function (x) { return x.slug === state.openSlug; })[0];
    if (!r) { state.openSlug = null; renderDrawer(); return; }

    var steps = r.farm_steps || [];
    var stepsHtml = steps.map(function (s, i) {
      return '<li><span class="step-no">' + (i + 1) + '</span><span>' + esc(s) + '</span></li>';
    }).join('');

    drawer.innerHTML =
      '<div class="drawer-head">' +
      '<h2>' + esc(r.name || r.slug) + '</h2>' +
      '<p class="sub">' + esc(r.slug) + ' · ' + esc(r.category || 'other') + '</p>' +
      '</div>' +
      '<dl class="facts">' +
      '<dt>Implied value</dt><dd>' + money(r.implied_value_usd) + '</dd>' +
      '<dt>TVL</dt><dd>' + money(r.tvl_usd) + '</dd>' +
      '<dt>Age</dt><dd>' + (r.age_days || 0) + ' days</dd>' +
      '<dt>Score</dt><dd>' + (r.score == null ? '—' : Number(r.score).toFixed(3)) + '</dd>' +
      '</dl>' +
      '<h3>Farm plan</h3>' +
      '<ol class="steps">' + stepsHtml + '</ol>';
    drawer.setAttribute('aria-hidden', 'false');
  }

  function toggleRow(slug) {
    state.openSlug = state.openSlug === slug ? null : slug;
    renderBoard();
  }

  // ---- controls ---------------------------------------------------------

  function bindControls() {
    var search = document.getElementById('search');
    if (search) {
      search.addEventListener('input', function () {
        state.query = search.value;
        state.page = 1;
        renderBoard();
      });
    }

    var catSel = document.getElementById('category');
    if (catSel) {
      catSel.addEventListener('change', function () {
        state.category = catSel.value;
        state.page = 1;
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

    var watch = document.getElementById('watch');
    if (watch) {
      watch.addEventListener('change', function () {
        state.watchlistOnly = watch.checked;
        state.page = 1;
        renderBoard();
      });
    }

    var prev = document.getElementById('prev');
    if (prev) {
      prev.addEventListener('click', function () {
        if (state.page > 1) { state.page--; renderBoard(); }
      });
    }
    var next = document.getElementById('next');
    if (next) {
      next.addEventListener('click', function () {
        state.page++; renderBoard();
      });
    }

    app.addEventListener('click', function (e) {
      var tr = e.target.closest('tr[data-slug]');
      if (tr) toggleRow(tr.getAttribute('data-slug'));
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === '/' && document.activeElement.tagName !== 'INPUT') {
        e.preventDefault();
        if (search) search.focus();
      }
      if (e.key === 'Escape') {
        if (state.openSlug) { state.openSlug = null; renderBoard(); }
      }
    });
  }

  // ---- model blurb ------------------------------------------------------

  function renderModel() {
    var box = document.getElementById('model');
    if (!box || !model) return;
    var bits = [];
    if (model.description) bits.push(String(model.description));
    if (model.formula) bits.push('Formula: ' + String(model.formula));
    if (model.caps) {
      Object.keys(model.caps).forEach(function (k) {
        bits.push(k + ': ' + model.caps[k]);
      });
    }
    box.innerHTML = bits.map(function (b) { return '<p>' + esc(b) + '</p>'; }).join('');
  }

  // ---- boot -------------------------------------------------------------

  function boot() {
    var catSel = document.getElementById('category');
    if (catSel) {
      var opts = '<option value="all">All categories</option>';
      categories.forEach(function (c) {
        opts += '<option value="' + esc(c) + '">' + esc(c) + '</option>';
      });
      catSel.innerHTML = opts;
    }
    bindControls();
    renderModel();
    renderBoard();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
