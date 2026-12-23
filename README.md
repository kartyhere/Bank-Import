# Bank Receipt Check

A small Windows app that checks a day's bank credits against the receipts already entered in Tally Prime.
It reads Tally over its XML server, and can post the receipts that are not in Tally yet, after a preview. It only ever
creates new receipt vouchers; it never changes or deletes anything, and never creates ledgers or voucher types.
Every read of Tally asks for one date, never a range.

**Latest version: 0.24.0** (23 Dec 2026). `CHANGES.md` lists what changed in each version, newest first.

## Download and first start

Open the repo's **Releases** page and download `Bank-Receipt-Check-<version>.exe` from the newest release. It is a
portable Windows app: no installer, just run it. A new version keeps your settings, rules and pages.

1. **License key.** On a new computer the app asks for a license key (it starts with BRC-; ask Karthik for one). The
   key is checked online once and then locked to that computer. After that the app checks the key online at each
   start and keeps working offline for up to 7 days. An update or reinstall on a computer whose key is still active
   never asks for the key again: the app finds it by itself (*Check again* on the key window does the same). A
   cancelled or ended key brings the key window back with the reason. The only internet use is this key check.
2. **Sign-in.** After the key, the app asks for a user name and password every time it opens. On a new computer the
   first person chooses them; a password needs 4 characters or more. After 5 minutes with no key, click or scroll it
   signs out on its own (never while a check, posting, reconciliation or file pop-up is running), and signing in again
   shows the page where it was. Settings › People adds and removes people and changes passwords; passwords are kept
   only as salted hashes, on this computer. After 5 wrong passwords in a row the sign-in waits 30 seconds.
   *Forgot password?* sets a new one with the license key active on this computer.

## Daily check

On start the app asks **which date you are entering** (today's date from the computer is shown). Each date has its own
page; ‹ › and *Change date* move between dates. The sidebar lists each bank account's daily check (SBI, the second
bank and any you add with *Add bank account*, up to 12), then **Several days**, **Bank reconciliation** and
**Settings**. Numbered steps 01 to 05 across the top show what comes next.

1. **Settings** (once): the Tally computer (default `127.0.0.1`), port (default `9007`), company (optional), and for
   each bank account: its name, Tally bank ledger, voucher type, last serial number used, the default ledger the
   entries go to, the default transaction type, whether the amount goes in the narration, and its rules. *Test
   connection* and *Load ledger names* help pick them. In Tally Prime: F1 Help › Settings › Connectivity, client/server
   set to "Both" or "Server" on that port.
2. **Upload statement** (`.xlsx`, `.xls` or `.csv`). The heading row is found wherever it is (SBI statements often have
   it on row 20). Statements whose table starts at an **S.NO** cell are read from that row, numbered rows only, up to
   CLOSING BALANCE. A file with one sheet per day (Axis) uses the sheet for the date being entered. Only credits are
   read. Every credit's Txn Date is compared with the date being entered; lines on other dates are flagged as a date
   issue and left out of the check. The statement's branch column is read too (SBI "Branch Code", Axis "Branch
   Name(SOL)").
3. **Rules by search.** Search the statement (e.g. `CHEQUE DEPOSIT`, `NEFT`, `CASH DEP`), choose where to look
   (Description and Ref No., Description only, or Ref No. only) and say what happens to every matching line:
   - send it to a chosen ledger,
   - set its transaction type,
   - add the Ref/Cheque no. or the branch to the narration,
   - don't import it (for cheques already entered when they came in; a number must match as a whole number).

   Rules are saved for that bank account and used on every date. Each rule shows how many of the date's lines it
   catches, and one that catches every line is marked red. Remove a rule with its ×. Lines that match no rule get the
   defaults from Settings.
4. **Check with Tally**: works before a statement is uploaded too, listing the receipts already in Tally that day.
   With a statement it reads that day's receipts in the bank ledger (every voucher, not cancelled or optional, in
   which the bank ledger is debited) and matches each credit by UTR and amount (see UTR matching below).
   The page shows a summary (statement entries, Tally receipts, already in Tally and cleared, to import, to check,
   skipped) and a **UTR report** of every Tally receipt: UTR, Tally amount, statement amount, difference and result,
   with a note when the match came from the Ref No. column or the description. Entries already in Tally are marked
   cleared and are never imported. A **Last entry by serial number** panel shows the last voucher of the bank's voucher
   type, the way Tally's Display > Statistics lists it: serial no., date, amount, Cr ledger, UTR, narration.
