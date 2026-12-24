# Opening stock from the Stock Excel

Loads the Stock Excel into the stock ledger once, as `OPENING` rows. Design and reading rules: `docs/specs/0031-stock-ledger.md`.
Run by the admin's Claude session. There is no import screen.

The Excel, the real mapping file, the decisions file, the export and everything the preview writes hold real data.
Keep them in a folder **outside this repository**. The script refuses to write inside a git repository.

Needs Python 3.11, `openpyxl` and `psql`.

## Steps

1. **Mapping file.** Copy `sample/mapping.json` and fill it in: the kind of each place, and per sheet the brand, the
   factory (its exact name in the price catalogue, or `null`) and the place of every stock column by its heading. A column with no
   heading is named by the two headings around it (`after`, `before`, and `nth` when several are blank).
2. **Export.** Reads only, never a price:
   `psql -X -q -At -v ON_ERROR_STOP=1 -f export.sql > work/export.json`
3. **Preview.** Touches no database:
   `python stock_load.py preview --excel … --mapping … --decisions … --export work/export.json --out work/preview`
   It writes `report.md`, `details.csv` (every line of the long lists) and, when nothing blocks it, `load.sql`.
4. Blocking points are fixed in the Excel or answered in the decisions file, then steps 2 and 3 run again.
5. **The owner approves that exact report.** It names the sha256 of its `load.sql`. Compare it before you go on.
6. **Confirm.** Back up first. One transaction, everything or nothing:
   `psql -X -v ON_ERROR_STOP=1 -v actor=<employee id of the admin> -f load.sql`
   It stops and writes nothing if the catalogue, a model or a quantity has changed since the preview. Then go back to step 2.
7. **Check.** Take a new export, then run `python stock_load.py check` with the same four files. It must end with `OK`.

Loading the same files again writes nothing (a run that had no quantity to write stops with an error instead of a notice). A corrected Excel writes only the difference. A model that has moved for any
other reason is skipped and listed: correct it in the portal.

## Decisions file

```json
{
  "excel_sha256": "printed by the script when it is missing or wrong",
  "skip":  [{"sheet": "LUMEN", "row": 12}],
  "apart": [{"sheet": "LUMEN", "row": 14, "grade": "B"}],
  "rates": [{"brand": "Lumen", "code": "LM2", "size": "20x20", "pcs_per_sqm": 25, "pcs_per_box": 50}],
  "ties":  [{"brand": "Lumen", "code": "LM2", "size": "20x20",
             "catalog": {"code": "LM2", "grade": null, "size_raw": "200x200", "surface": null}}]
}
```

`skip` leaves a row out. `apart` keeps a row as its own model, by a `grade` or a `surface`. A model with no code is named by `name`,
with or without its shade mark.
`"catalog": null` leaves a model without a tie. Rows are named by number, so `skip` and `apart` only hold for the workbook they were
written for.

## Try it with made up data

`python sample/make_workbook.py <folder outside the repository>/sample.xlsx`, then the steps above with `sample/mapping.json` and
`sample/decisions.json`, on a local database that has the demo seed. Its two made up factories are not in the demo catalogue: set both to `null` first.

Tests: `STOCK_LOAD_TEST_DB=<throwaway database> python -m unittest` in this folder. The database needs the newest migration and at least one employee. Without the variable, only the reading tests run.
