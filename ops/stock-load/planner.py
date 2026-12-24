"""Turns the Excel's rows into stock models and works out what a load would write (spec 0031)."""
import re
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from decimal import ROUND_HALF_UP, Decimal

from excel_reader import CENT, rate, size_key, text

ZERO = Decimal(0)
ATTRIBUTES = ("brand", "code", "size_label", "grade", "surface", "name", "collection", "color", "look", "pcs_per_sqm",
              "pcs_per_box", "catalog_factory_id", "catalog_code", "catalog_grade", "catalog_size_raw", "catalog_surface")
TIE = ("catalog_factory_id", "catalog_code", "catalog_grade", "catalog_size_raw", "catalog_surface")


@dataclass
class Model:
    attributes: dict
    rows: list
    target: dict  # place name -> แผ่น
    id: int | None = None
    was: dict | None = None  # the attributes in the database at preview time
    moved: bool = False  # has an event other than OPENING, so the load leaves it alone
    delta: dict = field(default_factory=dict)  # place name -> แผ่น to write


@dataclass
class Plan:
    sheets: list
    models: list = field(default_factory=list)
    blocks: list = field(default_factory=list)  # (sheet, row number or '', what): any one stops confirm
    findings: list = field(default_factory=list)  # (kind, sheet, row number, brand, code, name, size, note)
    missing: list = field(default_factory=list)  # names of models loaded before that are not in this file
    places: list = field(default_factory=list)  # places the load uses: {kind, name, sort_order, new}
    active_versions: list = field(default_factory=list)

    def note(self, kind, model, note):
        r, a = model.rows[0], model.attributes
        self.findings.append((kind, r.sheet, r.number, a["brand"], a["code"], a["name"], a["size_label"], note))


def identity(brand, code, name, size, grade="", surface=""):
    """The same rule as the two unique indexes on stock_model: the name counts only when there is no code."""
    parts = (brand, code, "" if text(code) else name, size, grade, surface)
    return tuple(text(p).upper() for p in parts)


def model_name(code, name):
    """With no code the name tells models apart, so a shade mark (#...) that ends it is left out, even on a single row.
    A mark with more words after it stays: it may be part of another product's name."""
    name = text(name)
    return name if text(code) else re.sub(r"\s*#\S+$", "", name) or name


def shared_name(names):
    """The name the rows share, without the shade mark (#...) or the words that differ."""
    plain = [re.sub(r"\s*#.*$", "", n).strip() or n for n in names]
    if len({n.upper() for n in plain}) == 1:
        return plain[0]
    words = []
    for group in zip(*(n.split(" ") for n in plain)):
        if len({w.upper() for w in group}) > 1:
            break
        words.append(group[0])
    return " ".join(words).rstrip(" -_/,") or plain[0]


def shared_rate(values):
    """(rate, rows disagree). Rates equal at 2 decimals are one rate written with more or fewer digits."""
    values = [v for v in values if v is not None]
    if not values:
        return None, False
    if len({v.quantize(CENT, ROUND_HALF_UP) for v in values}) > 1:
        return None, True
    return Counter(values).most_common(1)[0][0], False


def sides(size):
    m = re.fullmatch(r"(\d+(?:[.,]\d+)?)x(\d+(?:[.,]\d+)?)(?:x\d+(?:[.,]\d+)?)?(?:cm\.?|ซม\.?)?", size_key(size))
    return tuple(sorted(Decimal(v.replace(",", ".")) for v in m.groups())) if m else None


def without_prefix(code):
    return re.sub(r"^\d{4}[-_ ]?(?=.{3})", "", code)


def catalogue_match(size, code, rows_by_code, rows_by_bare):
    """(row, why not). Code as written, then without the 4 digit prefix on either side. Size decides between several."""
    key = text(code).upper()
    if not key:
        return None, "no code"
    bare = without_prefix(key)
    found = rows_by_code.get(key) or rows_by_code.get(bare) or rows_by_bare.get(key) or rows_by_bare.get(bare) or []
    if len(found) > 1:
        fits = [r for r in found if size and (size_key(r["size_raw"]) == size
                or (sides(size) and sides(size) == sides(r["size_cm"] or r["size_raw"])))]
        if len(fits) != 1:
            return None, f"{len(found)} catalogue rows have this code and {len(fits)} of them this size"
        found = fits
    return (found[0], None) if found else (None, "the code is not in the catalogue")


