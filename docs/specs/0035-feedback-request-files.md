# 0035. Photos and PDF on แจ้งปัญหา / ขอฟีเจอร์

**Date**: 2026-12-26
**Status**: In Progress

## Summary

Today a request in แจ้งปัญหา / ขอฟีเจอร์ is text only, so staff cannot show what they see on screen. This spec lets the reporter add up to 5 photos or PDF files, while writing the request and afterwards for as long as it is still รอพิจารณา. Files are kept in the shared upload store on disk, linked to the request by one small new table, and only the requesters and admins can open them. The build starts with a prototype on the GL&R design canvas, then goes in thin slices from the database to the screen.

## Context

A request is created by `FeedbackService.submit` and stored in `hr.feedback_request`. It carries text, the page path and the screen size, and nothing else. Admins read it in เรื่องที่แจ้งเข้ามา (`FeedbackInbox.jsx`) and often have to ask the reporter for a screenshot through another channel.

The shared store (`FileStorageService`) already writes files to disk under the uploads folder and holds each file to 10 MB. The generic attachment endpoints in `AttachmentController` are tied to a งาน and its access rules, so they cannot hold a request's files. Other features (special money, payment slips) solve this with their own small link table and their own endpoints over the same disk store. Leave keeps its files inside the database instead.

Two facts from the code shaped the design. The store trusts the file type the browser reports and never looks inside the file. And the web server accepts one request of at most 12 MB (`APP_MAX_REQUEST_SIZE`), so several phone photos cannot travel in one send.

Most reports come from a phone, often on mobile data, and a phone photo is 4 to 8 MB. A screenshot can show private data, so who may open a file matters, and so does really removing a file the reporter sent by mistake.

## Requirements

**User stories**:
- As a staff member on a phone, I want to add photos or a PDF to my request so that the admin sees exactly what I see.
- As a reporter, I want to add or remove a file after sending, while nobody has decided yet, so that I can fix a wrong or missing screenshot.
- As an admin, I want to see the files at a glance in the inbox so that I can reproduce the problem without asking again.

**Acceptance criteria**:
- **AC-1**: In the form the reporter can pick up to 5 files (JPEG, PNG or PDF). Each picked file shows before sending (a small preview for a photo, a named chip for a PDF) and can be removed.
- **AC-2**: On send, the request text is saved first, then each file uploads one by one. If a file fails, the request is still sent, the form lists each failed file by name with the reason, and the reporter can add them again from ที่ฉันแจ้ง.
- **AC-3**: A photo of 1 MB or less goes as it is, so a tall screenshot stays readable. A larger photo is shrunk in the browser so its short side is at most 1600 px, and the original is kept when shrinking does not make it smaller. A PDF goes as it is.
- **AC-4**: While the request is `PENDING` (รอพิจารณา), the reporter can add files up to the limit of 5 and remove any file from ที่ฉันแจ้ง. Once the request is accepted or denied, the files can only be opened.
- **AC-5**: Removing a file asks for confirmation, then deletes its row and its file on disk. It is gone from the portal at once, and from the server backups after about 30 days.
- **AC-6**: A file that is too large, of the wrong type, empty, or one too many is refused with a clear Thai message, in the browser where possible and always on the server.
- **AC-7**: The server reads the first bytes of each file and refuses one that is not really a JPEG, PNG or PDF, whatever its name or reported type says.
- **AC-8**: On the request in ที่ฉันแจ้ง and in เรื่องที่แจ้งเข้ามา, a photo shows as a small preview and a PDF as an icon with its name. Tapping one opens it full size in a new tab.
- **AC-9**: Only the requesters of that request (the reporter and anyone added as ผู้ขอร่วม) and admins can open a file. Only the reporter can add or remove. Everyone else is refused.
- **AC-10**: Files sent together with the form ring no extra bell. Each file added later rings one bell for every active admin, with no email.
- **AC-11**: The accept, deny and release emails are unchanged and never carry or mention a file.
- **AC-12**: A request with no file works exactly as before.

## Options considered

