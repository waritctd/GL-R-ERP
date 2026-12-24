"""python -m unittest (in this folder). Made up data only.

The load tests need a throwaway database at the newest migration, in STOCK_LOAD_TEST_DB (a psql connection string).
They write to it, so never name a real one.
"""
import copy
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
import uuid
from contextlib import redirect_stdout
from decimal import Decimal
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE / "sample")]
import make_workbook  # noqa: E402
import stock_load  # noqa: E402
from excel_reader import read_workbook  # noqa: E402
from planner import build, catalogue_match, model_name, without_prefix  # noqa: E402

DB = os.environ.get("STOCK_LOAD_TEST_DB")
A, B, UNKNOWN = "โกดังตัวอย่าง ก", "โกดังตัวอย่าง ข", "ยังไม่ระบุที่เก็บ"
MAPPING = json.loads((HERE / "sample/mapping.json").read_text(encoding="utf-8"))


def catalogue(code, size="60x120", factory=1, **more):
    return {"factory_id": factory, "code": code, "grade": None, "size_raw": size, "surface": None, "size_cm": size,
            "collection": "Stone", "color": "Grey", "sqm_per_piece": "0.72", "pcs_per_box": "2", **more}


def export(*rows):
    return {"factories": [{"id": 1, "name": "Aurora Factory"}, {"id": 2, "name": "Lumen Factory"}], "active_versions": [],
            "catalog": list(rows), "places": [], "models": [], "quantities": []}


