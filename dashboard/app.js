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
  var state = { selected: null, filter: '', sort: 'rank' };

  var usd = new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0
  });

  function money(n) {
    return usd.format(n);
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function slugOf(row) {
    return esc(row.slug);
  }

  function matchesFilter(row) {
    if (!state.filter) return true;
    var q = state.filter.toLowerCase();
    return (row.name || '').toLowerCase().indexOf(q) !== -1 ||
      (row.slug || '').toLowerCase().indexOf(q) !== -1 ||
      (row.category || '').toLowerCase().indexOf(q) !== -1;
  }

  function visibleRows() {
    var rows = DATA.board.rows.filter(matchesFilter);
    var key = state.sort;
    rows.sort(function (a, b) {
      if (key === 'value') return b.implied_value_usd - a.implied_value_usd;
      if (key === 'name') return String(a.name).localeCompare(String(b.name));
      return a.rank - b.rank;
    });
    return rows;
  }

  function rowNode(row) {
    var tr = document.createElement('tr');
    tr.setAttribute('data-slug', row.slug);
    tr.setAttribute('tabindex', '0');
    tr.className = row.watchlist ? 'row watchlist' : 'row';

    var tdRank = document.createElement('td');
    tdRank.className = 'rank';
    tdRank.textContent = row.rank;
    tr.appendChild(tdRank);

    var tdName = document.createElement('td');
    tdName.className = 'name';
    var strong = document.createElement('strong');
    strong.textContent = row.name;
    tdName.appendChild(strong);
    if (row.watchlist) {
      var tag = document.createElement('span');
      tag.className = 'tag';
      tag.textContent = 'watchlist';
      tdName.appendChild(tag);
    }
    if (row.category) {
      var cat = document.createElement('span');
      cat.className = 'cat';
      cat.textContent = row.category;
      tdName.appendChild(cat);
    }
    tr.appendChild(tdName);

    var tdValue = document.createElement('td');
    tdValue.className = 'value';
    tdValue.textContent = money(row.implied_value_usd);
    tr.appendChild(tdValue);

    var tdSteps = document.createElement('td');
    tdSteps.className = 'steps';
    tdSteps.textContent = (row.farm_steps || []).length + ' steps';
    tr.appendChild(tdSteps);

    tr.addEventListener('click', function () { openDrawer(row); });
    tr.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDrawer(row); }
    });
    return tr;
  }

  function render() {
    if (!app) return;
    app.innerHTML = '';
    var rows = visibleRows();
    var head = document.createElement('thead');
    var headTr = document.createElement('tr');
    [['Rank', 'rank'], ['Protocol', 'name'], ['Implied value', 'value'], ['Farm plan', 'steps']].forEach(function (c) {
      var th = document.createElement('th');
      th.textContent = c[0];
      headTr.appendChild(th);
    });
    head.appendChild(headTr);
    app.appendChild(head);

    var body = document.createElement('tbody');
    rows.forEach(function (row) { body.appendChild(rowNode(row)); });
    app.appendChild(body);

    var foot = document.getElementById('count');
    if (foot) foot.textContent = rows.length + ' of ' + DATA.board.rows.length + ' protocols';
  }

  function stepList(steps) {
    var ol = document.createElement('ol');
    (steps || []).forEach(function (s) {
      var li = document.createElement('li');
      li.textContent = s;
      ol.appendChild(li);
    });
    return ol;
  }

  function openDrawer(row) {
    state.selected = row.slug;
    if (!drawer) return;
    if (drawerTitle) drawerTitle.textContent = row.name;
    if (drawerBody) drawerBody.innerHTML = '';
    if (drawerBody) {
      var meta = document.createElement('p');
      meta.className = 'meta';
      meta.textContent = 'rank ' + row.rank + ' · implied value ' + money(row.implied_value_usd) +
        (row.watchlist ? ' · watchlist' : '');
      drawerBody.appendChild(meta);
      drawerBody.appendChild(stepList(row.farm_steps));
    }
    drawer.hidden = false;
    drawer.setAttribute('aria-hidden', 'false');
    Array.prototype.forEach.call(document.querySelectorAll('.row.selected'), function (n) {
      n.classList.remove('selected');
    });
    var node = document.querySelector('.row[data-slug="' + CSS.escape(row.slug) + '"]');
    if (node) node.classList.add('selected');
  }

  function closeDrawer() {
    state.selected = null;
    if (!drawer) return;
    drawer.hidden = true;
    drawer.setAttribute('aria-hidden', 'true');
    Array.prototype.forEach.call(document.querySelectorAll('.row.selected'), function (n) {
      n.classList.remove('selected');
    });
  }

  function bind() {
    if (filterInput) {
      filterInput.addEventListener('input', function () {
        state.filter = filterInput.value || '';
        render();
      });
    }
    if (sortSelect) {
      sortSelect.addEventListener('change', function () {
        state.sort = sortSelect.value || 'rank';
        render();
      });
    }
    if (drawerClose) drawerClose.addEventListener('click', closeDrawer);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeDrawer();
    });
  }

  bind();
  render();
})();
