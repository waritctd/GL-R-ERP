# Scope: GL&R ERP

The portal GL&R staff use for HR self service, payroll, and the sales flow from first contact to delivery and payment. It serves employees, HR, sales, import, warehouse, accounting and the CEO.

**Build approach:** Tracer Bullet (each change is built end to end through database, API and screen, thin but working, and shown running before the next one starts).
**Workflow:** Beta (after develop: check verify, then test). The project default level of rigor. `/architect` is the recommended first stop for a feature with a real decision, but skippable when you already know the build. Any feature can carry its own tag (e.g. `· GA`) to do more or less.

_These are recommendations to keep your build orderly, not requirements. Skip anything that does not fit: if you already know how to build a feature, use `/develop` and skip `/architect`. You decide when a feature is `done`._

Code pointers are short. `hr/<package>` means `backend/src/main/java/th/co/glr/hr/<package>/`, and `features/<name>` means `frontend/src/features/<name>/`.

## At a glance

| # | Feature | Phase | Status |
|---|---------|-------|--------|
| 1 | Sign in and sessions | Platform | existing |
| 2 | Roles, permissions and view as | Platform | existing |
| 3 | Notifications and mail | Platform | existing |
| 4 | Attachments and file storage | Platform | existing |
| 5 | Activity log and audit | Platform | existing |
| 6 | Feedback and What's New | Platform | existing |
| 7 | Document rendering | Platform | existing |
| 8 | Mock mode and demo data | Platform | existing |
| 9 | Deploy and operations | Platform | existing |
| 10 | Employee directory and profiles | HR | existing |
| 11 | Requests and approvals | HR | existing |
| 12 | Leave | HR | existing |
| 13 | Overtime | HR | existing |
| 14 | Attendance | HR | existing |
| 15 | People insights | HR | existing |
| 16 | Payroll runs and payslips | Payroll | existing |
| 17 | Tax allowance declarations | Payroll | existing |
| 18 | Special money | Payroll | existing |
| 19 | Commission | Payroll | existing |
| 20 | Customers and deal parties | Sales | existing |
| 21 | Deals and the stage pipeline | Sales | existing |
| 22 | Price requests and pricing decisions | Sales | existing |
| 23 | Quotations | Sales | existing |
| 24 | Order confirmation and deposit notice | Sales | existing |
| 25 | Sales board, my work and visits | Sales | existing |
| 26 | Dashboards and sales analytics | Sales | existing |
| 27 | Price catalogue and price import | Import and fulfilment | existing |
| 28 | Import requests and procurement | Import and fulfilment | existing |
| 29 | Delivery and tax invoice before delivery | Import and fulfilment | existing |
| 30 | Shipment rounds and lots | Import and fulfilment | in-progress |
| 31 | Deal payments and invoices | Finance | existing |
| 32 | Finance workspace and receipts import | Finance | existing |
| 33 | Add on orders | Slice 1 | planned |
| 34 | Document generators follow the quotation editor | Slice 2 | planned |
| 35 | Weekly report replacement | Slice 3 | in-progress |
| 36 | Import adds or moves a line on a contacted factory | Slice 4 | in-progress |
| 37 | Import treasury (การเงินนำเข้า) | Import and fulfilment | in-progress |
| 38 | การขนส่ง tidy up: one switch, clear round names, lighter deal tab | Import and fulfilment | in-progress |
| 39 | Remove the order of work guards from the sales flow | Slice 5 | in-progress |
| 40 | Money and delivery work lists (requests #136 and #140) | Slice 6 | done |
| 41 | Goods issue, loan and return documents (request #140) | Slice 6 | done |
| 42 | การรับเงิน opens the source document (request #136) | Slice 6 | done |
| 43 | The remaining invoice deducts a deposit taken outside the portal | Slice 7 | done |
| 44 | Speed measurements and a 10 times test database | Slice 8 | in-progress |
| 45 | Lighter first open | Slice 8 | planned |
| 46 | Database indexes for the lookups we really do | Slice 8 | planned |
| 47 | The งาน list, page by page | Slice 9 | planned |
| 48 | Finding a งาน in a form | Slice 9 | planned |
| 49 | The ใบเสนอราคา list, page by page | Slice 9 | planned |
| 50 | การรับเงิน and การขนส่ง, page by page | Slice 9 | planned |
| 51 | Dashboard figures worked out by the server | Slice 10 | planned |
| 52 | ส่งของออก works out each round once | Slice 8 | planned |
| 53 | Stock ledger and opening stock from Excel | Slice 11 | in-progress |
| 54 | หน้าสต็อก for every role | Slice 11 | planned |
| 55 | Reserve stock | Slice 11 | planned |
| 56 | Reservations on the งาน, the feed and the alerts | Slice 11 | planned |
| 57 | ใบยืมสินค้า and loans that are still out | Slice 12 | in-progress |
| 58 | ใบรับคืนสินค้า | Slice 12 | in-progress |
| 59 | Incoming goods and IR | Slice 13 | planned |
| 60 | Delivery cuts stock | Slice 13 | planned |
| 61 | รายการปรับ | Slice 14 | planned |
| 62 | ยอดขายร้านค้าฝาก | Slice 14 | planned |
| 63 | Stock count | Slice 14 | planned |
| 64 | Stock and reservations to Excel | Slice 14 | planned |
| 65 | Photos and PDF on แจ้งปัญหา / ขอฟีเจอร์ | Platform | in-progress |

## Epics

- [Platform](platform.md): features 1 to 9 existing, 65 in-progress.
- [HR](hr.md): features 10 to 15, all existing.
- [Payroll](payroll.md): features 16 to 19, all existing.
- [Sales](sales.md): features 20 to 26 existing, 33 and 34 planned, 35, 36 and 39 in progress, 40 to 43 done.
- [Import and fulfilment](import-fulfilment.md): features 27 to 29 existing, 30, 37 and 38 in progress.
- [Finance](finance.md): features 31 and 32, both existing.
- [Speed and growth](performance.md): feature 44 in progress, 45 to 52 planned.
- [Stock and loans](stock.md): features 53, 57 and 58 in progress, the rest planned. ระบบยืม/คืน is 57 and 58, the stock itself is the rest.

## Deferred

Out of scope for the current build pass, kept so the plan stays honest.
- **Visit plan and key accounts**: the last step of the weekly report work, after the report and the manager view.

## Legend

**The decision box.** Every feature carries exactly one, the sub-task whose label ends with `(spec)`. Its wording varies, so skills locate it by that `(spec)` suffix, never by an exact label. Every other box is an execution box and `/architect` never ticks one.

**Feature lifecycle**: the scope updates as a feature moves; each row is what it shows and who sets it:

| State | Set by | The feature shows |
|---|---|---|
| `planned` · needs a decision | `/scope` | one box: `Design it (spec): /architect <feature>` |
| `in-progress` (designed) | **`/architect` at spec capture** | `Design it` ticked; spec linked; `Build it: /develop <feature>` + **2 to 5 milestones**; the tier's closing boxes (`Verify it` Alpha+, `Test it` Beta+, `Review it` + `Document it` GA); any surfaced follow-up enrolled |
| `in-progress` (building) | `/develop` | milestone sub-boxes tick one by one; code pointer filled |
| `in-progress` (verified) | `/check verify` | `Build it` + milestones ticked; `Verify it` ticked |
| `done` | **you, when you decide it is** (any skill sets it when you say so); `/sync` reconciles | boxes you ran ticked, skipped ones marked skipped; the tier's last stage (`Prototype` → after `/develop`; `Alpha` → after `/check verify`; `Beta`/`GA` → after `/test`) is the suggested point to call it done; `/sync` captures conventions |

- **Next step** = the first unticked box (always a command or a tracked milestone).
- **needs a decision** = run `/architect` first; otherwise straight to `/develop`. The tag drops once the spec is captured.
- **Atomic build tasks live in the spec's `## Build plan`, not here**: the scope carries only the milestone rollup.
- **Status** `planned` → `in-progress` → `done`, plus `existing` (pre-workflow) and `dropped` (de-scoped, kept for history).
- **`existing` is not `done`**: it was built before this workflow, so `/develop` and `/sync` leave it alone. To change an existing feature, add a row for the change with `/scope <the change>`.
- **Approach tag** beside a heading (e.g. `· Facade`) overrides the project default for that feature; no tag = inherits it.
- **Workflow tier tag** beside a heading (e.g. `· GA`, `· Prototype`) sets that one feature's rigor above or below the project default; no tag inherits the default.
- **Workflow** (header line) is the project default, what runs after `/develop`: **Prototype** = nothing; **Alpha** = `/check verify`; **Beta** = `/check verify` then `/test`; **GA** = adds a fresh model `/check review` then `/document`. A feature built on an unratified decision (an `Assumed` spec) stays flagged, but that never blocks `done`.
- **Pointer line** (`spec <n> · code in <path>`): the spec link added by `/architect`, the code path by `/develop`.
