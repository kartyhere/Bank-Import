# Bank Receipt Check

A small Windows app that checks one day's bank credits against the receipts already entered in Tally Prime.
It reads Tally over its XML server, and can post the receipts that are not in Tally yet, after a preview. It only ever
creates new receipt vouchers; it never changes or deletes anything, and never creates ledgers or voucher types.

## Use

On start the app asks **which date you are entering** (today's date from the computer is shown). Each date has its own
page; ‹ › and *Change date* move between dates. The sidebar has the sections: **Daily check** (the date's page),
**Bank reconciliation** and **Settings**.

1. **Settings**: Tally computer (default `127.0.0.1`), port (default `9007`), company (optional), the Tally bank
   ledger for SBI and for the other bank, and for posting, per bank: voucher type, last serial number used, the ledger
   the entries go to and the default transaction type for the bank allocation. *Test connection* and *Load ledger names* help pick them.
   In Tally Prime: F1 Help › Settings › Connectivity, client/server set to "Both" or "Server" on that port.
2. **Upload statement** on the date's page: pick the bank, then the day's statement (`.xlsx`, `.xls` or `.csv`). The heading row is found
   wherever it is (SBI statements often have it on row 20). Statements whose table starts at an **S.NO** cell
   (Transaction Date, Particulars, Amount with Debit/Credit, as in BOH's suspense tracker) are read from that row,
   numbered rows only, up to CLOSING BALANCE. A file with one sheet per day (Axis) uses the sheet for the date being
   entered; the reconciliation joins all its sheets. Only credits are read; debits are left out. Every credit's Txn Date is compared with the date being entered;
   lines on other dates are flagged as a date issue and left out of the check.
   After upload, **search the statement** (e.g. `CHEQUE DEPOSIT`, `NEFT`), pick a transaction type and press
   *Set for these lines*: every line that matches gets that type. The rule is saved for that bank and used on every
   date; lines that match no rule get the default from Settings. Each line's type shows in the table and the preview.
   Remove a rule with its ×. There is no editing line by line.
3. **Check with Tally**: works before a statement is uploaded too, listing the receipts already in Tally that day.
   With a statement it reads that day's receipts in the bank ledger (every voucher, not cancelled or optional, in
   which the bank ledger is debited) and matches each credit by UTR and amount.
   The page then shows a summary (statement entries, Tally receipts, already in Tally and cleared, to import, to check)
   and a **UTR report** of every Tally receipt: UTR, Tally amount, statement amount, difference, result.
   Entries already in Tally are marked cleared and are never to be imported.
   A **Last entry by serial number** panel shows the last voucher of the bank's voucher type (the one in Settings),
   whichever ledger it uses, the way Tally's Display > Statistics lists that voucher type: serial no., date, amount,
   Cr ledger, UTR, narration. It shows in the posting preview too, so you can see where numbering continues from.
4. **Save as Excel**: Summary, UTR report and the four tabs below (plus Other dates when there is a date issue).
5. **Post to Tally**: reads Tally again and shows a preview with the Tally company it will post into (the one in
   Settings, or the only one open; with several open and none set, it stops). "Not entered" lines dated on the date
   being entered come ticked; "To check" lines come unticked, to tick only after checking them against the statement.
   Cleared lines and lines posted before are never offered. Untick any to leave out (*Select all* ticks every ready
   line, *Unselect all* clears them; serial numbers follow the ticked lines and the ticked count and total show above
   the table), then *Post*. The first time, the app asks you to confirm that Tally has the backup company open. After posting it reads
   the date back from Tally and shows which vouchers are in. Before anything is posted a pop-up sums it up: number of
   entries, total amount, the Tally company, Dr/Cr ledgers, and entries and amount per transaction type. A progress bar
   shows the count while checking with Tally and while posting ("Posting 7 of 20 · 6 posted").

## Bank reconciliation

Read only: nothing is written to Tally. Pick the bank, *Open statement* (`.xlsx`, `.xls` or `.csv`; money in and out
are both read, with the balance column when there is one), check the From and To dates (they start at the statement's
own dates, 31 days at most) and press *Reconcile with Tally*. Tally is read **one date at a time**, never a range.
Opening and closing balances are not used.

- Left: the statement lines (date, description, ref/UTR, debit, credit). Right: Tally's bank ledger entries (date,
  voucher no. and type, ledger, narration shortened with the full text on hover, instrument no., Dr in, Cr out).
- Lines are matched automatically, in this order: cheque/ref number equals Tally's instrument number; the UTR is in
  the Tally narration; the same amount within 3 days, nearest first. Same direction and amount every time. Matched rows
  are greyed; click one to light up its pair on the other side. Unmatched rows have an orange edge.
- Filters on each side: description, ref/UTR, amount, in or out, matched or not; and on the Tally side voucher no.,
  ledger or voucher type, amount, narration.
- The check: how many statement rows are in Tally, and the statement's money in, money out and net total for the
  period next to Tally's for the same dates, with the difference. The difference is made up of the four unmatched
  groups (credits and debits in the bank not in Tally, receipts and payments in Tally not in the bank), each with its
  count and amount. *Show* filters a side to that group.
- *Save as Excel*: Reconciliation, Statement, Tally and Matched sheets.
- *Not in Tally BRS* on a Tally entry: its bank details have no payment mode, so Tally's own bank reconciliation
  leaves it out. Receipts posted by versions before 0.9.8 look like this; open each in Tally and save it once.
- The two tables are one screen tall: scroll down and the summary moves up out of view. The mouse wheel over a table
  brings it fully into view first, then scrolls inside it. *Go to entries* scrolls straight there; *Hide summary*
  leaves only the tables until *Show summary*.

**Compare two vouchers** (Settings, read only): reads one date's vouchers of a type from Tally and lists every field
that differs between two of them, the likely cause first. Made for receipts missing from Tally's own bank
reconciliation: compare one posted by the app with one opened and saved again in Tally. *Save as text* keeps it all.

**Theme**: Day (light, the default) or Night (dark), switched at the bottom of the sidebar and remembered on this computer.

## The receipt voucher

Same as entering it by hand: voucher type and date (the date being entered), Dr the bank ledger, Cr the ledger from
Settings (usually Suspense; no bill-wise, Agst Ref or On Account details), the amount, bank allocation with the
line's transaction type (search rule, else the default in Settings) and instrument date = the statement's Txn Date (instrument number and bank name left
blank), narration = the statement description plus "Rs. 1,500.00" (switch the amount off in Settings). No name on receipt.
For lines found by a search set with *Add Ref/Cheque no. to narration*, the narration also carries "Ref No." and the
statement's reference or cheque number, after the description and before the amount.
For lines found by a search set with *Add branch to narration*, the narration also carries "Branch" and the
statement's branch (SBI "Branch Code", Axis "Branch Name(SOL)"), after the reference and before the amount. Cash
deposits have no UTR, and each branch makes one cash deposit a day, so the branch tells which payment it was.
When the bank account and the ledger the entries go to are listed in Settings › Post as Inter Bank Transfer, or that
ledger is itself a bank ledger in Tally (under Bank Accounts, Bank OD or Bank OCC, directly or through sub-groups),
every line is posted as Tally saves it: Inter Bank Transfer by NEFT, with that ledger as payment
favouring and bank party. Posted any other way, Tally leaves such a receipt out of its bank reconciliation until the
voucher is opened and saved again.

**UTR search in Tally narration** (Settings): a Tally receipt carries a statement line's UTR (its last 6 digits)
when its narration or instrument number has either a number after a label ("UTR :97612"; 6+ digits must end with the
6, 4 or 5 digits must be the end of them) or any number of 6+ digits ending with the 6. Labels UTR, UTR NO, UTR
NUMBER, REF NO and RRN are built in; add your own there, and try a narration to see what is found.

**Serial number**: it comes from the voucher type, not the bank ledger. If the voucher type is set to Automatic
numbering in Tally, Tally numbers it. Otherwise the next number is the voucher type's last number in Tally plus one.
The app reads that voucher type's vouchers one date per request, from today back to the latest date that has one (up
to 31 days back), plus the date being entered, and takes the highest number in the form the latest ones use. Only the
voucher number, date, narration and ledger lines are read. The last serial in Settings is used only when Tally has no
voucher of that type in that time. Tally reserves no numbers while you check or preview. If the number changed between the preview and pressing
Post, nothing is posted and the preview shows the new numbers to confirm again. A number Tally already has for the
voucher type is never sent.
After posting, Settings keeps the last number used.

