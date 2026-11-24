"""Read-route bodies for the review UI, built from plain data.

Every function takes plain data (a snapshot bundle, status.json and review.json
data, decision records) and never a Workbench or a file path, so the hosted
API (hosted/service/data.py) runs no plugin code and the tests can call them
directly. `records` is the decision list: `derive.merge_decisions(repo, hosted)`.

  review_index(review)                         GET /api/review
  review_type_page(review, track, type)        GET /api/review/<track>/<type>  (None: 404)
  subject_index(bundle, status)                GET /api/subject_index
  subject_view(bundle, status, records, sid)   GET /api/subject?sid=           (None: 404)
  linked(subjects, sid)                        (the subject view's `linked`)
  verdicts_view(verdicts)                      GET /api/verdicts
  findings_view(bundle, status)                GET /api/findings
  history(records, bundle)                     GET /api/history
  pending_view(records, effects=, errors=, files=)  GET /api/pending
"""
from . import answers
from . import findings as findings_mod
from .schema import slot_ranges
from .status import resolve


def _with_text(found, bundle, sid=None):
    """Each finding plus `text`, the plain words the review rows show for it
    (review_types.yaml `reasons`), or its raw message when the rule has none
    or hides it."""
    ctx = answers.Ctx(bundle)
    out = []
    for f in found:
        who = sid or next(iter(f.get("subjects") or []), None)
        out.append({**f, "text": answers.reason(f, who, ctx) or f["message"]})
    return out


def _aliases(bundle):
    return {k: v for k, v in (bundle.get("aliases") or {}).items() if not k.startswith("_")}


def _name(s):
    return (s.get("label") or s["name"]) if s["kind"] == "term" else s["name"]


def _id_key(rec_id):
    """Sort key for decision ids: by prefix, then number."""
    prefix, _, num = str(rec_id).rpartition("-")
    return (prefix, int(num) if num.isdigit() else -1)


AI_FINDINGS = ("map:", "sim:", "gap:")


def suggested_by(finding_ids):
    """Who suggested a review row, from its findings' ids: "ai" when any came
    from embedding-similarity matching (`map:`, `sim:`, `gap:`), else "check"
    when any came from a fixed lint rule (`lint:`), else "none" (nothing was
    flagged; the row asks for a sign-off)."""
    if any(f.startswith(AI_FINDINGS) for f in finding_ids):
        return "ai"
    if any(f.startswith("lint:") for f in finding_ids):
        return "check"
    return "none"


def review_index(review):
    """review.json without any items (the review queue page); each type keeps
    only `sids`, its items' SIDs in queue order, and `sources`, {sid:
    suggested_by(its findings)}."""
    if review is None:
        return None
    return {**review, "tracks": [
        {**t, "types": [{**{k: v for k, v in ty.items() if k != "items"},
                         "sids": [i["sid"] for i in ty["items"]],
                         "sources": {i["sid"]: suggested_by(i.get("findings") or [])
                                     for i in ty["items"]}}
                        for ty in t["types"]]}
        for t in review["tracks"]]}


def review_type_page(review, track_id, type_id):
    if review is None:
        return None
    track = next((t for t in review["tracks"] if t["id"] == track_id), None)
    ty = next((y for y in (track or {}).get("types") or [] if y["id"] == type_id), None)
    if ty is None:
        return None
    return {"track": {k: v for k, v in track.items() if k != "types"},
            "type": {k: v for k, v in ty.items() if k != "items"},
            "title": review.get("title"),
            "decisions_next_id": review.get("decisions_next_id"),
            "items": ty["items"]}


def subject_index(bundle, status):
    """{sid: compact row} for names, links, state chips and SID pickers."""
    st = status["subjects"]
    out = {}
    for sid, s in bundle["subjects"]["subjects"].items():
        row = st.get(sid) or {}
        out[sid] = {"kind": s["kind"], "name": s["name"], "label": s.get("label") or s["name"],
                    "slug": s.get("slug"), "hash": s["hash"], "container": s.get("container"),
                    "layer": s.get("layer"), "retired": bool(s.get("retired")),
                    "state": row.get("state", "unreviewed"), "score": row.get("score", 0)}
    return out


def _touches(rec, sids):
    return rec["subject"] in sids or any(s in sids for s in rec.get("also_affects") or []) \
        or any(s in sids for s in (rec.get("applied") or {}).get("created") or [])


