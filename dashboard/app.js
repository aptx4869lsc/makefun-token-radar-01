(function () {
  'use strict';
  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var state = { q: '', category: 'all', sort: 'score', dir: -1, selected: null };

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  var cats = ['all'];
  DATA.rows.forEach(function (r) { if (cats.indexOf(r.category) < 0) cats.push(r.category); });

  function rows() {
    return DATA.rows.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.q && String(r.name).toLowerCase().indexOf(state.q) < 0) return false;
      return true;
    }).slice().sort(function (a, b) {
      var av = a[state.sort], bv = b[state.sort];
      if (typeof av === 'string') return state.dir * av.localeCompare(bv);
      return state.dir * (av - bv);
    });
  }

  function render() {
    var html = '<div class="panel"><div class="row">' +
      '<input id="q" placeholder="Search name" value="' + esc(state.q) + '">' +
      '<select id="cat">' + cats.map(function (c) { return '<option' + (c === state.category ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select>' +
      '<select id="sort"><option value="score">Sort: implied value</option><option value="tvl_usd">Sort: TVL</option><option value="name">Sort: name</option></select>' +
      '</div><table><thead><tr><th>Protocol</th><th>Category</th><th>TVL</th><th>Implied value</th><th>Farm plan</th></tr></thead><tbody>';
    rows().forEach(function (r) {
      html += '<tr data-id="' + esc(r.id) + '"><td>' + esc(r.name) + '</td><td>' + esc(r.category) + '</td><td>' + usd.format(r.tvl_usd) + '</td><td>' + usd.format(r.implied_value_usd) + '</td><td>' + esc(r.farm_plan) + '</td></tr>';
    });
    app.innerHTML = html + '</tbody></table></div>';
    app.setAttribute('aria-busy', 'false');
  }

  app.addEventListener('click', function (e) {
    var t = e.target;
    if (t && t.dataset && t.dataset.id) state.selected = t.dataset.id;
  });
  document.addEventListener('DOMContentLoaded', render);
  setInterval(render, 1000);
})();
