# 0017 Salary documents: payslip and salary certificate

Status: built, owner approved the open points 2026-12-10. Design approved 2026-12-10 (canvas SC1 to SC8).

## What it does

- ข้อมูลของฉัน has an "เอกสารเงินเดือน" panel: pick payslip or salary certificate, pick a paid month, download the
  PDF at once. The certificate can be Thai or English.
- HR and CEO can issue either document for any employee. Everyone else only their own.
- Every download an employee makes of their own document emails HR and the managing director, for information
  only. No salary figure and no file in the mail. A mail failure never blocks the download.

## Rules

| Rule | Decision |
|---|---|
| Paid month | A payroll period with status `PROCESSED`. The own payslip route now refuses other statuses (409) |
| Certificate salary | `payroll_line.base_salary` of that month: the base salary only |
| Wording | The company's original letter. Latest paid month (company wide) says "ปัจจุบันได้รับเงินเดือนๆละ", earlier months "ในเดือน … ได้รับเงินเดือน" |
| Commission clause | Sales division, or commission paid in any of the 12 months ending at the chosen one |
| Refused | Inactive employee, daily rate, no base salary, missing name or position in the chosen language, signer not configured |
| Signer | Configuration only (`app.salary-documents.*`), because the repository is public |
| View as | Sends no notice |
| Storage | Nothing stored and no migration. A copy is rendered again on demand; the audit log records each issue |

## Routes

`GET /api/salary-documents/me/months`, `/me/certificate`, `/employees/{id}/months`, `/employees/{id}/payslip`,
`/employees/{id}/certificate`. The own payslip stays `GET /api/payroll/{periodId}/payslip/me`.

## Open points

- The link in the notice renders a fresh copy from current data; the downloaded file is not kept.
- The printed signer title ผู้จัดการฝ่ายบุคคล is confirmed by the owner (2026-12-10).
- CEO may use the issuing routes, but the HR employee page is open to HR only, so CEO has no screen for it.
- An English certificate needs the English name and position on file.
