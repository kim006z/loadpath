/*
 * LoadPath UI.
 *
 * The canvas is a drafting board, not a picture: every pointer action edits the model,
 * and every edit re-solves the structure through src/engine.js. Nothing here computes
 * engineering results — it only draws what the engine returns.
 */
(function () {
  'use strict';

  var LP = window.LoadPath;
  var Presets = window.LoadPathPresets;

  var state = {
    model: null,
    result: null,
    tool: 'move',
    mode: 'utilisation',
    showDeflection: false,
    exaggeration: 60,
    diameter: 45,
    pending: null,
    hover: null,
    drag: null,
    optimiseBase: null,
    animating: null,
    presetKey: null
  };

  // ------------------------------------------------------------------ DOM

  var canvas = document.getElementById('stage');
  var ctx = canvas.getContext('2d');
  var presetsBar = document.getElementById('presets');
  var hintEl = document.getElementById('hint');
  var legendEl = document.getElementById('legend');
  var dialog = document.getElementById('dialog');
  var dialogBody = document.getElementById('dialog-body');

  var el = {
    badge: document.getElementById('status-badge'),
    title: document.getElementById('status-title'),
    meter: document.getElementById('meter-fill'),
    note: document.getElementById('status-note'),
    util: document.getElementById('m-util'),
    mass: document.getElementById('m-mass'),
    defl: document.getElementById('m-defl'),
    count: document.getElementById('m-count'),
    material: document.getElementById('sel-material'),
    limit: document.getElementById('sel-limit'),
    diameter: document.getElementById('rng-diameter'),
    diameterValue: document.getElementById('dia-value'),
    exaggeration: document.getElementById('rng-exaggeration'),
    exaggerationValue: document.getElementById('exag-value'),
    deflectionField: document.getElementById('deflection-field'),
    memberList: document.getElementById('member-list'),
    verifyList: document.getElementById('verify-list'),
    deflectionToggle: document.getElementById('toggle-deflection')
  };

  // ------------------------------------------------------------------ geometry

  var view = { scale: 60, ox: 0, oy: 0, minX: 0, maxY: 0, w: 800, h: 600 };

  function computeView() {
    var rect = canvas.getBoundingClientRect();
    view.w = rect.width;
    view.h = rect.height;
    var nodes = state.model.nodes;
    if (!nodes.length) {
      view.scale = 60; view.ox = view.w / 2; view.oy = view.h / 2; view.minX = 0; view.maxY = 0;
      return;
    }
    var xs = nodes.map(function (n) { return n.x; });
    var ys = nodes.map(function (n) { return n.y; });
    var minX = Math.min.apply(null, xs), maxX = Math.max.apply(null, xs);
    var minY = Math.min.apply(null, ys), maxY = Math.max.apply(null, ys);
    var padX = 90, padTop = 118, padBottom = 78;
    var spanX = Math.max(maxX - minX, 1.5);
    var spanY = Math.max(maxY - minY, 1.5);
    var scale = Math.min((view.w - padX * 2) / spanX, (view.h - padTop - padBottom) / spanY);
    scale = Math.max(12, Math.min(scale, 220));
    view.scale = scale;
    view.minX = minX;
    view.maxY = maxY;
    view.ox = (view.w - spanX * scale) / 2 - minX * scale;
    view.oy = padTop + (view.h - padTop - padBottom - spanY * scale) / 2 + maxY * scale;
  }

  function toScreen(x, y) {
    return { x: view.ox + x * view.scale, y: view.oy - y * view.scale };
  }

  function toWorld(sx, sy) {
    return { x: (sx - view.ox) / view.scale, y: (view.oy - sy) / view.scale };
  }

  function snap(v) { return Math.round(v * 4) / 4; }

  function nodeById(id) {
    return state.model.nodes.filter(function (n) { return n.id === id; })[0] || null;
  }

  // ------------------------------------------------------------------ colours

  function utilisationColour(u) {
    if (u > 1) return '#f27e7e';
    if (u > 0.8) return '#f2994a';
    if (u > 0.5) return '#f2c46b';
    return '#4fd1a5';
  }

  function memberColour(memberResult) {
    if (!memberResult) return '#3a5060';
    if (state.mode === 'force') {
      if (Math.abs(memberResult.force) < 1) return '#46606f';
      return memberResult.tension ? '#6fb7f2' : '#f0a3a3';
    }
    return utilisationColour(memberResult.utilisation);
  }

  // ------------------------------------------------------------------ drawing

  function draw() {
    var dpr = window.devicePixelRatio || 1;
    var rect = canvas.getBoundingClientRect();
    if (canvas.width !== Math.round(rect.width * dpr) || canvas.height !== Math.round(rect.height * dpr)) {
      canvas.width = Math.round(rect.width * dpr);
      canvas.height = Math.round(rect.height * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, rect.width, rect.height);
    computeView();
    drawGrid();
    if (state.result && state.result.ok && state.showDeflection) drawDeflection();
    drawMembers();
    drawSupports();
    drawLoads();
    drawNodes();
    drawPending();
  }

  function drawGrid() {
    var step = view.scale > 90 ? 0.5 : 1;
    var stepPx = step * view.scale;
    if (stepPx < 12) { step = 2; stepPx = step * view.scale; }
    ctx.save();
    ctx.strokeStyle = 'rgba(70, 100, 120, 0.13)';
    ctx.lineWidth = 1;
    var startX = view.ox % stepPx;
    for (var x = startX; x < view.w; x += stepPx) {
      ctx.beginPath(); ctx.moveTo(Math.round(x) + .5, 0); ctx.lineTo(Math.round(x) + .5, view.h); ctx.stroke();
    }
    var startY = view.oy % stepPx;
    for (var y = startY; y < view.h; y += stepPx) {
      ctx.beginPath(); ctx.moveTo(0, Math.round(y) + .5); ctx.lineTo(view.w, Math.round(y) + .5); ctx.stroke();
    }
    ctx.restore();
  }

  function drawMembers() {
    var results = {};
    if (state.result && state.result.ok) {
      state.result.members.forEach(function (m) { results[m.id] = m; });
    }
    state.model.members.forEach(function (m) {
      var a = nodeById(m.a), b = nodeById(m.b);
      if (!a || !b) return;
      var pa = toScreen(a.x, a.y), pb = toScreen(b.x, b.y);
      var res = results[m.id];
      var width = Math.max(2, Math.min(13, m.d / 1000 * view.scale * 0.85));
      ctx.save();
      ctx.lineCap = 'round';
      if (state.hover && state.hover.type === 'member' && state.hover.id === m.id) {
        ctx.strokeStyle = 'rgba(126, 242, 176, 0.25)';
        ctx.lineWidth = width + 8;
        ctx.beginPath(); ctx.moveTo(pa.x, pa.y); ctx.lineTo(pb.x, pb.y); ctx.stroke();
      }
      ctx.strokeStyle = memberColour(res);
      ctx.lineWidth = width;
      ctx.beginPath(); ctx.moveTo(pa.x, pa.y); ctx.lineTo(pb.x, pb.y); ctx.stroke();
      ctx.restore();
    });
  }

  function drawDeflection() {
    var disp = {};
    state.result.displacement.forEach(function (d) { disp[d.id] = d; });
    ctx.save();
    ctx.setLineDash([5, 5]);
    ctx.strokeStyle = 'rgba(111, 183, 242, 0.55)';
    ctx.lineWidth = 1.2;
    state.model.members.forEach(function (m) {
      var a = nodeById(m.a), b = nodeById(m.b);
      if (!a || !b || !disp[a.id] || !disp[b.id]) return;
      var pa = toScreen(a.x + disp[a.id].ux * state.exaggeration, a.y + disp[a.id].uy * state.exaggeration);
      var pb = toScreen(b.x + disp[b.id].ux * state.exaggeration, b.y + disp[b.id].uy * state.exaggeration);
      ctx.beginPath(); ctx.moveTo(pa.x, pa.y); ctx.lineTo(pb.x, pb.y); ctx.stroke();
    });
    ctx.restore();
  }

  function drawNodes() {
    ctx.save();
    state.model.nodes.forEach(function (n) {
      var p = toScreen(n.x, n.y);
      var hot = state.hover && state.hover.type === 'node' && state.hover.id === n.id;
      ctx.beginPath();
      ctx.arc(p.x, p.y, hot ? 7 : 5, 0, Math.PI * 2);
      ctx.fillStyle = hot ? '#7ef2b0' : '#0b1218';
      ctx.strokeStyle = hot ? '#7ef2b0' : '#8fb0c2';
      ctx.lineWidth = 1.6;
      ctx.fill();
      ctx.stroke();
    });
    ctx.restore();
  }

  function drawSupports() {
    ctx.save();
    state.model.nodes.forEach(function (n) {
      if (n.support === 'free') return;
      var p = toScreen(n.x, n.y);
      if (n.support === 'pin') {
        ctx.beginPath();
        ctx.moveTo(p.x, p.y + 4);
        ctx.lineTo(p.x - 8, p.y + 17);
        ctx.lineTo(p.x + 8, p.y + 17);
        ctx.closePath();
        ctx.fillStyle = 'rgba(126, 242, 176, 0.18)';
        ctx.fill();
        ctx.strokeStyle = '#7ef2b0';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.beginPath(); ctx.moveTo(p.x - 11, p.y + 17); ctx.lineTo(p.x + 11, p.y + 17); ctx.stroke();
      } else if (n.support === 'roller') {
        ctx.beginPath();
        ctx.moveTo(p.x, p.y + 4);
        ctx.lineTo(p.x - 7, p.y + 14);
        ctx.lineTo(p.x + 7, p.y + 14);
        ctx.closePath();
        ctx.strokeStyle = '#7ef2b0';
        ctx.fillStyle = 'rgba(126, 242, 176, 0.18)';
        ctx.lineWidth = 1.5;
        ctx.fill(); ctx.stroke();
        [[-5, 18], [5, 18]].forEach(function (c) {
          ctx.beginPath(); ctx.arc(p.x + c[0], p.y + c[1], 2.6, 0, Math.PI * 2);
          ctx.strokeStyle = '#7ef2b0'; ctx.stroke();
        });
        ctx.beginPath(); ctx.moveTo(p.x - 10, p.y + 22); ctx.lineTo(p.x + 10, p.y + 22); ctx.stroke();
      } else if (n.support === 'rollerX') {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(Math.PI / 2);
        ctx.beginPath();
        ctx.moveTo(0, 4); ctx.lineTo(-7, 14); ctx.lineTo(7, 14); ctx.closePath();
        ctx.strokeStyle = '#7ef2b0';
        ctx.fillStyle = 'rgba(126, 242, 176, 0.18)';
        ctx.lineWidth = 1.5;
        ctx.fill(); ctx.stroke();
        ctx.restore();
      }
    });
    ctx.restore();
  }

  function drawLoads() {
    ctx.save();
    state.model.loads.forEach(function (l) {
      var n = nodeById(l.node);
      if (!n) return;
      var p = toScreen(n.x, n.y);
      var mag = Math.hypot(l.fx, l.fy);
      if (mag < 1) return;
      var dir = { x: l.fx / mag, y: l.fy / mag };
      var len = 16 + Math.min(38, mag / 2500);
      var sx = p.x - dir.x * len;
      var sy = p.y + dir.y * len;
      var tipX = p.x - dir.x * 9;
      var tipY = p.y + dir.y * 9;
      ctx.strokeStyle = '#f2c46b';
      ctx.fillStyle = '#f2c46b';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(tipX, tipY); ctx.stroke();
      var angle = Math.atan2(tipY - sy, tipX - sx);
      ctx.beginPath();
      ctx.moveTo(tipX, tipY);
      ctx.lineTo(tipX - 7 * Math.cos(angle - 0.42), tipY - 7 * Math.sin(angle - 0.42));
      ctx.lineTo(tipX - 7 * Math.cos(angle + 0.42), tipY - 7 * Math.sin(angle + 0.42));
      ctx.closePath();
      ctx.fill();
      ctx.font = '600 10.5px ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.fillText((mag / 1000).toFixed(0) + ' kN', p.x + dir.x * 26, p.y - dir.y * 26 + 4);
    });
    ctx.restore();
  }

  function drawPending() {
    if (!state.pending) return;
    var n = nodeById(state.pending);
    if (!n) { state.pending = null; return; }
    var p = toScreen(n.x, n.y);
    ctx.save();
    ctx.beginPath();
    ctx.arc(p.x, p.y, 12, 0, Math.PI * 2);
    ctx.strokeStyle = '#7ef2b0';
    ctx.setLineDash([3, 3]);
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.restore();
  }

  // ------------------------------------------------------------------ hit testing

  function hit(sx, sy) {
    var best = null;
    state.model.nodes.forEach(function (n) {
      var p = toScreen(n.x, n.y);
      var d = Math.hypot(p.x - sx, p.y - sy);
      if (d < 12 && (!best || d < best.d)) best = { type: 'node', id: n.id, d: d };
    });
    if (best) return best;
    state.model.members.forEach(function (m) {
      var a = nodeById(m.a), b = nodeById(m.b);
      if (!a || !b) return;
      var pa = toScreen(a.x, a.y), pb = toScreen(b.x, b.y);
      var dx = pb.x - pa.x, dy = pb.y - pa.y;
      var len2 = dx * dx + dy * dy;
      if (len2 < 1) return;
      var t = Math.max(0, Math.min(1, ((sx - pa.x) * dx + (sy - pa.y) * dy) / len2));
      var px = pa.x + t * dx, py = pa.y + t * dy;
      var d = Math.hypot(px - sx, py - sy);
      var reach = Math.max(6, Math.min(14, m.d / 1000 * view.scale * 0.6));
      if (d < reach && (!best || d < best.d)) best = { type: 'member', id: m.id, d: d };
    });
    return best;
  }

  function eventPoint(ev) {
    var rect = canvas.getBoundingClientRect();
    return { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
  }

  // ------------------------------------------------------------------ edits

  var nextNode = 1;
  function addNode(x, y) {
    var id = 'n' + nextNode;
    while (nodeById(id)) { nextNode += 1; id = 'n' + nextNode; }
    nextNode += 1;
    state.model.nodes.push({ id: id, x: snap(x), y: snap(y), support: 'free' });
    return id;
  }

  var nextMember = 1;
  function addMember(a, b) {
    if (a === b) return false;
    var exists = state.model.members.some(function (m) {
      return (m.a === a && m.b === b) || (m.a === b && m.b === a);
    });
    if (exists) return false;
    var id = 'm' + nextMember;
    while (state.model.members.some(function (m) { return m.id === id; })) { nextMember += 1; id = 'm' + nextMember; }
    nextMember += 1;
    state.model.members.push({ id: id, a: a, b: b, d: state.diameter });
    return true;
  }

  function addLoad(id, fx, fy) {
    var existing = state.model.loads.filter(function (l) { return l.node === id; })[0];
    if (existing) {
      existing.fx += fx;
      existing.fy += fy;
      if (Math.abs(existing.fx) < 1 && Math.abs(existing.fy) < 1) {
        state.model.loads = state.model.loads.filter(function (l) { return l !== existing; });
      }
    } else {
      state.model.loads.push({ node: id, fx: fx, fy: fy });
    }
  }

  function cycleSupport(id) {
    var n = nodeById(id);
    if (!n) return;
    var order = ['free', 'pin', 'roller', 'rollerX'];
    n.support = order[(order.indexOf(n.support || 'free') + 1) % order.length];
  }

  function deleteAt(target) {
    if (!target) return;
    if (target.type === 'member') {
      state.model.members = state.model.members.filter(function (m) { return m.id !== target.id; });
    } else {
      state.model.members = state.model.members.filter(function (m) { return m.a !== target.id && m.b !== target.id; });
      state.model.loads = state.model.loads.filter(function (l) { return l.node !== target.id; });
      state.model.nodes = state.model.nodes.filter(function (n) { return n.id !== target.id; });
    }
  }

  // ------------------------------------------------------------------ solve + panel

  var solveTimer = null;
  function recompute(immediate) {
    if (solveTimer) clearTimeout(solveTimer);
    var run = function () {
      state.result = LP.solve(state.model);
      updatePanel();
      draw();
    };
    if (immediate) run();
    else solveTimer = setTimeout(run, 40);
  }

  function fmt(value, unit, digits) {
    if (!isFinite(value)) return '—';
    return value.toLocaleString('en-US', { minimumFractionDigits: digits || 0, maximumFractionDigits: digits || 0 }) + (unit || '');
  }

  function updatePanel() {
    var r = state.result;
    el.count.textContent = state.model.members.length;
    if (!r || !r.ok) {
      el.badge.textContent = 'UNSTABLE';
      el.badge.className = 'status-badge fail';
      el.title.textContent = 'No stable load path';
      el.note.textContent = (r && r.message) || 'Add a member or a support.';
      el.meter.style.width = '100%';
      el.meter.style.background = '#f27e7e';
      el.util.textContent = '—';
      el.mass.textContent = '—';
      el.defl.textContent = '—';
      renderMemberList([], 'No member results while the structure has no load path.');
      return;
    }
    var pass = r.passes;
    el.badge.textContent = pass ? 'PASS' : 'FAIL';
    el.badge.className = 'status-badge ' + (pass ? 'pass' : 'fail');
    el.title.textContent = pass ? 'Safe as drawn' : 'Not safe as drawn';
    var pct = Math.round(r.utilisation * 100);
    el.meter.style.width = Math.min(100, Math.max(2, pct)) + '%';
    el.meter.style.background = utilisationColour(r.utilisation);

    var parts = [];
    if (r.governing) {
      var gov = r.members.filter(function (m) { return m.id === r.governing.id; })[0];
      parts.push('Member <b>' + r.governing.id + '</b> is the busiest at <b>' + pct + '%</b> of its ' +
        (r.governing.governs === 'buckling' ? 'Euler buckling load' : 'yield strength') + '.');
      if (gov) {
        parts.push('It carries ' + fmt(Math.abs(gov.force) / 1000, ' kN', 1) + ' in ' +
          (gov.tension ? 'tension' : 'compression') + '.');
      }
    }
    parts.push('Deflection ' + fmt(r.maxDeflection * 1000, ' mm', 2) + ' against a ' + fmt(r.deflectionLimit * 1000, ' mm', 1) +
      ' limit (span/' + r.limit + ').');
    parts.push('Mass ' + fmt(r.massKg, ' kg', 0) + ', about $' + fmt(r.costUsd, '', 0) + ' of material.');
    el.note.innerHTML = parts.join(' ');

    el.util.textContent = pct + '%';
    el.mass.textContent = fmt(r.massKg, ' kg', 0);
    el.defl.textContent = fmt(r.maxDeflection * 1000, ' mm', 1);
    renderMemberList(r.members);
  }

  function renderMemberList(members, emptyMessage) {
    var sorted = members.slice().sort(function (a, b) { return b.utilisation - a.utilisation; }).slice(0, 8);
    el.memberList.innerHTML = sorted.map(function (m) {
      var pct = Math.round(m.utilisation * 100);
      var colour = utilisationColour(m.utilisation);
      return '<div class="member-row" data-member="' + m.id + '">' +
        '<span>' + m.id + '</span>' +
        '<span class="force ' + (m.tension ? 'tension' : 'compression') + '">' +
        (m.force >= 0 ? '+' : '') + (m.force / 1000).toFixed(1) + ' kN</span>' +
        '<span>' + Math.round(m.diameter * 1000) + '</span>' +
        '<span class="bar"><span style="display:block;height:100%;width:' + Math.min(100, pct) + '%;background:' + colour + '"></span></span>' +
        '</div>';
    }).join('') || '<p class="muted">' + (emptyMessage || 'No members yet. Pick the Member tool and click two nodes.') + '</p>';
  }

  // ------------------------------------------------------------------ presets

  function loadPreset(key) {
    var preset = Presets.get(key);
    if (!preset) return;
    state.presetKey = key;
    state.model = JSON.parse(JSON.stringify(preset));
    state.pending = null;
    state.optimiseBase = null;
    nextNode = 1; nextMember = 1;
    el.material.value = state.model.material;
    el.limit.value = String(state.model.limit);
    Array.prototype.forEach.call(presetsBar.children, function (b) {
      b.classList.toggle('is-active', b.getAttribute('data-preset') === key);
    });
    recompute(true);
    setHint('preset');
  }

  function buildPresetBar() {
    presetsBar.innerHTML = '';
    Presets.list().forEach(function (preset) {
      var b = document.createElement('button');
      b.className = 'preset';
      b.textContent = preset.name;
      b.title = preset.blurb;
      b.setAttribute('data-preset', preset.key);
      b.addEventListener('click', function () { loadPreset(preset.key); });
      presetsBar.appendChild(b);
    });
  }

  // ------------------------------------------------------------------ tools & hint

  var HINTS = {
    move: '<b>Move</b> — drag a node. Double-click empty space to add one.',
    member: '<b>Member</b> — click a node, then another, to draw a member.',
    load: '<b>Load</b> — click a node for 25 kN downward. Shift-click adds 10 kN sideways.',
    support: '<b>Support</b> — click a node to cycle free → pin → roller → roller on its side.',
    delete: '<b>Delete</b> — click a member or a node.'
  };

  function setHint(key) {
    hintEl.innerHTML = HINTS[key] || HINTS.move;
  }

  function setTool(tool) {
    state.tool = tool;
    state.pending = null;
    Array.prototype.forEach.call(document.querySelectorAll('[data-tool]'), function (b) {
      b.classList.toggle('is-active', b.getAttribute('data-tool') === tool);
    });
    canvas.style.cursor = tool === 'move' ? 'grab' : (tool === 'delete' ? 'not-allowed' : 'crosshair');
    setHint(tool);
    draw();
  }

  function setMode(mode) {
    state.mode = mode;
    Array.prototype.forEach.call(document.querySelectorAll('[data-mode]'), function (b) {
      b.classList.toggle('is-active', b.getAttribute('data-mode') === mode);
    });
    legendEl.innerHTML = mode === 'force'
      ? '<div class="legend-row"><span class="swatch" style="background:#6fb7f2"></span>tension</div>' +
        '<div class="legend-row"><span class="swatch" style="background:#f0a3a3"></span>compression</div>'
      : '<div class="legend-row"><span class="swatch util-0"></span>under 50%</div>' +
        '<div class="legend-row"><span class="swatch util-1"></span>50–80%</div>' +
        '<div class="legend-row"><span class="swatch util-2"></span>80–100%</div>' +
        '<div class="legend-row"><span class="swatch util-3"></span>over 100%</div>';
    draw();
  }

  // ------------------------------------------------------------------ pointer

  canvas.addEventListener('pointerdown', function (ev) {
    if (state.animating) return;
    var p = eventPoint(ev);
    var target = hit(p.x, p.y);

    if (state.tool === 'move') {
      if (target && target.type === 'node') {
        state.drag = { id: target.id };
        canvas.setPointerCapture(ev.pointerId);
        canvas.style.cursor = 'grabbing';
      }
      return;
    }
    if (state.tool === 'member') {
      if (!target || target.type !== 'node') { state.pending = null; draw(); return; }
      if (!state.pending) { state.pending = target.id; draw(); return; }
      if (state.pending === target.id) { state.pending = null; draw(); return; }
      addMember(state.pending, target.id);
      state.pending = null;
      recompute(true);
      return;
    }
    if (state.tool === 'load') {
      if (!target || target.type !== 'node') return;
      if (ev.shiftKey) addLoad(target.id, 10000, 0);
      else addLoad(target.id, 0, -25000);
      recompute(true);
      return;
    }
    if (state.tool === 'support') {
      if (!target || target.type !== 'node') return;
      cycleSupport(target.id);
      recompute(true);
      return;
    }
    if (state.tool === 'delete') {
      deleteAt(target);
      recompute(true);
    }
  });

  canvas.addEventListener('pointermove', function (ev) {
    var p = eventPoint(ev);
    if (state.drag) {
      var n = nodeById(state.drag.id);
      if (n) {
        var w = toWorld(p.x, p.y);
        n.x = snap(w.x);
        n.y = snap(w.y);
        draw();
        recompute(false);
      }
      return;
    }
    var target = hit(p.x, p.y);
    var next = target ? { type: target.type, id: target.id } : null;
    var changed = (!!next !== !!state.hover) || (next && (!state.hover || next.id !== state.hover.id || next.type !== state.hover.type));
    state.hover = next;
    canvas.style.cursor = state.tool === 'move'
      ? (target && target.type === 'node' ? 'grab' : 'default')
      : (state.tool === 'delete' ? 'not-allowed' : 'crosshair');
    if (changed) draw();
  });

  canvas.addEventListener('pointerup', function (ev) {
    if (state.drag) {
      state.drag = null;
      canvas.style.cursor = 'grab';
      recompute(true);
      try { canvas.releasePointerCapture(ev.pointerId); } catch (e) { /* pointer already released */ }
    }
  });

  canvas.addEventListener('dblclick', function (ev) {
    if (state.tool !== 'move' && state.tool !== 'member') return;
    var p = eventPoint(ev);
    var target = hit(p.x, p.y);
    if (target) return;
    var w = toWorld(p.x, p.y);
    addNode(w.x, w.y);
    recompute(true);
  });

  window.addEventListener('keydown', function (ev) {
    if (ev.target && /INPUT|SELECT|TEXTAREA/.test(ev.target.tagName)) return;
    if (ev.key === 'Escape') { state.pending = null; closeDialog(); draw(); return; }
    var map = { '1': 'move', '2': 'member', '3': 'load', '4': 'support', '5': 'delete' };
    if (map[ev.key]) { setTool(map[ev.key]); return; }
    if (ev.key === 'v' || ev.key === 'V') { openVerify(); }
    if (ev.key === 'o' || ev.key === 'O') { runOptimise(); }
  });

  // ------------------------------------------------------------------ controls

  el.material.addEventListener('change', function () {
    state.model.material = el.material.value;
    recompute(true);
  });
  el.limit.addEventListener('change', function () {
    state.model.limit = Number(el.limit.value);
    recompute(true);
  });
  el.diameter.addEventListener('input', function () {
    state.diameter = Number(el.diameter.value);
    el.diameterValue.textContent = state.diameter + ' mm';
  });
  el.exaggeration.addEventListener('input', function () {
    state.exaggeration = Number(el.exaggeration.value);
    el.exaggerationValue.textContent = state.exaggeration;
    draw();
  });
  el.deflectionToggle.addEventListener('change', function () {
    state.showDeflection = el.deflectionToggle.checked;
    el.deflectionField.style.display = state.showDeflection ? 'flex' : 'none';
    draw();
  });

  Array.prototype.forEach.call(document.querySelectorAll('[data-tool]'), function (b) {
    b.addEventListener('click', function () { setTool(b.getAttribute('data-tool')); });
  });
  Array.prototype.forEach.call(document.querySelectorAll('[data-mode]'), function (b) {
    b.addEventListener('click', function () { setMode(b.getAttribute('data-mode')); });
  });

  document.getElementById('btn-clear').addEventListener('click', function () {
    state.model = { material: 'steel-s275', limit: 300, nodes: [], members: [], loads: [] };
    state.presetKey = null;
    nextNode = 1; nextMember = 1;
    Array.prototype.forEach.call(presetsBar.children, function (b) { b.classList.remove('is-active'); });
    recompute(true);
  });

  document.getElementById('btn-png').addEventListener('click', function () {
    var link = document.createElement('a');
    link.download = 'loadpath-' + Date.now() + '.png';
    link.href = canvas.toDataURL('image/png');
    link.click();
  });

  document.getElementById('btn-verify').addEventListener('click', openVerify);
  document.getElementById('btn-run-verify').addEventListener('click', openVerify);
  document.getElementById('btn-optimise').addEventListener('click', runOptimise);

  // ------------------------------------------------------------------ optimiser

  function runOptimise() {
    if (state.animating) return;
    var base = JSON.parse(JSON.stringify(state.model));
    var out = LP.optimise(state.model, { maxIters: 40 });
    if (!out.ok) {
      flash('The optimiser needs a structure that solves first.');
      return;
    }
    if (out.history.length <= 1) {
      flash('Nothing can be removed: every member is already earning its place.');
      return;
    }
    state.optimiseBase = base;
    state.animating = { history: out.history, index: 0, out: out };
    var step = function () {
      var anim = state.animating;
      if (!anim) return;
      var entry = anim.history[anim.index];
      state.model.members = entry.members.map(function (m) { return { id: m.id, a: m.a, b: m.b, d: m.d }; });
      recompute(true);
      flash('Pass ' + entry.iteration + ' — ' + entry.memberCount + ' members, ' + Math.round(entry.massKg) + ' kg, ' +
        (entry.passes ? 'still passes' : 'fails') + '.');
      anim.index += 1;
      if (anim.index < anim.history.length) {
        anim.timer = setTimeout(step, 260);
      } else {
        state.animating = null;
        showOptimiseSummary(out);
      }
    };
    step();
  }

  function showOptimiseSummary(out) {
    var rows = out.history.map(function (h) {
      return '<tr><td>' + h.iteration + '</td><td>' + h.memberCount + '</td><td>' + Math.round(h.massKg) + ' kg</td><td>' +
        Math.round(h.utilisation * 100) + '%</td><td>' + (h.passes ? 'pass' : 'fail') + '</td></tr>';
    }).join('');
    openDialog(
      '<h2>Removed ' + (out.memberStart - out.memberEnd) + ' of ' + out.memberStart + ' members</h2>' +
      '<p>' + Math.round(out.massSaving * 100) + '% less material, and the structure still passes every check: ' +
      'peak utilisation ' + Math.round(out.result.utilisation * 100) + '%, deflection ' +
      (out.result.maxDeflection * 1000).toFixed(1) + ' mm against a ' + (out.result.deflectionLimit * 1000).toFixed(1) + ' mm limit.</p>' +
      '<p class="muted">Each pass removes the least-utilised member that the structure can lose without turning into a mechanism, ' +
      'failing a check, or deflecting more than 15% beyond where it started.</p>' +
      '<table class="history"><thead><tr><th>pass</th><th>members</th><th>mass</th><th>peak use</th><th>checks</th></tr></thead><tbody>' + rows + '</tbody></table>' +
      '<p><button class="btn" id="undo-optimise">Put the members back</button></p>'
    );
    var undo = document.getElementById('undo-optimise');
    if (undo) undo.addEventListener('click', function () {
      if (state.optimiseBase) {
        state.model = JSON.parse(JSON.stringify(state.optimiseBase));
        state.optimiseBase = null;
        recompute(true);
      }
      closeDialog();
    });
  }

  // ------------------------------------------------------------------ verification

  function openVerify() {
    var rows = LP.verify(Presets.get('warren'));
    var live = liveVerifyRows();
    var all = live.concat(rows);
    renderVerify(all);
    var html = '<h2>Verification</h2>' +
      '<p>The solver is checked against results that are known independently of it — closed-form elasticity, ' +
      'statics, and conservation of energy. Nothing here compares the solver with itself.</p>' +
      '<table class="history"><thead><tr><th>case</th><th>expected</th><th>measured</th><th>error</th></tr></thead><tbody>' +
      rows.map(function (r) {
        return '<tr><td>' + r.name + '<div class="muted">' + r.note + '</div></td><td>' +
          r.expected + '</td><td>' + (typeof r.got === 'number' ? r.got.toExponential(3) : String(r.got)) + '</td><td>' +
          (r.error === null ? '—' : (r.error === 0 ? 'exact' : r.error.toExponential(2))) + '</td></tr>';
      }).join('') + '</tbody></table>' +
      '<h3>Why these cases</h3>' +
      '<p>A single bar stretches by <code>PL/EA</code>. A two-bar truss pushes its apex down by <code>PL/(2EA sin²θ)</code>. ' +
      'Those are exact, so any disagreement is a bug in assembly or in the linear solver. Equilibrium is checked joint by joint ' +
      'from member forces alone, and the strain energy is compared with the work done by the loads — if the stiffness matrix ' +
      'and the force recovery disagreed, one of those two numbers would move.</p>' +
      '<h3>What the optimiser is allowed to do</h3>' +
      '<p>Remove a member only if the model still solves, still passes yield, buckling and deflection, and does not deflect ' +
      'more than 15% beyond the starting structure. It never adds material and never changes the geometry or the loads.</p>';
    openDialog(html);
  }

  function liveVerifyRows() {
    var rows = [];
    if (state.result && state.result.ok) {
      rows.push({
        name: 'Current model, joint equilibrium',
        pass: state.result.equilibriumResidual < 1e-6,
        note: 'worst residual ' + state.result.equilibriumResidual.toExponential(2) + ' N'
      });
      rows.push({
        name: 'Current model, energy balance',
        pass: Math.abs(state.result.strainEnergy - state.result.externalWork) / Math.max(1, Math.abs(state.result.externalWork)) < 1e-8,
        note: (state.result.strainEnergy / 1000).toFixed(3) + ' kJ internal vs ' + (state.result.externalWork / 1000).toFixed(3) + ' kJ external'
      });
    }
    return rows;
  }

  function refreshVerifyPanel() {
    renderVerify(liveVerifyRows().concat(LP.verify(Presets.get('warren'))));
  }

  function renderVerify(rows) {
    el.verifyList.innerHTML = rows.map(function (r) {
      return '<div class="verify-row"><span class="dot ' + (r.pass ? 'pass' : 'fail') + '"></span>' +
        '<span><span class="vname">' + r.name + '</span><br><span class="vnote">' + r.note + '</span></span></div>';
    }).join('');
  }

  // ------------------------------------------------------------------ misc UI

  function flash(message) {
    var node = document.getElementById('status-note');
    if (!node) return;
    node.innerHTML = message;
  }

  function openDialog(html) {
    dialogBody.innerHTML = html;
    dialog.hidden = false;
  }
  function closeDialog() { dialog.hidden = true; }
  document.getElementById('dialog-close').addEventListener('click', closeDialog);
  dialog.addEventListener('click', function (ev) { if (ev.target === dialog) closeDialog(); });
  document.getElementById('link-how').addEventListener('click', function (ev) {
    ev.preventDefault();
    openDialog(
      '<h2>How LoadPath works</h2>' +
      '<p>Every member is a two-node bar element with axial stiffness <code>EA/L</code>. The tool assembles the global ' +
      'stiffness matrix, restrains the supported degrees of freedom, solves <code>K·u = f</code> by Gaussian elimination ' +
      'with partial pivoting, and recovers member forces from the displacement field.</p>' +
      '<h3>Safety checks</h3>' +
      '<p>Each member is checked twice: axial stress against yield, and, when it is in compression, axial force against the ' +
      'Euler load <code>π²EI/L²</code>. The section is a solid circle, so one diameter sets both area and second moment of area. ' +
      'The structure also has to deflect less than its span over the limit you choose.</p>' +
      '<h3>Growth optimiser</h3>' +
      '<p>Start from an over-braced ground structure. Each pass solves it, finds the least-utilised member, and tries the ' +
      'structure without it. The removal is kept only if the model still solves, still passes every check, and does not ' +
      'deflect more than 15% beyond the starting structure. It is deterministic: the same ground structure gives the same design.</p>' +
      '<h3>What it is not</h3>' +
      '<p>A concept tool. It does not model bending in members, joint slip, connection design, second-order effects, ' +
      'fatigue or wind. Sections are solid circles, not rolled profiles. Real structures need a qualified engineer and the ' +
      'governing code — this shows you where the load goes, and what is carrying it.</p>'
    );
  });

  // ------------------------------------------------------------------ boot

  function resize() {
    draw();
  }
  window.addEventListener('resize', resize);
  if (window.ResizeObserver) new ResizeObserver(resize).observe(document.querySelector('.stage-wrap'));

  el.material.innerHTML = Object.keys(LP.MATERIALS).map(function (k) {
    return '<option value="' + k + '">' + LP.MATERIALS[k].name + '</option>';
  }).join('');

  buildPresetBar();
  loadPreset('warren');
  setMode('utilisation');
  setTool('move');
  el.deflectionField.style.display = 'none';
  refreshVerifyPanel();

  var hash = location.hash.replace(/^#/, '');
  if (hash && hash.indexOf('{') === 0) {
    try {
      state.model = LP.deserialise(decodeURIComponent(hash));
      recompute(true);
    } catch (e) {
      /* a broken link falls back to the preset already loaded */
    }
  }
})();
