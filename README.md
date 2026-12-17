# LoadPath

**See where the load goes — and what you can take out without losing safety.**

LoadPath is a browser truss studio. You draw a structure, apply loads, and it solves the
structure by the direct stiffness method, tells you whether it stands, which member is
carrying the most, and how much material the structure would still be safe without.

Everything runs in the page. There is no server, no account, no build step: open
`index.html` and the solver, the UI and the tests are the same files.

- Live: https://kim006z.github.io/loadpath/
- Demo (2:14): https://youtu.be/CxYuPeQMxAk
- Tests: `python3 tests/run_tests.py` — 37 tests, 197 assertions, 0 failures

## Why

A truss is the cheapest way to span something, and the easiest way to build something that
looks fine and fails. The two things a student or a junior engineer actually needs to see are:

1. **Where the load goes.** Which members pull, which push, and by how much.
2. **What is doing nothing.** In an over-braced structure, most members carry almost no force,
   and removing them is where the money is.

Most free tools give you the first as a textbook diagram you cannot edit, and the second not
at all. LoadPath gives you both on the same drawing, with the checks that decide whether the
answer is allowed to exist.

## What it does

**Draw** — move nodes, add members, apply loads, cycle supports. Four worked examples ship
with it: a 12 m Warren bridge, a pitched roof, a wall bracket and an over-braced portal that
the optimiser is allowed to strip.

**Solve** — 2D bar elements, `K·u = f` by Gaussian elimination with partial pivoting.
A structure that is a mechanism is refused by name rather than given a number:
*"The structure is a mechanism: it has no stable load path."*

**Check** — every member against yield (`σ ≤ fy`) and, in compression, against the Euler load
(`π²EI/L²`). The structure against a deflection limit you choose (span/200 to span/400).
Colour shows utilisation, so the busiest member is visible before you read a number.

**Optimise** — growth from an over-braced ground structure. Each pass removes the
least-utilised member that the structure can lose without becoming a mechanism, failing a
check, or deflecting more than 15% beyond where it started. Deterministic: the same input
gives the same design. On the built-in portal it removes 11 of 38 members — 31% less steel —
and the result still passes.

**Verify** — the solver is measured against results known independently of it, and the
numbers are on screen:

| Case | Reference | Agreement |
| --- | --- | --- |
| Axial bar | `δ = PL/EA` | < 1e-9 relative |
| Two-bar truss | `δ = PL/(2EA sin²θ)` | < 1e-8 relative |
| Truss joint equilibrium | `ΣF = 0` from member forces alone | < 1e-6 N |
| Strain energy | equals external work `½f·u` | < 1e-8 relative |
| Mechanism detection | unbraced four-bar frame | refused, as it must be |
| Optimiser | mass never grows, checks never break, repeatable | pass |

The verification screen is part of the product, not a document: press **Verify** and the
same cases are recomputed for the model in front of you.

## Layout

```
index.html              the page
src/engine.js           solver, checks, optimiser, benchmarks — pure functions
src/app.js              canvas UI; draws what the engine returns, computes nothing
src/style.css           drafting-board styling
data/presets.js         the four worked examples
tests/run_tests.py      runs the tests in QuickJS, no Node needed
tests/test_engine.js    37 tests / 197 assertions
tools/make_demo.py      builds the demo video from real screenshots
```

`src/engine.js` is a single IIFE that exposes `window.LoadPath`. The test runner evaluates
that exact file in QuickJS, so what CI tests is what the browser runs — not a Python
re-implementation of it.

## Run it

```
git clone https://github.com/kim006z/loadpath
cd loadpath
open index.html            # macOS; or drag it into a browser
python3 tests/run_tests.py # 37 tests, 197 assertions
```

Any static file server works; there is no bundler and no dependency.

## What it is not

A concept tool. It models axial force only: no member bending, no joint slip or connection
design, no second-order effects, no wind, no fatigue, and sections are solid circles rather
than rolled profiles. A real structure needs a qualified engineer and the governing code.
LoadPath shows where the load goes and what is carrying it — that is the whole claim.

## Licence

MIT.
