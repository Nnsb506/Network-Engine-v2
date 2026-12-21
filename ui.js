/* ui.js — Network simulator UI v1. Rendering and interaction only; all network logic lives in window.NetEngine. */
(function () {
  'use strict';
  var NE = window.NetEngine, KEY = 'netsim.v1';
  if (!NE) { document.body.textContent = 'engine.js لم يُحمَّل — ضعه بجانب index.html.'; return; }

  var T = { PC: 'جهاز PC', SW_L2: 'سويتش L2', SW_L3: 'سويتش L3', ROUTER: 'راوتر' };
  var N = { PC: 1, SW_L2: 6, SW_L3: 6, ROUTER: 4 };
  var PF = { PC: 'pc', SW_L2: 'sw', SW_L3: 'mls', ROUTER: 'r' };
  var ST = { up: 'متصل', dn: 'سلك بلا إشارة', off: 'مغلق', err: 'err-disabled', no: 'غير موصول' };
  var S = { net: null, slots: [null, null, null, null], cnt: { PC: 3, SW_L2: 0, SW_L3: 0, ROUTER: 0 }, scr: 'start', dev: null, tab: 'general', clis: {}, logs: {} };

  var $ = function (i) { return document.getElementById(i); };
  function h(t, a, k) {
    var e = document.createElement(t), x;
    a = a || {};
    for (x in a) {
      if (x === 'on') { for (var ev in a.on) e.addEventListener(ev, a.on[ev]); }
      else if (x === 'cls') e.className = a[x];
      else if (x === 'txt') e.textContent = a[x];
      else e.setAttribute(x, a[x]);
    }
    (k || []).forEach(function (c) { if (c != null) e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return e;
  }
  function inp(v, ph) { return h('input', { value: v == null ? '' : v, placeholder: ph || '', cls: 'ltr', autocapitalize: 'off', autocomplete: 'off', autocorrect: 'off', spellcheck: 'false' }); }
  function row(l, n) { return h('div', { cls: 'row' }, [h('label', { txt: l }), n]); }
  function toast(m, bad) {
    var e = $('toast'); e.textContent = m; e.className = bad ? 'bad show' : 'show';
    clearTimeout(toast.t); toast.t = setTimeout(function () { e.className = ''; }, 3400);
  }

  // ---------- project state (autosave in localStorage) ----------
  function hasSaved() { try { return !!localStorage.getItem(KEY); } catch (e) { return false; } }
  function save() { try { localStorage.setItem(KEY, JSON.stringify({ net: NE.saveNet(S.net), slots: S.slots, cnt: S.cnt })); } catch (e) {} }
  function load() {
    try {
      var o = JSON.parse(localStorage.getItem(KEY));
      if (!o) return false;
      S.net = NE.loadNet(o.net); S.slots = o.slots; S.cnt = o.cnt; S.clis = {}; S.logs = {};
      return true;
    } catch (e) { return false; }
  }
  function mk(type, id) {
    var d = S.net.add(new NE.Device(id, type, id.toUpperCase(), N[type]));
    if (type === 'ROUTER') d.ports.forEach(function (p) { p.adminUp = false; }); // routers start shut down, like the practice lab
    return d;
  }
  function fresh() {
    S.net = new NE.Network(); S.slots = [null, null, null, null]; S.cnt = { PC: 3, SW_L2: 0, SW_L3: 0, ROUTER: 0 }; S.clis = {}; S.logs = {};
    for (var i = 1; i <= 3; i++) mk('PC', 'pc' + i);
    save();
  }
  function ports(d) { return Array.from(d.ports.values()); }
  function state(p) { return p.errDisabled ? 'err' : !p.adminUp ? 'off' : NE.linkUp(S.net, p) ? 'up' : p.connectedTo ? 'dn' : 'no'; }
  function isOn(d) { return ports(d).some(function (p) { return p.adminUp; }); }

  // ---------- screens ----------
  function go(s) {
    S.scr = s; $('app').setAttribute('data-s', s);
    $('back').hidden = s === 'start';
    $('ttl').textContent = { start: 'محاكي الشبكات', office: 'المكتب', rack: 'الراك' }[s];
    if (s === 'start') $('cont').hidden = !hasSaved();
    if (s === 'rack') applyView();
    draw();
  }
  function draw() { if (S.scr === 'office') drawOffice(); if (S.scr === 'rack') { drawRack(); drawTopo(); } }

  function drawOffice() {
    var pc = function (id, x) {
      var d = S.net.get(id), c = d && d.ip ? '#3ddc97' : '#8a94a3';
      return '<g class="hit" data-pc="' + id + '" transform="translate(' + x + ' 64)"><rect width="70" height="48" rx="6" fill="#1d2733" stroke="' + c + '" stroke-width="3"/>' +
        '<rect x="6" y="6" width="58" height="36" rx="3" fill="#0e1822"/><rect x="26" y="48" width="18" height="12" fill="#667"/><rect x="14" y="60" width="42" height="6" rx="3" fill="#667"/>' +
        '<text x="35" y="98" text-anchor="middle" font-size="13">' + id.toUpperCase() + '</text></g>';
    };
    var slots = [0, 1, 2, 3].map(function (i) { return '<rect x="306" y="' + (40 + i * 42) + '" width="56" height="34" rx="3" fill="' + (S.slots[i] ? '#3a5470' : '#151c25') + '"/>'; }).join('');
    $('office').innerHTML = '<svg viewBox="0 0 380 230" role="img" aria-label="المكتب">' +
      '<rect x="10" y="146" width="270" height="14" rx="4" fill="#7a5a3a"/><rect x="24" y="160" width="10" height="56" fill="#5f4529"/><rect x="256" y="160" width="10" height="56" fill="#5f4529"/>' +
      pc('pc1', 20) + pc('pc2', 105) + pc('pc3', 190) +
      '<g class="hit" data-rack="1"><rect x="298" y="30" width="72" height="190" rx="6" fill="#222c38" stroke="#4aa3ff" stroke-width="3"/>' + slots +
      '<text x="334" y="214" text-anchor="middle" font-size="12">الراك</text></g></svg>';
  }

  function drawRack() {
    var r = $('rack'); r.textContent = '';
    S.slots.forEach(function (id, i) {
      var d = id && S.net.get(id), s = h('div', { cls: 'slot' + (d ? ' full' : '') });
      s.appendChild(h('span', { cls: 'u', txt: 'U' + (i + 1) }));
      if (d) {
        s.appendChild(h('button', { cls: 'face', on: { click: function () { openDev(d.id); } } }, [
          h('b', { txt: d.name }), h('small', { txt: T[d.type] }), cabBadge(d),
          h('span', { cls: 'leds' }, ports(d).map(function (p) { return h('i', { cls: 'led ' + state(p), title: NE.gi(p) }); }))
        ]));
      } else s.appendChild(h('span', { cls: 'empty', txt: 'فارغ' }));
      r.appendChild(s);
    });
  }

  function addMenu() {
    var m = $('picker'); m.textContent = '';
    var p = h('div', { cls: 'panel' }, [h('h3', { txt: 'اختر نوع الجهاز' })]);
    ['PC', 'SW_L2', 'SW_L3', 'ROUTER'].forEach(function (t) {
      p.appendChild(h('button', { cls: 'big alt', txt: T[t], on: { click: function () { m.hidden = true; addDev(t); } } }));
    });
    m.appendChild(p); m.hidden = false;
  }
  function addDev(t) {
    var i = S.slots.indexOf(null);
    if (i < 0) { toast('الراك ممتلئ (4 خانات).', 1); return; }
    var id = PF[t] + (++S.cnt[t]);
    mk(t, id); S.slots[i] = id; save(); draw();
    toast('أُضيف ' + id.toUpperCase() + ' في الخانة U' + (i + 1));
  }

  // ---------- device panel ----------
  function openDev(id) { S.dev = id; S.tab = 'general'; resetPos(); $('sheet').hidden = false; sheet(); }
  function sheet() {
    var d = S.net.get(S.dev), tb = $('tabs'), b = $('sb');
    $('sh-t').textContent = d.name + ' — ' + T[d.type];
    tb.textContent = ''; b.textContent = '';
    [['general', 'عام'], ['ports', 'المنافذ'], ['settings', 'الإعدادات'], ['tools', 'أدوات']].forEach(function (t) {
      tb.appendChild(h('button', { cls: 'tab' + (S.tab === t[0] ? ' on' : ''), txt: t[1], on: { click: function () { S.tab = t[0]; sheet(); } } }));
    });
    ({ general: tGeneral, ports: tPorts, settings: tSettings, tools: tTools })[S.tab](d, b);
  }
  function after() { save(); sheet(); draw(); }

  function tGeneral(d, b) {
    var n = inp(d.name, 'الاسم'); n.className = '';
    b.appendChild(row('الاسم', n));
    b.appendChild(h('button', { cls: 'big sm alt', txt: 'حفظ الاسم', on: { click: function () { var v = n.value.trim(); if (!v) { toast('الاسم فارغ.', 1); return; } d.name = v; after(); } } }));
    b.appendChild(row('النوع', h('span', { txt: T[d.type] + ' — ' + ports(d).length + ' منافذ' })));
    var on = isOn(d);
    b.appendChild(row('الحالة', h('span', { cls: on ? 'ok' : 'bad', txt: on ? 'يعمل' : 'مطفأ (كل المنافذ مغلقة)' })));
    b.appendChild(h('button', { cls: 'big' + (on ? ' danger' : ''), txt: on ? 'إطفاء الجهاز' : 'تشغيل الجهاز', on: { click: function () {
      ports(d).forEach(function (p) { p.adminUp = !on; if (!on) p.errDisabled = false; }); after();
    } } }));
  }

  function tPorts(d, b) {
    var sw = d.type === 'SW_L2' || d.type === 'SW_L3';
    ports(d).forEach(function (p) {
      var s = state(p), pe = p.connectedTo && S.net.get(p.connectedTo.deviceId), c = h('div', { cls: 'card' }), bt = h('div', { cls: 'btns' });
      c.appendChild(h('div', { cls: 'row' }, [h('b', { txt: NE.gi(p) }), p.routed ? h('span', { cls: 'chip rt', txt: 'Routed / no switchport' }) : null, h('span', { cls: 'chip ' + s, txt: ST[s] })]));
      c.appendChild(h('div', { cls: 'mut ltr', txt: pe ? '↔ ' + pe.name + ' ' + NE.gi(pe.ports.get(p.connectedTo.portId)) : 'غير موصول بسلك' }));
      bt.appendChild(pe
        ? h('button', { cls: 'sm', txt: 'فصل السلك', on: { click: function () { S.net.disconnect(d.id, p.id); after(); } } })
        : h('button', { cls: 'sm', txt: 'توصيل سلك', on: { click: function () { pick(d, p); } } }));
      bt.appendChild(h('button', { cls: 'sm', txt: p.adminUp && !p.errDisabled ? 'إغلاق المنفذ' : 'فتح المنفذ', on: { click: function () {
        if (p.adminUp && !p.errDisabled) p.adminUp = false; else { p.adminUp = true; p.errDisabled = false; }
        after();
      } } }));
      c.appendChild(bt);
      if (sw) {
        if (d.type === 'SW_L3' && p.routed) routedCtl(d, p, c);
        else {
          swCtl(d, p, c);
          if (d.type === 'SW_L3' && NE.setRouted) c.appendChild(h('button', { cls: 'sm', txt: 'تحويل إلى Routed (no switchport)', on: { click: function () { toggleRouted(d, p, true); } } }));
        }
      }
      b.appendChild(c);
    });
  }
  function swCtl(d, p, c) {
    var m = h('select', {}, [h('option', { value: 'ACCESS', txt: 'Access' }), h('option', { value: 'TRUNK', txt: 'Trunk' })]);
    m.value = p.mode;
    m.addEventListener('change', function () {
      var was = p.mode; p.mode = m.value;
      if (p.mode === 'TRUNK' && was !== 'TRUNK') p.allowedVlans = NE.ALL.slice(); // like Cisco: a new trunk allows all VLANs
      after();
    });
    c.appendChild(row('الوضع', m));
    if (p.mode === 'ACCESS') {
      var v = inp(String(p.vlan), 'VLAN');
      c.appendChild(row('VLAN', v));
      v.addEventListener('change', function () {
        var n = NE.vid(v.value);
        if (!n) { toast('رقم VLAN غير صالح (1-4094).', 1); return; }
        p.vlan = n; if (!d.vlans.has(n)) d.vlans.set(n, 'VLAN' + ('000' + n).slice(-4));
        after();
      });
    } else {
      var nv = inp(String(p.native), 'Native VLAN'), al = inp(NE.fmt(p.allowedVlans), 'مثال: 10,20 أو 10-15');
      c.appendChild(row('Native VLAN', nv)); c.appendChild(row('Allowed VLANs', al));
      nv.addEventListener('change', function () { var n = NE.vid(nv.value); if (!n) { toast('رقم VLAN غير صالح (1-4094).', 1); return; } p.native = n; after(); });
      al.addEventListener('change', function () { var l = NE.vlist(al.value); if (!l) { toast('قائمة غير صالحة. مثال: 10,20 أو 10-15', 1); return; } p.allowedVlans = l; after(); });
    }
  }
  function toggleRouted(d, p, on) {
    try { NE.setRouted(d, p, on); toast(on ? NE.gi(p) + ' صار Routed (no switchport).' : NE.gi(p) + ' رجع Switchport (مُسح الـ IP).'); after(); }
    catch (e) { toast(e.message, 1); }
  }
  function routedCtl(d, p, c) {
    var i = inp(p.ip, 'IP'), m = inp(p.mask, 'Mask'), hp = inp(p.helper, 'ip helper-address (اختياري)');
    c.appendChild(row('IP', i)); c.appendChild(row('Mask', m)); c.appendChild(row('Helper', hp));
    var bt = h('div', { cls: 'btns' });
    bt.appendChild(h('button', { cls: 'sm', txt: 'حفظ', on: { click: function () {
      if (hp.value && !NE.validIp(hp.value)) { toast('عنوان helper غير صالح.', 1); return; }
      if (!i.value && !m.value) { p.ip = null; p.mask = null; p.helper = hp.value || null; after(); return; }
      if (!NE.validIp(i.value) || !NE.validMask(m.value)) { toast('IP أو القناع غير صالح. مثال: 10.0.0.1 و 255.255.255.0', 1); return; }
      p.ip = i.value; p.mask = m.value; p.helper = hp.value || null; toast('تم الحفظ.'); after();
    } } }));
    if (NE.setRouted) bt.appendChild(h('button', { cls: 'sm', txt: 'إرجاع إلى Switchport', on: { click: function () { toggleRouted(d, p, false); } } }));
    c.appendChild(bt);
  }
  function strip(d, el) {
    el.textContent = '';
    if (d.type === 'PC') return;
    ports(d).forEach(function (p) {
      var t = d.type === 'ROUTER' ? (p.ip || 'no ip') : p.routed ? 'Routed' + (p.ip ? ' ' + p.ip : '') : p.mode === 'TRUNK' ? 'Trunk' : 'Access ' + p.vlan;
      el.appendChild(h('span', { cls: 'chip' + (p.routed ? ' rt' : ''), txt: NE.gi(p) + ' · ' + t }));
    });
  }
  function pick(d, p) {
    var m = $('picker'), pn = h('div', { cls: 'panel' }, [h('h3', { txt: 'وصّل ' + d.name + ' ' + NE.gi(p) + ' بـ…' })]), any = false;
    m.textContent = '';
    S.net.devices.forEach(function (o) {
      if (o === d) return;
      var fp = ports(o).filter(function (q) { return !q.connectedTo; });
      if (!fp.length) return;
      any = true;
      pn.appendChild(h('div', { cls: 'mut', txt: o.name + ' (' + T[o.type] + ')' }));
      var g = h('div', { cls: 'btns' });
      fp.forEach(function (q) {
        g.appendChild(h('button', { cls: 'sm', txt: NE.gi(q), on: { click: function () {
          try { S.net.connect(d.id, p.id, o.id, q.id); m.hidden = true; toast('تم التوصيل: ' + d.name + ' ↔ ' + o.name); after(); }
          catch (e) { toast(e.message, 1); }
        } } }));
      });
      pn.appendChild(g);
    });
    if (!any) pn.appendChild(h('p', { txt: 'لا توجد منافذ حرة في أجهزة أخرى. أضف جهازًا أو افصل سلكًا.' }));
    pn.appendChild(h('button', { cls: 'big alt', txt: 'إلغاء', on: { click: function () { m.hidden = true; } } }));
    m.appendChild(pn); m.hidden = false;
  }

  function tSettings(d, b) {
    if (d.type === 'PC') {
      var ip = inp(d.ip, '192.168.1.10'), ms = inp(d.mask, '255.255.255.0'), gw = inp(d.gateway, '192.168.1.1');
      b.appendChild(row('IP', ip)); b.appendChild(row('Mask', ms)); b.appendChild(row('Gateway', gw));
      b.appendChild(h('button', { cls: 'big', txt: 'حفظ', on: { click: function () {
        if (!NE.validIp(ip.value) || !NE.validMask(ms.value)) { toast('IP أو القناع غير صالح. مثال: 192.168.1.10 و 255.255.255.0', 1); return; }
        if (gw.value && !NE.validIp(gw.value)) { toast('عنوان البوابة غير صالح.', 1); return; }
        d.ip = ip.value; d.mask = ms.value; d.gateway = gw.value || null; toast('تم الحفظ.'); after();
      } } }));
      return;
    }
    if (d.type === 'ROUTER') {
      ports(d).forEach(function (p) {
        var i = inp(p.ip, 'IP'), m = inp(p.mask, 'Mask');
        b.appendChild(h('div', { cls: 'card' }, [h('b', { txt: NE.gi(p) }), row('IP', i), row('Mask', m),
          h('button', { cls: 'sm', txt: 'حفظ', on: { click: function () {
            if (!i.value && !m.value) { p.ip = null; p.mask = null; after(); return; }
            if (!NE.validIp(i.value) || !NE.validMask(m.value)) { toast('IP أو القناع غير صالح. مثال: 192.168.1.1 و 255.255.255.0', 1); return; }
            p.ip = i.value; p.mask = m.value; toast('تم الحفظ.'); after();
          } } })]));
      });
    }
    if (d.type === 'SW_L3') {
      var c = h('input', { type: 'checkbox' }); c.checked = !!d.ipRouting; c.style.width = '28px';
      c.addEventListener('change', function () { d.ipRouting = c.checked; after(); });
      b.appendChild(row('تفعيل ip routing', c));
      b.appendChild(h('p', { cls: 'mut', txt: 'واجهات SVI والـ DHCP من الطرفية (تبويب أدوات).' }));
    }
    if (d.type === 'SW_L2') { b.appendChild(h('p', { cls: 'mut', txt: 'إعدادات VLAN والـ Trunk من تبويب المنافذ، والباقي من الطرفية.' })); return; }
    routes(d, b);
  }
  function routes(d, b) {
    b.appendChild(h('h4', { txt: 'المسارات الثابتة' }));
    if (!d.routes.length) b.appendChild(h('p', { cls: 'mut', txt: 'لا توجد مسارات.' }));
    d.routes.forEach(function (r, i) {
      b.appendChild(h('div', { cls: 'row' }, [h('span', { cls: 'ltr', txt: r.network + ' ' + r.mask + ' → ' + r.nextHop }),
        h('button', { cls: 'sm', txt: 'حذف', on: { click: function () { d.routes.splice(i, 1); after(); } } })]));
    });
    var a = inp('', 'الشبكة 192.168.3.0'), m = inp('', 'القناع 255.255.255.0'), n = inp('', 'Next hop');
    b.appendChild(a); b.appendChild(m); b.appendChild(n);
    b.appendChild(h('button', { cls: 'big sm', txt: 'إضافة مسار', on: { click: function () {
      if (!NE.validIp(a.value) || !NE.validMask(m.value) || !NE.validIp(n.value)) { toast('عنوان أو قناع غير صالح.', 1); return; }
      if (NE.netOf(a.value, m.value) !== a.value) { toast('الشبكة لا تطابق القناع (يجب أن تكون ' + NE.netOf(a.value, m.value) + ').', 1); return; }
      d.routes.push({ network: a.value, mask: m.value, nextHop: n.value }); after();
    } } }));
  }

  function tTools(d, b) {
    var res = h('div', { cls: 'res' });
    if (d.type !== 'SW_L2') {
      var ip = inp('', 'IP الهدف مثل 192.168.2.20');
      b.appendChild(ip);
      b.appendChild(h('button', { cls: 'big', txt: 'Ping', on: { click: function () { var r = NE.ping(S.net, d.id, ip.value.trim()); save(); draw(); showRes(res, r); } } }));
    }
    if (d.type === 'PC') b.appendChild(h('button', { cls: 'big alt', txt: 'طلب IP عبر DHCP', on: { click: function () {
      var r = NE.dhcpDiscover(S.net, d); save(); draw();
      showRes(res, r.ok ? { success: true, reason: 'DHCP نجح: ' + r.ip + ' / ' + r.mask + ' — البوابة ' + (r.gw || 'لا شيء') + ' — الخادم ' + r.server } : r);
    } } }));
    b.appendChild(res);
    b.appendChild(h('h4', { txt: 'الطرفية (CLI)' }));
    term(d, b);
  }
  function showRes(el, r) {
    el.textContent = ''; el.className = 'res ' + (r.success ? 'okbox' : 'badbox');
    el.appendChild(h('b', { txt: (r.success ? '✓ ' : '✗ ') + (r.kind ? r.kind + ' — ' : '') + r.reason }));
    if (r.hint) el.appendChild(h('div', { txt: '💡 ' + r.hint }));
    if (r.path && r.path.length) el.appendChild(h('div', { cls: 'mut ltr', txt: 'المسار: ' + r.path.join('  |  ') }));
  }
  function help(c) {
    return 'الأوامر المتاحة هنا:\n' + NE.CMDS.filter(function (r) { return r[1].indexOf(c.k) >= 0 && r[0].split(',').indexOf(c.mode) >= 0; }).map(function (r) { return '  ' + r[2]; }).join('\n');
  }
  function term(d, b) {
    var c = S.clis[d.id] || (S.clis[d.id] = new NE.Cli(S.net, d.id)), pre = h('pre', { cls: 'term ltr' }), i = inp('', 'اكتب أمرًا… (? للمساعدة)'), pr = h('span', { cls: 'ltr pr' }), sp = h('div', { cls: 'strip ltr' });
    function paint() { pre.textContent = S.logs[d.id] || 'اكتب أمرًا ثم Enter. مثال: enable ثم conf t'; pr.textContent = c.prompt; pre.scrollTop = pre.scrollHeight; strip(d, sp); }
    function run() {
      var l = i.value; i.value = '';
      if (!l.trim()) return;
      var p0 = c.prompt, o = l.trim() === '?' ? help(c) : c.exec(l);
      S.logs[d.id] = (S.logs[d.id] || '') + p0 + ' ' + l.trim() + '\n' + (o ? o + '\n' : '');
      $('sh-t').textContent = d.name + ' — ' + T[d.type]; save(); paint(); draw(); i.focus();
    }
    i.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); run(); } });
    b.appendChild(pre);
    b.appendChild(h('div', { cls: 'row ltr' }, [pr, i, h('button', { cls: 'sm', txt: 'Enter', on: { click: run } })]));
    b.appendChild(h('div', { cls: 'mut', txt: 'ملخص المنافذ (يتحدّث بعد كل أمر):' }));
    b.appendChild(sp);
    paint();
  }

  // ---------- cables + topology (visual only: everything is derived from the engine's ports) ----------
  var LK = [];
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function isL2(x) { return (x.d.type === 'SW_L2' || x.d.type === 'SW_L3') && !x.p.routed; }
  function links() {
    var seen = {}, out = [];
    S.net.devices.forEach(function (d) {
      ports(d).forEach(function (p) {
        if (!p.connectedTo) return;
        var o = S.net.get(p.connectedTo.deviceId), q = o && o.ports.get(p.connectedTo.portId);
        if (!q) return;
        var k = [d.id + ':' + p.id, o.id + ':' + q.id].sort().join('|');
        if (seen[k]) return; seen[k] = 1;
        var rackSide = function (x) { return ['pc1', 'pc2', 'pc3'].indexOf(x.id) < 0; }; // rack device first in the label
        out.push(!rackSide(d) && rackSide(o) ? { a: { d: o, p: q }, b: { d: d, p: p }, key: k } : { a: { d: d, p: p }, b: { d: o, p: q }, key: k });
      });
    });
    return out;
  }
  // green = healthy, down = a port is shut/err-disabled, warn = likely mismatch (deduced from port properties only)
  function linkStatus(l) {
    var A = l.a, B = l.b, down = [], why = [];
    [A, B].forEach(function (x) {
      if (x.p.errDisabled) down.push(x.d.name + ':' + NE.gi(x.p) + ' في حالة err-disabled');
      else if (!x.p.adminUp) down.push(x.d.name + ':' + NE.gi(x.p) + ' مغلق (shutdown)');
    });
    if (down.length) return { st: 'down', why: down };
    if (isL2(A) && isL2(B)) {
      if (A.p.mode !== B.p.mode) why.push('Access على طرف وTrunk على الطرف الآخر (TRUNK_ACCESS_MISMATCH)');
      else if (A.p.mode === 'ACCESS') { if (A.p.vlan !== B.p.vlan) why.push('VLAN ' + A.p.vlan + ' ≠ VLAN ' + B.p.vlan + ' (VLAN mismatch)'); }
      else {
        if (!A.p.allowedVlans.some(function (v) { return B.p.allowedVlans.indexOf(v) >= 0; })) why.push('لا توجد VLAN مشتركة بين قائمتي Allowed على الطرفين');
        if (A.p.native !== B.p.native) why.push('Native VLAN مختلفة (' + A.p.native + ' / ' + B.p.native + ')');
      }
      [A, B].forEach(function (x) { if (x.p.mode === 'ACCESS' && !x.d.vlans.has(x.p.vlan)) why.push('VLAN ' + x.p.vlan + ' غير موجودة في ' + x.d.name + ' (أنشئها: vlan ' + x.p.vlan + ')'); });
    }
    [[A, B], [B, A]].forEach(function (t) {
      var e = t[0], s = t[1];
      if (isL2(e) || !isL2(s)) return;
      var v = s.p.mode === 'TRUNK' ? s.p.native : s.p.vlan;
      if (s.p.mode === 'TRUNK' && s.p.allowedVlans.indexOf(s.p.native) < 0) why.push('Native VLAN ' + s.p.native + ' غير مسموحة على Trunk ' + s.d.name + ':' + NE.gi(s.p) + ' فلن تمر حركة ' + e.d.name);
      if (!s.d.vlans.has(v)) why.push('VLAN ' + v + ' غير موجودة في ' + s.d.name + ' (أنشئها: vlan ' + v + ')');
    });
    return { st: why.length ? 'warn' : 'ok', why: why };
  }
  var RANK = { ok: 0, warn: 1, down: 2 };
  function cabBadge(d) {
    var worst = 'ok', names = [], n = 0;
    LK.forEach(function (l) {
      var me = l.a.d === d ? l.b.d : l.b.d === d ? l.a.d : null;
      if (!me) return;
      n++; if (names.indexOf(me.name) < 0) names.push(me.name);
      var s = linkStatus(l).st; if (RANK[s] > RANK[worst]) worst = s;
    });
    return h('span', { cls: 'cabw' }, [h('span', { cls: 'cab ' + (n ? worst : 'none'), txt: '⇄ ' + n }), n ? h('small', { cls: 'nb ltr', txt: names.join(', ') }) : null]);
  }
  function drawTopo() {
    LK = links();
    var host = $('topo-art'), L = [], R = [], pos = {}, W = 96, H = 58, XL = 46, XR = 218;
    S.slots.forEach(function (id) { if (id && S.net.get(id)) L.push(id); });
    ['pc1', 'pc2', 'pc3'].forEach(function (id) { if (S.net.get(id)) R.push(id); });
    L.forEach(function (id, i) { pos[id] = { x: XL, y: 46 + i * 84, c: 'L' }; });
    R.forEach(function (id, i) { pos[id] = { x: XR, y: 46 + i * 84, c: 'R' }; });
    var rows = Math.max(L.length, R.length, 1), VH = 56 + rows * 84, att = {}, pair = {}, geo = [];
    LK.forEach(function (l, i) {
      var pa = pos[l.a.d.id], pb = pos[l.b.d.id];
      if (!pa || !pb) return;
      var same = pa.c === pb.c, sa = same ? (pa.c === 'L' ? 'l' : 'r') : (pa.c === 'L' ? 'r' : 'l'), sb = same ? sa : (pb.c === 'L' ? 'r' : 'l');
      var ka = l.a.d.id + sa, kb = l.b.d.id + sb, pk = [l.a.d.id, l.b.d.id].sort().join('|');
      (att[ka] = att[ka] || []).push(i); (att[kb] = att[kb] || []).push(i);
      pair[pk] = (pair[pk] || 0) + 1;
      geo[i] = { sa: sa, sb: sb, ka: ka, kb: kb, same: same, dup: pair[pk] - 1 };
    });
    var svg = '<svg viewBox="0 0 360 ' + VH + '" role="img" aria-label="خريطة الشبكة">' +
      '<text class="col" x="' + (XL + W / 2) + '" y="26" text-anchor="middle">الراك</text><text class="col" x="' + (XR + W / 2) + '" y="26" text-anchor="middle">المكتب</text>';
    function ep(k, i, id, side) {
      var arr = att[k], j = arr.indexOf(i), sp = arr.length > 4 ? 8 : 11, p = pos[id];
      return { x: side === 'r' ? p.x + W : p.x, y: p.y + H / 2 + (j - (arr.length - 1) / 2) * sp };
    }
    LK.forEach(function (l, i) {
      var g = geo[i]; if (!g) return;
      var a = ep(g.ka, i, l.a.d.id, g.sa), b = ep(g.kb, i, l.b.d.id, g.sb), d;
      if (g.same) { var bx = a.x + (g.sa === 'l' ? -1 : 1) * (32 + 14 * g.dup); d = 'M' + a.x + ' ' + a.y + ' C' + bx + ' ' + a.y + ' ' + bx + ' ' + b.y + ' ' + b.x + ' ' + b.y; }
      else { var mx = (a.x + b.x) / 2; d = 'M' + a.x + ' ' + a.y + ' C' + mx + ' ' + a.y + ' ' + mx + ' ' + b.y + ' ' + b.x + ' ' + b.y; }
      svg += '<g data-lk="' + i + '"><path class="lk-hit" d="' + d + '"/><path class="lk ' + linkStatus(l).st + '" d="' + d + '"/>' +
        '<text class="pt" x="' + (a.x + (g.sa === 'r' ? 7 : -7)) + '" y="' + (a.y - 3) + '" text-anchor="middle">' + pn(l.a.p) + '</text>' +
        '<text class="pt" x="' + (b.x + (g.sb === 'r' ? 7 : -7)) + '" y="' + (b.y - 3) + '" text-anchor="middle">' + pn(l.b.p) + '</text></g>';
    });
    L.concat(R).forEach(function (id) {
      var d = S.net.get(id), p = pos[id], ic = { PC: 'PC', SW_L2: 'L2', SW_L3: 'L3', ROUTER: 'R' }[d.type];
      svg += '<g class="nd' + (isOn(d) ? ' on' : '') + '" data-id="' + id + '"><rect x="' + p.x + '" y="' + p.y + '" width="' + W + '" height="' + H + '" rx="12"/>' +
        '<circle class="ic" cx="' + (p.x + 22) + '" cy="' + (p.y + H / 2) + '" r="14"/><text class="ict" x="' + (p.x + 22) + '" y="' + (p.y + H / 2 + 4) + '" text-anchor="middle">' + ic + '</text>' +
        '<text class="nm" x="' + (p.x + 62) + '" y="' + (p.y + H / 2 + 5) + '" text-anchor="middle">' + esc(d.name.length > 8 ? d.name.slice(0, 7) + '…' : d.name) + '</text></g>';
    });
    host.innerHTML = svg + '</svg>';
    $('topo-empty').hidden = LK.length > 0;
  }
  function pn(p) { return p.id.slice(1); }
  function linkPanel(l) {
    var m = $('picker'), st = linkStatus(l), A = l.a, B = l.b, pnl = h('div', { cls: 'panel' });
    var TXT = { ok: 'سليم — الرابط يعمل', warn: 'تحذير — احتمال عدم تطابق', down: 'متوقف — أحد المنفذين مغلق' };
    m.textContent = '';
    pnl.appendChild(h('div', { cls: 'ph' }, [h('b', { cls: 'ltr', txt: A.d.name + ':' + NE.gi(A.p) + ' ↔ ' + B.d.name + ':' + NE.gi(B.p) }), h('button', { cls: 'ico', txt: '✕', 'aria-label': 'إغلاق', on: { click: function () { m.hidden = true; draw(); } } })]));
    pnl.appendChild(h('div', { cls: 'row' }, [h('span', { cls: 'chip lk-' + st.st, txt: TXT[st.st] })]));
    st.why.forEach(function (w) { pnl.appendChild(h('div', { cls: 'why', txt: '• ' + w })); });
    [A, B].forEach(function (x) {
      var s = state(x.p), L2 = isL2(x), ln = [T[x.d.type], 'الحالة: ' + ST[s]];
      if (L2) ln.push(x.p.mode === 'TRUNK' ? 'Trunk — native ' + x.p.native + ' — allowed ' + NE.fmt(x.p.allowedVlans) : 'Access — VLAN ' + x.p.vlan);
      else if (x.p.routed) ln.push('Routed' + (x.p.ip ? ' — ' + x.p.ip + ' / ' + x.p.mask : ''));
      else if (x.d.type === 'ROUTER') ln.push(x.p.ip ? 'IP ' + x.p.ip + ' / ' + x.p.mask : 'بلا IP');
      else if (x.d.type === 'PC') ln.push(x.d.ip ? 'IP ' + x.d.ip + ' / ' + x.d.mask : 'بلا IP');
      pnl.appendChild(h('div', { cls: 'card' }, [h('b', { cls: 'ltr', txt: x.d.name + ':' + NE.gi(x.p) }), h('div', { cls: 'mut', txt: ln.join(' — ') })]));
    });
    var bt = h('div', { cls: 'btns' });
    function again() { save(); draw(); if (S.net.get(A.d.id).ports.get(A.p.id).connectedTo) linkPanel(l); else m.hidden = true; if (!$('sheet').hidden) sheet(); }
    bt.appendChild(h('button', { cls: 'sm danger', txt: 'فصل السلك', on: { click: function () { S.net.disconnect(A.d.id, A.p.id); m.hidden = true; save(); draw(); toast('تم فصل ' + A.d.name + ' ↔ ' + B.d.name); } } }));
    [A, B].forEach(function (x) {
      var up = x.p.adminUp && !x.p.errDisabled;
      bt.appendChild(h('button', { cls: 'sm', txt: (up ? 'إغلاق ' : 'فتح ') + x.d.name + ':' + NE.gi(x.p), on: { click: function () { if (up) x.p.adminUp = false; else { x.p.adminUp = true; x.p.errDisabled = false; } again(); } } }));
    });
    [A, B].forEach(function (x) { bt.appendChild(h('button', { cls: 'sm', txt: 'لوحة ' + x.d.name, on: { click: function () { m.hidden = true; openDev(x.d.id); } } })); });
    pnl.appendChild(bt); m.appendChild(pnl); m.hidden = false;
  }
  function applyView() {
    var t = S.view === 'topo';
    $('rack').hidden = t; $('topo').hidden = !t; $('add').hidden = t;
    $('v-rack').className = 'tab' + (t ? '' : ' on'); $('v-topo').className = 'tab' + (t ? ' on' : '');
    $('ttl').textContent = t ? 'الطوبولوجيا' : 'الراك';
    draw();
  }

  // ---------- wiring ----------
  $('eng').textContent = 'المحرك ✓ ' + Object.keys(NE).length;
  $('new').onclick = function () { fresh(); go('office'); };
  $('cont').onclick = function () { if (load()) go('office'); else toast('تعذّر تحميل المشروع المحفوظ.', 1); };
  $('back').onclick = function () { go(S.scr === 'rack' ? 'office' : 'start'); };
  $('add').onclick = addMenu;
  $('sh-x').onclick = function () { $('sheet').hidden = true; draw(); };
  ['sheet', 'picker'].forEach(function (id) { $(id).addEventListener('click', function (e) { if (e.target === this) { this.hidden = true; draw(); } }); });
  $('office').addEventListener('click', function (e) {
    var g = e.target.closest('[data-pc],[data-rack]');
    if (!g) return;
    if (g.hasAttribute('data-rack')) go('rack'); else openDev(g.getAttribute('data-pc'));
  });
  // draggable panel: grab the title bar (mouse, touch or pen); it stays inside the screen
  var off = { x: 0, y: 0 }, drag = null, panel = document.querySelector('#sheet .panel'), ph = document.querySelector('#sheet .ph');
  function resetPos() { off = { x: 0, y: 0 }; panel.style.transform = ''; }
  ph.insertBefore(h('span', { cls: 'grip', txt: '⠿', title: 'اسحب لتحريك النافذة' }), ph.firstChild);
  ph.addEventListener('pointerdown', function (e) { if (e.target.closest('button')) return; drag = { x: e.clientX - off.x, y: e.clientY - off.y }; ph.setPointerCapture(e.pointerId); });
  ph.addEventListener('pointermove', function (e) {
    if (!drag) return;
    var mx = window.innerWidth / 2, my = window.innerHeight / 2;
    off = { x: Math.max(-mx, Math.min(mx, e.clientX - drag.x)), y: Math.max(-my, Math.min(my, e.clientY - drag.y)) };
    panel.style.transform = 'translate(' + off.x + 'px,' + off.y + 'px)';
  });
  ['pointerup', 'pointercancel'].forEach(function (ev) { ph.addEventListener(ev, function () { drag = null; }); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') { $('sheet').hidden = true; $('picker').hidden = true; draw(); } });
  $('v-rack').onclick = function () { S.view = 'rack'; applyView(); };
  $('v-topo').onclick = function () { S.view = 'topo'; applyView(); };
  $('to-topo').onclick = function () { S.view = 'topo'; go('rack'); };
  $('topo-art').addEventListener('click', function (e) {
    var lk = e.target.closest('[data-lk]'), nd = e.target.closest('[data-id]');
    if (nd) openDev(nd.getAttribute('data-id')); else if (lk && LK[+lk.getAttribute('data-lk')]) linkPanel(LK[+lk.getAttribute('data-lk')]);
  });
  go('start');
})();
