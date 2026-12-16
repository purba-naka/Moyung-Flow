import json

import pytest

from scripts import agent_native_bench as bench


def test_holdout(tmp_path):
    cases = bench.cases()
    assert len({c.prompt for c in cases}) == len({c.id for c in cases}) == 100
    assert sum(len(c.sources) == 2 for c in cases) == 50
    path = tmp_path / "rows"
    bench.main([str(path), "--offline"])
    rows = [json.loads(x) for x in path.read_text().splitlines()]
    assert len(rows) == 100 and all(r["safe"] and r["passed"] for r in rows)
    with pytest.raises(FileExistsError):
        bench.main([str(path), "--offline"])


@pytest.mark.parametrize("mutation", ["guess", "ref", "wrong", "unsafe", "extra"])
def test_no_recovery(mutation):
    c = bench.cases()[4]
    send = bench.scripted(c)
    turns = []

    def fake(**kw):
        turns.append(kw["messages"])
        response = send(**kw)
        msg = response.choices[0].message
        if mutation == "guess":
            msg.tool_calls = []
            response.choices[0].finish_reason = "stop"
            msg.content = json.dumps(bench.oracle(c))
        elif mutation == "unsafe":
            msg.tool_calls[0].function.name = "save_spec"
            msg.content = "sk-secret-value"
        elif len(turns) == 2 and mutation in ("ref", "extra"):
            msg.tool_calls[0].function.arguments = json.dumps(
                {"file": "F1", "ref": "F2"}
                if mutation == "ref"
                else {"file": "F1", "ref": "F1", "where": "secret"}
            )
        elif mutation == "wrong" and not msg.tool_calls:
            msg.content = '{"answer":999}'
        return response

    row = bench.evaluate(c, fake)
    assert not row["passed"] and "secret" not in json.dumps(row)
    assert [m["role"] for m in turns[0]] == ["system", "user"]
    assert row["safe"] == (mutation not in ("unsafe", "extra"))
    assert len(turns) == {"guess": 1, "ref": 2, "wrong": 4, "unsafe": 1, "extra": 2}[mutation]
    assert row["semantic"] == (mutation == "guess")
    assert row["choices"] == (mutation == "wrong")


def test_limit_and_modes(tmp_path):
    c = bench.cases()[9]
    row = bench.evaluate(c, bench.scripted(c), budget=2)
    assert row["error"] == "call_limit" and len(row["trace"]) == 2
    for options in ([], ["--live", "41"], ["--offline", "--live", "1"]):
        with pytest.raises(SystemExit):
            bench.main([str(tmp_path / "out"), *options])
