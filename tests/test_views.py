"""The review UI's read bodies (`views`) on the toy project, called directly
(the hosted API returns exactly these). Runs on a temp copy of the toy."""
import json
import shutil
from pathlib import Path

import pytest

from curation_workbench import derive, review, snapshot, store, views
from curation_workbench.store import landing
from curation_workbench.workbench import Workbench

TOY = Path(__file__).parent / "fixtures" / "toy"


@pytest.fixture
def wb(tmp_path):
    root = tmp_path / "toy"
    shutil.copytree(TOY, root)
    return Workbench.open(root / "workbench.yaml")


def roundtrip(x):
    return json.loads(json.dumps(x))


def test_views(wb):
    bundle = snapshot.build(wb)
    h = bundle["subjects"]["subjects"]["term:TOY_0001"]["hash"]
    landing.append_hosted(wb.cfg.decisions, wb.cfg.decisions, [store.normalize(
        {"id": "H-0001", "subject": "term:TOY_0001", "verdict": "keep", "rationale": "fine",
         "decided_by": "tester", "decided_on": "2026-10-21", "subject_hashes": {"term:TOY_0001": h},
         "schema_fingerprint": bundle["schema_fingerprint"], "status": "pending",
         "origin": {"kind": "hosted", "ref": "H-0001"}})])
    records = wb.store.records()
    st = derive.status(bundle, records)
    rv = derive.review(bundle, st, review.next_id(wb.store))
    idx = views.review_index(rv)
    assert all("items" not in ty and "sids" in ty for t in idx["tracks"] for ty in t["types"])
    # Each type says who suggested each of its rows, from the rows' findings.
    for t in idx["tracks"]:
        for ty in t["types"]:
            items = next(y for x in rv["tracks"] for y in x["types"] if x["id"] == t["id"] and y["id"] == ty["id"])["items"]
            assert ty["sources"] == {i["sid"]: views.suggested_by(i["findings"]) for i in items}
            assert list(ty["sources"]) == ty["sids"]
    page = views.review_type_page(rv, "schema", "fields")
    assert set(page) == {"track", "type", "title", "decisions_next_id", "items"}
    assert page["decisions_next_id"] == "DEC-0002"
    assert views.review_type_page(rv, "schema", "nope") is None
    sub = roundtrip(views.subject_view(bundle, st, records, "term:TOY_0001"))
    assert set(sub) == {"subject", "status", "findings", "decisions", "aliases", "prompts", "panels", "browse",
                        "linked"}
    assert [d["id"] for d in sub["decisions"]] == ["DEC-0001"]
    assert views.subject_view(bundle, st, records, "term:NOPE") is None
    assert set(views.verdicts_view(bundle["verdicts"])) >= {"term"}
    found = roundtrip(views.findings_view(bundle, st))
    # Every finding carries `text`: the plain words of the project's `reasons`,
    # or the raw message when (as in the toy) it has none.
    assert found["findings"] and all(f["text"] == f["message"] for f in found["findings"])
    assert all(f["text"] == f["message"] for f in sub["findings"])
    assert views.history(records, bundle)["history"][0]["id"] == "DEC-0001"
    pend = views.pending_view(records)
    assert [d["id"] for d in pend["decisions"]] == ["DEC-0001"] and pend["ok"] and pend["errors"] == {}


def test_linked(wb):
    """The subject page gets the records it lists in its tables in one body:
    a module's members, a class's fields, a field's range, a value list's
    values and the fields that use it."""
    subjects = snapshot.build(wb)["subjects"]["subjects"]
    linked = lambda sid: sorted(views.linked(subjects, sid))  # noqa: E731
    assert linked("module:things") == ["class:Sample", "enum:Color", "slot:color", "slot:sample_id"]
    assert linked("class:Sample") == ["slot:color", "slot:sample_id"]
    assert linked("slot:color") == ["enum:Color"]
    assert linked("enum:Color") == ["slot:color", "term:TOY_0001", "term:TOY_0002"]
    assert linked("term:TOY_0001") == []
    assert views.linked(subjects, "class:NOPE") == {}
    rec = views.linked(subjects, "class:Sample")["slot:color"]
    assert rec == subjects["slot:color"] and rec["payload"]["range"] == "Color"


def test_linked_ancestors():
    """A class lists its ancestors' fields too (is_a, then mixins, all the way
    up, nearest first); a field setting lists its field."""
    def cls(name, **body):
        return {"sid": f"class:{name}", "kind": "class", "name": name, "payload": body}
    subjects = {r["sid"]: r for r in [
        cls("A", slots=["a"]), cls("B", is_a="A", slots=["b"]), cls("M", slots=["m"]),
        cls("C", is_a="B", mixins=["M"], slots=["c"]),
        *({"sid": f"slot:{s}", "kind": "slot", "name": s, "payload": {}} for s in "abcm"),
        {"sid": "usage:C/a", "kind": "usage", "name": "a", "payload": {"required": True}},
    ]}
    assert views.ancestors(subjects, "C") == ["B", "M", "A"]
    assert views.ancestors(subjects, "A") == []
    assert list(views.linked(subjects, "class:C")) == [
        "slot:c", "class:B", "slot:b", "class:M", "slot:m", "class:A", "slot:a"]
    assert list(views.linked(subjects, "usage:C/a")) == ["slot:a"]


def test_suggested_by():
    """Embedding-similarity findings (map:, sim:, gap:) are AI and win over a
    lint rule; lint alone is a check; no findings asks for a sign-off."""
    assert views.suggested_by(["lint:a:1", "map:2"]) == "ai"
    assert views.suggested_by(["sim:1"]) == views.suggested_by(["gap:1"]) == "ai"
    assert views.suggested_by(["lint:class-no-alignment:09"]) == "check"
    assert views.suggested_by([]) == "none"
    assert views.suggested_by(["mapping:1", "other:2"]) == "none"