### Option 1: A link table of its own over the shared disk store

A new table `hr.feedback_file` and three endpoints under `/api/feedback`, storing bytes through `FileStorageService.store` in a `feedback` folder.

**Pros**:
- Same pattern as special money and payment slips, so nothing new to learn or operate.
- Access rules live in `FeedbackService` next to the other request rules.

**Cons**:
- One more attachment table and one more set of upload endpoints in the codebase.

### Option 2: Reuse the generic attachment table and controller

Make `AttachmentController` and its table accept a request as a second kind of owner.

**Pros**:
- One table and one download route for every file in the portal.

**Cons**:
- That controller's access checks are all about a งาน and its scopes. Adding a second owner kind touches the most sensitive file code in the portal for a small feature.
- A mistake there could open sales files, which is a far worse failure than the one this feature could cause on its own.

### Option 3: Send text and files in one request

One multipart call creates the request and all its files, all or nothing.

**Pros**:
- One call, no half sent state.

**Cons**:
- Needs the request size cap raised from 12 MB to about 55 MB for every endpoint.
- One weak signal loses the text as well as the photos, and it gives nothing for adding a file later.

## Decision

**Chosen option**: Option 1: A link table of its own over the shared disk store

Request files live in `hr.feedback_file`, are stored on disk through `FileStorageService`, and are uploaded one file per call after the request exists.

**Implementation skills**: none installed for Spring, Flyway or React (declined in `AGENTS.md`). Follow `backend/AGENTS.md`, `frontend/AGENTS.md` and the shared components in `frontend/src/components/common`.

Smaller calls made in this spec:

| Call | Pick | Why | Runner up |
|---|---|---|---|
| How previews load | The browser fetches the stored photo itself as a blob (raw bytes), only when the card scrolls into view, held in the query cache under a new key `queryKeys.feedbackFile(id)` and released when the card leaves the screen. A PDF is never fetched until tapped | Photos are small after shrinking, so no second copy is needed | Server made thumbnails |
| Where the shrink happens | A small helper `frontend/src/utils/shrinkImage.js` using the browser canvas, output JPEG at quality 0.85, with white painted behind transparent PNG areas | No new dependency, and no such helper exists yet | A resize library |
| How the bytes are stored | `FeedbackService` checks the file itself, then calls `FileStorageService.storeBytes`, not `store` | `store` trusts the browser's reported type and takes the disk extension from the user's file name | Change `store` for everyone |
| How a file opens | The existing `openBlobInTab` helper, moved from `features/tickets/delivery/deliveryRound.js` to `frontend/src/utils`. If the tab is blocked, show a message, never navigate the portal away | A tab opened after a wait is blocked on phones, and that helper already solves it | A plain link |
| If the browser cannot read a photo | Upload the original and let the server rules decide | The reporter is never stuck | Refuse in the browser |
| How "sent with the form" is known | The form adds `withForm=true` to its uploads, and the server honours it only in the first 10 minutes after the request was created | The reporter can at worst silence their own bell, and only briefly | A separate endpoint |
| Stored file type | The type found from the first bytes, not the one the browser reported | The stored type is what the download route serves | Keep the reported type |
| Extra upload rate limit | None | 5 files per request and 10 requests per hour already bound it | A per hour upload cap |
| Refusal for a stranger | 403 with the existing message `ไม่มีสิทธิ์เข้าถึงรายการนี้` | Same as the rest of `FeedbackService` | 404 |

## Rationale

The request feature already owns its rules in one service, and the store already does the hard part of writing files safely. A table of its own keeps the new access rule (requesters and admins) in the one place where "requester" is defined, and leaves the งาน attachment code untouched. That matters because a screenshot can hold private data, and the simplest rule to review is the safest.

Uploading one file per call is forced by two things in Context: the 12 MB request cap and phones on mobile data. It also gives the "add later while รอพิจารณา" flow for free, because the form and ที่ฉันแจ้ง use the same endpoint. Shrinking in the browser makes each call small enough that a failed photo is cheap to retry.

