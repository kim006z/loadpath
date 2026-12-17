# LoadPath — Devpost submission copy

Live app: https://kim006z.github.io/loadpath/ · Source: https://github.com/kim006z/loadpath
Video (2:14): https://youtu.be/CxYuPeQMxAk

## Title

LoadPath — see where the load goes

## Elevator line

A browser truss studio: draw a structure, find out whether it stands, and strip out every
member it does not need.

## Inspiration

The direct stiffness method is taught with a diagram that never changes. You get a truss on a
page, a worked solution, and no way to ask the question that actually matters: *what if I moved
that joint?* The tools that do let you edit a structure either live inside a CAD licence, or they
hide the checks, so the colour is pretty and you still do not know whether the thing is allowed
to exist.

The second half of the idea came from looking at real trusses. Most of them are over-braced —
that is how they get built — and in an over-braced structure a good number of members carry
almost nothing. Removing them is where the material is. So LoadPath does both jobs on one
drawing: tell you where the load goes, and tell you what you can take out and still be safe.

## What it does

**Draw.** Move joints, add members, drop loads, cycle supports. Four worked examples ship with
it: a 12 m Warren bridge, a pitched roof, a wall bracket, and an over-braced portal.

**Solve.** Two-dimensional bar elements, assembled into a global stiffness matrix and solved as
`K·u = f` by Gaussian elimination with partial pivoting. A structure that is a mechanism is
refused by name — *"The structure is a mechanism: it has no stable load path"* — instead of being
handed a meaningless number.

**Check.** Every member is checked against yield, and, when it is in compression, against the
Euler load `π²EI/L²`. The structure is checked against a deflection limit you choose, span/200 to
span/400. Members are coloured by utilisation, so the busiest one is visible before you read a
table. A toggle switches the colouring to tension and compression, and the deflected shape can be
overlaid with an exaggeration slider.

**Optimise.** The growth optimiser starts from an over-braced ground structure and removes the
least-utilised member each pass, keeping the removal only if the structure still solves, still
passes yield, buckling and deflection, and does not deflect more than 15% beyond where it started.
On the built-in portal it takes 38 members down to 27 — 31% less steel — and the result still
passes. It is deterministic: the same ground structure gives the same design, every time.

**Verify.** A panel measures the solver against results that are known independently of it, and
shows the actual numbers: axial bar against `PL/EA` (agreement better than 1e-9 relative), a
two-bar truss against `PL/(2EA sin²θ)` (better than 1e-8), joint equilibrium computed from member
forces alone (residual under 1e-6 N), and strain energy against the work done by the loads
(better than 1e-10). A deliberately unbraced four-bar frame has to be refused, and it is.

## How we built it

`src/engine.js` is pure functions — no DOM, no network, no storage. It holds the material
catalogue, section properties, assembly, the linear solver, force recovery, the safety checks,
the optimiser and the benchmarks. `src/app.js` is the canvas interface; it computes nothing
engineering-related, it draws what the engine returns.

Sections are solid circles, so a single diameter sets both the axial area and the second moment
of area. That keeps one number per member and makes the optimiser's job honest: a member that gets
thinner also gets easier to buckle, which is exactly the trade-off you want it to feel.

The optimiser is deliberately conservative. It never adds material, never moves a joint, never
changes a load, and re-solves every candidate removal before accepting it. Ties break on member
id, which is what makes it repeatable rather than "usually similar".

The tests run the shipping engine file in QuickJS through a small Python harness, so CI tests the
same bytes the browser loads — not a Python re-implementation. 37 tests, 197 assertions, run on
every push by GitHub Actions.

## Challenges

**Telling "flexible" apart from "unstable".** The first singularity test used a fixed pivot
threshold, and it rejected stiff-but-fine structures while accepting a genuine mechanism. The fix
was to make the threshold relative to the largest entry in the stiffness matrix (1e-13 × max|K|),
so what counts as zero scales with the problem.

**A sign error that equilibrium caught.** Member forces are recovered from the displacement field,
and the stiffness matrix is assembled separately. When those two disagreed, the symptom was a
joint residual of a few newtons that should have been zero. Computing joint equilibrium from the
member forces alone — independently of the matrix — turned a vague "numbers look odd" into a
one-line bug.

**Examples that failed their own checks.** The first draft of the presets was drawn with plausible
sizes that buckled under their own loads. Rather than fudge the checks, we sized the examples with
a small loop: required area from yield, required second moment from Euler, round up to the next
5 mm, then re-solve until the deflection limit is met too. Now every preset is green, which is what
a worked example should be.

**Optimising without breaking anything.** Removing the least-loaded member sounds trivial until
the structure turns into a mechanism three passes later. Every removal is re-solved and re-checked,
and a removal that fails is skipped rather than accepted with a warning.

## What we learned

Making the verification visible changed how the work went. With the closed-form cases on screen,
an assembly error shows up as a number that is 3% off instead of an intuition that something feels
wrong. Verification is not paperwork you add at the end; it is the fastest debugger in the project.

Buckling governs far more often than stress does. A member that is fine in tension can be hopeless
in compression at the same force, and any optimiser that only looks at stress will happily design a
structure that fails.

## What's next

Bending elements so it can handle frames, not just trusses. A library of rolled sections instead of
solid circles. Load combinations and partial factors. Touch editing, because a phone is where a
student will actually open this.

## Built with

JavaScript (no framework), Canvas 2D, Python + QuickJS for the test harness, GitHub Actions,
GitHub Pages.

## Acknowledgments

Built with AI pair-programming assistance (Claude). All of the code is in the public repository,
and the engineering claims are the ones the test suite and the in-app verification panel actually
check — nothing in this description is asserted without a number behind it in the app.
