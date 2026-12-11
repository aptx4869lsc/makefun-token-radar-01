// Token Radar dashboard controller (authored rewrite, round 3). Reads window.RADAR
// from data.js, renders the ranked board, opens a per-protocol drawer with the
// farm plan, and keeps every interaction local. No framework, no network.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA || !DATA.board || !DATA.board.rows) return;

  var app = document.getElementById('board');
  if (!app) return;

  var rows = DATA.board.rows;
  var model = DATA.model || {};
  var drawer = document.getElementById('drawer');
  var drawerTitle = document.getElementById('drawer-title');
  var drawerBody = document.getElementById('drawer-body');
  var drawerClose = document.getElementById('drawer-close');
  var filterInput = document.getElementById('filter');
  var sortSelect = document.getElementById('sort');
  var countLabel = document.getElementById('count');

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function money(n) {
    var v = Number(n) || 0;
    if (v >= 1e9) return '$' + (v / 1e9).toFixed(2) + 'B';
    if (v >= 1e6) return '$' + (v / 1e6).toFixed(2) + 'M';
    if (v >= 1e3) return '$' + (v / 1e3).toFixed(1) + 'K';
    return '$' + v.toFixed(0);
  }

  function slugOf(row) {
    return String(row.slug || row.name || '').toLowerCase();
  }

  function matchesFilter(row, q) {
    if (!q) return true;
    q = q.toLowerCase();
    return (row.name || '').toLowerCase().indexOf(q) >= 0 ||
      slugOf(row).indexOf(q) >= 0 ||
      (row.category || '').toLowerCase().indexOf(q) >= 0);
  }

  function sortRows(list, mode) {
    var copy = list.slice();
    if (mode === 'value') {
      copy.sort(function (a, b) { return (b.implied_value_usd || 0) - (a.implied_value_usd || 0); });
    } else if (mode === 'name') {
      copy.sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); });
    } else if (mode === 'tvl') {
      copy.sort(function (a, b) { return (b.tvl_usd || 0) - (a.tvl_usd || 0); });
    } else if (mode === 'steps') {
      copy.sort(function (a, b) { return (a.farm_steps || []).length - (b.farm_steps || []).length; });
    }
    return copy;
  }

  function render() {
    var q = filterInput ? filterInput.value.trim() : '';
    var mode = sortSelect ? sortSelect.value : 'rank';
    var shown = rows.filter(function (r) { return matchesFilter(r, q); });
    if (mode !== 'rank') shown = sortRows(shown, mode);
    if (countLabel) countLabel.textContent = shown.length + ' of ' + rows.length + ' protocols';

    var html = [];
    html.push('<table class="board"><thead><tr>');
    html.push('<th class="c-rank">#</th><th>Protocol</th><th class="c-num">Implied value</th>');
    html.push('<th class="c-num">TVL</th><th class="c-num">Steps</th><th>Category</th>');
    html.push('</tr></thead><tbody>');
    for (var i = 0; i < shown.length; i++) {
      var r = shown[i];
      var steps = (r.farm_steps || []).length;
      html.push('<tr data-slug="' + esc(slugOf(r)) + '">');
      html.push('<td class="c-rank">' + (r.rank || i + 1) + '</td>');
      html.push('<td class="c-name"><strong>' + esc(r.name) + '</strong><span class="slug">' + esc(slugOf(r)) + '</span></td>');
      html.push('<td class="c-num"><strong>' + money(r.implied_value_usd) + '</strong></td>');
      html.push('<td class="c-num">' + money(r.tvl_usd) + '</td>');
      html.push('<td class="c-num">' + steps + '</td>');
      html.push('<td>' + esc(r.category || '—') + '</td>');
      html.push('</tr>');
    }
    html.push('</tbody></table>');
    app.innerHTML = html.join('');
  }

  function openDrawer(row) {
    if (!drawer || !drawerBody) return;
    if (drawerTitle) drawerTitle.textContent = row.name + ' — farm plan';
    var parts = [];
    parts.push('<dl class="facts">');
    parts.push('<dt>Implied value</dt><dd>' + money(row.implied_value_usd) + '</dd>');
    parts.push('<dt>TVL</dt><dd>' + money(row.tvl_usd) + '</dd>');
    parts.push('<dt>Category</dt><dd>' + esc(row.category || '—') + '</dd>');
    parts.push('<dt>Rank</dt><dd>#' + (row.rank || '—') + '</dd>');
    parts.push('</dl>');
    parts.push('<ol class="steps">');
    var steps = row.farm_steps || [];
    for (var i = 0; i < steps.length; i++) {
      parts.push('<li>' + esc(steps[i]) + '</li>');
    }
    parts.push('</ol>');
    drawerBody.innerHTML = parts.join('');
    if (drawer.className.indexOf('open') < 0) drawer.className += ' open';
  }

  function closeDrawer() {
    if (!drawer) return;
    drawer.className = drawer.className.replace(/\s*open/g, '');
  }

  app.addEventListener('click', function (e) {
    var tr = e.target.closest ? e.target.closest('tr[data-slug]') : null;
    if (!tr) return;
    var slug = tr.getAttribute('data-slug');
    for (var i = 0; i < rows.length; i++) {
      if (slugOf(rows[i]) === slug) { openDrawer(rows[i]); break; }
    }
  });

  if (drawerClose) drawerClose.addEventListener('click', closeDrawer);
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') closeDrawer();
  });

  if (filterInput) filterInput.addEventListener('input', render);
  if (sortSelect) sortSelect.addEventListener('change', render);

  var modelNote = document.getElementById('model-note');
  if (modelNote && model) {
    var bits = [];
    if (model.tvl_weight != null) bits.push('TVL weight ' + model.tvl_weight);
    if (model.age_weight != null) bits.push('age weight ' + model.age_weight);
    if (model.watch_weight != null) bits.push('watch weight ' + model.watch_weight);
    if (bits.length) modelNote.textContent = bits.join(' · ');
  }

  render();
})();