Checking the first bytes closes the one real gap found in the store, for the one place where admins routinely open files sent by anyone in the company.

## Feature design

**Data model sketch**

New table `hr.feedback_file`. One request has 0 to 5 files. `hr.feedback_request` does not change.

| Column | Type | Rule |
|---|---|---|
| `feedback_file_id` | BIGSERIAL | primary key |
| `feedback_id` | BIGINT NOT NULL | foreign key to `hr.feedback_request(feedback_id)`, indexed |
| `file_name` | TEXT NOT NULL | original name, cut to 255 characters, display only |
| `file_path` | TEXT NOT NULL | the path `FileStorageService.store` returned, under `feedback/<feedback_id>/` |
| `mime_type` | TEXT NOT NULL | CHECK in (`image/jpeg`, `image/png`, `application/pdf`) |
| `file_size` | BIGINT NOT NULL | CHECK above 0 |
| `uploaded_by` | BIGINT NOT NULL | foreign key to `hr.employee(employee_id)` |
| `uploaded_at` | TIMESTAMPTZ NOT NULL | DEFAULT now() |

The limit of 5 is enforced in the service, not by the database.

**State transitions**

No new state. File changes are allowed only while the request status is `PENDING`. In every other status the files are read only.

**API surface**

| Endpoint | Method | Key inputs | Key outputs | Auth | Key errors |
|---|---|---|---|---|---|
| `/api/feedback/{id}/files` | POST | multipart `file` (req), `withForm` optional `Boolean` | `FeedbackFile` | the reporter of `{id}` | 404 · 403 · 409 not `PENDING` or already 5 · 400 type, empty · 413 over 10 MB (Spring refuses it first, with its own text) · 503 store not writable |
| `/api/feedback/files/{fileId}` | GET | none | the bytes, `Content-Disposition: inline` with the name sent as UTF-8 (`filename(name, UTF_8)`), `X-Content-Type-Options: nosniff`, `Cache-Control: no-store` | a requester of the file's request, or an admin | 404 (also when the bytes are missing on disk) · 403 |
| `/api/feedback/files/{fileId}` | DELETE | none | 204 | the reporter of the file's request | 404 · 403 · 409 not `PENDING` |
| `/api/feedback/mine`, `/api/feedback` | GET | unchanged | `FeedbackDto` gains `files: FeedbackFile[]`, oldest first | unchanged | unchanged |

`FeedbackFile` is `{ id, fileName, mimeType, fileSize, uploadedAt }`. It never carries the disk path. Every other endpoint that returns a `FeedbackDto` (submit, decision, update, requesters) returns `files` too.

Errors are checked in the order shown: request or file not found, then not allowed, then wrong status or count, then the file itself.

The upload goes through `apiFetch` with the CSRF header (`X-XSRF-TOKEN`), as the other multipart calls in `hrApi.js` do, and throws an `ApiError` that carries the status and the server's message (the older `attachments.upload` throws a plain `Error`, do not copy that). The frontend reads a file by fetching it as a blob with credentials, the same idiom as `attachments.fileBlob`.

**Value sourcing**

