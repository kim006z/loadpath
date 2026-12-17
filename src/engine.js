/*
 * LoadPath engine — 2D truss analysis, safety checks, member-growth optimisation
 * and built-in verification benchmarks.
 *
 * Everything here is a pure function: the browser UI, the test runner and the CI
 * job all execute this exact file. No DOM, no network, no storage.
 *
 * Units: metres, newtons, pascals, kilograms. Diameters are entered in millimetres
 * because that is how a section is ordered, and converted on the way in.
 */
(function (global) {
  'use strict';

  // ---------------------------------------------------------------- reference data

  // Indicative properties. E and fy are textbook values; cost is a rough delivered
  // price per kilogram and is labelled indicative everywhere it is shown.
  const MATERIALS = {
    'steel-s275': { key: 'steel-s275', name: 'Steel S275', E: 210e9, fy: 275e6, rho: 7850, costPerKg: 1.8 },
    'steel-s355': { key: 'steel-s355', name: 'Steel S355', E: 210e9, fy: 355e6, rho: 7850, costPerKg: 2.1 },
    'alu-6061': { key: 'alu-6061', name: 'Aluminium 6061-T6', E: 68.9e9, fy: 276e6, rho: 2700, costPerKg: 4.6 },
    'glulam': { key: 'glulam', name: 'Glulam timber GL24', E: 11e9, fy: 24e6, rho: 480, costPerKg: 1.3 },
    'cfrp': { key: 'cfrp', name: 'Carbon fibre tube', E: 150e9, fy: 800e6, rho: 1600, costPerKg: 75 }
  };

  const DEFAULT_MATERIAL = 'steel-s275';
  const DEFAULT_DIAMETER_MM = 60;
  const DEFAULT_LIMIT = 300; // span / deflection limit

  // ---------------------------------------------------------------- helpers

  function material(key) {
    return MATERIALS[key] || MATERIALS[DEFAULT_MATERIAL];
  }

  // Solid circular section: the only section family the tool designs with, so that
  // one number (diameter) sets both axial area and second moment of area.
  function section(diameterMm) {
    const d = Math.max(1e-4, Number(diameterMm) || DEFAULT_DIAMETER_MM) / 1000;
    const A = Math.PI * d * d / 4;
    const I = Math.PI * Math.pow(d, 4) / 64;
    return { d: d, A: A, I: I };
  }

  function length(ax, ay, bx, by) {
    return Math.hypot(bx - ax, by - ay);
  }

  function cloneModel(model) {
    return {
      material: model.material || DEFAULT_MATERIAL,
      limit: Number(model.limit) || DEFAULT_LIMIT,
      nodes: (model.nodes || []).map(function (n) {
        return { id: n.id, x: n.x, y: n.y, support: n.support || 'free' };
      }),
      members: (model.members || []).map(function (m) {
        return { id: m.id, a: m.a, b: m.b, d: Number(m.d) || DEFAULT_DIAMETER_MM };
      }),
      loads: (model.loads || []).map(function (l) {
        return { node: l.node, fx: l.fx || 0, fy: l.fy || 0 };
      })
    };
  }

  // ---------------------------------------------------------------- linear algebra

  // Dense Gaussian elimination with partial pivoting. Returns null when the matrix
  // is singular to working precision — for a stiffness matrix that means a mechanism.
  function solveLinear(A, b) {
    const n = b.length;
    if (n === 0) return [];
    const M = new Array(n);
    let scale = 0;
    for (let i = 0; i < n; i++) {
      M[i] = A[i].slice();
      M[i].push(b[i]);
      for (let j = 0; j < n; j++) scale = Math.max(scale, Math.abs(M[i][j]));
    }
    const tol = Math.max(1e-14, scale * 1e-13);
    for (let col = 0; col < n; col++) {
      let piv = col;
      for (let r = col + 1; r < n; r++) {
        if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
      }
      if (Math.abs(M[piv][col]) < tol) return null;
      if (piv !== col) { const t = M[piv]; M[piv] = M[col]; M[col] = t; }
      const p = M[col][col];
      for (let r = col + 1; r < n; r++) {
        const f = M[r][col] / p;
        if (f === 0) continue;
        for (let c = col; c <= n; c++) M[r][c] -= f * M[col][c];
      }
    }
    const x = new Array(n).fill(0);
    for (let i = n - 1; i >= 0; i--) {
      let s = M[i][n];
      for (let j = i + 1; j < n; j++) s -= M[i][j] * x[j];
      x[i] = s / M[i][i];
    }
    return x;
  }

  function zeros(n, m) {
    const out = new Array(n);
    for (let i = 0; i < n; i++) out[i] = new Array(m === undefined ? n : m).fill(0);
    return out;
  }

  // ---------------------------------------------------------------- model checks

  function validate(model) {
    const errors = [];
    if (!model || !model.nodes || model.nodes.length < 2) errors.push('A structure needs at least two nodes.');
    const ids = {};
    (model.nodes || []).forEach(function (n) {
      if (ids[n.id]) errors.push('Duplicate node id ' + n.id + '.');
      ids[n.id] = true;
      if (!isFinite(n.x) || !isFinite(n.y)) errors.push('Node ' + n.id + ' has no position.');
    });
    (model.members || []).forEach(function (m) {
      if (!ids[m.a] || !ids[m.b]) errors.push('Member ' + m.id + ' points at a missing node.');
      if (m.a === m.b) errors.push('Member ' + m.id + ' joins a node to itself.');
    });
    (model.loads || []).forEach(function (l) {
      if (!ids[l.node]) errors.push('A load points at a missing node.');
    });
    return errors;
  }

  function fixedDofs(model) {
    const fixed = [];
    (model.nodes || []).forEach(function (n, i) {
      if (n.support === 'pin') { fixed.push(2 * i, 2 * i + 1); }
      else if (n.support === 'roller') { fixed.push(2 * i + 1); }       // vertical support
      else if (n.support === 'rollerX') { fixed.push(2 * i); }          // horizontal support
    });
    return fixed;
  }

  // ---------------------------------------------------------------- the solve

  function solve(model) {
    const errors = validate(model);
    if (errors.length) {
      return { ok: false, reason: 'invalid', message: errors[0], errors: errors };
    }
    const mat = material(model.material);
    const limit = Number(model.limit) || DEFAULT_LIMIT;
    const nodes = model.nodes;
    const index = {};
    nodes.forEach(function (n, i) { index[n.id] = i; });
    const ndof = nodes.length * 2;

    const K = zeros(ndof);
    const lengths = [];
    const props = [];

    for (let e = 0; e < model.members.length; e++) {
      const m = model.members[e];
      const ia = index[m.a];
      const ib = index[m.b];
      const ax = nodes[ia].x, ay = nodes[ia].y;
      const bx = nodes[ib].x, by = nodes[ib].y;
      const L = length(ax, ay, bx, by);
      if (L < 1e-9) {
        return { ok: false, reason: 'invalid', message: 'Member ' + m.id + ' has zero length.' };
      }
      const sec = section(m.d);
      lengths[e] = L;
      props[e] = { A: sec.A, I: sec.I, d: sec.d, EA: mat.E * sec.A };
      const c = (bx - ax) / L;
      const s = (by - ay) / L;
      const k = props[e].EA / L;
      const dofs = [2 * ia, 2 * ia + 1, 2 * ib, 2 * ib + 1];
      const kk = [
        [c * c, c * s, -c * c, -c * s],
        [c * s, s * s, -c * s, -s * s],
        [-c * c, -c * s, c * c, c * s],
        [-c * s, -s * s, c * s, s * s]
      ];
      for (let i = 0; i < 4; i++) {
        for (let j = 0; j < 4; j++) {
          K[dofs[i]][dofs[j]] += k * kk[i][j];
        }
      }
    }

    const F = new Array(ndof).fill(0);
    (model.loads || []).forEach(function (l) {
      const i = index[l.node];
      F[2 * i] += l.fx || 0;
      F[2 * i + 1] += l.fy || 0;
    });

    const fixed = fixedDofs(model);
    const isFixed = new Array(ndof).fill(false);
    fixed.forEach(function (d) { isFixed[d] = true; });
    const free = [];
    for (let d = 0; d < ndof; d++) if (!isFixed[d]) free.push(d);

    if (fixed.length === 0) {
      return { ok: false, reason: 'mechanism', message: 'Nothing is supported: the structure can move freely.' };
    }
    // Any node carrying a load but with no member attached makes the system singular.
    const touched = new Array(nodes.length).fill(false);
    model.members.forEach(function (m) { touched[index[m.a]] = true; touched[index[m.b]] = true; });
    for (let i = 0; i < nodes.length; i++) {
      if (!touched[i] && !isFixed[2 * i]) {
        return { ok: false, reason: 'mechanism', message: 'Node ' + nodes[i].id + ' is not connected to anything.' };
      }
    }

    const nf = free.length;
    const Kff = zeros(nf);
    const bf = new Array(nf).fill(0);
    for (let i = 0; i < nf; i++) {
      bf[i] = F[free[i]];
      for (let j = 0; j < nf; j++) Kff[i][j] = K[free[i]][free[j]];
    }
    const uf = solveLinear(Kff, bf);
    if (uf === null) {
      return {
        ok: false,
        reason: 'mechanism',
        message: 'The structure is a mechanism: it has no stable load path. Add a member or a support.'
      };
    }

    const u = new Array(ndof).fill(0);
    for (let i = 0; i < nf; i++) u[free[i]] = uf[i];

    // Member forces from the displacement field.
    const memberResults = [];
    let mass = 0;
    for (let e = 0; e < model.members.length; e++) {
      const m = model.members[e];
      const ia = index[m.a];
      const ib = index[m.b];
      const ax = nodes[ia].x, ay = nodes[ia].y;
      const bx = nodes[ib].x, by = nodes[ib].y;
      const L = lengths[e];
      const c = (bx - ax) / L;
      const s = (by - ay) / L;
      const du = (u[2 * ib] - u[2 * ia]) * c + (u[2 * ib + 1] - u[2 * ia + 1]) * s;
      const N = props[e].EA / L * du; // tension positive
      const A = props[e].A;
      const I = props[e].I;
      const stress = N / A;
      const massKg = A * L * mat.rho;
      mass += massKg;
      const utilYield = Math.abs(stress) / mat.fy;
      const nCr = Math.PI * Math.PI * mat.E * I / (L * L); // Euler, pinned-pinned
      const utilBuck = N < 0 ? (-N) / nCr : 0;
      const util = Math.max(utilYield, utilBuck);
      memberResults.push({
        id: m.id,
        a: m.a,
        b: m.b,
        length: L,
        area: A,
        diameter: props[e].d,
        force: N,
        stress: stress,
        tension: N >= 0,
        capacity: mat.fy * A,
        bucklingLoad: nCr,
        utilisation: util,
        utilisationYield: utilYield,
        utilisationBuckling: utilBuck,
        governs: utilBuck > utilYield ? 'buckling' : 'yield',
        massKg: massKg
      });
    }

    // Reactions at restrained degrees of freedom.
    const reactions = [];
    for (let i = 0; i < nodes.length; i++) {
      const rx = isFixed[2 * i] ? (K[2 * i].reduce(function (acc, v, j) { return acc + v * u[j]; }, 0) - F[2 * i]) : 0;
      const ry = isFixed[2 * i + 1] ? (K[2 * i + 1].reduce(function (acc, v, j) { return acc + v * u[j]; }, 0) - F[2 * i + 1]) : 0;
      if (isFixed[2 * i] || isFixed[2 * i + 1]) {
        reactions.push({ node: nodes[i].id, fx: rx, fy: ry, fixedX: isFixed[2 * i], fixedY: isFixed[2 * i + 1] });
      }
    }

    // Nodal equilibrium residual, computed from member forces only — an independent
    // check that does not reuse the stiffness matrix.
    let equilibriumResidual = 0;
    const perNode = nodes.map(function () { return { fx: 0, fy: 0 }; });
    for (let e = 0; e < model.members.length; e++) {
      const m = model.members[e];
      const ia = index[m.a], ib = index[m.b];
      const L = lengths[e];
      const c = (nodes[ib].x - nodes[ia].x) / L;
      const s = (nodes[ib].y - nodes[ia].y) / L;
      const N = memberResults[e].force;
      perNode[ia].fx += N * c; perNode[ia].fy += N * s;
      perNode[ib].fx -= N * c; perNode[ib].fy -= N * s;
    }
    (model.loads || []).forEach(function (l) {
      const i = index[l.node];
      perNode[i].fx += l.fx || 0;
      perNode[i].fy += l.fy || 0;
    });
    reactions.forEach(function (r) {
      const i = index[r.node];
      perNode[i].fx += r.fx; perNode[i].fy += r.fy;
    });
    perNode.forEach(function (p) {
      equilibriumResidual = Math.max(equilibriumResidual, Math.abs(p.fx), Math.abs(p.fy));
    });

    // Energy balance: internal strain energy vs external work at the free dofs.
    let strainEnergy = 0;
    for (let e = 0; e < model.members.length; e++) {
      const N = memberResults[e].force;
      strainEnergy += N * N * lengths[e] / (2 * props[e].EA);
    }
    let externalWork = 0;
    for (let i = 0; i < nf; i++) externalWork += 0.5 * F[free[i]] * u[free[i]];

    let maxDeflection = 0;
    let maxDeflectionNode = null;
    let maxIndex = 0;
    for (let i = 0; i < nodes.length; i++) {
      const mag = Math.hypot(u[2 * i], u[2 * i + 1]);
      if (mag > maxDeflection) { maxDeflection = mag; maxIndex = i; maxDeflectionNode = nodes[i].id; }
    }
    const xs = nodes.map(function (n) { return n.x; });
    const span = Math.max.apply(null, xs) - Math.min.apply(null, xs);

    let maxUtil = 0;
    let governing = null;
    let worstBuckling = 0;
    memberResults.forEach(function (m) {
      if (m.utilisation > maxUtil) { maxUtil = m.utilisation; governing = m; }
      worstBuckling = Math.max(worstBuckling, m.utilisationBuckling);
    });

    const deflectionLimit = span > 0 ? span / limit : 0;
    const checks = {
      stable: true,
      yield: maxUtil <= 1 + 1e-9,
      deflection: span > 0 ? maxDeflection <= deflectionLimit + 1e-12 : true,
      equilibrium: equilibriumResidual < 1e-4
    };
    const passes = checks.stable && checks.yield && checks.deflection;

    return {
      ok: true,
      material: mat,
      limit: limit,
      span: span,
      displacement: nodes.map(function (n, i) { return { id: n.id, ux: u[2 * i], uy: u[2 * i + 1] }; }),
      members: memberResults,
      reactions: reactions,
      massKg: mass,
      costUsd: mass * mat.costPerKg,
      maxDeflection: maxDeflection,
      maxDeflectionNode: maxDeflectionNode,
      deflectionLimit: deflectionLimit,
      utilisation: maxUtil,
      bucklingUtilisation: worstBuckling,
      governing: governing ? { id: governing.id, governs: governing.governs, utilisation: governing.utilisation } : null,
      checks: checks,
      passes: passes,
      equilibriumResidual: equilibriumResidual,
      strainEnergy: strainEnergy,
      externalWork: externalWork,
      dofs: ndof
    };
  }

  // ---------------------------------------------------------------- optimisation

  function withoutMember(model, memberId) {
    const copy = cloneModel(model);
    copy.members = copy.members.filter(function (m) { return m.id !== memberId; });
    return copy;
  }

  function summary(model, result, iteration) {
    const m = result.members || [];
    return {
      iteration: iteration,
      memberCount: model.members.length,
      massKg: result.massKg || 0,
      utilisation: result.utilisation || 0,
      maxDeflection: result.maxDeflection || 0,
      passes: !!result.passes,
      members: model.members.map(function (mm) { return { id: mm.id, a: mm.a, b: mm.b, d: mm.d }; })
    };
  }

  /**
   * Member-growth optimisation on a ground structure.
   *
   * The ground structure is the model as given: every member in it is a candidate.
   * Each pass solves the frame, finds the least-utilised member, and removes it if the
   * remaining structure still stands, still carries the load within the same limits,
   * and loses less than `maxLoss` of stiffness (measured by peak deflection). Repeats
   * until nothing safe is left to remove. Deterministic: ties break on member id.
   */
  function optimise(model, options) {
    const opts = options || {};
    const maxIters = opts.maxIters || 40;
    const removeBelow = opts.removeBelow === undefined ? 0.12 : opts.removeBelow;
    const maxDeflectionGrowth = opts.maxDeflectionGrowth === undefined ? 1.15 : opts.maxDeflectionGrowth;

    const base = cloneModel(model);
    const baseResult = solve(base);
    if (!baseResult.ok) {
      return { ok: false, reason: baseResult.reason, message: baseResult.message, history: [] };
    }
    let current = base;
    let currentResult = baseResult;
    const history = [summary(current, currentResult, 0)];

    for (let it = 0; it < maxIters; it++) {
      const ordered = currentResult.members
        .map(function (m) { return m; })
        .sort(function (p, q) {
          if (p.utilisation !== q.utilisation) return p.utilisation - q.utilisation;
          return String(p.id) < String(q.id) ? -1 : 1;
        });
      let removed = false;
      for (let i = 0; i < ordered.length; i++) {
        const cand = ordered[i];
        if (cand.utilisation > removeBelow) break;
        if (current.members.length <= 2) break;
        const trial = withoutMember(current, cand.id);
        const trialResult = solve(trial);
        if (!trialResult.ok) continue;
        if (!trialResult.passes) continue;
        if (trialResult.maxDeflection > baseResult.maxDeflection * maxDeflectionGrowth + 1e-12) continue;
        current = trial;
        currentResult = trialResult;
        removed = true;
        break;
      }
      if (!removed) break;
      history.push(summary(current, currentResult, history.length));
    }

    const startMass = baseResult.massKg;
    const endMass = currentResult.massKg;
    return {
      ok: true,
      model: current,
      result: currentResult,
      history: history,
      startMass: startMass,
      endMass: endMass,
      memberStart: base.members.length,
      memberEnd: current.members.length,
      massSaving: startMass > 0 ? (startMass - endMass) / startMass : 0
    };
  }

  // ---------------------------------------------------------------- verification

  // Closed-form cases the solver is measured against. Each returns a relative error
  // so the UI can show the number rather than a green tick with nothing behind it.
  function relError(actual, expected) {
    if (expected === 0) return Math.abs(actual);
    return Math.abs(actual - expected) / Math.abs(expected);
  }

  function benchAxialBar() {
    const mat = material('steel-s275');
    const d = 40;
    const sec = section(d);
    const L = 2.0;
    const P = 120e3;
    const model = {
      material: 'steel-s275',
      limit: 300,
      nodes: [{ id: 'A', x: 0, y: 0, support: 'pin' }, { id: 'B', x: L, y: 0, support: 'roller' }],
      members: [{ id: 'm1', a: 'A', b: 'B', d: d }],
      loads: [{ node: 'B', fx: P, fy: 0 }]
    };
    const r = solve(model);
    if (!r.ok) return { name: 'Axial bar elongation', expected: 'P·L/(E·A)', error: null, pass: false, note: r.message };
    const expected = P * L / (mat.E * sec.A);
    const got = r.displacement[1].ux;
    const err = relError(got, expected);
    return {
      name: 'Axial bar elongation',
      expected: 'δ = P·L / (E·A)',
      expectedValue: expected,
      got: got,
      error: err,
      pass: err < 1e-9,
      note: 'δ ' + (got * 1000).toFixed(4) + ' mm against ' + (expected * 1000).toFixed(4) + ' mm'
    };
  }

  function benchTwoBarTruss() {
    const mat = material('steel-s275');
    const d = 30;
    const sec = section(d);
    const a = 1.0;
    const P = 80e3;
    const model = {
      material: 'steel-s275',
      limit: 300,
      nodes: [
        { id: 'L', x: -a, y: 0, support: 'pin' },
        { id: 'R', x: a, y: 0, support: 'pin' },
        { id: 'C', x: 0, y: -a, support: 'free' }
      ],
      members: [{ id: 'm1', a: 'L', b: 'C', d: d }, { id: 'm2', a: 'C', b: 'R', d: d }],
      loads: [{ node: 'C', fx: 0, fy: -P }]
    };
    const r = solve(model);
    if (!r.ok) return { name: 'Two-bar truss deflection', expected: 'δ = P·L / (2·E·A·sin²θ)', error: null, pass: false, note: r.message };
    const L = length(-a, 0, 0, -a);
    const theta = Math.PI / 4;
    const expected = P * L / (2 * mat.E * sec.A * Math.sin(theta) * Math.sin(theta));
    const got = Math.abs(r.displacement[2].uy);
    const err = relError(got, expected);
    return {
      name: 'Two-bar truss deflection',
      expected: 'δ = P·L / (2·E·A·sin²θ)',
      expectedValue: expected,
      got: got,
      error: err,
      pass: err < 1e-8,
      note: 'δ ' + (got * 1000).toFixed(4) + ' mm against ' + (expected * 1000).toFixed(4) + ' mm'
    };
  }

  function benchEquilibrium(preset) {
    const r = solve(preset);
    if (!r.ok) return { name: 'Nodal equilibrium', expected: 'ΣF = 0 at every node', error: null, pass: false, note: r.message };
    return {
      name: 'Nodal equilibrium',
      expected: 'ΣF = 0 at every node',
      expectedValue: 0,
      got: r.equilibriumResidual,
      error: r.equilibriumResidual,
      pass: r.equilibriumResidual < 1e-6,
      note: 'worst joint residual ' + r.equilibriumResidual.toExponential(2) + ' N'
    };
  }

  function benchEnergy(preset) {
    const r = solve(preset);
    if (!r.ok) return { name: 'Energy balance', expected: '½·N²L/EA = ½·f·u', error: null, pass: false, note: r.message };
    const err = relError(r.strainEnergy, r.externalWork);
    return {
      name: 'Energy balance',
      expected: 'strain energy = external work',
      expectedValue: r.externalWork,
      got: r.strainEnergy,
      error: err,
      pass: err < 1e-8,
      note: (r.strainEnergy / 1000).toFixed(3) + ' kJ internal vs ' + (r.externalWork / 1000).toFixed(3) + ' kJ external'
    };
  }

  function benchMechanism() {
    const model = {
      material: 'steel-s275',
      limit: 300,
      nodes: [
        { id: 'A', x: 0, y: 0, support: 'pin' },
        { id: 'B', x: 2, y: 0, support: 'roller' },
        { id: 'C', x: 2, y: 2, support: 'free' },
        { id: 'D', x: 0, y: 2, support: 'free' }
      ],
      members: [
        { id: 'm1', a: 'A', b: 'B', d: 40 },
        { id: 'm2', a: 'B', b: 'C', d: 40 },
        { id: 'm3', a: 'C', b: 'D', d: 40 },
        { id: 'm4', a: 'D', b: 'A', d: 40 }
      ],
      loads: [{ node: 'C', fx: 10e3, fy: 0 }]
    };
    const r = solve(model);
    return {
      name: 'Mechanism detection',
      expected: 'unbraced four-bar frame is refused',
      expectedValue: 'mechanism',
      got: r.ok ? 'solved' : r.reason,
      error: r.ok ? 1 : 0,
      pass: !r.ok && r.reason === 'mechanism',
      note: r.ok ? 'returned a solution, which would be wrong' : 'refused with "mechanism"'
    };
  }

  function benchSymmetry(preset) {
    const r = solve(preset);
    if (!r.ok) return { name: 'Symmetry', expected: 'mirrored members carry mirrored force', error: null, pass: false, note: r.message };
    const mirror = findMirrorPair(preset, r);
    if (!mirror) return { name: 'Symmetry', expected: 'mirrored members carry mirrored force', error: null, pass: false, note: 'no mirrored member pair found' };
    const err = relError(mirror.left.force, mirror.right.force);
    return {
      name: 'Symmetry',
      expected: 'mirrored members carry mirrored force',
      expectedValue: mirror.left.force,
      got: mirror.right.force,
      error: err,
      pass: err < 1e-8,
      note: mirror.left.id + ' and ' + mirror.right.id + ' carry ' + (mirror.left.force / 1000).toFixed(2) + ' kN and ' + (mirror.right.force / 1000).toFixed(2) + ' kN'
    };
  }

  // Finds a member and the member that would be its mirror image about the vertical
  // centreline, then compares their axial forces. Independent of member ordering.
  function findMirrorPair(model, result) {
    const xs = model.nodes.map(function (n) { return n.x; });
    const midX = (Math.max.apply(null, xs) + Math.min.apply(null, xs)) / 2;
    const tol = 1e-9;
    function byId(id) { return model.nodes.filter(function (n) { return n.id === id; })[0]; }
    function nodeAt(x, y) {
      return model.nodes.filter(function (n) { return Math.abs(n.x - x) < tol && Math.abs(n.y - y) < tol; })[0] || null;
    }
    for (let i = 0; i < model.members.length; i++) {
      const m = model.members[i];
      const a = byId(m.a);
      const b = byId(m.b);
      if (!a || !b) continue;
      const ma = nodeAt(2 * midX - a.x, a.y);
      const mb = nodeAt(2 * midX - b.x, b.y);
      if (!ma || !mb) continue;
      for (let j = 0; j < model.members.length; j++) {
        const other = model.members[j];
        const same = (other.a === ma.id && other.b === mb.id) || (other.a === mb.id && other.b === ma.id);
        if (same && other.id !== m.id) {
          const left = result.members.filter(function (x) { return x.id === m.id; })[0];
          const right = result.members.filter(function (x) { return x.id === other.id; })[0];
          if (left && right) return { left: left, right: right };
        }
      }
    }
    return null;
  }

  function benchOptimiser(preset) {
    const o = optimise(preset, { maxIters: 40 });
    if (!o.ok) return { name: 'Optimiser keeps the structure safe', expected: 'lighter and still passing', error: null, pass: false, note: o.message };
    const second = optimise(preset, { maxIters: 40 });
    const deterministic = o.memberEnd === second.memberEnd && Math.abs(o.endMass - second.endMass) < 1e-9;
    const pass = o.endMass <= o.startMass + 1e-9 && o.result.passes && deterministic;
    return {
      name: 'Optimiser keeps the structure safe',
      expected: 'lighter and still passing',
      expectedValue: '≤ ' + (o.startMass).toFixed(1) + ' kg',
      got: o.endMass.toFixed(1) + ' kg',
      error: o.massSaving,
      pass: pass,
      note: o.memberStart + ' → ' + o.memberEnd + ' members, ' + (o.massSaving * 100).toFixed(1) + '% mass, ' +
        (o.result.passes ? 'checks pass' : 'checks FAIL') + (deterministic ? ', repeatable' : ', NOT repeatable')
    };
  }

  function verify(preset) {
    const sample = preset || (global.LoadPathPresets && global.LoadPathPresets.get('warren')) || null;
    if (!sample) return [];
    const ground = (global.LoadPathPresets && global.LoadPathPresets.get('ground')) || sample;
    const rows = [
      benchAxialBar(),
      benchTwoBarTruss(),
      benchEquilibrium(sample),
      benchEnergy(sample),
      benchSymmetry(sample),
      benchMechanism(),
      benchOptimiser(ground)
    ];
    return rows;
  }

  // ---------------------------------------------------------------- serialisation

  function serialise(model) {
    return JSON.stringify({
      v: 1,
      material: model.material,
      limit: model.limit,
      nodes: model.nodes,
      members: model.members,
      loads: model.loads
    });
  }

  function deserialise(text) {
    const raw = JSON.parse(text);
    return cloneModel(raw);
  }

  const api = {
    MATERIALS: MATERIALS,
    DEFAULT_MATERIAL: DEFAULT_MATERIAL,
    DEFAULT_DIAMETER_MM: DEFAULT_DIAMETER_MM,
    DEFAULT_LIMIT: DEFAULT_LIMIT,
    material: material,
    section: section,
    solve: solve,
    optimise: optimise,
    verify: verify,
    serialise: serialise,
    deserialise: deserialise,
    validate: validate,
    _internals: { solveLinear: solveLinear, cloneModel: cloneModel, zeros: zeros, length: length, relError: relError }
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.LoadPath = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
