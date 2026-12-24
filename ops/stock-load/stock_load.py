"""Opening stock from the Stock Excel: preview, then check after the load file has run. See README.md.

preview writes report.md, details.csv and, when nothing blocks it, load.sql. It never touches a database.
"""
import argparse
import csv
import hashlib
import json
import sys
from collections import Counter, defaultdict
from decimal import Decimal
from pathlib import Path

from excel_reader import read_workbook, text
from planner import ZERO, build, identity

HERE = Path(__file__).resolve().parent
FIRST = 15  # lines of a long list in the report; details.csv has them all


def sha256(*paths):
    """One hash over the content of the files, each hashed first so that no two sets of files collide."""
    return hashlib.sha256("".join(hashlib.sha256(p.read_bytes()).hexdigest() for p in paths).encode()).hexdigest()


def outside_repository(folder):
    folder = folder.resolve()
    if any((p / ".git").exists() for p in (folder, *folder.parents)):
        sys.exit(f"{folder} is inside a git repository. The report holds real data, choose a folder outside it.")
    return folder


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8-sig"), parse_float=Decimal)


def plain(value):
    return float(value) if isinstance(value, Decimal) else str(value)


def number(value):
    value = Decimal(value)
    return f"{value:,.0f}" if value == value.to_integral_value() else f"{value:,.2f}"


def prepare(args):
    mapping, export = read_json(args.mapping), read_json(args.export)
    decisions = read_json(args.decisions)
    excel_hash = sha256_of(args.excel)
    # Rows are named by number, so the answers are only good for the workbook they were given for.
    if any(decisions.get(k) for k in ("skip", "apart")) and decisions.get("excel_sha256") != excel_hash:
        sys.exit(f"The decisions file was written for another workbook. This one is excel_sha256 {excel_hash}")
    plan = build(read_workbook(args.excel, mapping), mapping, decisions, export)
    return plan, export, "opening:" + sha256(args.excel, args.mapping, args.decisions)


def load_file(plan, request_key, file_name):
    lines = []

    def add(kind, /, **doc):
        body = json.dumps(doc, ensure_ascii=False, default=plain)
        lines.append(f"{kind}\t" + body.replace("\\", "\\\\"))

    deltas = [q for m in plan.models for q in m.delta.values()]
    add("head", request_key=request_key, file=file_name, active_versions=plan.active_versions,
        lines=len(deltas), sum=str(sum(deltas, ZERO)))
    for p in plan.places:
        add("place", kind=p["kind"], name=p["name"], sort_order=p["sort_order"])
    for ref, m in enumerate(plan.models):
        add("model", ref=ref, id=m.id, moved=m.moved, was=m.was, new=m.attributes)
        for place, qty in m.target.items():
            add("target", ref=ref, place=place, qty=str(qty))
        for place, qty in m.delta.items():
            add("delta", ref=ref, place=place, qty=str(qty))
    return (HERE / "load_template.sql").read_text(encoding="utf-8").replace("@@ROWS@@", "\n".join(lines))


def cell(value):
    return text(value).replace("|", "\\|")


def table(headings, rows):
    out = ["| " + " | ".join(headings) + " |", "|" + "---|" * len(headings)]
    return out + ["| " + " | ".join(cell(v) for v in row) + " |" for row in rows] + [""]