| Action | Value produced / displayed | Source |
|---|---|---|
| Upload | who the reporter is | `hr.feedback_request.reporter_employee_id` compared with the session user |
| Upload | whether files may change | `hr.feedback_request.status = 'PENDING'`, read under a row lock |
| Upload | how many files exist | count of `hr.feedback_file` rows for the request, under the same lock |
| Upload | stored type | first bytes of the file: `FF D8 FF` is JPEG, `89 50 4E 47 0D 0A 1A 0A` is PNG, `%PDF-` is PDF |
| Upload | stored name (`file_name`) | the original file name from the multipart part, with control characters stripped, cut to 255 characters by code points with the existing `cut` helper, and `ไฟล์แนบ` when blank. A shrunk photo is renamed by the browser to end in `.jpg` |
| Upload | name on disk | `file` plus `.jpg`, `.png` or `.pdf` from the detected type, passed to `storeBytes("feedback", feedbackId, name, detectedMime, bytes)`. Never the user's name |
| Upload | empty check | `FeedbackService`, before `storeBytes` (which checks size but not empty) |
| Upload | size cap | `FileStorageService.maxUploadBytes()` (`APP_UPLOADS_MAX_BYTES`, 10 MB) |
| Upload | whether to ring | `withForm` input, honoured only when `created_at > now() - interval '10 minutes'`, computed by the database in the locking query. A send that takes longer than 10 minutes rings |
| Bell | who is told | `FeedbackRepository.activeAdminIds()` |
| Bell | text | type `FEEDBACK_FILE_ADDED`, subject `เรื่อง #<id> มีไฟล์แนบเพิ่ม จาก <reporter name>`, body the file name, link the same `LINK` constant the other request bells use, email body null |
| Open | who may read | `hr.feedback_requester` rows for the request, or `EmployeeAuthRepository.isAdmin` (already injected in `FeedbackService`) |
| Open | response type | `hr.feedback_file.mime_type` |
| List | `files` on each request | `hr.feedback_file` joined by `feedback_id`, ordered by `feedback_file_id` |
| Shrink | when and how far | only a photo above 1 MB, scaled so the short side is at most 1600 px, JPEG quality 0.85, phone rotation kept, white behind transparency. If the result is not smaller, the original is sent |
| Remove | which request and who | `hr.feedback_file.feedback_id`, then the request row locked `FOR UPDATE`, the file row read again (404 if gone), reporter check (403), `PENDING` check (409) |
| Remove | file cleanup | `FileStorageService.deleteOnCommit(file_path)` |
| Screens | whether to show add and remove | signed in user's id equals `item.reporterEmployeeId` and `item.status` is `PENDING`. `FeedbackTab` receives `user` from `WhatsNewPage` |

**Thai messages**