5. **Save as Excel**: Summary, UTR report and the tabs below (plus Other dates when there is a date issue, and
   Skipped).
6. **Post to Tally**: reads Tally again and shows a preview with the Tally company it will post into (the one in
   Settings, or the only one open; with several open and none set, it stops). "Not entered" lines dated on the date
   being entered come ticked; "To check" lines come unticked, to tick only after checking them against the statement.
   Cleared, skipped and already-posted lines are never offered. Each line has a **Cr ledger** box and a **transaction
   type** box to change it for that line on that date ("Auto" shows what it would get on its own), and *Set for
   ticked* changes all ticked lines at once. *Select all* / *Unselect all*; serial numbers follow the ticked lines and
   the ticked count and total show above the table. Lines go in ledger by ledger, the default ledger first.
   The first time, the app asks you to confirm that Tally has the backup company open. Before anything is posted a
   pop-up sums it up: number of entries, total amount, the Tally company, Dr/Cr ledgers, and entries and amount per
   transaction type. A progress bar shows the count ("Posting 7 of 20 · 6 posted"). After posting the app reads the
   date back from Tally, shows which vouchers are in and the transaction type Tally kept, and marks those lines
   "Posted from this app". A second posting can't start while one is running.

## Several days

For a statement that holds more than one day: a workbook with one sheet per day, one sheet whose lines carry different
dates, or a mix. *Open statement* lists each date with its sheet, number of credit lines and total, and what that
date's page holds now. Nothing is saved until **Bring in ticked dates**: each ticked date's lines go onto that date's own
page, as if that day's statement had been uploaded there. A date that already has a statement for this bank comes
unticked. **Check each date with Tally** runs one date at a time and stops at the first that fails. **Post next date**
opens the earliest date that still has lines to post, with its own preview and confirmation.

## Bank reconciliation

Read only: nothing is written to Tally. Pick the bank, *Open statement* (`.xlsx`, `.xls` or `.csv`; money in and out
are both read), check the From and To dates (they start at the statement's own dates, 31 days at most) and press
*Reconcile with Tally*. Tally is read **one date at a time**, never a range. Opening and closing balances are not used.

- Left: the statement lines (date, description, ref/UTR, debit, credit). Right: Tally's bank ledger entries (date,
  voucher no. and type, ledger, narration shortened with the full text on hover, instrument no., Dr in, Cr out).
- Lines are matched automatically, in this order: cheque/ref number equals Tally's instrument number; the UTR is in
  the Tally narration; the same amount within 3 days, nearest first. Same direction and amount every time. Matched rows
  are greyed; click one to light up its pair on the other side. Unmatched rows have an orange edge.
- Filters on each side: description, ref/UTR, amount, in or out, matched or not; and on the Tally side voucher no.,
  ledger or voucher type, amount, narration.
- The check: how many statement rows are in Tally, and the statement's money in, money out and net total for the
  period next to Tally's for the same dates, with the difference, made up of the four unmatched groups (credits and
  debits in the bank not in Tally, receipts and payments in Tally not in the bank). *Show* filters a side to a group.
- *Save as Excel*: Reconciliation, Statement, Tally and Matched sheets.
- *Not in Tally BRS* on a Tally entry: its bank details have no payment mode, so Tally's own bank reconciliation
  leaves it out. Open it in Tally and save it once.
- *Go to entries* scrolls to the tables; *Hide summary* leaves only the tables until *Show summary*.

## Settings

- **Tally** and **one section per bank account** (see Daily check). A bank account can be removed after a check pop-up
  that says what goes.
- **Post as Inter Bank Transfer**: bank account and ledger pairs whose receipts are posted the way Tally saves an
  Inter Bank Transfer (every ledger that is itself under Bank Accounts, Bank OD or Bank OCC posts that way too).
- **UTR search**: each step of the search with a tick to turn it on or off, the labels that mean "the number after
  this word is a UTR" (UTR, UTR NO, UTR NUMBER, REF NO and RRN are built in), and words that mean "the number after
  this word is not a UTR" (for example MOB or A/C). A try box takes a narration or a pasted statement line and shows
  every number it tries.
- **Save and load filters**: puts every bank account's rules, the UTR labels and the Inter Bank pairs into one file,
  and loads them back (for example on another computer). Loading shows what it would add or change first. The file
  holds no Tally connection, serial numbers, license, people, passwords or colours.
