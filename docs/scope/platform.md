# Scope: Platform

Shared ground every other area stands on. Index: [index.md](index.md).

### 1. Sign in and sessions · existing · GA
Email and password sign in with a cookie session, forgot password, the temporary password that HR issues, and a limit on failed attempts. code in `hr/auth`, `features/auth`

### 2. Roles, permissions and view as · existing · GA
Nine roles, access policies per area, grant flags on a person (operator, read all sales, all sales documents), the self service lock on production builds, and read only view as. The Java service is the authority. code in `hr/auth`, `frontend/src/app/permissions.js`

### 3. Notifications and mail · existing
The bell in the app plus email through a chosen provider, including release notices and the month end attendance mail. code in `hr/notification`, `hr/mail`

### 4. Attachments and file storage · existing
Uploads kept on disk under the uploads folder, with access checked against the record they belong to. code in `hr/attachment`

### 5. Activity log and audit · existing
Who did what, and system errors, readable by an admin. code in `hr/activity`, `hr/audit`, `features/activityLog`

### 6. Feedback and What's New · existing
Staff send feedback from the portal and get mail when it is accepted or released. Each release has a What's New page with screenshots. code in `hr/feedback`, `features/whatsNew`

### 65. Photos and PDF on แจ้งปัญหา / ขอฟีเจอร์ · in-progress
Today a request is text only, so staff cannot show what they see on screen. Let the person who sends a request add photos or a PDF, and let the admin open them from the inbox. Files go through the shared upload store (feature 4), which already holds each file to 10 MB.
**Done when:** on a phone, a person can add a few photos or a PDF while writing a request, sees each file before sending and can remove it, and gets a clear Thai message when a file is too large, the wrong type or one too many. The admin opens each file from เรื่องที่แจ้งเข้ามา. Only the requesters and admins can open a file. A request with no file works as before.
- [x] Design it (spec): `/architect photos and PDF on แจ้งปัญหา` · spec [0035](../specs/0035-feedback-request-files.md)
- [x] Build it: `/develop photos and PDF on แจ้งปัญหา` · code in `hr/feedback`, `features/whatsNew/FeedbackFiles.jsx`, `utils/shrinkImage.js`
  - [x] Prototype on the GL&R design canvas, approved by the owner (AC-1, AC-8)
  - [x] Thin thread with its rules: table, upload, open, previews in ที่ฉันแจ้ง and the inbox (AC-4, AC-6, AC-7, AC-8, AC-9, AC-12)
  - [x] The form: pick, preview, shrink, request first then files (AC-1, AC-2, AC-3)
  - [x] Remove a file, and bells for later adds (AC-5, AC-10, AC-11)
- [x] Verify it: `/check verify photos and PDF on แจ้งปัญหา`
- [x] Test it: `/test photos and PDF on แจ้งปัญหา`

### 7. Document rendering · existing
Fills the real company `.xls` forms and turns them into PDF with the licensed Thai fonts. Used by quotations, deposit notices, invoices and payroll. code in `hr/common`, `backend/src/main/resources/templates`

### 8. Mock mode and demo data · existing
The whole API can run in the browser for quick checks, and a demo profile seeds one sign in per role for the real backend. code in `frontend/src/api/mockApi.js`, `backend/src/main/resources/db/migration-demo`

### 9. Deploy and operations · existing
Vercel builds the site from `main`. The backend image, database, backups and the maintenance page are run from the office server by the deployer. code in `ops/onprem`, `scripts`, `.github/workflows`
