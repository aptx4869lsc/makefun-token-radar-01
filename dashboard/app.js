// Token Radar dashboard. Reads window.RADAR from data.js, renders board + drawer. No network.
(function () {
  'use strict';
  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var drawer = document.getElementById('drawer');
  var state = { selected: null };

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

  function money(n) {
    return usd.format(n);
  }

  function render() {
    if (!app) return;
    var rows = DATA.rows || [];
    var html = '';
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      html += '<article class="row" data-slug="' + r.slug + '">' +
        '<span class="rank">' + (i + 1) + '</span>' +
        '<span><span class="name">' + r.name + '</span><br><span class="cat">' + r.category + '</span></span>' +
        '<span class="value">' + money(r.implied_value_usd) + '</span>' +
        '</article>';
    }
    app.innerHTML = html;
    var nodes = app.querySelectorAll('.row');
    for (var j = 0; j < nodes.length; j++) {
      nodes[j].addEventListener('click', onPick);
    }
  }

  function onPick(event) {
    var slug = event.currentTarget.getAttribute('data-slug');
    var row = find(slug);
    if (!row) return;
    state.selected = slug;
    document.getElementById('drawer-title').textContent = row.name + ' — ' + row.slug;
    document.getElementById('drawer-plan').textContent = row.farm;
    if (drawer) drawer.hidden = false;
  }

  function find(slug) {
    var rows = DATA.rows || [];
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].slug === slug) return rows[i];
    }
    return null;
  }

  function close() {
    if (drawer) drawer.hidden = true;
    state.selected = null;
  }

  var closeBtn = document.getElementById('close');
  if (closeBtn) closeBtn.addEventListener('click', close);

  render();
})();
