#!/usr/bin/env python3
"""Run the LoadPath suite without Node.

QuickJS evaluates the exact `src/engine.js` and `data/presets.js` the browser loads,
so the tests cover the shipping code rather than a Python re-implementation of it.
Two wiring checks then confirm the page actually loads those files and that every
element the UI reaches for exists in the markup.

    python3 tests/run_tests.py            # summary
    python3 tests/run_tests.py --json     # machine-readable report
"""
from __future__ import annotations

import json
import pathlib
import re
import sys

try:
    import quickjs
except ImportError:  # pragma: no cover
    sys.exit("quickjs is not installed: pip install quickjs")

ROOT = pathlib.Path(__file__).resolve().parent.parent
SOURCES = [ROOT / "src" / "engine.js", ROOT / "data" / "presets.js"]
TESTS = ROOT / "tests" / "test_engine.js"

ASSETS = ["src/engine.js", "data/presets.js", "src/app.js", "src/style.css"]


def wiring_checks() -> list[dict]:
    """The failures a unit test cannot see: a file the page never loads, or a button
    the UI looks for by an id that is not in the markup."""
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    app = (ROOT / "src" / "app.js").read_text(encoding="utf-8")

    missing_assets = [a for a in ASSETS if a not in html]
    ids = sorted(set(re.findall(r"getElementById\('([^']+)'\)", app)))
    # Ids the app creates itself inside dialogs, so they exist once that markup is injected.
    runtime_ids = set(re.findall(r'id="([^"]+)"', app))
    missing_ids = [i for i in ids if i not in runtime_ids and f'id="{i}"' not in html]

    return [
        {
            "name": "index.html loads every asset",
            "ok": not missing_assets,
            "error": f"not referenced: {missing_assets}" if missing_assets else "",
        },
        {
            "name": "every element the UI looks for exists",
            "ok": not missing_ids,
            "error": f"missing ids: {missing_ids}" if missing_ids else "",
        },
    ]


def main(argv: list[str]) -> int:
    ctx = quickjs.Context()
    ctx.eval("var console = { log: function () {}, error: function () {}, warn: function () {} };")
    for path in SOURCES:
        ctx.eval(path.read_text(encoding="utf-8"))
    ctx.eval(TESTS.read_text(encoding="utf-8"))
    report = json.loads(ctx.eval("JSON.stringify(globalThis.__loadPathResults)"))

    wiring = wiring_checks()
    report["results"].extend(wiring)
    report["total"] = len(report["results"])
    report["passed"] = sum(1 for r in report["results"] if r["ok"])
    report["failed"] = report["total"] - report["passed"]

    if "--json" in argv:
        print(json.dumps(report, indent=2, ensure_ascii=False))
    else:
        for row in report["results"]:
            if not row["ok"]:
                print(f"FAIL {row['name']}\n     {row.get('error', '')}")
        print(
            f"{report['passed']}/{report['total']} tests passed, "
            f"{report['failed']} failed, {report['assertions']} assertions"
        )
    return 0 if report["failed"] == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
