# 0015. Rationale

## Context

The sales manager and the warehouse manager reviewed a written proposal on 2026-12-09. Five of its seven points were confirmed. Slip confirmation by Sales Support was refused. The warehouse described its real order of work: the planned ship date decides which invoice is issued first, and preparing, invoicing and shipping overlap.

Today on `origin/develop`:

- Rights are seven loose columns on `hr.employee`, set by hand in SQL. There is no history and no screen. Readers are spread over `EmployeeAuthRepository`, `DivisionAccessPolicy`, `OversightReader`, `OutboundReader`, `TicketRepository`, `TicketAccessPolicy`, `NotificationRepository`, `QuotationDisplayNameEligibility`, `DealQuotationService` and `DeliveryRequestService`.
- A delivery round has a document status (draft, sent, returned, forwarded, invoiced) and a pickup flag. It has no delivery status, no cancel and no history of corrections.
- There is no shipping report. The nearest screens are the outbound home list and the invoice queue.
- Deposit notices and remaining invoices store no Express number. Receipts have no "done in Express" mark.

## Options considered

Rights

1. Keep adding flag columns. Cheapest now, but no history and one more column per job that crosses teams.
2. A grants table read through one class, with the old columns honoured for one release. Chosen. History and a screen come with it, and the change can be rolled back by reading the columns again.
3. Full role and permission tables with roles editable at run time. More than nine roles and six rights need.

Delivery status

1. Reuse the document status. Refused: a round can be invoiced and cancelled, or shipped before it is invoiced.
2. A separate status column plus an insert only event table. Chosen. The report counts corrections from the events.
3. Events only, status derived. Harder to filter and sort a report.

AI number

1. A separate "record an issued AI" entry. Refused by the sales manager: the AI that waits for money is almost always the one issued with the deposit notice.
2. Fields on the notice with an event table. Chosen.

Order

Shipping first, because it is independent of the rights rebuild and a team is waiting.

## Rationale

Every choice takes the option that is easiest to correct or undo: nullable columns, insert only history, read from both places for one release, and one slice per release.
