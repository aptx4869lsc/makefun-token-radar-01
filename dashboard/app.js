(function () {
  'use strict';
  var DATA = window.RADAR;
  if (!DATA || !DATA.rows) return;
  var rows = document.getElementById('rows');
  var tbody = rows ? rows.querySelector('tbody') : null;
  var detailName = document.getElementById('detail-name');
  var detailMeta = document.getElementById('detail-meta');
  var detailSteps = document.getElementById('detail-steps');
  var catSel = document.getElementById('cat');
  var chainSel = document.getElementById('chain');
  var qInput = document.getElementById('q');
  var selected = null;

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  var pct = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });

  function usd_(v) { return v === null || v === undefined || Number.isNaN(v) ? '—' : usd.format(v); }
  function pct_(v) { return v === null || v === undefined || Number.isNaN(v) ? '—' : pct.format(v); }

  var cats = DATA.rows.map(function (r) { return r.category; }).filter(function (v, i, a) { return a.indexOf(v) === i; }).sort();
  cats.forEach(function (c) {
    var o = document.createElement('option');
    o.value = c; o.textContent = c; catSel.appendChild(o);
  });
  var chains = [];
  DATA.rows.forEach(function (r) { (r.chains || []).forEach(function (c) { if (chains.indexOf(c) < 0) chains.push(c); }); });
  chains.sort();
  chains.forEach(function (c) {
    var o = document.createElement('option');
    o.value = c; o.textContent = c; chainSel.appendChild(o);
  });

  function matches(r) {
    if (catSel.value && r.category !== catSel.value) return false;
    if (chainSel.value && (r.chains || []).indexOf(chainSel.value) < 0) return false;
    if (qInput.value) {
      var q = qInput.value.toLowerCase();
      if (String(r.name).toLowerCase().indexOf(q) < 0 && String(r.slug).toLowerCase().indexOf(q) < 0) return false;
    }
    return true;
  }

  function render() {
    if (!tbody) return;
    tbody.innerHTML = '';
    DATA.rows.filter(matches).forEach(function (r) {
      var tr = document.createElement('tr');
      tr.className = 'row';
      tr.setAttribute('aria-selected', String(selected === r.slug));
      var tdRank = document.createElement('td'); tdRank.textContent = r.rank;
      var tdName = document.createElement('td');
      var nm = document.createElement('strong'); nm.textContent = r.name;
      var sl = document.createElement('div'); sl.className = 'slug'; sl.textContent = r.slug;
      tdName.appendChild(nm); tdName.appendChild(sl);
      var tdCat = document.createElement('td'); tdCat.textContent = r.category;
      var tdTvl = document.createElement('td'); tdTvl.className = 'num'; tdTvl.textContent = usd_(r.tvl_usd);
      var tdMom = document.createElement('td'); tdMom.className = 'num ' + (r.momentum < 0 ? 'neg' : 'pos'); tdMom.textContent = pct_(r.momentum);
      var tdImpl = document.createElement('td'); tdImpl.className = 'num'; tdImpl.textContent = usd_(r.implied_value_usd);
      var tdGo = document.createElement('td'); tdGo.textContent = '→';
      tr.appendChild(tdRank); tr.appendChild(tdName); tr.appendChild(tdCat);
      tr.appendChild(tdTvl); tr.appendChild(tdMom); tr.appendChild(tdImpl); tr.appendChild(tdGo);
      tr.addEventListener('click', function () { select(r.slug); });
      tbody.appendChild(tr);
    });
  }

  function select(slug) {
    selected = slug;
    var r = DATA.rows.filter(function (x) { return x.slug === slug; })[0];
    if (!r) return;
    detailName.textContent = r.name + ' (' + r.category + ')';
    detailMeta.textContent = 'tvl ' + usd_(r.tvl_usd) + ' · implied ' + usd_(r.implied_value_usd) + ' · chains ' + (r.chains || []).join(', ');
    detailSteps.innerHTML = '';
    (r.farm_steps || []).forEach(function (s) {
      var li = document.createElement('li');
      li.textContent = s;
      detailSteps.appendChild(li);
    });
    render();
  }

  catSel.addEventListener('change', render);
  chainSel.addEventListener('change', render);
  qInput.addEventListener('input', render);
  render();
})();