class Files(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.dir = Path(folder.name)
        self.content = make_workbook.sheets()
        self.mapping, self.decisions = copy.deepcopy(MAPPING), {}

    def plan(self, exported=None):
        make_workbook.write(self.dir / "s.xlsx", self.content)
        return build(read_workbook(self.dir / "s.xlsx", self.mapping), self.mapping, self.decisions, exported or export())

    def model(self, plan, name):
        return next(m for m in plan.models if m.attributes["name"] == name)


class ReadingTest(Files):
    def test_opening_is_the_place_columns_before_reservations(self):
        plan = self.plan()
        self.assertEqual([], plan.blocks)
        grey = self.model(plan, "STONE GREY")  # two shades, two columns for one place
        self.assertEqual({A: Decimal(50), B: Decimal(10)}, grey.target)
        self.assertEqual(("AU-100", "60x120", Decimal("1.39")),
                         (grey.attributes["code"], grey.attributes["size_label"], grey.attributes["pcs_per_sqm"]))
        self.assertEqual({B: 7}, self.model(plan, "PEARL TRIM").target)  # two shades with no code
        self.assertEqual(["TRIM", "TRIM #C1/8= 5X20", "#C1"], [model_name("", n) for n in ("TRIM #C1", "TRIM #C1/8= 5X20", "#C1")])
        self.assertEqual({B: Decimal("12.5")}, self.model(plan, "MOSAIC NO CODE").target)
        self.assertEqual(("200", {}), (self.model(plan, "STONE WHITE").attributes["code"], self.model(plan, "STONE WHITE").target))
        self.assertEqual({B: 100, UNKNOWN: 7}, self.model(plan, "PEARL").target)
        self.assertTrue(all(r.agrees for s in plan.sheets for r in s.rows))
        self.assertEqual({A: 46, B: Decimal("22.5")}, plan.sheets[0].total.places)
        self.assertEqual([7], [r.number for r in [plan.sheets[0].total]])
        self.assertEqual(2, sum(len(r.reservations) for r in plan.sheets[0].rows))

    def test_a_row_that_disagrees_with_the_excel_is_found(self):
        self.content["AURORA (S)"][1][9] = 40
        self.assertEqual([2], [r.number for s in self.plan().sheets for r in s.rows if not r.agrees])

    def test_what_cannot_be_read_blocks_until_it_is_answered(self):
        rows = self.content["AURORA (S)"]
        rows[1][6], rows[2][6], rows[3][1], rows[4][0] = "x", 1.234, None, "#REF!"
        self.assertEqual({2, 3, 4, 5}, {b[1] for b in self.plan().blocks})
        self.decisions = {"skip": [{"sheet": "AURORA (S)", "row": n} for n in (2, 3, 4, 5)]}
        self.assertEqual([], self.plan().blocks)

    def test_a_formula_with_no_saved_result_is_not_zero(self):
        self.content["LUMEN"][1][5] = "=50+50"  # openpyxl saves no result
        self.assertEqual([("LUMEN", 2)], [b[:2] for b in self.plan().blocks])

    def test_a_heading_or_sheet_outside_the_mapping_blocks(self):
        self.content["LUMEN"][0][5] = "โกดังใหม่"
        self.content["NEW"] = [["a"]]
        self.assertEqual({"LUMEN", "NEW"}, {b[0] for b in self.plan().blocks})

    def test_rows_kept_apart_and_a_rate_that_disagrees(self):
        self.content["AURORA (S)"][2][12] = 2.5
        plan = self.plan()
        self.assertIsNone(self.model(plan, "STONE GREY").attributes["pcs_per_sqm"])
        self.assertIn("rate left empty", {f[0] for f in plan.findings})
        self.decisions = {"rates": [{"brand": "Aurora", "code": "AU-100", "size": "60x120", "pcs_per_sqm": 1.39}]}
        self.assertEqual(Decimal("1.39"), self.model(self.plan(), "STONE GREY").attributes["pcs_per_sqm"])
        self.decisions = {"apart": [{"sheet": "AURORA (S)", "row": 3, "grade": "B"}]}
        self.assertEqual([Decimal(52), Decimal(8)],
                         [sum(m.target.values()) for m in self.plan().models if m.attributes["code"] == "AU-100"])
        self.decisions = {"apart": [{"sheet": "LUMEN", "row": 5, "grade": "B"}],  # no code, named with its shade
                          "rates": [{"brand": "Lumen", "name": "PEARL TRIM #C1", "size": "5x20", "pcs_per_box": 9}]}
        plan = self.plan()
        self.assertEqual([], plan.blocks)
        self.assertEqual([("", 3, 9), ("B", 4, None)],
                         [(m.attributes["grade"], m.target[B], m.attributes["pcs_per_box"])
                          for m in plan.models if m.attributes["name"] == "PEARL TRIM"])
        self.decisions["rates"].append({"brand": "Lumen", "name": "PEARL TRIM #C2", "size": "5x20", "pcs_per_box": 8})
        self.assertIn("rates twice for one model", self.plan().blocks[0][2])

    def test_the_tie_is_never_a_guess(self):
        by = lambda *rows: ({r["code"]: [x for x in rows if x["code"] == r["code"]] for r in rows},
                            {without_prefix(r["code"]): [r] for r in rows if without_prefix(r["code"]) != r["code"]})
        self.assertEqual("LM1", catalogue_match("20x20", "0000LM1", *by(catalogue("LM1")))[0]["code"])
        self.assertEqual("0000LM1", catalogue_match("20x20", "LM1", *by(catalogue("0000LM1")))[0]["code"])
        two = by(catalogue("X", "60x120"), catalogue("X", "60x60"))
        self.assertEqual("60x60", catalogue_match("60x60", "X", *two)[0]["size_raw"])
        self.assertIsNone(catalogue_match("30x30", "X", *two)[0])
        plan = self.plan(export(catalogue("200", "60x60", pcs_per_box="4", sqm_per_piece="0.36")))
        white = self.model(plan, "STONE WHITE").attributes  # no rate in the Excel, so the catalogue's
        self.assertEqual(("200", Decimal("2.777778"), Decimal("4.00")),
                         (white["catalog_code"], white["pcs_per_sqm"], white["pcs_per_box"]))
        self.content["LUMEN"][2][1] = "LM1"
        plan = self.plan(export(catalogue("LM1", "20x20", factory=2)))  # two models want one catalogue row
        self.assertEqual({None}, {m.attributes["catalog_code"] for m in plan.models if m.attributes["brand"] == "Lumen"})

    def test_the_report_never_goes_into_the_repository(self):
        with self.assertRaises(SystemExit):
            stock_load.outside_repository(HERE / "out")


@unittest.skipUnless(DB, "STOCK_LOAD_TEST_DB is not set")
class LoadTest(Files):
    def setUp(self):
        super().setUp()
        # The ledger cannot be emptied, so each test has brands of its own.
        self.tag = uuid.uuid4().hex[:8]
        for entry in self.mapping["sheets"].values():
            entry["brand"] += self.tag
            entry["factory"] = None
        self.actor = self.sql("SELECT min(employee_id) FROM hr.employee")

    def sql(self, query):
        return self.psql("-f", "-", query=query).stdout.strip()  # psql on Windows garbles Thai in an argument

    def psql(self, *args, ok=True, query=None):
        done = subprocess.run(["psql", "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", *args, DB], capture_output=True,
                              input=query, encoding="utf-8", env={**os.environ, "PGCLIENTENCODING": "UTF8"})
        if ok and done.returncode:
            self.fail(done.stderr)
        return done

    def run_step(self, command):
        make_workbook.write(self.dir / "s.xlsx", self.content) if self.fresh else None
        self.fresh = False
        for name, value in (("mapping", self.mapping), ("decisions", self.decisions)):
            (self.dir / f"{name}.json").write_text(json.dumps(value, ensure_ascii=False), encoding="utf-8")
        (self.dir / "export.json").write_text(self.psql("-f", str(HERE / "export.sql")).stdout, encoding="utf-8")
        args = [f"--{n}={self.dir / f}" for n, f in (("excel", "s.xlsx"), ("mapping", "mapping.json"),
                                                    ("decisions", "decisions.json"), ("export", "export.json"))]
        with redirect_stdout(io.StringIO()) as printed:
            code = stock_load.main([command, *args, *([f"--out={self.dir / 'out'}"] if command == "preview" else [])])
        return code, printed.getvalue()

    fresh = True

    def confirm(self, ok=True):
        return self.psql("-v", f"actor={self.actor}", "-f", str(self.dir / "out/load.sql"), ok=ok)

    def on_hand(self):
        return self.sql(f"""SELECT string_agg(m.name || '|' || p.name || '|' || trim_scale(h.qty), ',' ORDER BY m.name, p.name COLLATE "C")
            FROM sales.stock_on_hand h JOIN sales.stock_model m USING (stock_model_id) JOIN sales.stock_place p
            USING (stock_place_id) WHERE m.brand LIKE '%{self.tag}' AND h.qty <> 0""")

    def rows(self):
        return self.sql(f"""SELECT count(*) FROM sales.stock_movement JOIN sales.stock_model USING (stock_model_id)
                            WHERE brand LIKE '%{self.tag}'""")

    def test_load_load_again_and_load_a_corrected_file(self):
        self.assertEqual(0, self.run_step("preview")[0])
        self.assertEqual("0", self.rows())  # the preview wrote nothing
        self.confirm()
        self.assertEqual(f"MOSAIC NO CODE|{B}|12.5,PEARL|{UNKNOWN}|7,PEARL|{B}|100,PEARL TRIM|{B}|7,SHOP TILE|{A}|6,STONE BLACK|{A}|-4,"
                         f"STONE GREY|{A}|50,STONE GREY|{B}|10", self.on_hand())
        self.assertEqual("8|t", self.sql(f"SELECT count(*), bool_and(counted_at IS NULL) FROM sales.stock_model WHERE brand LIKE '%{self.tag}'"))
        self.assertEqual(0, self.run_step("check")[0])

        self.assertIn("nothing written", self.confirm().stderr)
        self.assertEqual(0, self.run_step("preview")[0])
        self.confirm()
        self.assertEqual("8", self.rows())

        # A corrected file: one quantity changes, one goes to 0, two shades with no code become one row,
        # and STONE GREY has been lent meanwhile.
        self.sql(f"""BEGIN; INSERT INTO sales.stock_event (type, occurred_on, request_key, created_by)
            VALUES ('LOAN_OUT', '2026-01-01', 'test:{self.tag}', {self.actor});
            INSERT INTO sales.stock_movement (stock_event_id, stock_model_id, stock_place_id, qty_delta)
            SELECT e.stock_event_id, m.stock_model_id, p.stock_place_id, -3 FROM sales.stock_event e, sales.stock_model m,
            sales.stock_place p WHERE e.request_key = 'test:{self.tag}' AND m.brand = 'Aurora{self.tag}'
            AND m.name = 'STONE GREY' AND p.name = '{A}'; COMMIT""")
        self.content["AURORA (S)"][1][6] = 1
        self.content["LUMEN"][1][5], self.content["LUMEN"][1][6], self.content["LUMEN"][1][10] = 90, None, 26
        self.content["LUMEN"][3][5] = 7
        del self.content["LUMEN"][4]
        self.fresh = True
        self.assertEqual(0, self.run_step("preview")[0])
        report = (self.dir / "out/report.md").read_text(encoding="utf-8")
        self.assertIn("Skipped, already moved: 1", report)
        self.assertIn("pcs_per_sqm: 25 to 26.000000", report)
        self.confirm()
        self.assertEqual("11", self.rows())  # 8, the loan, and two corrections
        self.assertIn(f"PEARL|{B}|90,PEARL TRIM|{B}|7,SHOP", self.on_hand())
        self.assertIn(f"STONE GREY|{A}|47,", self.on_hand())
        code, printed = self.run_step("check")
        self.assertEqual(0, code)
        self.assertIn("1 skipped", printed)

    def test_a_database_changed_since_the_preview_writes_nothing(self):
        self.run_step("preview")
        self.confirm()
        self.content["LUMEN"][1][5] = 90
        self.fresh = True
        self.run_step("preview")
        before = self.on_hand()
        self.sql(f"UPDATE sales.stock_model SET pcs_per_box = 9 WHERE brand = 'Lumen{self.tag}' AND name = 'PEARL'")
        refused = self.confirm(ok=False)
        self.assertNotEqual(0, refused.returncode)
        self.assertIn("run the preview again", refused.stderr)
        self.assertEqual(before, self.on_hand())
        self.assertEqual("8", self.rows())


if __name__ == "__main__":
    unittest.main()
