# 0016. Rationale

## Context

Problem request 122 came from import purchasing and was accepted by Ploy on 9 Dec 2026. The team says they would use it every day. Today the numbers live in places the portal does not see: a debt file KBank emails every morning before 07:00, a forward contract report the bank emails the day after a contract is used, supplier invoices on paper and in email, rates on the bank web pages, and price lists in old email threads.

The portal already has pieces that sit close by, but none fits the job:

- `/price-import` loads a factory Excel file into the price catalogue (`catalog/importer/PriceImportService`). It keeps only the file name, not the file, and only for the nine factories with an import profile.
- `sales.fx_rates` holds one rate per currency, set by the CEO or fetched from the Bank of Thailand at 18:00 (`pricing/BotFxFetchService`). It serves pricing, not daily payment decisions, and has no history per bank.
- Shipment rounds (`sales.shipment_round`, V239, V270, V271) keep invoice documents with a number and date, but no amount, currency or due date, and invoices for deposits or samples are not tied to a round.
- The import dashboard (`features/dashboard/ImportOverview.jsx`) shows request and shipment groups only. There is no import specific dashboard endpoint.

The repository is public, so bank files, account numbers, limits and balances must never land in it.

## Options considered

### Bank numbers (items 1, 2, 4)

1. **Upload the file, the portal reads it.** Chosen. Least daily typing. Needs one real sample per file to build the reader.
2. Upload the file and type the key numbers. Works with any format, PDF too, but means typing every line every day.
3. Typed form now, parsing later. Ships fastest, but the team would type for weeks.
4. Read the mailbox. Most automatic, but puts mailbox credentials on the office server and breaks when the bank changes the email. The request does not need it once the team uploads.

### Exchange rates (item 5)

1. Typed daily by import. Simple and never breaks, but daily work.
2. Bank of Thailand API. Official and already wired in, but gives the reference rate, not KBank or UOB.
3. **Read the bank web pages.** Chosen by Ploy, because the team decides on the two banks' own rates. Accepted risk: a page can change or need a browser. The spec answers this with a page check before any code (T5 step 1), a sane band check, a read log, and a typed fallback per bank.

### Supplier invoices (item 3)

1. **Import types each invoice, due date from factory credit days.** Chosen. Covers invoices with no shipment round.
2. Add amount and due date to the shipment round invoice. Misses deposit and sample invoices.
3. Upload an invoice list file. No such file exists today.

### Price list files (item 6)

1. **A file box per factory, with history, apart from the catalogue import.** Chosen. Works for every factory, not just the nine with a profile.
2. Also run the catalogue import on upload. Only nine factories, and mixes two jobs.
3. Typed condition fields. More typing for little gain now; credit days alone is typed, because item 3 needs it.

### Where it shows

1. **Dashboard cards plus one page with tabs.** Chosen. One menu item, quick look on a phone, full detail one tap away.
2. Everything on the dashboard. Too long on a phone.
3. One page per group. Five menu items.

### Alerts

Ploy chose dashboard highlight plus a bell notice and an email 3 days before each due date.

## Rationale

The design keeps each request item as its own slice so the team gets value from week one (factory files, then invoices) while the two bank file slices wait for samples. T1 carries the shared pieces (page, policy, summary endpoint, dashboard card row) because it has no outside dependency, so a mistake in the shell is found on the smallest slice.

New tables sit in the `sales` schema next to shipment rounds rather than in a new schema, to follow what is there. `price_catalog.factories` gets the credit days column because shipment rounds already point at it; the legacy `sales.factory_config` is left alone.

Bank file lines are stored per upload and never edited. A daily file is a snapshot, so keeping each upload whole makes "what did the bank say on that day" answerable and makes a wrong upload fixable by uploading again. Reminders dedupe on bank plus reference, so a debt that appears in every daily file is reminded once.

Rates go in a new table, not `sales.fx_rates`, because that table is one row per currency for pricing and is read by the price engine; mixing daily bank rates into it would change quoted prices.

The open questions in `index.md` (Follow-up) are the ones only Ploy or the requester can answer. Each has a recommended answer so the build is never blocked by them, except T3 and T4, which truly need a sample file.

## Code map (read from `origin/develop` at 43f9f0c59)

- Price import: `catalog/importer/PriceImportController` (`/api/price-import`, gate ceo or import), `PriceImportService`, `ImportEngine` (Apache POI).
- Factories: `price_catalog.factories` (V40, moved in V42; email and unit in V163).
- Files: `attachment/FileStorageService` (`store`, 10 MB cap `app.uploads-max-bytes`, MIME allowlist), table `hr.file_attachment`.
- Rates: `pricing/FxRateRepository`, `pricing/BotFxFetchService` (scheduled 18:00 Bangkok, 10 minute manual cooldown), `pricing/FxRateController`.
- Shipment rounds: `importrequest/ShipmentRoundService`, `sales.shipment_round`, `sales.shipment_round_document`.
- Import role: `auth/ImportStaff` (`ROLE = "import"`); dashboard branch in `App.jsx` renders `features/dashboard/ImportOverview.jsx`.
- Reminder job pattern: `paymentreminder/PaymentReminderJob`. Notices: `notification/NotificationService`, `NotificationEmailService`.
- File reader pattern: `salesboard/receipts/ReceiptFileParser` (CSV and XLSX).
- Highest migration on `origin/develop`: V272. Take the next free number when each slice is built.

## References

No external references. Sources are the request text and the code above.