def ancestors(subjects, name):
    """A class's ancestors by name (is_a, then mixins, all the way up), nearest first."""
    out, todo = [], [name]
    while todo:
        body = (subjects.get(f"class:{todo.pop(0)}") or {}).get("payload") or {}
        for p in ([body["is_a"]] if body.get("is_a") else []) + list(body.get("mixins") or []):
            if p != name and p not in out:
                out.append(p)
                todo.append(p)
    return out


def linked(subjects, sid):
    """{sid: registry record} of the items the subject page lists in its
    tables, so it needs no request per row: a module's, enum's or subset's
    members; a class's ancestors and every field (slot) the class or an
    ancestor lists; a field's ranges (classes or enums); a field setting's
    field; and, for every kind, the fields that point at it (`referenced_by`).
    Unknown SIDs and the subject itself are left out."""
    rec = subjects.get(sid)
    if rec is None:
        return {}
    kind, payload = rec["kind"], rec.get("payload") or {}
    want = list(rec.get("referenced_by") or [])
    if kind in ("module", "enum", "subset"):
        want += rec.get("members") or []
    elif kind == "class":
        for c in [rec["name"], *ancestors(subjects, rec["name"])]:
            want.append(f"class:{c}")
            body = (subjects.get(f"class:{c}") or {}).get("payload") or {}
            want += [f"slot:{s}" for s in body.get("slots") or []]
    elif kind == "slot":
        for r in slot_ranges(payload):
            want += [f"class:{r}", f"enum:{r}"]
    elif kind == "usage":
        want.append(f"slot:{rec['name']}")
    return {s: subjects[s] for s in dict.fromkeys(want) if s in subjects and s != sid}


def subject_view(bundle, status, records, sid):
    """Everything the subject page shows, or None for an unknown SID."""
    subjects = bundle["subjects"]["subjects"]
    rec = subjects.get(sid)
    if rec is None:
        return None
    aliases = _aliases(bundle)
    forward = resolve(sid, aliases) if sid in aliases else None
    former = sorted(k for k in aliases if k != sid and resolve(k, aliases) == sid)
    found = findings_mod.collect(bundle, status)
    mine = [f for f in found.values()
            if sid in {resolve(s, aliases) for s in f.get("subjects") or []}]
    history = sorted((d for d in records if _touches(d, {sid, *former})),
                     key=lambda d: _id_key(d["id"]), reverse=True)
    row = status["subjects"].get(sid) or {}
    return {
        "subject": rec,
        "status": {"state": row.get("state", "unreviewed"), "score": row.get("score", 0),
                   "open_findings": row.get("open_findings") or [],
                   "latest": row.get("latest")},
        "findings": _with_text(mine, bundle, sid),
        "decisions": history,
        "aliases": {"forward": forward, "former": former},
        "prompts": (bundle.get("prompts") or {}).get(sid) or [],
        "panels": (bundle.get("panels") or {}).get(sid) or [],
        "browse": (bundle.get("browse") or {}).get(sid),
        "linked": linked(subjects, sid),
    }


def verdicts_view(verdicts):
    """{kind: {verdict: entry}} without seed-only verdicts."""
    return {k: {v: e for v, e in vs.items() if not (e or {}).get("seed_only")}
            for k, vs in (verdicts or {}).items()}


def findings_view(bundle, status):
    return {"findings": _with_text(findings_mod.collect(bundle, status).values(), bundle)}


def history(records, bundle):
    """Every decision, newest first, each with where its subject lives now."""
    subjects = bundle["subjects"]["subjects"]
    aliases = _aliases(bundle)
    rows = []
    for d in sorted(records, key=lambda d: _id_key(d["id"]), reverse=True):
        now = resolve(d["subject"], aliases)
        s = subjects.get(now)
        rows.append({**d, "now": now if now != d["subject"] else None,
                     "name": _name(s) if s else d["subject"],
                     "kind": s["kind"] if s else d["subject"].split(":", 1)[0],
                     "layer": s.get("layer") if s else None,
                     "slug": s.get("slug") if s else None})
    return {"history": rows}


def pending_view(records, *, effects=None, errors=None, files=None):
    """Pending decisions with what applying them would do. `effects`
    {id: {created, retired, renamed}}, `errors` {id: [str]} and `files`
    [{path, diff}] come from an apply dry run (the hosted API passes none:
    it never runs the apply engine)."""
    effects = effects or {}
    rows = [{**d, "effects": effects.get(d["id"])} for d in records if d.get("status") == "pending"]
    return {"decisions": rows, "errors": errors or {}, "files": files,
            "ok": not errors}
