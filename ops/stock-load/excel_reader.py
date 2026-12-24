"""Reads the Stock Excel by its headings (spec 0031, "The Excel layout"). Reads only, never writes a workbook."""
import re
from dataclasses import dataclass, field
from decimal import ROUND_HALF_UP, Decimal

import openpyxl

CENT = Decimal("0.01")
ERRORS = {"#N/A", "#REF!", "#VALUE!", "#NAME?", "#DIV/0!", "#NUM!", "#NULL!"}
RESERVED = "ยอดรวมจอง"
ON_HAND = re.compile(r"^sto\w*\s*ปัจจุบัน", re.I)
SIZE = re.compile(r"^(ขนาด|size)$", re.I)
PCS_PER_SQM = re.compile(r"^(pcs|แผ่น)\s*/\s*(sqm|ตร\.?\s*ม\.?)$", re.I)
PCS_PER_BOX = re.compile(r"^(pcs|แผ่น)\s*/\s*(box|กล่อง)$", re.I)


UNSAVED = "a formula with no saved result, open the file in Excel and save it"


class LayoutError(Exception):
    """The sheet does not have the expected headings, or the mapping file does not cover it."""


@dataclass
class Row:
    sheet: str
    number: int  # as Excel shows it
    code: str
    name: str
    size: str
    pcs_per_sqm: Decimal | None
    pcs_per_box: Decimal | None
    places: dict = field(default_factory=dict)  # place name -> แผ่น, zero left out
    reserved: Decimal | None = Decimal(0)  # None when the cell is not a number, the same for on_hand
    reservations: list = field(default_factory=list)  # quantities, one per reservation column in use
    on_hand: Decimal | None = None  # the Excel's own Stock ปัจจุบัน, only ever compared

    @property
    def agrees(self):
        """Places minus reserved is the Excel's own Stock ปัจจุบัน (AC-15)."""
        return None not in (self.reserved, self.on_hand) and sum(self.places.values()) - self.reserved == self.on_hand


@dataclass
class Sheet:
    name: str
    rows: list = field(default_factory=list)
    total: Row | None = None
    problems: list = field(default_factory=list)  # (row number, what is wrong): each one blocks confirm
    notes: list = field(default_factory=list)  # (row number, what to know)


def text(value):
    """A cell as one line of text. Excel keeps an all digit code as a number, so 1234.0 is the code 1234."""
    if value is None:
        return ""
    if isinstance(value, float) and value.is_integer():
        value = int(value)
    return " ".join(str(value).split())


def size_key(value):
    return re.sub(r"\s+", "", text(value)).lower().replace("×", "x").replace("*", "x")


def quantity(value):
    """แผ่น with 2 decimals at most. A blank cell is 0. Anything else raises ValueError."""
    if value is None or (isinstance(value, str) and not value.strip()):
        return Decimal(0)
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(f"not a number: {text(value)}")
    exact = Decimal(repr(value))
    rounded = exact.quantize(CENT, ROUND_HALF_UP)
    if abs(exact - rounded) > Decimal("0.000001"):  # wider than what a saved formula loses to binary fractions
        raise ValueError(f"more than 2 decimals: {value}")
    return rounded


def as_saved(value):
    """A number that is only compared or counted, never loaded. None when the cell is not a number."""
    if value is None or (isinstance(value, str) and not value.strip()):
        return Decimal(0)
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return Decimal(repr(value)).quantize(Decimal("0.000001"), ROUND_HALF_UP)


def rate(value, places):
    if isinstance(value, bool) or not isinstance(value, (int, float, Decimal)) or value <= 0:
        return None
    rounded = Decimal(str(value)).quantize(Decimal(1).scaleb(-places), ROUND_HALF_UP)
    return rounded if rounded > 0 else None


def _only(headings, pattern, what):
    found = [i for i, h in enumerate(headings) if pattern.match(h)]
    if len(found) != 1:
        raise LayoutError(f"{len(found)} columns are headed {what}, expected 1")
    return found[0]


def _between(headings, ref):
    """A column with no heading, named by its position between two known headings."""
    try:
        start = headings.index(ref["after"])
        end = headings.index(ref["before"], start + 1)
    except (KeyError, ValueError):
        raise LayoutError(f"cannot find the two headings around the column {ref}") from None
    blank = [i for i in range(start + 1, end) if not headings[i]]
    nth = ref.get("nth")
    if (nth is None and len(blank) != 1) or (nth is not None and not 1 <= nth <= len(blank)):
        raise LayoutError(f"{len(blank)} columns with no heading between {ref['after']} and {ref['before']}")
    return blank[(nth or 1) - 1]


def _column(headings, entry, key, pattern, what):
    return _between(headings, entry[key]) if key in entry else _only(headings, pattern, what)


