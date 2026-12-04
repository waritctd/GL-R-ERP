# 0012. Proof of delivery after the fact, and the Express document set

**Date**: 2026-12-04

Two steps of the sales manager's money flow that no screen offered.

## Rules
- An invoiced delivery round, delivered or not, offers แนบหลักฐานการส่งมอบ to the sales side and the warehouse. The
  server already accepted this (`DeliveryRequestService.addFile`) and still decides who may.
- The finance deal page has เอกสารสำหรับ Express: usable slips, the accepted quotation, purchase orders, issued deposit
  notices and remaining invoices, tax invoices and proof of delivery, each with its own download. Screen only, no new
  endpoint.

## Not done
A zip of the whole set. Proof on a delivery recorded before any invoice (its round takes ordinary files). Credit notes
(spec 0010) join the list once both are merged.
