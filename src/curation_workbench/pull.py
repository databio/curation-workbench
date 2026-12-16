"""`cwb pull`: bring approved decisions from the hosted site into this checkout.

Decisions are made on the hosted site (curate.databio.org). This command is
how they reach a project's repo, on a laptop or in the project's GitHub
Action (which runs exactly this, then opens a pull request):

1. Fetch the project's approved decisions
   (`GET <url>/api/v1/projects/<slug>/decisions/export`) with a read-only API
   key from `$CURATE_API_KEY`. The site leaves out decisions it is holding
   back (stale, or failing the project's checks) and lists them in `held`.
2. Skip any decision this checkout's decisions.yaml already holds
   (`origin.ref`), so running it twice is harmless.
3. Append the rest to decisions.yaml, renumbered to DEC- ids
   (`store.landing.append_hosted`).
4. Dry-run the apply engine on exactly those ids; leave out any decision it
   refuses (reported, so one bad decision does not block the others).
5. Apply for real: edit the files, regen, run the project's checks
   (workbench.yaml `apply:`). Non-terminal decisions (`defer`) are recorded but
   change no files.

Nothing is committed. On any failure every file, decisions.yaml included, is
put back as it was. Uses only the standard library, so a base install works.
"""
from __future__ import annotations

import json
import os
import re
import sys
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter
from dataclasses import dataclass, field

from . import apply
from .store import StoreError, Subjects, landing, load_verdicts

DEFAULT_URL = "https://curate.databio.org"
URL_ENV = "CWB_URL"
KEY_ENV = "CURATE_API_KEY"
TIMEOUT_S = 60

#: The title is also the commit subject, so it stays this short.
TITLE_MAX = 50
#: GitHub refuses a pull request body over 65536 characters.
BODY_MAX = 60_000
#: Longest text shown in one table cell.
CELL_MAX = 300


class PullError(Exception):
    pass


@dataclass
class Pulled:
    applied: list = field(default_factory=list)     # [(hosted record, DEC id)] terminal, applied
    recorded: list = field(default_factory=list)    # [(hosted record, DEC id)] non-terminal, recorded only
    refused: dict = field(default_factory=dict)     # {H id: [reason]} the apply engine said no
    held: list = field(default_factory=list)        # [{id, reason}] the site held back
    already: list = field(default_factory=list)     # [H id] already in decisions.yaml
    log: list = field(default_factory=list)
    names: dict = field(default_factory=dict)       # {sid: name} before applying (a rename changes them)
    labels: dict = field(default_factory=dict)      # {(kind, verdict): label} from verdicts.yaml

    @property
    def changed(self):
        return bool(self.applied or self.recorded)


