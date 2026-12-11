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
      var child = children[i];
      if (child == null) continue;
      node.appendChild(
        typeof child === 'string' ? document.createTextNode(child) : child
      );
    }
  }

  function money(n) {
    if (n == null || isNaN(n)) return '—';
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(n);
  }

  function pct(n) {
    if (n == null || isNaN(n)) return '—';
    return (n * 100).toFixed(1) + '%';
  }

  function slugClass(slug) {
    return String(slug || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  // ---- model blurb ------------------------------------------------------

  function renderModel() {
    var host = document.getElementById('model');
    if (!host) return;
    var parts = [];
    if (model.name) parts.push(model.name);
    if (model.weights) {
      for (var k in model.weights) {
        parts.push(k + ' × ' + model.weights[k]);
      }
    }
    if (model.note) parts.push(model.note);
    host.textContent = parts.join(' · ');
  }

  // ---- radar summary ----------------------------------------------------

  function renderRadar() {
    var host = document.getElementById('radar');
    if (!host) return;
    var bits = [];
    if (radar.watchlist && radar.watchlist.length) {
      bits.push('Watchlist: ' + radar.watchlist.length + ' protocols');
    }
    if (radar.total) bits.push('Scored: ' + radar.total);
    if (radar.top) bits.push('Top: ' + (radar.top.name || '') + ' at ' + money(radar.top.implied_value_usd));
    host.textContent = bits.join(' · ');
  }

  // ---- board rows -------------------------------------------------------

  function renderRow(row, index) {
    var slug = slugClass(row.slug);
    var tr = el('tr', { class: 'row', 'data-slug': slug });

    tr.appendChild(el('td', { class: 'rank' }, String(row.rank)));
    tr.appendChild(
      el('td', { class: 'name' }, [
        el('span', { class: 'name-text', text: row.name || row.slug }),
        row.slug ? el('span', { class: 'slug', text: row.slug }) : null,
      ])
    );
    tr.appendChild(el('td', { class: 'value' }, money(row.implied_value_usd)));
    tr.appendChild(
      el('td', { class: 'tvl' }, money(row.tvl_usd))
    );
    tr.appendChild(
      el('td', { class: 'watch' }, row.watchlist ? 'yes' : 'no')
    );
    tr.appendChild(el('td', { class: 'steps', text: String(row.farm_steps.length) }));

    tr.addEventListener('click', function () {
      openDrawer(row);
    });

    return tr;
  }

  function renderBoard() {
    var tbody = document.getElementById('rows');
    if (!tbody) return;
    var frag = document.createDocumentFragment();
    for (var i = 0; i < rows.length; i++) {
      frag.appendChild(renderRow(rows[i], i));
    }
    tbody.appendChild(frag);
  }

  // ---- drawer -----------------------------------------------------------

  var drawer = null;

  function openDrawer(row) {
    closeDrawer();
    drawer = el('div', { class: 'drawer', role: 'dialog', 'aria-modal': 'true' });

    drawer.appendChild(
      el('header', { class: 'drawer-head' }, [
        el('h2', { text: row.name || row.slug }),
        row.slug ? el('code', { class: 'drawer-slug', text: row.slug }) : null,
        el('button', { class: 'close', text: '×', onclick: closeDrawer }),
      ])
    );

    var body = el('div', { class: 'drawer-body' });

    body.appendChild(
      el('section', { class: 'kv' }, [
        el('div', { class: 'kv-row' }, [
          el('span', { class: 'kv-k', text: 'Rank' }),
          el('span', { class: 'kv-v', text: String(row.rank) }),
        ]),
        el('div', { class: 'kv-row' }, [
          el('span', { class: 'kv-k', text: 'Implied value' }),
          el('span', { class: 'kv-v', text: money(row.implied_value_usd) }),
        ]),
        el('div', { class: 'kv-row' }, [
          el('span', { class: 'kv-k', text: 'TVL' }),
          el('span', { class: 'kv-v', text: money(row.tvl_usd) }),
        ]),
        el('div', { class: 'kv-row' }, [
          el('span', { class: 'kv-k', text: 'Watchlist' }),
          el('span', { class: 'kv-v', text: row.watchlist ? 'yes' : 'no' }),
        ]),
      ])
    );

    body.appendChild(
      el('section', { class: 'plan' }, [
        el('h3', { text: 'Farm plan' }),
        el('ol', { class: 'steps' },
          (row.farm_steps || []).map(function (s) {
            return el('li', { text: s });
          })
        ),
      ])
    );

    drawer.appendChild(body);
    document.body.appendChild(drawer);
    document.body.classList.add('drawer-open');
    var closeBtn = drawer.querySelector('.close');
    if (closeBtn) closeBtn.focus();
  }

  function closeDrawer() {
    if (drawer && drawer.parentNode) drawer.parentNode.removeChild(drawer);
    drawer = null;
    document.body.classList.remove('drawer-open');
  }

  // ---- keyboard ---------------------------------------------------------

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') closeDrawer();
  });

  // ---- boot -------------------------------------------------------------

  renderModel();
  renderRadar();
  renderBoard();
})();