def report(plan, request_key, file_name, load_hash):
    kinds, by_sheet = Counter(f[0] for f in plan.findings), defaultdict(Counter)
    models_on = defaultdict(set)
    for i, m in enumerate(plan.models):
        for r in m.rows:
            models_on[r.sheet].add(i)
            by_sheet[r.sheet]["added"] += len(m.rows) > 1
    now, change = Counter(), Counter()
    for m in plan.models:
        now.update(m.target)
        change.update(m.delta)
    new = sum(m.id is None for m in plan.models)
    details = sum(m.id is not None and not m.moved and m.was != m.attributes for m in plan.models)
    out = [f"# Opening stock preview: {file_name}", "",
           "Nothing has been written. Quantities are แผ่น at the places, before reservations.", "",
           f"**{'BLOCKED: ' + str(len(plan.blocks)) + ' points to answer first, no load file was made' if plan.blocks else 'Ready to confirm'}**",
           "", *table(["", ""], [
               ["Models in the file", number(len(plan.models))], ["New models", number(new)],
               ["Models with stock", number(sum(bool(m.target) for m in plan.models))],
               ["Known models whose name, rate or tie changes", number(details)],
               ["Tied to the catalogue", number(sum(m.attributes["catalog_code"] is not None for m in plan.models))],
               ["Ledger lines to write", number(sum(len(m.delta) for m in plan.models))],
               ["แผ่น to write", number(sum(change.values(), ZERO))],
               ["Models skipped, they have moved already", number(sum(m.moved for m in plan.models))],
               ["Loaded before, not in this file, left alone", number(len(plan.missing))]]),
           f"`{request_key}`", "", f"load.sql sha256: `{load_hash}`" if load_hash else "", ""]
    if plan.blocks:
        out += ["## To answer before confirm", ""] + table(["Sheet", "Row", "What"], plan.blocks)
    out += ["## Per place", ""] + table(["Place", "In the Excel (แผ่น)", "Change to write"],
                                         [[p, number(now[p]), number(change[p])] for p in sorted(now.keys() | change.keys())])
    out += ["## Per sheet", ""] + table(
        ["Sheet", "Rows", "Models", "Tied", "No tie", "Rows added together", "Cannot be read", "แผ่น", "Reserved",
         "Reservations", "Rows where places minus reserved is not the Excel's Stock ปัจจุบัน"],
        [[s.name, len(s.rows), len(models_on[s.name]),
          sum(plan.models[i].attributes["catalog_code"] is not None for i in models_on[s.name]),
          sum(plan.models[i].attributes["catalog_code"] is None for i in models_on[s.name]),
          by_sheet[s.name]["added"], len(s.problems), number(sum((q for r in s.rows for q in r.places.values()), ZERO)),
          number(sum((r.reserved or ZERO for r in s.rows), ZERO)), sum(len(r.reservations) for r in s.rows),
          sum(not r.agrees for r in s.rows)] for s in plan.sheets])
    totals = []
    for s in plan.sheets:
        added = Counter()
        for r in s.rows:
            added.update(r.places)
        for p in sorted(added.keys() | (s.total.places.keys() if s.total else set())):
            theirs = s.total.places.get(p, ZERO) if s.total else None
            totals.append([s.name, p, number(added[p]), "no total row" if theirs is None else number(theirs),
                           "" if theirs in (None, added[p]) else number(added[p] - theirs)])
    out += ["## Total per place against the Excel's own total row", "", "The load uses the sum of the rows.", ""]
    out += table(["Sheet", "Place", "Sum of the rows", "Excel's total row", "Difference"], totals)
    wrong = [[s.name, r.number, r.code, r.name, number(sum(r.places.values(), ZERO)),
              *("not a number" if v is None else number(v) for v in (r.reserved, r.on_hand))]
             for s in plan.sheets for r in s.rows if not r.agrees]
    out += ["## Rows where places minus reserved is not the Excel's own Stock ปัจจุบัน", ""]
    out += table(["Sheet", "Row", "Code", "Name", "Places", "Reserved", "Excel says"], wrong) if wrong else ["None.", ""]
    for kind in kinds:
        found = [f[1:] for f in plan.findings if f[0] == kind]
        found.sort(key=lambda f: "= 0" in f[6].split(";")[0])  # rows added together: those with stock first
        out += [f"## {kind[0].upper() + kind[1:]}: {len(found):,}", ""]
        out += table(["Sheet", "Row", "Brand", "Code", "Name", "Size", "Note"], found[:FIRST])
        if len(found) > FIRST:
            out += [f"The other {len(found) - FIRST:,} are in details.csv.", ""]
    if plan.missing:
        out += ["## Loaded before, not in this file", ""] + [f"- {m}" for m in plan.missing] + [""]
    notes = [[s.name, n, what] for s in plan.sheets for n, what in s.notes]
    if notes:
        out += ["## Notes", ""] + table(["Sheet", "Row", "What"], notes)
    return "\n".join(out)


def preview(args):
    out = outside_repository(args.out)
    plan, _, request_key = prepare(args)
    out.mkdir(parents=True, exist_ok=True)
    load_path = out / "load.sql"
    load_path.unlink(missing_ok=True)  # never leave the load file of an earlier preview beside a new report
    load_hash = None
    if not plan.blocks:
        load_path.write_text(load_file(plan, request_key, args.excel.name), encoding="utf-8", newline="\n")
        load_hash = sha256_of(load_path)
    (out / "report.md").write_text(report(plan, request_key, args.excel.name, load_hash), encoding="utf-8")
    with open(out / "details.csv", "w", encoding="utf-8-sig", newline="") as f:
        csv.writer(f).writerows([("kind", "sheet", "row", "brand", "code", "name", "size", "note"), *plan.findings])
    print(f"{out / 'report.md'}\n{len(plan.models)} models, {sum(len(m.delta) for m in plan.models)} lines to write, "
          f"{len(plan.blocks)} blocking points")
    return 1 if plan.blocks else 0


def sha256_of(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def check(args):
    """After the load: the Excel against a fresh export, per sheet."""
    plan, export, _ = prepare(args)
    ids = {identity(m["brand"], m["code"], m["name"], m["size_label"], m["grade"], m["surface"]): m["id"]
           for m in export["models"]}
    have = defaultdict(dict)
    for model_id, place, _, qty in export["quantities"]:
        if Decimal(qty):
            have[model_id][place] = Decimal(qty)
    result, wrong = defaultdict(Counter), []
    for m in plan.models:
        a = m.attributes
        model_id = ids.get(identity(a["brand"], a["code"], a["name"], a["size_label"], a["grade"], a["surface"]))
        state = ("moved" if m.moved else "right" if model_id and have[model_id] == m.target else "wrong")
        for sheet in {r.sheet for r in m.rows}:
            result[sheet][state] += 1
        if state == "wrong":
            wrong.append(f"{m.rows[0].sheet} {m.rows[0].number}: the Excel has { {k: str(v) for k, v in m.target.items()} }, "
                         f"the portal { {k: str(v) for k, v in have[model_id].items()} if model_id else 'has no such model' }")
    for sheet in plan.sheets:
        r = result[sheet.name]
        print(f"{sheet.name}: {r['right']} models match, {r['wrong']} do not, {r['moved']} skipped (moved since)")
    print("\n".join(wrong[:50]))
    print(f"{'OK' if not wrong and not plan.blocks else 'NOT OK'}: {len(wrong)} models differ, {len(plan.blocks)} rows not read")
    return 1 if wrong or plan.blocks else 0


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    for name, run in (("preview", preview), ("check", check)):
        sub = commands.add_parser(name)
        sub.set_defaults(run=run)
        for option in ("--excel", "--mapping", "--decisions", "--export"):
            sub.add_argument(option, type=Path, required=True)
        if name == "preview":
            sub.add_argument("--out", type=Path, required=True, help="a folder outside the repository")
    args = parser.parse_args(argv)
    return args.run(args)


if __name__ == "__main__":
    sys.exit(main())
