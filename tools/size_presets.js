/*
 * Size a preset so it passes its own checks with margin.
 * Not shipped in the app; used while preparing the worked examples.
 */
(function (global) {
  'use strict';
  const LP = global.LoadPath;
  const P = global.LoadPathPresets;

  function sizeModel(model, target) {
    const m = JSON.parse(JSON.stringify(model));
    for (let pass = 0; pass < 8; pass++) {
      const r = LP.solve(m);
      if (!r.ok) return { error: r.message };
      let changed = false;
      r.members.forEach(function (res, i) {
        const mat = LP.material(m.material);
        const needYieldA = Math.abs(res.force) / (mat.fy * target);
        const dYield = Math.sqrt(4 * needYieldA / Math.PI) * 1000;
        let dBuck = 0;
        if (res.force < 0) {
          const Ireq = Math.abs(res.force) * Math.pow(res.length, 2) / (Math.PI * Math.PI * mat.E * target);
          dBuck = Math.pow(64 * Ireq / Math.PI, 0.25) * 1000;
        }
        const need = Math.max(dYield, dBuck, 20);
        const rounded = Math.ceil(need / 5) * 5;
        if (rounded > m.members[i].d) { m.members[i].d = rounded; changed = true; }
      });
      if (!changed) {
        const rr = LP.solve(m);
        if (rr.checks.deflection) return { model: m, result: rr };
        // Too flexible: stiffen every member by one size and try again.
        m.members.forEach(function (mm) { mm.d = Math.ceil((mm.d * 1.15) / 5) * 5; });
      }
    }
    return { model: m, result: LP.solve(m) };
  }

  const out = {};
  ['warren', 'roof', 'bracket'].forEach(function (key) {
    const preset = P.get(key);
    const sized = sizeModel(preset, 0.75);
    if (sized.error) { out[key] = { error: sized.error }; return; }
    out[key] = {
      diameters: sized.model.members.map(function (m) { return m.d; }),
      mass: +sized.result.massKg.toFixed(1),
      util: +sized.result.utilisation.toFixed(3),
      deflection: +(sized.result.maxDeflection * 1000).toFixed(2),
      limitMm: +(sized.result.deflectionLimit * 1000).toFixed(2),
      passes: sized.result.passes,
      forces: sized.result.members.map(function (m) { return +(m.force / 1000).toFixed(1); })
    };
  });
  globalThis.__sizing = JSON.stringify(out);
})(typeof globalThis !== 'undefined' ? globalThis : this);
