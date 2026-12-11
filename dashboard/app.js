// Token launch radar dashboard controller (authored rewrite, round 8).
// Reads window.RADAR from data.js, renders the ranked board, opens a per-protocol
// drawer with the farm plan, and keeps every interaction local. No framework, no
// network, no build step. Pure DOM + a tiny state machine.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA || !DATA.board || !DATA.board.rows) return;

  var app = document.getElementById('board');
  if (!app) return;

  var rows = DATA.board.rows;
  var radar = DATA.radar || {};
  var model = DATA.model || {};

  // ---- tiny helpers -------------------------------------------------------
  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    if (attrs) for (var k in attrs) {
      if (k === 'class') n.className = attrs[k];
      else if (k === 'text') n.textContent = attrs[k];
      else if (k === 'html') n.innerHTML = attrs[k];
      else if (k.slice(0, 2) === 'on' && typeof attrs[k] === 'function') {
        n.addEventListener(k.slice(2).toLowerCase(), attrs[k]);
      } else if (attrs[k] != null) n.setAttribute(k, attrs[k]);
    }
    if (kids) for (var i = 0; i < kids.length; i++) {
      var c = kids[i];
      if (c == null) continue;
      n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    }
    return n;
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

  // ---- header / model statement ------------------------------------------
  var head = document.getElementById('head');
  if (head) {
    var h1 = el('h1', { text: 'Token launch radar' });
    var sub = el('p', { class: 'sub', text: 'Pre-token protocols ranked by implied value — what the record is worth if it stays as it is, and what to farm before or after a token is issued.' });
    head.appendChild(h1);
    head.appendChild(sub);
    if (model.description) {
      head.appendChild(el('p', { class: 'model', text: 'Model: ' + model.description }));
    }
    if (model.weights) {
      var w = el('ul', { class: 'weights' });
      for (var k in model.weights) {
        w.appendChild(el('li', { text: k + ' — ' + model.weights[k] }));
      }
      head.appendChild(w);
    }
  }

  // ---- toolbar: search + category filter ---------------------------------
  var bar = document.getElementById('bar');
  var state = { q: '', cat: 'all', sort: 'rank' };

  function categories() {
    var seen = {}, out = [];
    for (var i = 0; i < rows.length; i++) {
      var c = rows[i].category || 'other';
      if (!seen[c]) { seen[c] = 1; out.push(c); }
    }
    return out.sort();
  }

  function buildBar() {
    if (!bar) return;
    bar.innerHTML = '';
    var q = el('input', { type: 'search', placeholder: 'Search name, slug, category…', value: state.q,
      oninput: function (e) { state.q = e.target.value; render(); } });
    bar.appendChild(q);
    var cats = categories();
    var sel = el('select', { onchange: function (e) { state.cat = e.target.value; render(); } });
    sel.appendChild(el('option', { value: 'all', text: 'All categories' }));
    for (var i = 0; i < cats.length; i++) {
      sel.appendChild(el('option', { value: cats[i], text: cats[i] }));
    }
    sel.value = state.cat;
    bar.appendChild(sel);
    var srt = el('select', { onchange: function (e) { state.sort = e.target.value; render(); } });
    [['rank', 'Rank'], ['value', 'Implied value'], ['name', 'Name'], ['tvl', 'TVL']].forEach(function (o) {
      srt.appendChild(el('option', { value: o[0], text: o[1] }));
    });
    srt.value = state.sort;
    bar.appendChild(srt);
    var count = el('span', { class: 'count', id: 'count' });
    bar.appendChild(count);
  }

  function visibleRows() {
    var q = state.q.trim().toLowerCase();
    var out = [];
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      if (state.cat !== 'all' && (r.category || 'other') !== state.cat) continue;
      if (q) {
        var hay = (r.name + ' ' + r.slug + ' ' + (r.category || '')).toLowerCase();
        if (hay.indexOf(q) < 0) continue;
      }
      out.push(r);
    }
    if (state.sort === 'value') out.sort(function (a, b) { return b.implied_value_usd - a.implied_value_usd; });
    else if (state.sort === 'name') out.sort(function (a, b) { return a.name.localeCompare(b.name); });
    else if (state.sort === 'tvl') out.sort(function (a, b) { return (b.tvl_usd || 0) - (a.tvl_usd || 0); });
    else out.sort(function (a, b) { return a.rank - b.rank; });
    return out;
  }

  // ---- board render -------------------------------------------------------
  function render() {
    var vis = visibleRows();
    app.innerHTML = '';
    var cap = el('caption', { id: 'cap' });
    app.appendChild(cap);
    var tbl = el('table', { class: 'board' });
    var thead = el('thead');
    var hrow = el('tr');
    [['#', 40], ['Protocol', null], ['Category', null], ['TVL', null], ['Implied value', null], ['Farm', null]].forEach(function (c) {
      var th = el('th', { text: c[0] });
      if (c[1]) th.style.width = c[1] + 'px';
      hrow.appendChild(th);
    });
    thead.appendChild(hrow);
    tbl.appendChild(thead);
    var tbody = el('tbody');
    for (var i = 0; i < vis.length; i++) {
      tbody.appendChild(rowNode(vis[i]));
    }
    tbl.appendChild(tbody);
    app.appendChild(tbl);
    var c = document.getElementById('count');
    if (c) c.textContent = vis.length + ' of ' + rows.length + ' protocols';
    if (cap) cap.textContent = 'Ranked by implied value. Click a row for the farm plan.';
  }

  function rowNode(r) {
    var tr = el('tr', { tabindex: '0', 'data-slug': r.slug,
      onclick: function () { openDrawer(r); },
      onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDrawer(r); } } });
    tr.appendChild(el('td', { class: 'rank', text: String(r.rank) }));
    var td = el('td', { class: 'name' });
    td.appendChild(el('strong', { text: r.name }));
    td.appendChild(el('div', { class: 'slug', text: r.slug }));
    tr.appendChild(td);
    tr.appendChild(el('td', { text: r.category || 'other' }));
    tr.appendChild(el('td', { class: 'num', text: money(r.tvl_usd) }));
    tr.appendChild(el('td', { class: 'num value', text: money(r.implied_value_usd) }));
    var steps = r.farm_steps || [];
    tr.appendChild(el('td', { class: 'farm', text: steps.length + ' steps' }));
    return tr;
  }

  // ---- drawer with farm plan ---------------------------------------------
  var drawer = document.getElementById('drawer');
  var overlay = document.getElementById('overlay');
  var lastFocus = null;

  function openDrawer(r) {
    lastFocus = document.activeElement;
    if (!drawer) return;
    drawer.innerHTML = '';
    var close = el('button', { class: 'close', text: '×', onclick: closeDrawer });
    var body = el('div', { class: 'd-body' });
    body.appendChild(el('h2', { text: r.name }));
    body.appendChild(el('div', { class: 'd-slug', text: r.slug }));
    var meta = el('dl', { class: 'd-meta' });
    [['Rank', r.rank], ['Category', r.category || 'other'], ['TVL', money(r.tvl_usd)], ['Implied value', money(r.implied_value_usd)], ['Watchlist', r.watchlisted ? 'yes' : 'no']].forEach(function (m) {
      meta.appendChild(el('dt', { text: m[0] }));
      meta.appendChild(el('dd', { text: String(m[1]) }));
    });
    body.appendChild(meta);
    body.appendChild(el('h3', { text: 'Farm plan' }));
    var steps = r.farm_steps || [];
    var ol = el('ol', { class: 'steps' });
    for (var i = 0; i < steps.length; i++) {
      ol.appendChild(el('li', { text: steps[i] }));
    }
    body.appendChild(ol);
    body.appendChild(el('p', { class: 'note', text: 'Implied value is this board\'s own claim from the sealed snapshot; it is not a prediction of issuance.' }));
    drawer.appendChild(close);
    drawer.appendChild(body);
    drawer.classList.add('open');
    if (overlay) overlay.classList.add('open');
    document.body.classList.add('no-scroll');
    close.focus();
  }

  function closeDrawer() {
    if (drawer) drawer.classList.remove('open');
    if (overlay) overlay.classList.remove('open');
    document.body.classList.remove('no-scroll');
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') closeDrawer();
  });
  if (overlay) overlay.addEventListener('click', closeDrawer);

  // ---- watchlist strip ---------------------------------------------------
  var wl = document.getElementById('watchlist');
  if (wl && radar.watchlist && radar.watchlist.length) {
    wl.appendChild(el('h2', { text: 'Watchlist' }));
    wl.appendChild(el('p', { class: 'wl-note', text: 'Protocols flagged in the snapshot, with their board rank.' }));
    var ul = el('ul', { class: 'wl' });
    radar.watchlist.forEach(function (w) {
      var li = el('li', { tabindex: '0' });
      li.appendChild(el('span', { class: 'wl-name', text: w.name || w.slug }));
      li.appendChild(el('span', { class: 'wl-rank', text: 'rank ' + (w.rank || '—') }));
      li.addEventListener('click', function () {
        var r = rows.filter(function (x) { return x.slug === w.slug; })[0];
        if (r) openDrawer(r);
      });
      ul.appendChild(li);
    });
    wl.appendChild(ul);
  }

  // ---- boot --------------------------------------------------------------
  buildBar();
  render();
})();
