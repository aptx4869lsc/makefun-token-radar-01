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

  // ---- helpers -------------------------------------------------------------

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }

  function money(n) {
    if (n == null || isNaN(n)) return '—';
    var v = Number(n);
    if (v >= 1e9) return '$' + (v / 1e9).toFixed(2) + 'B';
    if (v >= 1e6) return '$' + (v / 1e6).toFixed(2) + 'M';
    if (v >= 1e3) return '$' + (v / 1e3).toFixed(1) + 'K';
    return '$' + v.toFixed(0);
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
    cat: 'all',
    watch: false,
    sort: 'rank',
    open: null
  };

  var cats = {};
  rows.forEach(function (r) {
    var c = r.category || 'other';
    cats[c] = (cats[c] || 0) + 1;
  });
  var catList = Object.keys(cats).sort();

  // ---- header / model card ------------------------------------------------

  var hdr = document.getElementById('hdr');
  if (hdr) {
    hdr.textContent = 'Token launch radar';
    var sub = document.getElementById('sub');
    if (sub) {
      sub.textContent = (model.name || 'Radar model') +
        ' · ' + rows.length + ' pre-token protocols ranked by implied value';
    }
  }

  var mcard = document.getElementById('model-card');
  if (mcard) {
    var mtext = model.blurb ||
      'Implied value is the entry\'s own claim from the protocol record: ' +
      'TVL, age, category and watchlist weight. It does not predict whether ' +
      'or when a token is issued.';
    mcard.textContent = mtext;
  }

  // ---- filters -------------------------------------------------------------

  var q = document.getElementById('q');
  if (q) {
    q.addEventListener('input', function () {
      state.query = q.value.trim().toLowerCase();
      render();
    });
  }

  var catbar = document.getElementById('cats');
  if (catbar) {
    catbar.appendChild(el('button', 'chip' + (state.cat === 'all' ? ' on' : ''), 'all'));
    catbar.lastChild.addEventListener('click', function () {
      state.cat = 'all'; syncCats(); render();
    });
    catList.forEach(function (c) {
      var b = el('button', 'chip' + (state.cat === c ? ' on' : ''), c + ' · ' + cats[c]);
      b.addEventListener('click', function () {
        state.cat = c; syncCats(); render();
      });
      catbar.appendChild(b);
    });
  }

  function syncCats() {
    if (!catbar) return;
    Array.prototype.forEach.call(catbar.children, function (b) {
      var label = b.textContent.split(' · ')[0];
      b.className = 'chip' + (state.cat === label || (state.cat === 'all' && label === 'all') ? ' on' : '');
    });
  }

  var wbtn = document.getElementById('watch-btn');
  if (wbtn) {
    wbtn.addEventListener('click', function () {
      state.watch = !state.watch;
      wbtn.className = 'chip' + (state.watch ? ' on' : '');
      wbtn.textContent = state.watch ? 'watchlist only · on' : 'watchlist only';
      render();
    });
  }

  var ssel = document.getElementById('sort');
  if (ssel) {
    ssel.addEventListener('change', function () {
      state.sort = ssel.value; render();
    });
  }

  // ---- filtering + sorting ------------------------------------------------

  function visible() {
    var out = rows.filter(function (r) {
      if (state.watch && !r.watchlist) return false;
      if (state.cat !== 'all' && (r.category || 'other') !== state.cat) return false;
      if (state.query) {
        var hay = (r.slug + ' ' + r.name + ' ' + (r.category || '')).toLowerCase();
        if (hay.indexOf(state.query) < 0) return false;
      }
      return true;
    });
    var dir = state.sort === 'value' ? -1 : 1;
    var key = state.sort === 'value' ?
      function (r) { return Number(r.implied_value_usd) || 0; } :
      function (r) { return Number(r.rank) || 0; };
    out.sort(function (a, b) {
      var d = (key(a) - key(b)) * dir;
      if (d !== 0) return d;
      return String(a.slug).localeCompare(String(b.slug));
    });
    return out;
  }

  // ---- board rendering -----------------------------------------------------

  function render() {
    var list = visible();
    app.innerHTML = '';
    if (!list.length) {
      app.appendChild(el('div', 'empty', 'No protocol matches this filter.'));
      return;
    }
    list.forEach(function (r) {
      var tr = el('tr', 'row');
      tr.appendChild(el('td', 'c rank', String(r.rank)));
      tr.appendChild(el('td', 'c name', r.name || r.slug));
      tr.appendChild(el('td', 'c slug', r.slug));
      tr.appendChild(el('td', 'c cat', r.category || 'other'));
      tr.appendChild(el('td', 'c val', money(r.implied_value_usd)));
      tr.appendChild(el('td', 'c flag', r.watchlist ? '★' : ''));
      tr.addEventListener('click', function () { openDrawer(r); });
      app.appendChild(tr);
    });
  }

  // ---- drawer / farm plan --------------------------------------------------

  var drawer = document.getElementById('drawer');
  var backdrop = document.getElementById('backdrop');

  function closeDrawer() {
    state.open = null;
    if (drawer) drawer.hidden = true;
    if (backdrop) backdrop.hidden = true;
  }

  function openDrawer(r) {
    state.open = r;
    if (!drawer) return;
    var title = document.getElementById('d-title');
    if (title) title.textContent = (r.name || r.slug) + ' · ' + r.slug;
    var meta = document.getElementById('d-meta');
    if (meta) {
      meta.textContent = (r.category || 'other') + ' · rank ' + r.rank +
        ' · implied value ' + money(r.implied_value_usd) +
        (r.watchlist ? ' · watchlist' : '');
    }
    var steps = document.getElementById('d-steps');
    if (steps) {
      steps.innerHTML = '';
      var list = r.farm_steps || [];
      if (!list.length) {
        steps.appendChild(el('li', 'muted', 'No farm plan recorded.'));
      } else {
        list.forEach(function (s, i) {
          var li = el('li');
          li.appendChild(el('b', null, (i + 1) + '. '));
          li.appendChild(document.createTextNode(s));
          steps.appendChild(li);
        });
      }
    }
    drawer.hidden = false;
    if (backdrop) backdrop.hidden = false;
  }

  if (drawer) {
    var dc = document.getElementById('d-close');
    if (dc) dc.addEventListener('click', closeDrawer);
  }
  if (backdrop) backdrop.addEventListener('click', closeDrawer);
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') closeDrawer();
  });

  // ---- boot ----------------------------------------------------------------

  syncCats();
  render();
})();
