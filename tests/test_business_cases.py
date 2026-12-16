from collections import Counter
from pathlib import Path

import pytest

with pytest.MonkeyPatch.context() as patch:
    patch.syspath_prepend(str(Path(__file__).resolve().parents[1]))
    from scripts.business_cases import cases

CASES = cases()


def test_business_coverage():
    assert len({case.id for case in CASES}) == len(CASES) == 70
    assert CASES == cases()
    counts = Counter()
    for case in CASES:
        split, domain, objective = case.id.split("-", 2)
        assert objective and case.expected
        assert all(len(row) == len(case.columns) for row in case.expected)
        assert (len(case.sources) > 1) == (domain == "multi")
        counts[split, domain] += 1
    assert counts == {
        (split, domain): count
        for domain in ("sales", "inventory", "finance", "dirty", "multi")
        for split, count in zip(
            ("dev", "holdout"), (7, 3) if domain == "multi" else (11, 4), strict=True
        )
    }


@pytest.mark.parametrize("case", CASES, ids=lambda case: case.id)
def test_business_golden(case):
    case.validate()