def read_sheet(name, grid, entry):
    """grid: rows of cell values, the heading first. entry: the sheet's part of the mapping file."""
    sheet = Sheet(name)
    headings = [text(h) for h in grid[0]] if grid else []
    reserved_at = _only(headings, re.compile(f"^{RESERVED}$"), RESERVED)
    size_at = _column(headings[:reserved_at + 1], entry, "size", SIZE, "ขนาด")
    after = [i for i, h in enumerate(headings) if ON_HAND.match(h) and i > reserved_at]
    if not after:
        raise LayoutError("no column is headed Stock ปัจจุบัน after ยอดรวมจอง")
    on_hand_at = after[-1]
    sqm_at = _column(headings, entry, "pcs_per_sqm", PCS_PER_SQM, "Pcs/sqm")
    box_at = _column(headings, entry, "pcs_per_box", PCS_PER_BOX, "Pcs/Box")
    if size_at < 1:
        raise LayoutError("no name column before the size")
    name_at, code_at = size_at - 1, size_at - 2  # code_at is -1 on a sheet with no code column

    def cell(values, i):
        return values[i] if 0 <= i < len(values) else None

    place_at = {}
    for ref in entry.get("unnamed_places", []):
        place_at[_between(headings, ref)] = ref["place"]
    for i in range(reserved_at + 1, on_hand_at):
        if i in place_at:
            continue
        place = entry.get("places", {}).get(headings[i])
        used = any(cell(r, i) not in (None, "") for r in grid[1:])
        if place:
            place_at[i] = place
        elif headings[i] or used:
            raise LayoutError(f"column {i + 1} ({headings[i] or 'no heading'}) is not in the mapping file")

    unnamed = []  # rows with neither code nor name that hold a quantity
    for number, values in enumerate(grid[1:], start=2):
        code, label = text(cell(values, code_at)), text(cell(values, name_at))
        row = Row(sheet.name, number, code, label, size_key(cell(values, size_at)),
                  rate(cell(values, sqm_at), 6), rate(cell(values, box_at), 2))
        try:
            if ERRORS & {code.upper(), label.upper(), row.size.upper()}:
                raise ValueError("an Excel error in the code, name or size")
            if UNSAVED in (code, label, text(cell(values, size_at)), cell(values, reserved_at), cell(values, on_hand_at)):
                raise ValueError(UNSAVED)
            for i, place in place_at.items():
                qty = quantity(cell(values, i))
                if qty:
                    row.places[place] = row.places.get(place, Decimal(0)) + qty
        except ValueError as e:
            sheet.problems.append((number, str(e)))
            continue
        row.reserved = as_saved(cell(values, reserved_at))
        row.on_hand = as_saved(cell(values, on_hand_at))
        for i in range(size_at + 1, reserved_at):
            qty = as_saved(cell(values, i))
            if qty is None:
                sheet.notes.append((number, "text in a reservation column"))
            elif qty:
                row.reservations.append(qty)
        if code_at > 0 and any(text(cell(values, i)) for i in range(code_at)):
            sheet.notes.append((number, "there is text left of the code, it is not read"))
        if code or label:
            numbers = [cell(values, i) for i in (*place_at, reserved_at, on_hand_at)]
            if not row.size and all(text(v) == "" for v in numbers):
                sheet.notes.append((number, f"only a note, not loaded: {label or code}"))
                continue
            sheet.rows.append(row)
        elif row.places or row.reserved or row.on_hand:
            unnamed.append(row)
    if unnamed and (not sheet.rows or unnamed[-1].number > sheet.rows[-1].number):
        sheet.total = unnamed.pop()
    sheet.problems += [(r.number, "has a quantity but neither code nor name") for r in unnamed]
    return sheet


def _grid(ws, formulas):
    """The saved values of a sheet. A formula saved without its result reads as an empty cell, which would count as 0 stock:
    a file saved by a program that does not calculate has that in every formula. Such a cell says so instead."""
    for sheet in (ws, formulas):
        sheet.reset_dimensions()  # the size a workbook states for its sheet can be stale, and rows below it would be lost
    grid = []
    for values, written in zip(ws.iter_rows(values_only=True), formulas.iter_rows(values_only=True)):
        grid.append([UNSAVED if v is None and w is not None else v for v, w in zip(values, written)])
    return grid


def read_workbook(path, mapping):
    """Every sheet of the workbook. A sheet that cannot be read comes back with one problem on row 1."""
    book = openpyxl.load_workbook(path, data_only=True, read_only=True)
    formulas = openpyxl.load_workbook(path, read_only=True)
    entries = {text(k): v for k, v in mapping["sheets"].items()}
    sheets = []
    try:
        for ws in book.worksheets:
            name = text(ws.title)
            if name not in entries:
                sheets.append(Sheet(name, problems=[(1, "the sheet is not in the mapping file")]))
                continue
            try:
                sheets.append(read_sheet(name, _grid(ws, formulas[ws.title]), entries[name]))
            except LayoutError as e:
                sheets.append(Sheet(name, problems=[(1, str(e))]))
    finally:
        book.close()
        formulas.close()
    for name in entries.keys() - {s.name for s in sheets}:
        sheets.append(Sheet(name, problems=[(1, "in the mapping file but not in the workbook")]))
    return sheets
