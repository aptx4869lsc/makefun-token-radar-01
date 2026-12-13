(function () {
  'use strict';
  var DATA = window.RADAR;
  if (!DATA || !DATA.rows) return;
  var app = document.getElementById('board');
  var detail = document.getElementById('detail');
  var state = { selected: null };

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  var pct = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });

  function money(v) { return v == null || !isFinite(v) ? '—' : usd.format(v); }
  function pctStr(v) { return v == null || !isFinite(v) ? '—' : pct.format(v / 100); }

  function rowEl(r) {
    var tr = document.createElement('tr');
    tr.dataset.slug = r.slug;
    tr.tabIndex = 0;
    tr.innerHTML =
      '<td class="num">' + r.rank + '</td>' +
      '<td><strong>' + r.name + '</strong><div class="muted">' + r.slug + '</div></td>' +
      '<td>' + r.category + '</td>' +
      '<td class="num">' + money(r.implied_value_usd) + '</td>' +
      '<td class="num">' + money(r.tvl_usd) + '</td>' +
      '<td class="num ' + (r.momentum < 0 ? 'neg' : '') + '">' + pctStr(r.momentum) + '</td>';
    return tr;
  }

  function show(r) {
    state.selected = r.slug;
    var rows = app.querySelectorAll('tr');
    for (var i = 0; i < rows.length; i++) {
      rows[i].setAttribute('aria-selected', rows[i].dataset.slug === r.slug ? 'true' : 'false');
    }
    detail.hidden = false;
    var ol = detail.querySelector('.steps');
    ol.innerHTML = '';
    for (var j = 0; j < r.farm_steps.length; j++) {
      var li = document.createElement('li');
      li.textContent = r.farm_steps[j];
      ol.appendChild(li);
    }
  }

  var tbody = app.querySelector('tbody');
  for (var i = 0; i < DATA.rows.length; i++) {
    var r = DATA.rows[i];
    var tr = rowEl(r);
    tbody.appendChild(tr);
    tr.addEventListener('click', function () { show(this); });
    tr.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); show(this); }
    });
  }
  if (DATA.rows.length) show(DATA.rows[0]);
})();
