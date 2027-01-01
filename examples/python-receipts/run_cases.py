"""Run the published test cases against receipts.py: python3 run_cases.py [cases.json]"""

import json
import sys
from pathlib import Path

import receipts

DEFAULT = Path(__file__).resolve().parents[2] / "apps/website/public/conformance/0.3/cases.json"
cases = json.loads(Path(sys.argv[1] if len(sys.argv) > 1 else DEFAULT).read_text(encoding="utf-8"))

checks = [
    ("hash", lambda c: receipts.content_hash(c["text"]), "content_hash"),
    ("verify_receipt", lambda c: receipts.verify(c["receipt"], c["text"]), "expected"),
    ("recheck", lambda c: receipts.recheck(c["receipt"], c["page"]), "expected"),
    ("stated", lambda c: receipts.is_stated_in(c["value"], c["quote"]), "expected"),
]
total = failed = 0
for group, run, answer in checks:
    for case in cases[group]:
        total += 1
        got = run(case)
        if got != case[answer]:
            failed += 1
            print(f"FAIL {group}: {case['name']}: expected {case[answer]}, got {got}")
print(f"{total - failed} of {total} cases pass")
sys.exit(1 if failed or not total else 0)