- **People** (sign-in) and **Colours**: Graphite (the default), Black, Blue and green, or Custom (background, primary
  and highlight colours, with every text colour worked out to stay readable). The top bar switches light and dark.
  Kept on this computer.
- **Tools**: *Compare two vouchers* (read only: lists every field that differs between two vouchers of a date, the
  likely cause first) and *Fix receipts posted earlier* (only receipts this app posted).

## The receipt voucher

Same as entering it by hand: voucher type and date (the date being entered), Dr the bank ledger, Cr the line's ledger
(picked on the line, else a rule, else the default in Settings; no bill-wise details, or the whole receipt On Account
for a ledger kept bill by bill), the amount, bank allocation with the line's transaction type and instrument date =
the statement's Txn Date (instrument number and bank name left blank), narration = the statement description plus
"Rs. 1,500.00". Whether the amount goes in is set for each bank account in Settings, and can be changed for one
date in the posting preview (*Add the credited amount to the narration on this date*); that date keeps the choice. No
name on receipt.

- **Transaction type**: picked on the line in the preview, else set by a rule, else Inter Bank Transfer (when the line
  posts that way), else the default in Settings.
- Rules can add "Ref No." and the statement's reference or cheque number, and "Branch" and the statement's branch,
  after the description and before the amount. Cash deposits have no UTR, and each branch makes one cash deposit a
  day, so the branch tells which payment it was.
- **Inter Bank Transfer**: when the bank account and the line's ledger are listed in Post as Inter Bank Transfer, or
  that ledger is itself a bank ledger in Tally, the line is posted as Tally saves it: Inter Bank Transfer, RTGS when the
  statement line says RTGS and NEFT otherwise, with that ledger as payment favouring and bank party. Posted any other
  way, Tally leaves such a receipt out of its bank reconciliation until it is opened and saved again.

**Serial number**: it comes from the voucher type, not the bank ledger. If the voucher type uses Automatic numbering in
Tally, the app sends no number and Tally numbers each receipt. Otherwise the app reads that voucher type's vouchers one
date per request, from today back (at least the last 5 dates, and up to 31 days back until it finds one), plus the
date being entered, and the next number is the highest one found plus one. The last serial in Settings is used only
when Tally has none in that time. Tally reserves no numbers while you check or preview. If the number changed between
the preview and Post, nothing is posted and the preview shows the new numbers to confirm again. A number Tally already
has for the voucher type is never sent. After posting, Settings keeps the last number used.

## UTR matching

The **UTR** of a statement line = the last six digits of the number after a UTR label (`UTR NO`, `UTR No.`, `UTR:`,
`UTR-` and the labels in Settings); if there is none, the last six digits of the longest run of digits in the
description. In Tally the six digits are looked for in the narration, the bank allocation's instrument number, the
voucher's Ref. No. and its bill names, as a number that is or ends with them.

When no Tally receipt with the same amount has that UTR, every other reference number in the description and in the
statement's Ref No. column is tried (a number after a "not a UTR" word is never taken).

## The tabs

| Tab | What is in it |
|---|---|
| Not entered | Credit has a UTR, and no Tally receipt that day has it. A note shows when Tally has a receipt for the same amount without the UTR. |
| To check | UTR found in Tally but the amount differs, or the credit has no usable UTR. |
| Entered (cleared) | Same UTR and same amount in Tally, or posted from this app and found in Tally. Never to be imported. |
| In Tally only | Receipts in the bank ledger that day that no credit matched. |
| Skipped (not imported) | Lines caught by a don't-import rule and not found in Tally, with the word that matched. |

## Build

Pushing to `main` runs `.github/workflows/build-windows.yml`: tests, then a portable
`Bank-Receipt-Check-<version>.exe` on the Releases page as `v<version>`. A commit with `[skip ci]` in its message
(like README-only changes) builds nothing.

Local: `npm ci`, `npm test`, `npm start`. Electron smokes (Linux), with `LICENSE_TEST_OFF=1 LOGIN_TEST_USER='TEST USER'`:
`xvfb-run -a node_modules/.bin/electron --no-sandbox --disable-gpu test/electron-smoke.cjs` and
`test/check-electron-smoke.cjs` (runs the whole flow against a fake Tally). Sign-in: `test/login-electron-smoke.cjs`
(with `LICENSE_TEST_OFF=1 LOGIN_TEST_IDLE_MS=4000`) and `test/license-login-electron-smoke.cjs` (own fake key server; run it again with `--restore`, `--reinstall` and `--update`).