## The four tabs

| Tab | What is in it |
|---|---|
| Not entered | Credit has a UTR, and no Tally receipt that day has that UTR. A note shows when Tally has a receipt for the same amount without the UTR. |
| To check | UTR found in Tally but the amount differs, or the credit has no usable UTR. |
| Entered (cleared) | Same UTR and same amount in Tally. Cleared: never to be imported. |
| In Tally only | Receipts in the bank ledger that day that no credit matched. |

**UTR used for matching** = the last six digits of the number after `UTR NO` (also `UTR No.`, `UTR:`, `UTR-`); if
there is none, the last six digits of the longest run of digits in the description. In Tally the six digits are looked
for in the voucher narration and the bank allocation's instrument number, as a number that is or ends with them.

## Build

Pushing to `main` runs `.github/workflows/build-windows.yml`: tests, then a portable
`Bank-Receipt-Check-<version>.exe` on the Releases page as `v<version>`.

Local: `npm ci`, `npm test`, `npm start`. Electron smokes (Linux), with `LICENSE_TEST_OFF=1 LOGIN_TEST_USER='TEST USER'`:
`xvfb-run -a node_modules/.bin/electron --no-sandbox --disable-gpu test/electron-smoke.cjs` and
`test/check-electron-smoke.cjs` (runs the whole flow against a fake Tally). Sign-in: `test/login-electron-smoke.cjs`
(with `LICENSE_TEST_OFF=1 LOGIN_TEST_IDLE_MS=4000`) and `test/license-login-electron-smoke.cjs` (own fake key server; run it again with `--restore`, `--reinstall` and `--update`).
