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
        else if (k.slice(0, 2) === 'on' && typeof attrs[k] === 'function') {
          node.addEventListener(k.slice(2).toLowerCase(), attrs[k]);
        } else if (attrs[k] != null) node.setAttribute(k, attrs[k]);
      }
    }
    appendChildren(node, children);
    return node;
  }

  function appendChildren(node, children) {
    if (children == null) return;
    if (!Array.isArray(children)) children = [children];
    for (var i = 0; i < children.length; i++) {
      var c = children[i];
      if (c == null) continue;
      node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    }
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
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  // ---- model blurb -------------------------------------------------------

  function renderModel() {
    var host = document.getElementById('model');
    if (!host) return;
    var bits = [];
    if (model.name) bits.push(esc(model.name));
    if (model.formula) bits.push(esc(model.formula));
    if (model.caps) {
      var caps = model.caps;
      if (caps.text_max_bytes) {
        bits.push('Text cap ' + esc(caps.text_max_bytes) + ' bytes');
      }
    }
    if (model.disclaimer) bits.push(esc(model.disclaimer));
    host.innerHTML = bits.join(' · ');
  }

  // ---- radar summary -----------------------------------------------------

  function renderRadar() {
    var host = document.getElementById('radar');
    if (!host) return;
    var r = radar;
    var bits = [];
    if (r.watchlist_count != null) {
      bits.push('Watchlist ' + esc(r.watchlist_count));
    }
    if (r.total_count != null) {
      bits.push('Ranked ' + esc(r.total_count));
    }
    if (r.top_slug) {
      bits.push('Top ' + esc(r.top_slug));
    }
    if (r.median_value_usd != null) {
      bits.push('Median ' + money(r.median_value_usd));
    }
    if (r.total_value_usd != null) {
      bits.push('Board value ' + money(r.total_value_usd));
    }
    host.textContent = bits.join(' · ');
  }

  // ---- board rows --------------------------------------------------------

  function renderRows() {
    var frag = document.createDocumentFragment();
    for (var i = 0; i < rows.length; i++) {
      frag.appendChild(renderRow(rows[i], i));
    }
    app.appendChild(frag);
  }

  function renderRow(row, idx) {
    var rank = row.rank || idx + 1;
    var slug = row.slug || '';
    var name = row.name || slug;
    var value = row.implied_value_usd;
    var steps = row.farm_steps || [];
    var isWatch = !!row.watchlist;

    var tr = el('tr', { class: 'row' + (isWatch ? ' row-watch' : '') });

    tr.appendChild(el('td', { class: 'cell-rank', text: String(rank) }));

    var nameCell = el('td', { class: 'cell-name' });
    nameCell.appendChild(el('span', { class: 'name', text: name }));
    if (slug && slug !== name) {
      nameCell.appendChild(el('span', { class: 'slug', text: slug }));
    }
    if (isWatch) {
      nameCell.appendChild(el('span', { class: 'tag', text: 'watch' }));
    }
    tr.appendChild(nameCell);

    tr.appendChild(el('td', { class: 'cell-value', text: money(value) }));

    var stepsCell = el('td', { class: 'cell-steps' });
    stepsCell.appendChild(document.createTextNode(
      steps.length + ' step' + (steps.length === 1 ? '' : 's')
    ));
    tr.appendChild(stepsCell);

    tr.appendChild(el('td', { class: 'cell-open' },
      el('button', {
        class: 'open-btn',
        text: 'Open plan',
        onclick: openDrawer.bind(null, row)
      })
    ));

    return tr;
  }

  // ---- drawer ------------------------------------------------------------

  var drawer = null;
  var drawerTitle = null;
  var drawerBody = null;

  function ensureDrawer() {
    if (drawer) return drawer;
    drawer = el('div', { class: 'drawer', id: 'drawer', role: 'dialog', 'aria-modal': 'true' });
    drawerTitle = el('h2', { class: 'drawer-title' });
    var close = el('button', {
      class: 'drawer-close',
      text: 'Close',
      onclick: closeDrawer
    });
    var head = el('div', { class: 'drawer-head' }, [drawerTitle, close]);
    drawerBody = el('div', { class: 'drawer-body' });
    drawer.appendChild(head);
    drawer.appendChild(drawerBody);
    document.body.appendChild(drawer);
    drawer.addEventListener('click', function (e) {
      if (e.target === drawer) closeDrawer();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && drawer && drawer.classList.contains('open')) {
        closeDrawer();
      }
    });
    return drawer;
  }

  function openDrawer(row) {
    var d = ensureDrawer();
    drawerTitle.textContent = (row.name || row.slug || 'Protocol') +
      ' · ' + money(row.implied_value_usd);
    drawerBody.innerHTML = '';
    drawerBody.appendChild(renderPlan(row));
    d.classList.add('open');
    d.setAttribute('aria-hidden', 'false');
    var btn = d.querySelector('.open-btn');
    if (btn) btn.focus();
  }

  function closeDrawer() {
    if (!drawer) return;
    drawer.classList.remove('open');
    drawer.setAttribute('aria-hidden', 'true');
  }

  function renderPlan(row) {
    var frag = document.createDocumentFragment();
    var steps = row.farm_steps || [];
    if (!steps.length) {
      frag.appendChild(el('p', { class: 'empty', text: 'No farm plan recorded.' }));
      return frag;
    }
    var head = el('div', { class: 'plan-head' }, [
      el('span', { class: 'plan-value', text: money(row.implied_value_usd) }),
      el('span', { class: 'plan-slug', text: row.slug || '' })
    ]);
    frag.appendChild(head);

    var list = el('ol', { class: 'plan-list' });
    for (var i = 0; i < steps.length; i++) {
      var s = steps[i] || '';
      list.appendChild(el('li', { class: 'plan-step' }, document.createTextNode(s)));
    }
    frag.appendChild(list);

    if (row.plan_note) {
      frag.appendChild(el('p', { class: 'plan-note', text: row.plan_note }));
    }
    return frag;
  }

  // ---- filters -----------------------------------------------------------

  function wireFilters() {
    var search = document.getElementById('search');
    if (search) {
      search.addEventListener('input', function () {
        applyFilter(search.value.trim().toLowerCase());
      });
    }
    var watchOnly = document.getElementById('watch-only');
    if (watchOnly) {
      watchOnly.addEventListener('change', function () {
        applyFilter(search ? search.value.trim().toLowerCase() : '', watchOnly.checked);
      });
    }
  }

  function applyFilter(term, watchOnly) {
    if (typeof term !== 'string') term = '';
    if (watchOnly === undefined) {
      var box = document.getElementById('watch-only');
      watchOnly = box && box.checked;
    }
    var trs = app.querySelectorAll('tr.row');
    for (var i = 0; i < trs.length; i++) {
      var tr = trs[i];
      var name = (tr.querySelector('.name') || {}).textContent || '';
      var slug = (tr.querySelector('.slug') || {}).textContent || '';
      var hit = !term ||
        name.toLowerCase().indexOf(term) >= 0 ||
        slug.toLowerCase().indexOf(term) >= 0;
      if (hit && watchOnly && !tr.classList.contains('row-watch')) hit = false;
      tr.style.display = hit ? '' : 'none';
    }
  }

  // ---- boot --------------------------------------------------------------

  function boot() {
    renderModel();
    renderRadar();
    renderRows();
    wireFilters();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
}());
