/* ui.js — temporary: confirms that engine.js loaded and lists what window.NetEngine exports. */
(function () {
  var status = document.getElementById('status');
  var NE = window.NetEngine;
  if (!NE) {
    status.textContent = 'window.NetEngine NOT found — engine.js did not load.';
    status.className = 'bad';
    return;
  }
  var names = Object.keys(NE);
  var classes = names.filter(function (k) {
    return typeof NE[k] === 'function' && /^class\s/.test(Function.prototype.toString.call(NE[k]));
  });
  status.textContent = 'window.NetEngine ✓ found (' + names.length + ' exports)';
  status.className = 'ok';
  document.getElementById('classes').textContent = classes.join(', ');
  document.getElementById('exports-title').textContent = 'All exports (' + names.length + ')';
  document.getElementById('exports').textContent = names.join(', ');
})();