| Case | Message |
|---|---|
| Wrong type | `รองรับเฉพาะไฟล์ PDF, JPG หรือ PNG` (the store's existing text) |
| Too large | the store's existing size message |
| One too many | `แนบได้ไม่เกิน 5 ไฟล์ต่อเรื่อง` |
| No longer `PENDING` | `เรื่องนี้พิจารณาแล้ว เพิ่มหรือลบไฟล์ไม่ได้` |
| Too large, in the browser | `ไฟล์ใหญ่เกิน 10 MB` with the file name |
| Empty file | `ไฟล์ว่างเปล่า` (the store's existing text) |
| File row or bytes not found | `ไม่พบไฟล์นี้` |
| Removal failed | `ลบไฟล์ไม่สำเร็จ ลองใหม่อีกครั้ง` |
| Confirm removal | `ลบไฟล์นี้ใช่ไหม ลบแล้วกู้คืนไม่ได้` in the shared `ConfirmDialog` |
| New tab blocked | `เปิดไฟล์ไม่ได้ กรุณาอนุญาตให้เปิดแท็บใหม่` |
| Uploading | `กำลังแนบไฟล์ <k>/<n>` on the send button |
| Some files failed on send | `ส่งเรื่อง #<id> แล้ว แต่แนบไฟล์ไม่สำเร็จ <n> ไฟล์ เพิ่มอีกครั้งได้ที่ "ที่ฉันแจ้ง"`, followed by one line per failed file: its name and the server's reason, in the form's status box, not a toast |

**Key invariants**
- A request never has more than 5 files. The upload locks the request row (`SELECT ... FOR UPDATE`) before it counts.
- Files change only while the request is `PENDING`. An admin decision and an upload cannot both win, because both take the same row lock. The loser gets 409.
- The file is stored inside the `@Transactional` service method, not in the controller, and tied to the transaction with `FileStorageService.deleteOnRollback`, so a failed insert or a failed bell leaves no file behind.
- On delete, the row goes inside the transaction and `FileStorageService.deleteOnCommit` removes the file after commit. If the file cannot be removed, that is logged and the request still succeeds.
- The disk path never leaves the server.

**Security model**
- Add and remove: the reporter only, checked in `FeedbackService`, never in the mock API.
- Open: any requester of that request, or an admin. A signed in person who is neither gets 403.
- Files are served only through the checked route, with `nosniff` so the browser cannot guess another type and `no-store` so a private screenshot does not stay in the browser cache on a shared phone. The uploads folder is not served directly.
- No file travels by email.
- This repository is public: tests and screenshots use made up files only.

**Screen behaviour**
- Pick time: the browser checks type and count at once. Size is checked after shrinking for a photo, and at pick time for a PDF.
- Send: if saving the text fails, the text and the picked files stay and nothing uploads. If it succeeds, the uploads run inside the same send (the mutation's `mutationFn`), one by one, and the button stays busy. One failed file does not stop the rest. A 409 or 401 stops the loop. At the end the picked files are cleared and `feedbackMine` is refreshed. Closing the browser mid send loses the unsent files, which is accepted.
- Add and remove controls show only to the reporter on a `PENDING` request. A ผู้ขอร่วม sees the files without controls.
- A PDF is an icon and name chip everywhere and is fetched only on tap. A photo that fails to load falls back to the same chip.
- Mock API: keeps the real `File` in memory so previews work, adds `files: []` to the seeds and to `submit`, and mirrors the limit of 5, the `PENDING` rule, the reporter rule and the bell rule. The Java service stays the source of truth.

**Configuration required**

None. The existing `APP_UPLOADS_DIR`, `APP_UPLOADS_MAX_BYTES` and `APP_MAX_REQUEST_SIZE` are enough, because one call carries one file.

**Critical test scenarios** (few, added after the code)
- Happy path: the reporter uploads a JPEG and a PDF, both appear on `mine` and on the admin list, and both open, verifies **AC-2**, **AC-8**, **AC-12**
- Limits: a sixth file, a text file renamed to `.png`, and an upload after the request was accepted are each refused with the right message, verifies **AC-4**, **AC-6**, **AC-7**
- Permission: a ผู้ขอร่วม can open but not add or remove, and a stranger gets 403 on open, verifies **AC-9**
- Removal and bells: a removed file is gone from disk, a `withForm` upload rings nobody, a later upload rings each admin once with no email, verifies **AC-5**, **AC-10**, **AC-11**
- Frontend: the form shows, removes and counts picked files, and reports a failed file after send, verifies **AC-1**, **AC-2**, **AC-3**

## Build plan

Tracer Bullet: one thin thread through database, API and screen first, then thicken. Each slice is shown working in the real app before the next.

1. Prototype: new artboards on the GL&R Portal Prototype design canvas for the form with picked files, ที่ฉันแจ้ง with previews and the add and remove controls, and the inbox card, at phone and desktop width. Drawn on 2026-12-26 as board FB1 on the เมนู แจ้งเตือน เข้าสู่ระบบ page. Wait for the owner's approval before any code, satisfies **AC-1**, **AC-8**
2. Thin thread with its rules: migration for `hr.feedback_file` (next free number after the highest on `origin/develop`, agreed with the deployer), `POST /api/feedback/{id}/files` with the first bytes check, the limit of 5 under the row lock, the `PENDING` and reporter rules and the Thai messages, `files` on `FeedbackDto`, `GET /api/feedback/files/{fileId}`, and previews on ที่ฉันแจ้ง and in the inbox, with one add button for the reporter on a `PENDING` row. Add the methods to `hrApi.js` and `mockApi.js` and regenerate the digests in `docs/api/`, satisfies **AC-4**, **AC-6**, **AC-7**, **AC-8**, **AC-9**, **AC-12**
3. The form: pick, preview and remove before sending, the browser shrink helper, then request first and files one by one with the list of failed files, satisfies **AC-1**, **AC-2**, **AC-3**
4. Remove: `DELETE /api/feedback/files/{fileId}`, the confirm dialog and the remove control on ที่ฉันแจ้ง, digests regenerated, satisfies **AC-5**
5. Bells: `FEEDBACK_FILE_ADDED` for later adds, silent `withForm` uploads, the new type in the `NotificationBell.jsx` icon map and the mock, and a check that the emails are untouched, satisfies **AC-10**, **AC-11**
6. Add the few tests above and note the files in `docs/problem-requests/AGENTS.md` through `/sync`, satisfies **AC-12**

## Consequences

**Positive**:
- Admins see the problem without asking again, and the reporter can fix a wrong screenshot while nobody has decided.
- The งาน attachment code and its access rules are not touched.
- Uploads are small and each one can be retried alone, which suits a phone on mobile data.

**Negative / tradeoffs**:
- One more attachment table and set of upload endpoints to keep in step with the others.
- A request can exist with fewer files than the reporter meant, when an upload fails and they never retry.
- An admin who opens a new request within seconds may see it before its files arrive.
- One bell per later file is loud: five added photos ring every admin five times. A reporter could also add and remove a file repeatedly to ring bells. Accepted for an internal tool; grouping the bell is the fix if it becomes a nuisance.
- Shrinking loses detail on very large photos, and a shrunk PNG becomes a JPEG.
- The uploads folder grows. At most 5 files of 10 MB per request, in practice far less because photos are shrunk.

**Neutral**:
- One forward only migration that only adds a table. Reverting the code leaves the table unused and harmless.
- Files stay as long as the request does. Requests are never deleted today, so no cleanup job is needed.
- The uploads folder is in the nightly server backup, kept 30 days, so a removed file lives on there for that long.
- The database and the uploads are backed up separately, so a restore can bring back a file row without its bytes. The person then sees `ไม่พบไฟล์นี้`.

## Follow-up

- [ ] The first bytes check lives in the feedback code only. Leave, special money and งาน uploads still trust the browser's reported type. Worth its own small change.
- [ ] If admins find the per file bell too loud, group it to one bell per request per hour.
- [ ] After release, the มีอะไรใหม่ entry and any team mail need the owner's word, as `docs/problem-requests/AGENTS.md` says.
- [ ] An admin sees only เรื่องที่แจ้งเข้ามา on this tab, never the form, so an admin cannot send a request or attach a file today. Board FB1 draws both tabs for the admin. Left as it is, because it is a change to who sees the form, not to files.
- [ ] On the phone's การแจ้งเตือน page a bell shows only its body, so a file bell reads as the bare file name. That page drops the subject for every bell type. Worth showing the subject there.

**Decisions made during the build (2026-12-26)**, each one a local choice the spec left open:
- The scope row is feature 65, not 53. On `origin/develop` number 53 already belonged to the stock ledger.
- The migration is `V307__feedback_file.sql`.
- The remove confirmation is rendered on the page body (a React portal). Inside the tab panel the phone's bottom bar covered its confirm button, because the panel's fade makes a layer of its own.
- When a file cannot be fetched for opening, the message is `ไม่พบไฟล์นี้`. The spec named only the blocked tab message.
- After a 409 or 401 stops the send loop, every file not yet sent is listed as failed with that same reason.
- Files added later from ที่ฉันแจ้ง get the same browser checks and the same shrink as the form, and each failed file is listed by name under the request.
- The send button reads `ส่งเรื่อง`, as board FB1 draws it. While files upload it reads `กำลังแนบไฟล์ <k>/<n>`, and each picked file shows แนบแล้ว, กำลังแนบ or รอคิว.
- The mock API takes the file type from the browser, since it has no need to read bytes. The Java service reads the first bytes.
- A photo preview is released one minute after its card leaves the screen, not at once. Released at once, the same photo was fetched again on every scroll past it.
- A picked file cannot be removed once ส่งเรื่อง is tapped. The files are already on their way by then, so the row shows รอคิว in place of the remove button.
- A picture too long or wide for a phone's canvas (above 16 million pixels after the resize) is sent as it is, not shrunk. A phone would otherwise hand back a blank picture.
- The code review flagged that adding and removing a file in a loop rings the admins' bells without limit. No guard was added: this spec already accepts that under Consequences and rules out an extra rate limit. The grouping follow-up above is the fix if it happens.
- The stored display name is the last path segment of the name the browser sent, so a name with folders in it keeps only the file part.
