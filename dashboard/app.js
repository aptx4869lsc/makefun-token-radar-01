// Token Radar dashboard controller. Reads window.RADAR from data.js, renders the ranked board,
// opens a per-protocol drawer with the farm plan, and keeps every interaction local.
// No framework, no network: same data.js in, same DOM out.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA || !DATA.board || !DATA.board.rows) return;

  var app = document.getElementById('board');
  var drawer = document.getElementById('drawer');
  var drawerTitle = document.getElementById('drawer-title');
  var drawerBody = document.getElementById('drawer-body');
  var drawerClose = document.getElementById('drawer-close');
  var filterInput = document.getElementById('filter');
  var sortSelect = document.getElementById('sort');
  var watchOnly = document.getElementById('watch-only');
  var countLabel = document.getElementById('count');
  var modelNote = document.getElementById('model-note');

  var rows = DATA.board.rows || [];
  var watch = DATA.watchlist || [];
  var model = DATA.model || {};
  var state = { filter: '', sort: 'rank', watchOnly: false };

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fmtUSD(n) {
    var v = Number(n) || 0;
    if (v >= 1e9) return '$' + (v / 1e9).toFixed(2) + 'B';
    if (v >= 1e6) return '$' + (v / 1e6).toFixed(2) + 'M';
    if (v >= 1e3) return '$' + (v / 1e3).toFixed(1) + 'K';
    return '$' + v.toFixed(0);
  }

  function slugSet() {
    var s = {};
    for (var i = 0; i < watch.length; i++) s[watch[i]] = true;
    return s;
  }

  function visibleRows() {
    var ws = slugSet();
    var f = state.filter.trim().toLowerCase();
    var out = [];
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      if (state.watchOnly && !ws[r.slug]) continue;
      if (f) {
        var hay = (r.slug + ' ' + (r.name || '') + ' ' + (r.category || '')).toLowerCase();
        if (hay.indexOf(f) < 0) continue;
      }
      out.push(r);
    }
    var key = state.sort;
    out.sort(function (a, b) {
      if (key === 'value') return (b.implied_value_usd || 0) - (a.implied_value_usd || 0);
      if (key === 'name') return String(a.name || '').localeCompare(String(b.name || ''));
      return (a.rank || 0) - (b.rank || 0);
    });
    return out;
  }

  function rowNode(r) {
    var ws = slugSet();
    var isWatch = !!ws[r.slug];
    var tr = document.createElement('tr');
    tr.className = 'row' + (isWatch ? ' row-watch' : '');
    tr.dataset.slug = r.slug;

    var tdRank = document.createElement('td');
    tdRank.className = 'cell-rank';
    tdRank.textContent = r.rank;
    tr.appendChild(tdRank);

    var tdName = document.createElement('td');
    tdName.className = 'cell-name';
    var nameWrap = document.createElement('div');
    nameWrap.className = 'name-wrap';
    var nm = document.createElement('span');
    nm.className = 'name';
    nm.textContent = r.name || r.slug;
    nameWrap.appendChild(nm);
    if (isWatch) {
      var tag = document.createElement('span');
      tag.className = 'tag tag-watch';
      tag.textContent = 'watch';
      nameWrap.appendChild(tag);
    }
    var slug = document.createElement('span');
    slug.className = 'slug';
    slug.textContent = r.slug;
    nameWrap.appendChild(slug);
    tdName.appendChild(nameWrap);
    tr.appendChild(tdName);

    var tdCat = document.createElement('td');
    tdCat.className = 'cell-cat';
    tdCat.textContent = r.category || '—';
    tr.appendChild(tdCat);

    var tdVal = document.createElement('td');
    tdVal.className = 'cell-val';
    tdVal.textContent = fmtUSD(r.implied_value_usd);
    tr.appendChild(tdVal);

    var tdSteps = document.createElement('td');
    tdSteps.className = 'cell-steps';
    tdSteps.textContent = (r.farm_steps || []).length + ' steps';
    tr.appendChild(tdSteps);

    return tr;
  }

  function render() {
    if (!app) return;
    app.innerHTML = '';
    var vis = visibleRows();
    if (countLabel) countLabel.textContent = vis.length + ' of ' + rows.length + ' protocols';
    var frag = document.createDocumentFragment();
    for (var i = 0; i < vis.length; i++) frag.appendChild(rowNode(vis[i]));
    app.appendChild(frag);
  }

  function openDrawer(r) {
    if (!drawer || !drawerBody) return;
    if (drawerTitle) drawerTitle.textContent = r.name || r.slug;
    var html = '';
    html += '<div class="kv"><span class="k">Slug</span><span class="v">' + esc(r.slug) + '</span></div>';
    html += '<div class="kv"><span class="k">Category</span><span class="v">' + esc(r.category || '—') + '</span></div>';
    html += '<div class="kv"><span class="k">Implied value</span><span class="v">' + esc(fmtUSD(r.implied_value_usd)) + '</span></div>';
    html += '<div class="kv"><span class="k">Rank</span><span class="v">#' + esc(r.rank) + '</span></div>';
    var steps = r.farm_steps || [];
    html += '<h3 class="steps-title">Farm plan (' + steps.length + ')</h3>';
    html += '<ol class="steps">';
    for (var i = 0; i < steps.length; i++) {
      html += '<li>' + esc(steps[i]) + '</li>';
    }
    html += '</ol>';
    drawerBody.innerHTML = html;
    drawer.hidden = false;
    drawer.classList.add('open');
  }

  function closeDrawer() {
    if (!drawer) return;
    drawer.classList.remove('open');
    drawer.hidden = true;
  }

  function onBoardClick(e) {
    var tr = e.target.closest ? e.target.closest('tr.row') : null;
    if (!tr || !app.contains(tr)) return;
    var slug = tr.dataset.slug;
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].slug === slug) { openDrawer(rows[i]); return; }
    }
  }

  function onFilter() {
    if (filterInput) state.filter = filterInput.value;
    render();
  }

  function onSort() {
    if (sortSelect) state.sort = sortSelect.value;
    render();
  }

  function onWatch() {
    if (watchOnly) state.watchOnly = watchOnly.checked;
    render();
  }

  function bind() {
    if (filterInput) filterInput.addEventListener('input', onFilter);
    if (sortSelect) sortSelect.addEventListener('change', onSort);
    if (watchOnly) watchOnly.addEventListener('change', onWatch);
    if (drawerClose) drawerClose.addEventListener('click', closeDrawer);
    if (app) app.addEventListener('click', onBoardClick);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeDrawer();
    });
  }

  function renderModel() {
    if (!modelNote) return;
    var bits = [];
    if (model.name) bits.push(model.name);
    if (model.blurb) bits.push(model.blurb);
    modelNote.textContent = bits.join(' — ');
  }

  renderModel();
  bind();
  render();
})();