def fetch(url, slug, key, *, timeout=TIMEOUT_S) -> dict:
    """The export body: {"decisions": [...], "held": [...], "commit": sha|None}."""
    target = f"{url.rstrip('/')}/api/v1/projects/{urllib.parse.quote(slug)}/decisions/export"
    req = urllib.request.Request(target, headers={"Authorization": f"Bearer {key}",
                                                  "Accept": "application/json",
                                                  "User-Agent": "cwb-pull"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            body = json.loads(resp.read())
    except urllib.error.HTTPError as e:
        try:
            detail = json.loads(e.read()).get("detail")
        except Exception:  # noqa: BLE001 - any unreadable body
            detail = None
        hint = {401: "the API key was not accepted (wrong, revoked or expired)",
                403: "the API key may not read this project",
                404: f"no project {slug!r} that this key's owner is on",
                503: "the site has not synced this project yet"}.get(e.code, "")
        raise PullError(f"{target}: HTTP {e.code}"
                        + (f": {hint}" if hint else "")
                        + (f" ({detail})" if isinstance(detail, str) else "")) from None
    except (urllib.error.URLError, OSError, ValueError) as e:
        raise PullError(f"{target}: {e}") from None
    if not isinstance(body, dict) or not isinstance(body.get("decisions"), list):
        raise PullError(f"{target}: unexpected response (no decisions list)")
    return body


def _drop_orphans(todo, landed, refused):
    """Leave out records that supersede an H- decision that is neither landed
    nor still in `todo` (it was refused or held back); repeat until stable."""
    while True:
        ids = {r["id"] for r in todo}
        bad = [r for r in todo if isinstance(r.get("supersedes"), str)
               and r["supersedes"].startswith("H-") and r["supersedes"] not in ids
               and r["supersedes"] not in landed]
        if not bad:
            return todo
        for r in bad:
            refused[r["id"]] = [f"supersedes {r['supersedes']}, which is not coming in this pull"]
        todo = [r for r in todo if r["id"] not in refused]


def run(wb, export) -> Pulled:
    """Append and apply the export's decisions in `wb`'s checkout (see the
    module docstring). Raises PullError (with every file restored) on failure."""
    out = Pulled(held=list(export.get("held") or []))
    path = wb.cfg.decisions
    original = path.read_text()
    landed = landing.landed_refs(wb.store.records())
    out.already = [d["id"] for d in export["decisions"] if d["id"] in landed]
    todo = _drop_orphans([d for d in export["decisions"] if d["id"] not in landed],
                         landed, out.refused)
    if not todo:
        return out
    out.names, out.labels = _names(wb), _labels(wb)
    try:
        while True:
            path.write_text(original)
            renumber = landing.append_hosted(path, path, todo)
            back = {dec: h for h, dec in renumber.items()}
            dry = apply.run(wb, want=list(back), dry_run=True)
            if dry.ok:
                break
            own = {back[k]: v for k, v in dry.errors.items() if k in back}
            if not own:
                raise PullError("the apply engine refused the whole run: " + "; ".join(
                    f"{k}: {e}" for k, errs in dry.errors.items() for e in errs))
            out.refused.update(own)
            todo = _drop_orphans([r for r in todo if r["id"] not in own], landed, out.refused)
            if not todo:
                path.write_text(original)
                return out
        applied_ids = {r["id"] for r in dry.records}
        real = apply.run(wb, want=list(back), regen_if_empty=True)
        out.log = real.log
        if not real.ok:
            raise PullError("applying failed; every file was put back:\n" + "\n".join(
                f"  {k}: {e}" for k, errs in real.errors.items() for e in errs))
    except BaseException:
        path.write_text(original)
        raise
    for r in todo:
        (out.applied if renumber[r["id"]] in applied_ids else out.recorded).append((r, renumber[r["id"]]))
    return out


# ---------------------------------------------------------------- words for the pull request

def _names(wb) -> dict:
    subjects = Subjects.load(wb.cfg.output("subjects.json")).by_sid
    return {sid: s.get("label") or s["name"] for sid, s in subjects.items()}


def _labels(wb) -> dict:
    return {(kind, verdict): entry["label"] for kind, entries in load_verdicts(wb.cfg.verdicts).items()
            for verdict, entry in entries.items() if entry.get("label")}


def _clean(text) -> str:
    """Typed text on one line, safe in a commit message and a pull request:
    no control or invisible characters, and nothing GitHub acts on ("@name"
    notifies a person, "fixes #3" closes an issue)."""
    text = "".join(" " if c.isspace() else c for c in str(text if text is not None else "")
                   if c.isspace() or unicodedata.category(c)[0] != "C")
    text = re.sub(r"@(?=\w)|#(?=\d)|\bGH-(?=\d)", lambda m: m[0] + "\u200b", text)
    return " ".join(text.split())


def _clip(text, size) -> str:
    """`text` in at most `size` characters, cut at a word where that loses little."""
    if len(text) <= size:
        return text
    head = text[:size - 1]
    word = head.rsplit(" ", 1)[0]
    return (word if len(word) >= size * 0.6 else head).rstrip() + "…"


def _md(text, size=CELL_MAX) -> str:
    """Typed text as plain words in a Markdown table cell."""
    text = re.sub(r"([\\`*\[\]|~$])", r"\\\1", _clip(_clean(text), size))
    text = re.sub(r"(?<!\w)_|_(?!\w)", r"\\_", text)
    return text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


#: One word per verdict for the title; `rename_slot` is found under `rename`.
#: Any other verdict (`set_cardinality`, a project's own) is a "change".
_WORDS = {"keep": "keep", "merge": "merge", "rename": "rename", "delete": "delete", "move": "move",
          "add": "add", "drop": "drop", "defer": "defer", "edit_description": "reword",
          "adopt_mapping": "link", "reject_mapping": "reject link"}


def _word(verdict) -> str:
    return _WORDS.get(verdict) or _WORDS.get(str(verdict).split("_", 1)[0], "change")


def title(pulled) -> str:
    """The pull request's title and commit subject: one line, at most TITLE_MAX
    characters, naming the one decision or counting the kinds."""
    recs = [r for r, _ in pulled.applied + pulled.recorded]
    if not recs:
        return "Curation: no new decisions"
    if len(recs) == 1:
        head = f"Curation: {_word(recs[0]['verdict'])} "
        name = _clean(pulled.names.get(recs[0]["subject"]) or recs[0]["subject"])
        return f'{head}"{_clip(name, TITLE_MAX - len(head) - 2)}"'
    kinds = Counter(_word(r["verdict"]) for r in recs).most_common()
    for shown in range(len(kinds), 0, -1):
        parts = [f"{n} {word}" for word, n in kinds[:shown]]
        rest = sum(n for _, n in kinds[shown:])
        text = f"Curation: {len(recs)} decisions ({', '.join(parts + ([f'{rest} other'] if rest else []))})"
        if len(text) <= TITLE_MAX:
            return text
    return f"Curation: {len(recs)} decisions"


_FIT = {"exact": "exact fit", "approximate": "close fit", "broad": "broader than ours"}


def _what(rec, pulled) -> str:
    """The decision in plain words, as Markdown."""
    verdict, op = rec["verdict"], rec.get("operation") or {}
    kind = rec["subject"].split(":", 1)[0]

    def name(v):
        return pulled.names.get(v, v) if isinstance(v, str) else v
    if verdict == "edit_description" and op.get("description"):
        return f'New {"definition" if kind == "term" else "description"}: "{_md(op["description"])}"'
    if verdict.split("_", 1)[0] == "rename" and (op.get("label") or op.get("name")):
        return f'Rename to "{_md(op.get("label") or op.get("name"))}"'
    if verdict == "merge" and op.get("into"):
        return f'Merge into "{_md(name(op["into"]))}"'
    if verdict in ("adopt_mapping", "reject_mapping") and op.get("object"):
        target = f"{op['object_label']} ({op['object']})" if op.get("object_label") else op["object"]
        if verdict == "reject_mapping":
            return f"Do not link to {_md(target)}"
        fit = _FIT.get(op.get("element_type_fit"))
        if not fit:                      # skos:broadMatch, broad_mappings -> "broad match"
            fit = re.sub(r"_mappings$|Match$", " match", str(op.get("predicate") or "").rsplit(":", 1)[-1])
        return f"Link to {_md(target)}" + (f", {_md(fit)}" if fit else "")
    if verdict == "set_cardinality" and op:
        words = []
        if "required" in op or "recommended" in op:
            words.append("required" if op.get("required") else "recommended" if op.get("recommended") else "optional")
        if "multivalued" in op:
            words.append("many values allowed" if op["multivalued"] else "one value only")
        return f"Make it {', '.join(words)}"
    text = _md(pulled.labels.get((kind, verdict)) or verdict.replace("_", " ").capitalize())
    detail = "; ".join(f"{k}: {name(v) if isinstance(v, str) else json.dumps(v, ensure_ascii=False, default=str)}"
                       for k, v in op.items() if k != "op")
    return f"{text} ({_md(detail)})" if detail else text


def _who(decided_by):
    return str(decided_by or "").split(" <", 1)[0]


def _fit(rows, room) -> list:
    """`rows`, or as many as fit in `room` characters and a line counting the rest."""
    used = 0
    for i, row in enumerate(rows):
        used += len(row) + 1
        if used > room:
            return [*rows[:i], "", f"…and {len(rows) - i} more."]
    return list(rows)


def summary(pulled, *, url, slug) -> str:
    """Markdown for people (the pull request body)."""
    host = url.rstrip("/").split("://")[-1]
    link = f"[{host}]({url.rstrip('/')}/p/{slug})"
    if not pulled.changed:
        lines = ["Nothing new to apply.", ""]
    else:
        n = len(pulled.applied) + len(pulled.recorded)
        many = n != 1
        lines = [f"Merging this adds {n} decision{'s' if many else ''} made on {link} to the decision log and makes "
                 f"any schema change {'they call' if many else 'it calls'} for. The project's checks passed.", ""]

    def table(rows, room):
        lines.extend(["| Item | Decision | Why | Decided by | Log |", "|---|---|---|---|---|"])
        lines.extend(_fit([
            f"| **{_md(pulled.names.get(r['subject'], r['subject']), 100)}**<br>`{r['subject']}` "
            f"| {_what(r, pulled)} | {_md(r.get('rationale'))} | {_md(_who(r.get('decided_by')), 60)} | {dec} |"
            for r, dec in rows], room))
        lines.append("")
    if pulled.applied:
        table(pulled.applied, BODY_MAX * 0.7)
    if pulled.recorded:
        lines.extend([f"**Put off ({len(pulled.recorded)}):** logged only; the schema does not change.", ""])
        table(pulled.recorded, BODY_MAX * 0.1)
    if pulled.refused:
        lines.extend([f"**Left out ({len(pulled.refused)}):** these could not be applied; a curator should look "
                      f"at them on {link}.", ""])
        lines.extend(_fit([f"- {h}: {_md('; '.join(map(str, errs)))}"
                           for h, errs in sorted(pulled.refused.items())], BODY_MAX * 0.08))
        lines.append("")
    if pulled.held:
        lines.extend([f"**Held back on the site ({len(pulled.held)}):** the item changed after the decision, or "
                      "the decision fails the project's checks.", ""])
        lines.extend(_fit([f"- {h.get('id')}: {_md(h.get('reason'))}" for h in pulled.held], BODY_MAX * 0.08))
        lines.append("")
    return "\n".join(lines).rstrip() + "\n"


def main(wb, *, project=None, url=None, summary_path=None, title_path=None) -> int:
    slug = project or wb.cfg.data.get("project")
    url = url or os.environ.get(URL_ENV) or DEFAULT_URL
    key = os.environ.get(KEY_ENV, "").strip()
    if not slug:
        sys.exit("cwb pull: no project given and workbench.yaml has no `project:`")
    if not key:
        sys.exit(f"cwb pull: set {KEY_ENV} to a read-only API key from {url} "
                 "(a curator makes one on the project's Decisions page)")
    try:
        export = fetch(url, slug, key)
        print(f"{url}: {len(export['decisions'])} approved decision(s) for {slug}"
              + (f", {len(export.get('held') or [])} held back" if export.get("held") else ""))
        pulled = run(wb, export)
    except (PullError, StoreError, apply.ApplyError) as e:
        print(f"cwb pull FAILED: {e}", file=sys.stderr)
        return 1
    for line in pulled.log:
        print(line)
    for h in pulled.already:
        print(f"  {h}: already in decisions.yaml; skipped")
    for r, dec in pulled.applied:
        print(f"  {r['id']} -> {dec} applied ({r['verdict']} {r['subject']})")
    for r, dec in pulled.recorded:
        print(f"  {r['id']} -> {dec} recorded ({r['verdict']} {r['subject']}; changes no files)")
    for h, errs in sorted(pulled.refused.items()):
        print(f"  {h}: left out: {'; '.join(map(str, errs))}")
    for h in pulled.held:
        print(f"  {h.get('id')}: held back on the site: {h.get('reason')}")
    if pulled.changed:
        print(f"pulled {len(pulled.applied) + len(pulled.recorded)} decision(s); nothing is committed: "
              "look over the changes (git diff) and commit them")
    else:
        print("nothing new to apply")
    if summary_path:
        with open(summary_path, "w", encoding="utf-8") as fh:
            fh.write(summary(pulled, url=url, slug=slug))
    if title_path:
        with open(title_path, "w", encoding="utf-8") as fh:
            fh.write(title(pulled) + "\n")
    return 0


__all__ = ["DEFAULT_URL", "KEY_ENV", "PullError", "Pulled", "URL_ENV", "fetch", "main", "run", "summary",
           "title"]