def build(sheets, mapping, decisions, export):
    """The whole plan. Decides nothing that is unclear: it is listed, and what cannot be read blocks confirm."""
    plan = Plan(sheets)
    factories = {f["name"]: f["id"] for f in export["factories"]}
    kinds = mapping["places"]
    skip = {(text(d["sheet"]), d["row"]) for d in decisions.get("skip", [])}
    apart = {(text(d["sheet"]), d["row"]): d for d in decisions.get("apart", [])}
    known = {(s.name, n) for s in sheets for n in [r.number for r in s.rows] + [p[0] for p in s.problems]}
    for where in sorted((skip | apart.keys()) - known):
        plan.blocks.append((*where, "the decisions file names a row that is not there"))
    for name in sorted({p for e in mapping["sheets"].values() for p in
                        [*e.get("places", {}).values(), *(u["place"] for u in e.get("unnamed_places", []))]} - kinds.keys()):
        plan.blocks.append(("", "", f"place {name} has no kind in the mapping file"))

    # Rows into models
    groups, factory_of = {}, {}
    for sheet in sheets:
        for number, what in sheet.problems:
            if (sheet.name, number) not in skip:
                plan.blocks.append((sheet.name, number, what))
        entry = mapping["sheets"].get(sheet.name) or {}
        brand, factory = text(entry.get("brand")), entry.get("factory")
        if sheet.rows and not brand:
            plan.blocks.append((sheet.name, "", "the mapping file gives no brand"))
        if factory and factory not in factories:
            plan.blocks.append((sheet.name, "", f"factory {factory} is not in the catalogue"))
        if factory_of.setdefault(brand.upper(), factory) != factory:
            plan.blocks.append((sheet.name, "", f"brand {brand} has another factory on another sheet"))
        for row in sheet.rows:
            if (sheet.name, row.number) in skip:
                continue
            keep = apart.get((sheet.name, row.number), {})
            key = identity(brand, row.code, model_name(row.code, row.name), row.size, keep.get("grade", ""),
                           keep.get("surface", ""))
            groups.setdefault(key, (brand, keep, []))[2].append(row)

    answers = {"rates": {}, "ties": {}}
    for kind, given in answers.items():
        for d in decisions.get(kind, []):
            key = identity(d["brand"], d.get("code", ""), model_name(d.get("code", ""), d.get("name", "")),
                           size_key(d.get("size")), d.get("grade", ""), d.get("surface", ""))
            if key in given:
                plan.blocks.append(("", "", f"the decisions file has {kind} twice for one model: {' '.join(key)}"))
            given[key] = d
    for kind, given in answers.items():
        for key in given.keys() - groups.keys():
            plan.blocks.append(("", "", f"the decisions file has {kind} for a model that is not in the Excel: {' '.join(key)}"))

    by_factory = defaultdict(lambda: (defaultdict(list), defaultdict(list)))
    for r in export["catalog"]:
        code = text(r["code"]).upper()
        by_factory[r["factory_id"]][0][code].append(r)
        if without_prefix(code) != code:
            by_factory[r["factory_id"]][1][without_prefix(code)].append(r)
    db = {identity(m["brand"], m["code"], m["name"], m["size_label"], m["grade"], m["surface"]): m
          for m in export["models"]}
    opening = defaultdict(dict)
    for model_id, place, loaded, _ in export["quantities"]:
        opening[model_id][place] = Decimal(loaded)

    tied = {}
    for key, (brand, keep, rows) in groups.items():
        named = [r for r in rows if r.code] or rows
        a = dict.fromkeys(ATTRIBUTES)
        a.update(brand=brand, code=named[0].code, size_label=rows[0].size, grade=keep.get("grade", ""),
                 surface=keep.get("surface", ""),
                 name=(shared_name([r.name for r in rows if r.name] or [""]) if rows[0].code
                       else model_name("", rows[0].name)))
        a["pcs_per_sqm"], sqm_differs = shared_rate([r.pcs_per_sqm for r in rows])
        a["pcs_per_box"], box_differs = shared_rate([r.pcs_per_box for r in rows])
        target = Counter()
        for row in rows:
            target.update(row.places)  # adds, unlike dict.update
        model = Model(a, rows, {p: q for p, q in target.items() if q})
        plan.models.append(model)

        answer = answers["rates"].get(key, {})
        for column, differs, digits in (("pcs_per_sqm", sqm_differs, 6), ("pcs_per_box", box_differs, 2)):
            if column in answer:
                a[column] = rate(answer[column], digits)
                differs = False
                if a[column] is None:
                    plan.blocks.append((rows[0].sheet, rows[0].number, f"the decisions file has a bad {column}"))
            if differs:
                seen = sorted({str(getattr(r, column)) for r in rows if getattr(r, column)})
                plan.note("rate left empty", model, f"{column}: the rows say {', '.join(seen)}")

        # Tie to the catalogue
        factory_id = factories.get(factory_of[brand.upper()])
        by_code, by_bare = by_factory[factory_id] if factory_id else ({}, {})
        if key in answers["ties"]:
            wanted = answers["ties"][key]["catalog"]
            fits = [r for r in by_code.get(text(wanted["code"]).upper(), [])
                    if all(r[k] == wanted.get(k) for k in ("grade", "size_raw", "surface"))] if wanted else []
            match, why = (fits[0], None) if len(fits) == 1 else (None, "left without a tie by the decisions file")
            if wanted and not match:
                plan.blocks.append((rows[0].sheet, rows[0].number, "the decisions file ties to a catalogue row that is not there"))
        elif not factory_id:
            match, why = None, "the sheet has no factory"
        else:
            match, why = catalogue_match(a["size_label"], a["code"], by_code, by_bare)
        if match:
            a.update(catalog_factory_id=match["factory_id"], catalog_code=match["code"], catalog_grade=match["grade"],
                     catalog_size_raw=match["size_raw"], catalog_surface=match["surface"], collection=match["collection"],
                     color=match["color"])
            tied.setdefault(tuple(a[k] for k in TIE), []).append((model, match, sqm_differs, box_differs))
        else:
            plan.note("no tie to the catalogue", model, why)

        old = db.get(key)
        if old:
            model.id, model.moved = old["id"], old["moved"]
            model.was = {k: (Decimal(old[k]) if k.startswith("pcs_") and old[k] is not None else old[k]) for k in ATTRIBUTES}
            a["look"] = old["look"]  # the Excel and the catalogue have none, so a load never clears it
            if old["archived"]:
                plan.blocks.append((rows[0].sheet, rows[0].number, f"{a['code'] or a['name']} is archived in the portal"))

    # One catalogue row belongs to one model. When two want it, neither gets it.
    held = {tuple(m[k] for k in TIE): m["id"] for m in export["models"] if m["catalog_factory_id"]}
    kept_ids = {m.id for m in plan.models if m.id and not m.moved}
    for tie, wanting in tied.items():
        holder = held.get(tie)
        others = holder and holder not in kept_ids and holder not in {m.id for m, *_ in wanting}
        for model, match, sqm_differs, box_differs in wanting:
            if len(wanting) > 1 or others:
                for k in (*TIE, "collection", "color"):
                    model.attributes[k] = None
                plan.note("no tie to the catalogue", model, "another model fits the same catalogue row")
                continue
            if text(match["code"]).upper() != model.attributes["code"].upper():
                plan.note("tied without the 4 digit prefix", model, f"the catalogue code is {match['code']}")
            piece = Decimal(match["sqm_per_piece"] or 0)
            a, box = model.attributes, Decimal(match["pcs_per_box"] or 0)
            for column, value, differs in (("pcs_per_sqm", 1 / piece if piece > 0 else ZERO, sqm_differs),
                                           ("pcs_per_box", box, box_differs)):
                if a[column] is None and not differs and value > 0:
                    a[column] = rate(value, 6 if column == "pcs_per_sqm" else 2)
                    plan.note("rate from the catalogue", model, f"{column} = {a[column]}")
            if sides(a["size_label"]) and sides(match["size_cm"] or "") and sides(a["size_label"]) != sides(match["size_cm"]):
                plan.note("tied, size differs", model, f"the catalogue says {match['size_cm']}")

    for model in plan.models:
        a, rows = model.attributes, model.rows
        plan_sides = sides(a["size_label"])
        if plan_sides and plan_sides[0] > 0 and a["pcs_per_sqm"]:
            by_size = 10000 / (plan_sides[0] * plan_sides[1])
            if abs(a["pcs_per_sqm"] - by_size) > by_size * Decimal("0.05"):
                plan.note("rate does not fit the size", model, f"{a['pcs_per_sqm']} แผ่น/ตร.ม., the size gives {by_size:.2f}")
        if len(rows) > 1:
            plan.note("rows added together", model, "; ".join(
                f"{r.sheet} {r.number}: {r.name} = {sum(r.places.values(), ZERO)}"
                for r in sorted(rows, key=lambda r: not r.places)))
        if not a["size_label"]:
            plan.note("no size", model, "")
        for place, qty in model.target.items():
            if qty < 0:
                plan.note("negative at a place", model, f"{place}: {qty}")
        if model.moved:
            plan.note("skipped, already moved", model, "it has events other than the opening, use an adjustment or a count")
            continue
        if model.was and model.was != a:
            plan.note("name, rate or tie changes", model, "; ".join(
                f"{k}: {model.was[k]} to {a[k]}" for k in ATTRIBUTES if model.was[k] != a[k]))
        loaded = opening.get(model.id, {})
        for place in model.target.keys() | loaded.keys():
            change = model.target.get(place, ZERO) - loaded.get(place, ZERO)
            if change:
                model.delta[place] = change

    seen = {m.id for m in plan.models if m.id}
    plan.missing = [f"{m['brand']} {m['code'] or m['name']} {m['size_label']}" for m in export["models"]
                    if m["id"] not in seen and m["id"] in opening]
    there = {p["name"]: p for p in export["places"]}
    used = {p for m in plan.models for p in m.delta}
    for order, (name, kind) in enumerate(kinds.items(), start=1):
        if name not in used:
            continue
        old = there.get(name)
        if old and (old["archived"] or old["kind"] != kind):
            plan.blocks.append(("", "", f"place {name} is archived or has another kind in the portal"))
        plan.places.append({"kind": kind, "name": name, "sort_order": order, "new": old is None})
    plan.active_versions = export["active_versions"]
    return plan
