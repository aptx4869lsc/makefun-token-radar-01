// Token Radar dashboard controller. Reads window.RADAR from data.js, renders the ranked board,
// opens a per-protocol drawer with the farm plan, and keeps every interaction local.
// No framework, no network: same data.js in, same DOM out.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA || !DATA.board || !DATA.board.rows) return;

  var app = document.getElementById('board');
  if (!app) return;

  var drawer = document.getElementById('drawer');
  var drawerTitle = document.getElementById('drawer-title');
  var drawerBody = document.getElementById('drawer-body');
  var drawerClose = document.getElementById('drawer-close');
  var searchInput = document.getElementById('search');
  var filterWatch = document.getElementById('filter-watch');
  var filterCat = document.getElementById('filter-cat');
  var sortSelect = document.getElementById('sort');
  var countLabel = document.getElementById('count');
  var emptyHint = document.getElementById('empty');

  var rows = DATA.board.rows || [];
  var radar = DATA.radar || {};
  var cats = radar.categories || [];

  var state = {
    query: '',
    watch: 'all',
    cat: 'all',
    sort: 'rank'
  };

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

  function catList(c) {
    var arr = radar.category_names || {};
    return arr[c] || c || 'uncategorized';
  }

  function matches(row) {
    if (state.watch === 'watch' && !row.watchlist) return false;
    if (state.watch === 'unwatched' && row.watchlist) return false;
    if (state.cat !== 'all' && String(row.category) !== String(state.cat)) return false;
    if (state.query) {
      var q = state.query.toLowerCase();
      var hay = (row.slug + ' ' + row.name + ' ' + catList(row.category)).toLowerCase();
      if (hay.indexOf(q) < 0) return false;
    }
    return true;
  }

  function visibleRows() {
    var out = rows.filter(matches);
    var key = state.sort;
    out.sort(function (a, b) {
      if (key === 'value') return (b.implied_value_usd || 0) - (a.implied_value_usd || 0);
      if (key === 'name') return String(a.name).localeCompare(String(b.name));
      if (key === 'tvl') return (b.tvl_usd || 0) - (a.tvl_usd || 0);
      return (a.rank || 0) - (b.rank || 0);
    });
    return out;
  }

  function rowNode(row) {
    var tr = document.createElement('tr');
    tr.className = 'row' + (row.watchlist ? ' row-watch' : '');
    tr.dataset.slug = row.slug;

    var tdRank = document.createElement('td');
    tdRank.className = 'cell-rank';
    tdRank.textContent = String(row.rank);
    tr.appendChild(tdRank);

    var tdName = document.createElement('td');
    tdName.className = 'cell-name';
    var nameWrap = document.createElement('div');
    nameWrap.className = 'name-wrap';
    var nameSpan = document.createElement('span');
    nameSpan.className = 'name';
    nameSpan.textContent = row.name || row.slug;
    nameWrap.appendChild(nameSpan);
    var slugSpan = document.createElement('span');
    slugSpan.className = 'slug';
    slugSpan.textContent = row.slug;
    nameWrap.appendChild(slugSpan);
    tdName.appendChild(nameWrap);
    tr.appendChild(tdName);

    var tdCat = document.createElement('td');
    tdCat.className = 'cell-cat';
    tdCat.textContent = catList(row.category);
    tr.appendChild(tdCat);

    var tdTvl = document.createElement('td');
    tdTvl.className = 'cell-num';
    tdTvl.textContent = money(row.tvl_usd);
    tr.appendChild(tdTvl);

    var tdVal = document.createElement('td');
    tdVal.className = 'cell-num cell-value';
    tdVal.textContent = money(row.implied_value_usd);
    tr.appendChild(tdVal);

    var tdWatch = document.createElement('td');
    tdWatch.className = 'cell-watch';
    var watchDot = document.createElement('span');
    watchDot.className = 'dot' + (row.watchlist ? ' on' : '');
    tdWatch.appendChild(watchDot);
    tr.appendChild(tdWatch);

    tr.addEventListener('click', function () { openDrawer(row); });
    return tr;
  }

  function render() {
    if (!app) return;
    app.textContent = '';
    var list = visibleRows();
    if (countLabel) countLabel.textContent = list.length + ' of ' + rows.length + ' protocols';
    if (!list.length) {
      if (emptyHint) emptyHint.hidden = false;
      return;
    }
    if (emptyHint) emptyHint.hidden = true;
    var frag = document.createDocumentFragment();
    for (var i = 0; i < list.length; i++) frag.appendChild(rowNode(list[i]));
    app.appendChild(frag);
  }

  function openDrawer(row) {
    if (!drawer || !drawerBody) return;
    if (drawerTitle) drawerTitle.textContent = row.name || row.slug;
    drawerBody.textContent = '';

    var meta = document.createElement('div');
    meta.className = 'drawer-meta';
    var kv = function (label, value) {
      var div = document.createElement('div');
      div.className = 'kv';
      var k = document.createElement('span');
      k.className = 'kv-k';
      k.textContent = label;
      var v = document.createElement('span');
      v.className = 'kv-v';
      v.textContent = value;
      div.appendChild(k);
      div.appendChild(v);
      return div;
    };
    meta.appendChild(kv('rank', '#' + row.rank));
    meta.appendChild(kv('category', catList(row.category)));
    meta.appendChild(kv('tvl', money(row.tvl_usd)));
    meta.appendChild(kv('implied value', money(row.implied_value_usd)));
    meta.appendChild(kv('age', (row.age_days || 0) + ' days'));
    meta.appendChild(kv('slug', row.slug));
    drawerBody.appendChild(meta);

    var steps = document.createElement('ol');
    steps.className = 'farm-steps';
    var stepsArr = row.farm_steps || [];
    for (var i = 0; i < stepsArr.length; i++) {
      var li = document.createElement('li');
      li.textContent = stepsArr[i];
      steps.appendChild(li);
    }
    drawerBody.appendChild(steps);

    if (row.note) {
      var note = document.createElement('p');
      note.className = 'drawer-note';
      note.textContent = row.note;
      drawerBody.appendChild(note);
    }

    drawer.hidden = false;
    drawer.classList.add('open');
  }

  function closeDrawer() {
    if (!drawer) return;
    drawer.classList.remove('open');
    drawer.hidden = true;
  }

  function bindControls() {
    if (searchInput) {
      searchInput.addEventListener('input', function () {
        state.query = searchInput.value.trim();
        render();
      });
    }
    if (filterWatch) {
      filterWatch.addEventListener('change', function () {
        state.watch = filterWatch.value;
        render();
      });
    }
    if (filterCat) {
      filterCat.addEventListener('change', function () {
        state.cat = filterCat.value;
        render();
      });
    }
    if (sortSelect) {
      sortSelect.addEventListener('change', function () {
        state.sort = sortSelect.value;
        render();
      });
    }
    if (drawerClose) drawerClose.addEventListener('click', closeDrawer);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeDrawer();
    });
  }

  function buildCatOptions() {
    if (!filterCat) return;
    filterCat.textContent = '';
    var all = document.createElement('option');
    all.value = 'all';
    all.textContent = 'all categories';
    filterCat.appendChild(all);
    for (var i = 0; i < cats.length; i++) {
      var opt = document.createElement('option');
      opt.value = cats[i];
      opt.textContent = catList(cats[i]);
      filterCat.appendChild(opt);
    }
  }

  buildCatOptions();
  bindControls();
  render();
})();
