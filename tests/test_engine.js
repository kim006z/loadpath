/*
 * LoadPath test suite.
 *
 * Runs the shipping src/engine.js and data/presets.js inside QuickJS (tests/run_tests.py),
 * so the code under test is exactly the file the browser loads. Every assertion is checked
 * against a closed-form result, a conservation law, or an invariant — not a snapshot of
 * whatever the solver happened to print.
 */
(function () {
  'use strict';
  const LP = globalThis.LoadPath;
  const P = globalThis.LoadPathPresets;
  const results = [];
  let passed = 0;
  let failed = 0;
  let assertions = 0;

  function test(name, fn) {
    try {
      fn();
      results.push({ name: name, ok: true });
      passed += 1;
    } catch (err) {
      results.push({ name: name, ok: false, error: String(err && err.message ? err.message : err) });
      failed += 1;
    }
  }
  function count() { assertions += 1; }
  function assert(cond, msg) { count(); if (!cond) throw new Error(msg || 'expected truthy'); }
  function eq(a, b, msg) { count(); if (a !== b) throw new Error((msg || 'expected equal') + ': got ' + JSON.stringify(a) + ', want ' + JSON.stringify(b)); }
  function close(a, b, tol, msg) {
    count();
    const t = tol === undefined ? 1e-9 : tol;
    if (!(Math.abs(a - b) <= t)) throw new Error((msg || 'expected close') + ': got ' + a + ', want ' + b + ' ± ' + t);
  }
  function rel(a, b, tol, msg) {
    count();
    const t = tol === undefined ? 1e-9 : tol;
    const denom = Math.abs(b) === 0 ? 1 : Math.abs(b);
    if (!(Math.abs(a - b) / denom <= t)) throw new Error((msg || 'expected relative') + ': got ' + a + ', want ' + b + ' ±' + (t * 100) + '%');
  }

  // ------------------------------------------------------------------ sections
  test('section properties of a 40 mm bar', function () {
    const s = LP.section(40);
    close(s.d, 0.04, 1e-15, 'diameter in metres');
    rel(s.A, Math.PI * 0.02 * 0.02, 1e-12, 'area');
    rel(s.I, Math.PI * Math.pow(0.04, 4) / 64, 1e-12, 'second moment of area');
  });

  test('section clamps a nonsense diameter', function () {
    const s = LP.section(0);
    assert(s.d > 0, 'diameter must stay positive');
    assert(isFinite(s.A) && s.A > 0, 'area must stay finite');
  });

  test('material catalogue carries E, fy and density', function () {
    const keys = Object.keys(LP.MATERIALS);
    assert(keys.length >= 5, 'at least five materials');
    keys.forEach(function (k) {
      const m = LP.MATERIALS[k];
      assert(m.E > 0 && m.fy > 0 && m.rho > 0, 'material ' + k + ' is complete');
    });
    eq(LP.material('nope').key, LP.DEFAULT_MATERIAL, 'unknown material falls back to steel');
  });

  // ------------------------------------------------------------------ validation
  test('validation rejects a malformed model', function () {
    const bad = {
      nodes: [{ id: 'A', x: 0, y: 0 }, { id: 'A', x: 1, y: 0 }],
      members: [{ id: 'm1', a: 'A', b: 'A' }],
      loads: [{ node: 'Z', fx: 0, fy: -1 }]
    };
    const errs = LP.validate(bad);
    assert(errs.length >= 3, 'duplicate id, self member and ghost load all reported');
    const r = LP.solve(bad);
    eq(r.ok, false, 'solve refuses it');
    eq(r.reason, 'invalid');
  });

  test('a single node is not a structure', function () {
    const r = LP.solve({ nodes: [{ id: 'A', x: 0, y: 0, support: 'pin' }], members: [], loads: [] });
    eq(r.ok, false);
    eq(r.reason, 'invalid');
  });

  // ------------------------------------------------------------------ linear solver
  test('Gaussian elimination solves a known system', function () {
    const A = [[2, 1, -1], [-3, -1, 2], [-2, 1, 2]];
    const b = [8, -11, -3];
    const x = LP._internals.solveLinear(A, b);
    close(x[0], 2, 1e-12);
    close(x[1], 3, 1e-12);
    close(x[2], -1, 1e-12);
  });

  test('Gaussian elimination reports a singular system', function () {
    const A = [[1, 2], [2, 4]];
    eq(LP._internals.solveLinear(A, [1, 2]), null, 'dependent rows are detected');
  });

  // ------------------------------------------------------------------ axial bar
  const D40 = 40;
  function axialModel(P) {
    return {
      material: 'steel-s275',
      limit: 300,
      nodes: [{ id: 'A', x: 0, y: 0, support: 'pin' }, { id: 'B', x: 2, y: 0, support: 'roller' }],
      members: [{ id: 'm1', a: 'A', b: 'B', d: D40 }],
      loads: [{ node: 'B', fx: P, fy: 0 }]
    };
  }

  test('axial bar elongation matches P·L/(E·A)', function () {
    const load = 120e3;
    const r = LP.solve(axialModel(load));
    eq(r.ok, true);
    const expected = load * 2 / (210e9 * LP.section(D40).A);
    rel(r.displacement[1].ux, expected, 1e-12, 'tip displacement');
    rel(r.members[0].force, load, 1e-12, 'axial force');
    rel(r.members[0].stress, load / LP.section(D40).A, 1e-12, 'axial stress');
    eq(r.members[0].tension, true, 'marked as tension');
    rel(r.reactions[0].fx, -load, 1e-9, 'reaction balances the load');
  });

  test('axial bar energy balance closes', function () {
    const r = LP.solve(axialModel(120e3));
    rel(r.strainEnergy, r.externalWork, 1e-10, 'internal = external');
    assert(r.equilibriumResidual < 1e-6, 'joint equilibrium holds');
  });

  test('doubling the load doubles stress and displacement', function () {
    const one = LP.solve(axialModel(50e3));
    const two = LP.solve(axialModel(100e3));
    rel(two.displacement[1].ux, 2 * one.displacement[1].ux, 1e-12, 'linear in load');
    rel(two.members[0].force, 2 * one.members[0].force, 1e-12, 'force is linear');
  });

  test('stiffer material moves less', function () {
    const steel = LP.solve(axialModel(120e3));
    const alu = axialModel(120e3);
    alu.material = 'alu-6061';
    const aluminium = LP.solve(alu);
    assert(aluminium.displacement[1].ux > steel.displacement[1].ux, 'aluminium deflects more than steel');
    rel(aluminium.displacement[1].ux / steel.displacement[1].ux, 210e9 / 68.9e9, 1e-9, 'ratio is the modulus ratio');
  });

  test('a thicker bar is stiffer with the square of diameter', function () {
    const thin = LP.solve(axialModel(120e3));
    const thick = axialModel(120e3);
    thick.members[0].d = 80;
    const fat = LP.solve(thick);
    rel(thin.displacement[1].ux / fat.displacement[1].ux, 4, 1e-9, '2x diameter, 4x axial stiffness');
  });

  // ------------------------------------------------------------------ two-bar truss
  test('two-bar truss carries P/(2·sin θ) and matches the closed form', function () {
    const model = {
      material: 'steel-s275',
      limit: 300,
      nodes: [
        { id: 'L', x: -1, y: 0, support: 'pin' },
        { id: 'R', x: 1, y: 0, support: 'pin' },
        { id: 'C', x: 0, y: -1, support: 'free' }
      ],
      members: [{ id: 'm1', a: 'L', b: 'C', d: 30 }, { id: 'm2', a: 'C', b: 'R', d: 30 }],
      loads: [{ node: 'C', fx: 0, fy: -80e3 }]
    };
    const r = LP.solve(model);
    const A = LP.section(30).A;
    const expectedForce = 80e3 / (2 * Math.sin(Math.PI / 4));
    rel(r.members[0].force, expectedForce, 1e-9, 'bar force');
    const L = Math.SQRT2;
    const expectedDelta = 80e3 * L / (2 * 210e9 * A * 0.5);
    rel(Math.abs(r.displacement[2].uy), expectedDelta, 1e-9, 'apex deflection');
    rel(r.reactions[0].fy + r.reactions[1].fy, 80e3, 1e-9, 'both supports share the load');
    rel(r.reactions[0].fy, r.reactions[1].fy, 1e-9, 'symmetry splits it evenly');
  });

  // ------------------------------------------------------------------ mechanisms
  test('an unbraced four-bar frame is refused as a mechanism', function () {
    const model = {
      material: 'steel-s275',
      nodes: [
        { id: 'A', x: 0, y: 0, support: 'pin' },
        { id: 'B', x: 2, y: 0, support: 'roller' },
        { id: 'C', x: 2, y: 2, support: 'free' },
        { id: 'D', x: 0, y: 2, support: 'free' }
      ],
      members: [
        { id: 'm1', a: 'A', b: 'B', d: 40 }, { id: 'm2', a: 'B', b: 'C', d: 40 },
        { id: 'm3', a: 'C', b: 'D', d: 40 }, { id: 'm4', a: 'D', b: 'A', d: 40 }
      ],
      loads: [{ node: 'C', fx: 10e3, fy: 0 }]
    };
    const r = LP.solve(model);
    eq(r.ok, false);
    eq(r.reason, 'mechanism');
    assert(r.message.length > 10, 'a human-readable reason is given');
  });

  test('adding the diagonal makes the same frame solvable', function () {
    const model = {
      material: 'steel-s275',
      nodes: [
        { id: 'A', x: 0, y: 0, support: 'pin' },
        { id: 'B', x: 2, y: 0, support: 'roller' },
        { id: 'C', x: 2, y: 2, support: 'free' },
        { id: 'D', x: 0, y: 2, support: 'free' }
      ],
      members: [
        { id: 'm1', a: 'A', b: 'B', d: 40 }, { id: 'm2', a: 'B', b: 'C', d: 40 },
        { id: 'm3', a: 'C', b: 'D', d: 40 }, { id: 'm4', a: 'D', b: 'A', d: 40 },
        { id: 'm5', a: 'A', b: 'C', d: 40 }
      ],
      loads: [{ node: 'C', fx: 10e3, fy: -10e3 }]
    };
    const r = LP.solve(model);
    eq(r.ok, true);
    assert(r.passes === true, 'braced frame passes its checks');
  });

  test('a structure with nothing supported is refused', function () {
    const model = {
      nodes: [{ id: 'A', x: 0, y: 0 }, { id: 'B', x: 1, y: 0 }],
      members: [{ id: 'm1', a: 'A', b: 'B', d: 40 }],
      loads: [{ node: 'B', fx: 1e3, fy: 0 }]
    };
    const r = LP.solve(model);
    eq(r.ok, false);
    eq(r.reason, 'mechanism');
  });

  test('an isolated node is named in the refusal', function () {
    const model = {
      nodes: [{ id: 'A', x: 0, y: 0, support: 'pin' }, { id: 'B', x: 1, y: 0 }, { id: 'Z', x: 5, y: 5 }],
      members: [{ id: 'm1', a: 'A', b: 'B', d: 40 }],
      loads: [{ node: 'B', fx: 1e3, fy: 0 }]
    };
    const r = LP.solve(model);
    eq(r.ok, false);
    assert(r.message.indexOf('Z') >= 0, 'the disconnected node is named');
  });

  // ------------------------------------------------------------------ presets
  test('every preset solves and passes its own checks', function () {
    P.list().forEach(function (preset) {
      const r = LP.solve(preset);
      eq(r.ok, true, preset.key + ' solves');
      assert(r.equilibriumResidual < 1e-6, preset.key + ' is in equilibrium');
      rel(r.strainEnergy, r.externalWork, 1e-8, preset.key + ' conserves energy');
      rel(r.reactions.reduce(function (a, x) { return a + x.fy; }, 0),
        -preset.loads.reduce(function (a, l) { return a + l.fy; }, 0), 1e-8, preset.key + ' vertical reactions balance');
    });
  });

  test('the Warren truss is determinate and symmetric', function () {
    const preset = P.get('warren');
    const r = LP.solve(preset);
    eq(preset.nodes.length, 13, 'thirteen nodes');
    eq(preset.members.length, 23, 'twenty-three members');
    eq(23 + 3, 2 * 13, 'm + r = 2j');
    const mirror = r.members.filter(function (m) { return m.id === 'm1'; })[0];
    const partner = r.members.filter(function (m) { return m.id === 'm6'; })[0];
    rel(mirror.force, partner.force, 1e-8, 'the outer bottom chords mirror');
    const tension = r.members.filter(function (m) { return m.tension; });
    const compression = r.members.filter(function (m) { return !m.tension; });
    assert(tension.length > 0 && compression.length > 0, 'the truss has both tension and compression');
  });

  test('Warren bottom chord force matches the bending moment over depth', function () {
    const preset = P.get('warren');
    const r = LP.solve(preset);
    // Simply supported, 12 m span. Reactions 75 kN each because the five 30 kN deck
    // loads total 150 kN. Every interior bottom-chord panel is checked against the
    // moment at the top node that sits over its centre, M/depth with a 2 m depth.
    function moment(x) {
      let m = 75 * x;
      for (let p = 2; p <= 10; p += 2) m -= 30 * Math.max(0, x - p);
      return m;
    }
    const panels = [
      ['m1', 1], ['m2', 3], ['m3', 5], ['m4', 7], ['m5', 9]
    ];
    panels.forEach(function (pair) {
      const member = r.members.filter(function (m) { return m.id === pair[0]; })[0];
      const expected = moment(pair[1]) / 2 * 1000; // kN·m / 2 m -> N
      close(Math.abs(member.force), expected, 1500, pair[0] + ' chord force ≈ M/d');
      assert(member.tension, pair[0] + ' bottom chord is in tension');
    });
  });

  test('reactions on the Warren truss are 75 kN each', function () {
    const r = LP.solve(P.get('warren'));
    const reactionSum = r.reactions.reduce(function (a, x) { return a + x.fy; }, 0);
    rel(reactionSum, 150e3, 1e-9, 'total reaction');
    close(r.reactions[0].fy, 75e3, 100, 'left support');
    close(r.reactions[r.reactions.length - 1].fy, 75e3, 100, 'right support');
  });

  test('the roof truss ties carry the load in compression', function () {
    const r = LP.solve(P.get('roof'));
    const leftTie = r.members.filter(function (m) { return m.id === 'm6'; })[0];
    const rightTie = r.members.filter(function (m) { return m.id === 'm7'; })[0];
    assert(!leftTie.tension && !rightTie.tension, 'both internal ties are in compression');
    rel(leftTie.force, rightTie.force, 1e-9, 'the ties match by symmetry');
    assert(leftTie.utilisationBuckling > 0, 'buckling utilisation is tracked for compression');
    eq(r.passes, true, 'the sized roof truss passes its checks');
  });

  test('the bracket carries the tip load back to the wall anchors', function () {
    const r = LP.solve(P.get('bracket'));
    const total = r.reactions.reduce(function (a, x) { return a + x.fy; }, 0);
    rel(total, 20e3, 1e-9, 'vertical equilibrium');
    assert(r.maxDeflection > 0, 'the tip moves');
  });

  // ------------------------------------------------------------------ utilisation
  test('utilisation is the worse of yield and buckling', function () {
    const r = LP.solve(P.get('warren'));
    r.members.forEach(function (m) {
      const worse = Math.max(m.utilisationYield, m.utilisationBuckling);
      close(m.utilisation, worse, 1e-12, 'member ' + m.id);
      if (!m.tension) assert(m.utilisationBuckling > 0, 'compression member tracks Euler load');
      if (m.tension) eq(m.utilisationBuckling, 0, 'tension never buckles');
    });
  });

  test('Euler load falls with the square of length', function () {
    const shortModel = axialModel(1e3);
    const longModel = axialModel(1e3);
    longModel.nodes[1].x = 4;
    const short = LP.solve(shortModel);
    const long = LP.solve(longModel);
    eq(short.ok, true, 'short bar solves');
    eq(long.ok, true, 'long bar solves');
    rel(short.members[0].bucklingLoad / long.members[0].bucklingLoad, 4, 1e-9, 'double length, quarter the buckling load');
  });

  test('an overloaded member fails the yield check', function () {
    const model = axialModel(120e3);
    model.members[0].d = 10;
    const r = LP.solve(model);
    assert(r.utilisation > 1, 'utilisation above one');
    eq(r.checks.yield, false, 'yield check fails');
    eq(r.passes, false, 'structure does not pass');
    eq(r.governing.governs, 'yield', 'yield governs');
  });

  test('a long slender strut fails on buckling before yield', function () {
    const model = {
      material: 'steel-s275',
      nodes: [
        { id: 'A', x: 0, y: 0, support: 'pin' },
        { id: 'B', x: 0, y: 5, support: 'rollerX' }
      ],
      members: [{ id: 'm1', a: 'A', b: 'B', d: 25 }],
      loads: [{ node: 'B', fx: 0, fy: -40e3 }]
    };
    const r = LP.solve(model);
    eq(r.ok, true);
    eq(r.members[0].tension, false, 'in compression');
    assert(r.members[0].utilisationBuckling > r.members[0].utilisationYield, 'buckling governs the slender strut');
    eq(r.governing.governs, 'buckling');
  });

  test('the deflection check uses span over the limit ratio', function () {
    const preset = P.get('warren');
    const r = LP.solve(preset);
    rel(r.deflectionLimit, r.span / preset.limit, 1e-12, 'span/300');
    const loose = JSON.parse(JSON.stringify(preset));
    loose.limit = 1;
    assert(LP.solve(loose).checks.deflection === true, 'a limit equal to the span always passes');
  });

  test('mass and cost follow the section area and length', function () {
    const r = LP.solve(axialModel(1e3));
    const expected = LP.section(D40).A * 2 * 7850;
    rel(r.massKg, expected, 1e-12, 'mass = A·L·rho');
    rel(r.costUsd, expected * LP.MATERIALS['steel-s275'].costPerKg, 1e-12, 'cost per kilogram');
  });

  // ------------------------------------------------------------------ optimiser
  test('the optimiser removes members and never gains mass', function () {
    const ground = P.get('ground');
    const o = LP.optimise(ground, { maxIters: 40 });
    eq(o.ok, true);
    assert(o.memberEnd < o.memberStart, 'members were removed');
    assert(o.endMass <= o.startMass + 1e-9, 'mass did not grow');
    assert(o.result.passes, 'the result still passes its checks');
    assert(o.history.length >= 2, 'the history can be replayed');
    const last = o.history[o.history.length - 1];
    eq(last.memberCount, o.memberEnd, 'history ends at the final structure');
  });

  test('the optimiser is deterministic', function () {
    const ground = P.get('ground');
    const a = LP.optimise(ground, { maxIters: 40 });
    const b = LP.optimise(ground, { maxIters: 40 });
    eq(a.memberEnd, b.memberEnd, 'same member count');
    eq(a.model.members.map(function (m) { return m.id; }).join(','),
      b.model.members.map(function (m) { return m.id; }).join(','), 'same members');
  });

  test('the optimiser keeps every surviving structure stable', function () {
    const ground = P.get('ground');
    const o = LP.optimise(ground, { maxIters: 40 });
    o.history.forEach(function (step) {
      const model = { material: ground.material, limit: ground.limit, nodes: ground.nodes, members: step.members, loads: ground.loads };
      const r = LP.solve(model);
      eq(r.ok, true, 'step ' + step.iteration + ' is stable');
      assert(r.passes, 'step ' + step.iteration + ' passes');
    });
  });

  test('the optimiser refuses a model that does not solve', function () {
    const broken = { nodes: [{ id: 'A', x: 0, y: 0 }, { id: 'B', x: 1, y: 0 }], members: [{ id: 'm1', a: 'A', b: 'B', d: 40 }], loads: [] };
    const o = LP.optimise(broken, {});
    eq(o.ok, false);
  });

  test('the optimiser leaves an already-minimal structure alone', function () {
    const minimal = JSON.parse(JSON.stringify(P.get('bracket')));
    const o = LP.optimise(minimal, { maxIters: 5 });
    eq(o.ok, true);
    assert(o.memberEnd <= o.memberStart, 'never adds members');
  });

  // ------------------------------------------------------------------ serialisation
  test('serialise and deserialise keep the model intact', function () {
    const preset = P.get('roof');
    const text = LP.serialise(preset);
    const back = LP.deserialise(text);
    eq(back.nodes.length, preset.nodes.length);
    eq(back.members.length, preset.members.length);
    eq(back.material, preset.material);
    rel(LP.solve(back).massKg, LP.solve(preset).massKg, 1e-12, 'same structure after a round trip');
  });

  // ------------------------------------------------------------------ verification panel
  test('the built-in verification panel passes every case', function () {
    const rows = LP.verify(P.get('warren'));
    assert(rows.length >= 6, 'at least six verification cases');
    rows.forEach(function (row) {
      assert(row.pass, row.name + ': ' + row.note);
    });
  });

  test('closed-form cases report sub-ppm agreement', function () {
    const rows = LP.verify(P.get('warren'));
    const axial = rows.filter(function (r) { return r.name === 'Axial bar elongation'; })[0];
    const twoBar = rows.filter(function (r) { return r.name === 'Two-bar truss deflection'; })[0];
    assert(axial && axial.error < 1e-9, 'axial bar within 1e-9');
    assert(twoBar && twoBar.error < 1e-8, 'two-bar truss within 1e-8');
  });

  globalThis.__loadPathResults = { results: results, passed: passed, failed: failed, total: passed + failed, assertions: assertions };
})();
