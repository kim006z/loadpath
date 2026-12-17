/*
 * Worked examples shipped with LoadPath.
 *
 * Every preset is a complete model: nodes, members in millimetres, loads in newtons.
 * "Ground structure" is deliberately over-braced — it is the starting point the optimiser
 * is allowed to strip back, and it exists so the growth demo runs on a structure with
 * plenty of redundant members.
 */
(function (global) {
  'use strict';

  function structure(spec) {
    const nodes = spec.nodes.map(function (n) { return { id: n[0], x: n[1], y: n[2], support: n[3] || 'free' }; });
    const members = spec.members.map(function (m, i) {
      return { id: 'm' + (i + 1), a: m[0], b: m[1], d: m[2] === undefined ? spec.diameter || 60 : m[2] };
    });
    const loads = spec.loads.map(function (l) { return { node: l[0], fx: l[1] || 0, fy: l[2] || 0 }; });
    return {
      key: spec.key,
      name: spec.name,
      blurb: spec.blurb,
      material: spec.material || 'steel-s275',
      limit: spec.limit || 300,
      nodes: nodes,
      members: members,
      loads: loads
    };
  }

  // ---- Warren truss bridge: 6 panels of 2 m, 2 m deep, uniform deck load ----------
  const warrenNodes = [];
  const warrenMembers = [];
  const warrenLoads = [];
  for (let i = 0; i <= 6; i++) {
    warrenNodes.push(['b' + i, i * 2, 0, i === 0 ? 'pin' : (i === 6 ? 'roller' : 'free')]);
  }
  for (let i = 1; i <= 6; i++) {
    warrenNodes.push(['t' + i, i * 2 - 1, 2, 'free']);
  }
  // Bottom chords first, then top chords, then the zig-zag web — the order is only
  // cosmetic, but keeping the mirrored pair apart discourages accidental duplication.
  for (let i = 0; i < 6; i++) warrenMembers.push(['b' + i, 'b' + (i + 1), 70]);
  for (let i = 1; i < 6; i++) warrenMembers.push(['t' + i, 't' + (i + 1), 55]);
  const web = [[50, 40], [45, 40], [40, 40], [40, 40], [40, 45], [40, 50]];
  for (let i = 1; i <= 6; i++) {
    warrenMembers.push(['b' + (i - 1), 't' + i, web[i - 1][0]]);
    warrenMembers.push(['t' + i, 'b' + i, web[i - 1][1]]);
  }
  for (let i = 1; i <= 5; i++) warrenLoads.push(['b' + i, 0, -30000]);

  const WAREN = structure({
    key: 'warren',
    name: 'Warren bridge',
    blurb: '12 m span, 2 m deep, five deck loads of 30 kN',
    nodes: warrenNodes,
    members: warrenMembers,
    loads: warrenLoads
  });

  // ---- Pitched roof truss: 6 m span, 1.8 m rise ----------------------------------
  const ROOF = structure({
    key: 'roof',
    name: 'Pitched roof',
    blurb: '6 m span, 1.8 m rise, snow load on the rafters',
    nodes: [
      ['A', 0, 0, 'pin'],
      ['D', 1.5, 0.72, 'free'],
      ['C', 3, 1.8, 'free'],
      ['E', 4.5, 0.72, 'free'],
      ['B', 6, 0, 'roller']
    ],
    members: [
      ['A', 'D', 45],
      ['D', 'C', 45],
      ['C', 'E', 45],
      ['E', 'B', 45],
      ['A', 'B', 55],
      ['A', 'C', 70],
      ['C', 'B', 70]
    ],
    loads: [['D', 0, -20000], ['C', 0, -30000], ['E', 0, -20000]]
  });

  // ---- Wall bracket: two anchors, one cantilever tie -----------------------------
  const BRACKET = structure({
    key: 'bracket',
    name: 'Wall bracket',
    blurb: '3 m cantilever arm, 20 kN tip load, two wall anchors',
    nodes: [
      ['A', 0, 0, 'pin'],
      ['B', 0, 3, 'pin'],
      ['T', 3, 3, 'free']
    ],
    members: [
      ['A', 'B', 50],
      ['B', 'T', 50],
      ['A', 'T', 55]
    ],
    loads: [['T', 0, -20000]]
  });

  // ---- Ground structure: over-braced portal, the optimiser's playground -----------
  const groundNodes = [];
  const groundMembers = [];
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 5; c++) {
      let support = 'free';
      if (r === 0 && c === 0) support = 'pin';
      else if (r === 0 && c === 4) support = 'roller';
      groundNodes.push(['g' + c + r, c * 1.5, r * 1.5, support]);
    }
  }
  const seen = {};
  for (let i = 0; i < groundNodes.length; i++) {
    for (let j = i + 1; j < groundNodes.length; j++) {
      const a = groundNodes[i];
      const b = groundNodes[j];
      const dist = Math.hypot(b[1] - a[1], b[2] - a[2]);
      if (dist > 2.2 + 1e-9) continue;
      const key = i + '-' + j;
      if (seen[key]) continue;
      seen[key] = true;
      groundMembers.push([a[0], b[0], 45]);
    }
  }
  const GROUND = structure({
    key: 'ground',
    name: 'Truss playground',
    blurb: 'Over-braced 6 m portal, 38 members, 75 kN on the top chord',
    nodes: groundNodes,
    members: groundMembers,
    loads: [['g12', 0, -25000], ['g22', 0, -25000], ['g32', 0, -25000]]
  });

  const ORDER = ['warren', 'roof', 'bracket', 'ground'];
  const REGISTRY = { warren: WAREN, roof: ROOF, bracket: BRACKET, ground: GROUND };

  const api = {
    list: function () { return ORDER.map(function (k) { return REGISTRY[k]; }); },
    get: function (key) { return REGISTRY[key] || null; },
    keys: function () { return ORDER.slice(); }
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.LoadPathPresets = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
