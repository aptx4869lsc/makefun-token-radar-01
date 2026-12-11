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

  var state = {
    query: '',
    category: 'all',
    sort: 'rank',
    selected: null
  };

  var CATEGORY_ORDER = ['all'].concat(
    (radar.categories || []).slice().sort()
  );

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function money(n) {
    n = Number(n) || 0;
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + n.toFixed(0);
  }

  function slugOf(row) {
    return row.slug || row.id || row.name;
  }

  function rowMatches(row) {
    var q = state.query.trim().toLowerCase();
    if (q) {
      var hay = (row.name + ' ' + slugOf(row) + ' ' + (row.category || '')).toLowerCase();
      if (hay.indexOf(q) < 0) return false;
    }
    if (state.category !== 'all' && (row.category || 'other') !== state.category) {
      return false;
    }
    return true;
  }

  function visibleRows() {
    var out = rows.filter(rowMatches);
    out.sort(function (a, b) {
      if (state.sort === 'value') {
        return (b.implied_value_usd || 0) - (a.implied_value_usd || 0);
      }
      if (state.sort === 'name') {
        return String(a.name).localeCompare(String(b.name));
      }
      return (a.rank || 0) - (b.rank || 0);
    });
    return out;
  }

  function barWidth(value) {
    var max = 1;
    for (var i = 0; i < rows.length; i++) {
      max = Math.max(max, rows[i].implied_value_usd || 0);
    }
    var v = Number(value) || 0;
    return Math.max(4, Math.round((v / max) * 100)) + '%';
  }

  function renderToolbar() {
    var bar = document.getElementById('toolbar');
    if (!bar) return;

    var cats = CATEGORY_ORDER.map(function (c) {
      var label = c === 'all' ? 'All categories' : esc(c);
      var active = state.category === c ? ' active' : '';
      return '<button type="button" class="chip' + active + '" data-cat="' + esc(c) + '">' + label + '</button>';
    }).join('');

    bar.innerHTML =
      '<input id="query" type="search" placeholder="Filter by name or slug" value="' + esc(state.query) + '" aria-label="Filter the board">' +
      '<div class="chips" role="group" aria-label="Category">' + cats + '</div>' +
      '<select id="sort" aria-label="Sort order">' +
      '<option value="rank"' + (state.sort === 'rank' ? ' selected' : '') + '>Rank</option>' +
      '<option value="value"' + (state.sort === 'value' ? ' selected' : '') + '>Value</option>' +
      '<option value="name"' + (state.sort === 'name' ? ' selected' : '') + '>Name</option>' +
      '</select>';

    var query = document.getElementById('query');
    if (query) {
      query.addEventListener('input', function () {
        state.query = query.value;
        renderRows();
      });
    }

    var sortSel = document.getElementById('sort');
    if (sortSel) {
      sortSel.addEventListener('change', function () {
        state.sort = sortSel.value;
        renderRows();
      });
    }

    var chips = bar.querySelectorAll('.chip');
    Array.prototype.forEach.call(chips, function (chip) {
      chip.addEventListener('click', function () {
        state.category = chip.getAttribute('data-cat');
        renderToolbar();
        renderRows();
      });
    });
  }

  function renderRows() {
    var list = document.getElementById('rows');
    if (!list) return;

    var out = visibleRows();
    if (!out.length) {
      list.innerHTML = '<p class="empty">No protocol matches that filter.</p>';
      return;
    }

    var html = out.map(function (row) {
      var slug = esc(slugOf(row));
      var steps = row.farm_steps || [];
      var stepCount = steps.length;
      var active = state.selected === slug ? ' open' : '';
      return '' +
        '<article class="row' + active + '" data-slug="' + slug + '">' +
          '<div class="row-head" tabindex="0" role="button" aria-expanded="' + (state.selected === slug ? 'true' : 'false') + '">' +
            '<span class="rank">' + esc(row.rank) + '</span>' +
            '<div class="who">' +
              '<h3>' + esc(row.name) + '</h3>' +
              '<p class="meta">' + esc(row.category || 'other') + ' · ' + stepCount + ' farm steps</p>' +
            '</div>' +
            '<div class="value">' +
              '<strong>' + money(row.implied_value_usd) + '</strong>' +
              '<span class="bar"><span style="width:' + barWidth(row.implied_value_usd) + '"></span></span>' +
            '</div>' +
          '</div>' +
          '<div class="steps" hidden>' +
            '<ol>' +
              steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') +
            '</ol>' +
          '</div>' +
        '</article>';
    }).join('');

    list.innerHTML = html;

    Array.prototype.forEach.call(list.querySelectorAll('.row-head'), function (head) {
      var toggle = function () {
        var slug = head.parentNode.getAttribute('data-slug');
        state.selected = state.selected === slug ? null : slug;
        renderRows();
      };
      head.addEventListener('click', toggle);
      head.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          toggle();
        }
      });
    });
  }

  function renderModel() {
    var box = document.getElementById('model');
    if (!box) return;
    var bits = [];
    if (model.name) bits.push('<strong>Model:</strong> ' + esc(model.name));
    if (model.description) bits.push(esc(model.description));
    if (model.formula) bits.push('<code>' + esc(model.formula) + '</code>');
    if (model.caps) {
      bits.push('<strong>Caps:</strong> text ' + esc(model.caps.text_max_bytes) +
        ' bytes · screenshots ' + esc(model.caps.screenshots ? model.caps.screenshots.max : '') +
        ' × ' + esc(model.caps.screenshots ? model.caps.screenshots.max_bytes : '') + ' bytes');
    }
    box.innerHTML = bits.join('<br>') || 'Model details unavailable.';
  }

  function renderSummary() {
    var box = document.getElementById('summary');
    if (!box) return;
    var total = rows.reduce(function (n, r) { return n + (r.implied_value_usd || 0); }, 0);
    var watch = rows.filter(function (r) { return r.watchlist; }).length;
    box.innerHTML =
      '<span><strong>' + rows.length + '</strong> protocols</span>' +
      '<span><strong>' + money(total) + '</strong> implied value</span>' +
      '<span><strong>' + watch + '</strong> on the watchlist</span>';
  }

  function boot() {
    renderToolbar();
    renderRows();
    renderModel();
    renderSummary();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
}());
