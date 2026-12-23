# 0.24.0 — Amount in the narration can be left out for one bank account on one date
- Some accounts on some days don't need the credited amount in the narration (karty, 23 Dec 2026). The posting preview
  now has a box, *Add the credited amount to the narration on this date*. It starts from that bank account's setting in
  Settings. Changing it updates every narration in the preview at once, and the choice is kept for that bank on that
  date only (also when the statement is uploaded again). Other dates and other accounts keep following Settings.
- Setting the box back to the account's setting makes the date follow Settings again. The preview's top line and the
  confirmation say whether narrations go in with or without the amount.
- Posting checks that the narrations go in the way the preview showed them; if not, nothing is posted.
- Matching, reports and reconciliation are unchanged: they never read the amount from the narration.

# 0.23.1 — The mouse wheel scrolls the page from anywhere around the entries table
- The page didn't scroll with the wheel over the top bar, the space under it, or the space left and right of the
  entries table (karty, 22 Dec 2026). Those were outside the part of the window that scrolls. The side space is now part
  of the page, and the wheel over the top bar or the space under it scrolls the page.
- Over the entries table (daily page, Several days, and the Check before posting table), scrolling down first brings
  the whole table into view, then scrolls the table, and at the table's top or bottom the page carries on, so the
  wheel gets you back up to Post to Tally without finding the scrollbar. Drawing 200 rows at a time is unchanged.

# 0.23.0 — UTR search you can see and change; rules for one statement column
- Why entries already in Tally were missed in the UTR report (karty, 22 Dec 2026): the app tried only one number per
  statement line, its "UTR", taken from the description alone. When the bank put the transfer's reference in the Ref
  No. column, or the description had a longer number (an account or phone number, which then became the UTR), the
  Tally entry that had the right reference never matched. In Tally it read only the narration and the bank details'
  instrument no., so a reference typed in the voucher's Ref. No. or as a bill name was never seen.
- Now, when no entry with the same amount has the line's UTR, every other reference number in the description and in
  the Ref No. column is tried. Tally's Ref. No. and bill names are read too. The UTR report says when a match came from
  the Ref No. column or the description.
- Settings › UTR search shows each step of the search, with a tick for each new place it looks (all on), and your
  rules: "the number after this word is a UTR" (the labels, as before) and new "the number after this word is not a
  UTR" (for example MOB or A/C, so a phone or account number is never taken). The try box takes a pasted statement line
  too and shows every number it tries.
- Rules by search can look in one column: Look in "Description and Ref No." (as before), "Description only" or "Ref No.
  only", beside the page's search box and in Settings when adding a rule. A word meant for the Ref No. column no longer
  catches descriptions. The column shows as a small tag on the rule.
- Save and load filters carries the new rules and ticks. Files from 0.21.0 and 0.22.0 still load.

# 0.22.0 — Several days in one statement
- A new section in the sidebar, Several days (under Import), for a bank statement that holds more than one day (karty,
  22 Dec 2026). It reads both layouts, and a mix of them: a workbook with one sheet per day, and one sheet whose lines
  carry different dates. Every line keeps its own date. A line that is on two sheets is kept once.
- Open statement lists each date with its sheet, number of credit lines and total, and what that date's page holds
  now. Nothing is saved until Bring in ticked dates. Each ticked date's lines then go onto that date's own page, as if
  that day's statement had been uploaded there, so the date check, the check with Tally and posting work as they do
  every day. A date whose page already has a statement for this bank is left unticked; ticking it replaces that
  statement, and lines posted from it stay marked as posted.
- Check each date with Tally runs one date at a time, each finished before the next starts, with the same one-date
  requests as the daily check and a short pause between dates. It stops at the first date that fails, so a Tally that
  stopped answering isn't asked again and again.
- Post next date opens the earliest date that still has lines to post, on its own page, with its own preview and
  confirmation. Each date is posted on its own run, with its own date, and serial numbers go up with the dates. When
  the preview closes the section comes back, ready for the next date.
- The daily Upload statement is unchanged.

# 0.21.0 — Save filters to one file and load them back
- Settings > Save and load filters (karty, 22 Dec 2026): Save filters to a file puts every filter into one file, and
  Load filters from a file brings them all back with one import, for example on another computer or after a reinstall.
  The Rules box on the page has a Save or load filters button that opens it.
- In the file: each bank account's name and Tally bank ledger, and its rules by search (send to ledger, transaction
  type, Ref/Cheque no. and branch in the narration, don't import), plus the UTR labels and Inter Bank Transfer pairs.
  Not in the file: the Tally computer, port and company, voucher types, serial numbers, default ledgers and types, the
  license, people and passwords, and colours.
- Loading shows what it would add or change and saves only on Load these filters. It adds to the filters already
  there and keeps them; a rule with the same text takes the file's ledger or type. Bank accounts are matched by name,
  then by Tally bank ledger; one never set up takes the file's name and ledger; otherwise one is added.

# 0.20.1 — No license key asked on an update or reinstall while it's active, any password of 4 or more, smoother pages
- An update or reinstall on a PC in use never asks for the license key while the key is active (karty, 21 Dec 2026:
  Key Admin shows a key only once). The app checks the key online at each start and goes straight to sign-in. Only a
  new PC, or a key that has ended or been cancelled, asks for a key.
- Setting sign-in up never asks for the license key any more (it asked a second time after an ended key was
  replaced). A copy of the people who can sign in (no passwords) is kept beside the license, so deleting the people
  file alone brings them back instead of a new setup. Deleting both files starts sign-in from scratch.
- Passwords: any 4 characters or more, only numbers, only letters or a mix.
- After posting, the preview's table and its list of every ledger name were kept in the page and slowed typing and
  drawing (with 20,000 ledgers the page held twice as much). They are let go when the pop-up closes.
- Scrolling: the big table is drawn as its own layer, so scrolling the page doesn't redraw every row (karty: scrolling
  lagged after an import). Not reproduced on the test computer, which scrolled smoothly before and after.

# 0.20.0 — Readable hover everywhere, and colour choices (Black, Blue and green, Custom)
- In light mode the open tab (UTR report, when the page opens) was white text on a white tab, so it looked blank; in
  dark mode a tab's count went dark on dark when the mouse was over it, and the sidebar's ! badge did the same (karty,
  21 Dec 2026: "when hover happens everything turns to white, and vice versa"). The open tab now stays dark with light
  text in light mode, and counts and badges inside a hovered or open item take that item's colours.
- UTR report rows that don't match: every text in the row (UTR "none", the result) is now dark red on the red row in
  light mode, and light red in dark mode, so it reads clearly with or without the mouse over it. The name under
  "Signed in as" was dark on the dark sidebar in light mode; it is light now. The red Remove buttons' text is dark in
  dark mode.
- Settings › Colours (under This computer): Graphite (the standard look, still the default), Black, Blue and green
  (blue-black with light green buttons in dark, light blue in light), and Custom. Each but Custom has light and dark,
  and the top bar button still switches them. Custom takes three colours: background, primary (main buttons, the open
  tab, the section you're on) and highlight (rows under the mouse, picked rows, links, the search box, the next step).
  Light or dark follows the background, and every text colour is worked out so it reads on what you picked. A
  preview table shows a normal, a picked and an unmatched row. The choice shows at once, is kept on this computer,
  and also colours the sign-in and license windows.
- Tests: every text on the page, in Settings, the posting pop-ups and the reconciliation is measured against what is
  behind it in 11 colour sets, at rest and with each row, button, tab and sidebar item hovered (at least 4.5:1, or
  3:1 for large text). 20,000 random custom colour sets are checked the same way.

# 0.19.3 — The check before posting fits the window
- On a laptop-height screen the posting pop-up was taller than the window, so its table and the Post button were cut
  off (karty, 21 Dec 2026; since the 0.18.0 look). Now its heading and the Close and Post buttons always stay in view,
  and everything between them scrolls inside the pop-up. The "Post to Tally?" summary works the same way.
- The cursor starts on the first thing to do: the backup tick on a first posting, else the Post button.

# 0.19.2 — Finds this computer's license key by itself, and checks it online at each start
- When the license file on a computer was deleted, the app asked for the key again (karty, 21 Dec 2026). Now it
  asks the key server whether a key is already active on this computer, with nothing typed, and opens if one is.
  The key text never comes back from the server, only a license that works on this computer.
- Each start checks online once, in the background, that the key is still active. A cancelled or ended key brings
  the key window up at once with the reason; offline, the app opens as before (up to 7 days).
- The key window has Check again, to look for this computer's key online without typing it.
- Setting sign-in up again after a key found this way still asks for the license key (0.19.1's protection); the key
  typed is checked with the key server once and then kept.
- Needs the key server update first: re-run the SQL file and redeploy the license function (AuthApp docs/SETUP.md).

# 0.19.1 — Deleting a file no longer skips the sign-in
- If the file that keeps the people who can sign in was deleted or damaged, the app went back to first-time setup, so
  anyone at the computer could choose a new user name and password (found by the weekly security check, 21 Dec 2026).
  Setting up again now needs the license key activated on this computer. A new computer, where the key was typed just
  before, still sets up the first person without typing it twice.

# 0.19.0 — Sign-in after the license key, and a sign-out after 5 minutes without use
- After the license key, the app asks for a user name and password every time it opens (karty, 21 Dec 2026). On a new
  computer, the first person chooses them. A password needs at least 4 characters, with letters and a number or symbol
  (like ab12): it only keeps out people who shouldn't use the app.
- After 5 minutes with no key, click or scroll in the app, it signs out on its own and shows the sign-in window. It
  never signs out while a check, posting, reconciliation or file pop-up is still running. Signing in again shows the
  page where it was. The sidebar shows who is signed in, with a Sign out button. Closing the sign-in window closes the app.
- Settings › People: add someone, change a password, remove someone (not yourself, not the last person). People are kept
  on this computer only, with each password stored only as a salted hash (scrypt). After 5 wrong passwords in a row the
  sign-in waits 30 seconds.
- Forgot password? on the sign-in window sets a new password with the license key activated on this computer.
- The license key window has the same block look as the rest of the app, and follows the app's light or dark theme.

# 0.18.0 — Settings for each bank account, add bank accounts, a ledger per line for every bank, a new look
- Each bank account has its own settings (karty, 19 Dec 2026): name, Tally bank ledger, voucher type, last serial,
  default ledger, default transaction type, the amount in the narration and the Inter Bank tick, and its own rules.
  Settings now has a list on the left: Tally, then one section per bank account, then the settings for every bank
  (Inter Bank Transfer pairs, UTR search) and the tools (compare two vouchers, fix receipts).
- Bank accounts can be added (sidebar or Settings: Add bank account, with its name and Tally bank ledger) and removed
  (in its Settings section, after a check pop-up that says what goes). Up to 12. SBI and the second bank keep their
  settings, pages and posted records as they were.
- Every bank account can send lines to chosen ledgers, as Axis Bank could: by search on the page (Send to this ledger),
  by rules in Settings, or one line at a time in the posting preview. Lines go ledger by ledger, the default first.
  SBI lines now get RTGS as the transfer mode when the statement line says RTGS (as Axis did), else NEFT.
- One rule editor per bank in Settings: text in the statement line, then what happens (send to ledger, set transaction
  type, add Ref/Cheque no. or branch to the narration, don't import).
- Each rule on the page shows how many of the date's lines it catches, and one that catches every line is marked red
  (karty: a keyword found in every line put the Ref No. in every SBI narration).
- Lines this app posted no longer stay under To check or Not entered (karty: posted To check lines looked as if they
  still had to be entered). A line the app posted is cleared once Tally shows the voucher number it was given (or,
  with automatic numbering, the same amount and its description at the start of the narration), marked "Posted from
  this app". If Tally does not show it, the line stays where it was, marked "Posted as …".
- UTR report: a row that does not match is dark red with a red edge and its result in bold (karty: the light red was
  hard to see).
- New look, karty's shared block design (as BOH and CSD Receipt): numbered steps 01 to 05 across the top, with the next
  step marked and what each does; step 3 is a highlighted panel (A: search the statement, B: what happens to the
  matching lines) whose boxes light up once the search finds lines; the Cr ledger and transaction type cells set by a
  rule are tinted. Dark theme by default; the light theme has a dark sidebar, top bar, table headers and section bands,
  darker labels and white text boxes (karty: the light theme was too white). Fonts: Inter, Archivo, Geist Mono
  (bundled, SIL OFL) in place of Poppins.
- Fix receipts posted earlier, when every line of a bank posts as Inter Bank Transfer, only takes receipts this app
  posted (their bank line carries the app's own name), so receipts entered by hand stay untouched.

# 0.17.8 — After posting, each line shows the transaction type Tally kept
- The posted list now has a Transaction type column with the type sent for each voucher. The read-back from Tally
  (still one date) also asks for the type Tally kept on the bank line; when it differs from the one sent, the line
  says "Tally kept …" and the message above the list says so (karty, 17 Dec 2026: Cheque lines went in as fund
  transfers). Includes everything in 0.17.7.

# 0.17.7 — Your transaction type wins, and each line's type can be changed before posting
- Lines given a transaction type by search on the page (for example Cash) went in as Inter Bank Transfer whenever the
  bank was ticked for Inter Bank or the line's ledger is a bank account: the Inter Bank rule replaced the type set by
  search (karty, 17 Dec 2026, "To check" lines set to Cash that had to be deleted in Tally by hand). Now the order is:
  a type picked on the line in the Post to Tally window, then a type set by search, then Inter Bank Transfer, then
  the default in Settings. Only a line that ends up as Inter Bank Transfer gets the transfer mode and bank party.
- The Post to Tally window has a transaction type box on every line ("Auto" shows what the line would get on its own)
  and a "Set for ticked" box for all ticked lines at once. A pick is kept for that line on that date until it is posted,
  and posting refuses if a ticked line's type is not the one the window showed.
- A line with no transaction type no longer stops the preview: it shows unticked until a type is picked for it.
- The last receipt number is now looked for over the last 5 dates, not 10 (one date per request).

# 0.17.6 — Tally no longer freezes when the posting preview opens
- From 0.17.4, opening the posting preview (Post to Tally) asked Tally in one request which receipt numbers it already
  had anywhere in the financial year. On a real company Tally stopped responding on it (karty, 17 Dec 2026). That
  request is gone: every read of Tally is one date again.
- To keep clear of numbers entered by hand on earlier dates, the last number is now the highest receipt number of the
  voucher type over the last 10 dates (one date per request, from today back), not only on the latest date with
  receipts. A hand entry dated more than 10 days back with a higher number is still not seen.

# 0.17.5 — Long lists draw quickly, and a long day can be posted
- The page drew every row of a list at once. A statement of 2,000 lines held the page for about 0.3 to 0.4 seconds on
  the test computer each time it was drawn (opening it, searching, switching tabs or sections), longer on a slower
  computer. Lists now show 200 rows and add the next 200 as you scroll down: the same statement now takes about 0.06
  seconds. Amounts are also formatted faster.
- A day with more than about 380 lines to post could not open the posting preview (the check for receipt numbers
  already in Tally refused more than 400 numbers). The numbers are now checked 100 at a time.
- Each preview and each posting read the full ledger list from Tally two or three times; it is now read once.
- Measured with made-up statements of 2,000 lines for both banks, 4,000 ledgers and 100 receipts posted for each
  bank: nothing keeps running after posting, and the page stays smooth when idle, scrolling or switching banks.

# 0.17.4 — Posted receipts never take a number Tally already has
- Two receipts in Tally had the same number, one posted by the app and one entered by hand (karty, 16 Dec 2026). The
  app took the last number from the latest date that has receipts of the voucher type (and the posting date), so a
  receipt entered by hand on an older date with the next number was not seen, and Tally, numbering Manual without
  Prevent duplicates, took the same number again.
- Before showing the preview, the app now asks Tally which of the next numbers the voucher type already has anywhere in
  the financial year, and numbers after the highest of them. The preview says which numbers were found and on which
  dates. Posting refuses any of those numbers. If Tally cannot answer, nothing is planned or posted.
- With Automatic numbering on the voucher type in Tally, the app sends no number and Tally numbers each receipt itself.

# 0.17.3 — Every Axis Bank line goes in as Inter Bank Transfer, so all of them reach Tally's bank reconciliation
- Axis receipts to ledgers other than the default one still missed Tally's bank reconciliation until saved again in
  Tally. Tally's before and after of one saved again (karty, 16 Dec 2026): the transaction type became Inter Bank
  Transfer, the transfer mode NEFT, and the bank party name was filled in.
- With the second bank's Post as Inter Bank Transfer tick on (Settings, under that bank), every line now goes in that
  way, whatever its ledger: Inter Bank Transfer, RTGS when the statement line says RTGS and NEFT otherwise, with the
  line's Cr ledger as payment favouring and bank party. Lines to ledgers kept bill by bill keep their On Account amount.
  The preview says so and shows the mode on each line. SBI is unchanged.
- Fix receipts posted earlier, with the second bank picked and its tick on, now covers receipts to any ledger, takes
  RTGS or NEFT from the narration, and keeps a single On Account bill for the whole amount. Other bill details are
  still listed to re-save by hand.

# 0.17.2 — Axis Bank receipts go into Tally's bank reconciliation, like SBI
- Axis Bank receipts posted to a suspense-style ledger missed Tally's bank reconciliation, as SBI's did before its
  pair was added (karty, 16 Dec 2026). Each bank's section in Settings now has its own tick, Post as Inter Bank Transfer
  by NEFT: it adds or removes the pair "that bank's Tally ledger → its (default) ledger" in the shared list under Post
  as Inter Bank Transfer, and shows ticked when the pair is already there. Lines picked or searched to another ledger
  of that list, or to a ledger under a bank group, post that way too, as before.
- Fix receipts posted earlier, with the second bank picked, now covers receipts to every ledger listed with that bank
  account (not only the default ledger), and shows each receipt's Cr ledger. A receipt whose ledger line has bill
  details (On Account) is listed to re-save by hand instead of being changed.

# 0.17.1 — Fix: the app stopped responding on Post to Tally for Axis Bank; Axis posts ledger by ledger
- With a large Tally company, the second bank's posting preview, and the posting itself, froze the app for a long time
  (karty, 16 Dec 2026). For every ledger in the company the app searched the whole group list, several times over, to
  see whether it sits under a bank group. The groups are now indexed once and each answer is remembered, so this takes
  a fraction of a second; the ledger list in the preview is also filled only when it changed.
- Axis Bank now posts ledger by ledger, as karty asked: first every line going to the default ledger, then one batch per
  search rule's ledger (in the order of the rules), then lines picked to another ledger. Still one voucher per request,
  one after another, with a short pause between vouchers and a longer one between ledgers. The preview lists the lines
  in that order with the serial numbers they will get, and the progress line names the batch and its ledger. SBI is
  unchanged (one ledger).

# 0.17.0 — SBI and Axis Bank each have their own daily check; a ledger per line for Axis Bank
- The sidebar's Daily check has two sections, SBI and the second bank (its name from Settings), in place of the bank
  picker; the page title shows which bank is open (karty, 16 Dec 2026).
- Second bank only: each entry can go to its own Tally ledger (the accounts stay the same). In the filter bar, search
  the statement, type a ledger in *Ledger for these lines* and press *Post these lines to this ledger*: kept and used on
  every date, like the transaction type by search. In the posting preview, every line has a *Cr ledger* box (Tally's
  ledgers to pick from) to change it for that line on that date. Order: picked on the line, else by search, else the
  ledger in Settings. A ledger Tally does not have, or the bank ledger itself, leaves the line unticked and it can't be
  posted. A ledger kept bill by bill gets the whole receipt On Account. A ledger under a bank group, or listed in Post
  as Inter Bank Transfer, posts as Inter Bank Transfer by NEFT for that line. SBI posts as before, all to its one ledger.
- Posting can't start twice: the Post button stays off while a posting runs, and the app refuses a second one until the
  first ends. Posting also stops, with nothing sent, if a ticked line's ledger is not the one the preview showed.

# 0.16.0 — Add branch to narration
- Cash deposits have no UTR, and each branch makes only one cash deposit a day, so the branch code tells which payment
  it was (karty, 15 Dec). A new filter-bar button, *Add branch to narration*, works like *Add Ref/Cheque no. to
  narration*: search the statement (for example "CASH DEP"), press it, and those lines' narration gets
  "Branch <branch>" after the description (and the Ref No., if set), before the amount. Kept per bank and used on every
  date; remove it with the × beside it.
- The statement's branch column is now read: SBI "Branch Code", Axis "Branch Name(SOL)", or any heading that starts with
  "Branch". A statement without one simply has no branch, and the button stays off for its lines.
- The tables and the Excel show a Branch column. Pages saved by older versions have no branch until the statement is
  uploaded again.

# 0.15.0 — Don't-import list for cheques entered when they came in
- Cheques taken at the counter are entered in Tally the day they come in (unless post-dated), but reach the statement
  2 or 3 days later when they clear, so the app offered them for import again (karty, 15 Dec). Statement lines that
  contain a word on the new don't-import list are never imported.
- Add words in Settings › Don't import (per bank, several at once separated by commas), or search the statement on the
  date page and press Don't import lines with this. The list is kept until a word is taken off with ×.
- A number, such as a cheque number, must be a whole number in the line, leading zeros ignored: 123456 skips a line
  with 000123456 but not one whose UTR is 981234567. Any other word, such as the bank's code for cheques, is found
  anywhere in the description or the Ref No. column, capital letters or not.
- Only lines not found in Tally on the date are skipped. They show in a new "Skipped (not imported)" tab and summary
  card with the word that matched, the posting preview leaves them out and says how many, and the Excel file has a
  Skipped sheet. Adding or removing a word takes effect at once, without reading Tally again. Lines already cleared stay
  cleared. The bank reconciliation is unchanged: it still checks every statement row against Tally.
# 0.14.0 — Reconciliation checks rows and totals, not balances
- The reconciliation no longer uses the statement's opening and closing balance or Tally's closing balance (karty,
  14 Dec). It checks two things: that every statement row is entered in Tally, and that the statement's total for the
  period matches Tally's total for the same dates.
- The summary shows statement rows in Tally (for example 4 of 5), whether the totals match, and money in, money out
  and the net total for both sides with the difference. Under it, the difference is made up of the four unmatched
  groups, each with its count, amount and Show button, as before.
- Tally's ledger balance is no longer read, so a reconciliation asks Tally one question fewer. The Excel file's
  Reconciliation sheet has the same check. A result saved by an older version is shown with the new check.
# 0.13.0 — Reference or cheque number in the narration, for lines found by search
- Some statement descriptions say too little, and the transfer's reference is only in the Ref No./Cheque No. column
  (karty, 14 Dec). Search the statement on the date page, then press Add Ref/Cheque no. to narration: lines containing
  that text get "Ref No." and their reference added after the description, before the amount, when posted.
- The search texts are kept per bank and used on every date, like the transaction type searches, and are listed under
  the search with a × to remove each. Lines that get the reference are marked "in narration" in the Ref No. column, and
  the posting preview shows the narration as it will go in.
- Nothing is added when a line has no reference, or when its description already carries the same reference.
# 0.12.0 — Choose which receipts post as Inter Bank Transfer
- 0.10.3 posted a receipt as Inter Bank Transfer only when the ledger the entries go to sits under a bank group in
  Tally. karty's Suspense is a plain ledger (14 Dec), so nothing changed and new receipts still missed Tally's bank
  reconciliation.
- Settings › Post as Inter Bank Transfer: type a bank account (its Tally ledger) and the ledger the entries go to, and
  press Add, then Save. Receipts from that bank account to that ledger are posted the way Tally saves them: Inter Bank
  Transfer by NEFT, with the ledger as payment favouring and bank party. Several pairs can be listed and removed. A
  ledger under a bank group still counts without a pair.
- Fix receipts posted earlier (Settings) works for the listed pairs too.
# 0.11.0 — Fix receipts posted before 0.10.3
- Settings › Fix receipts posted before 0.10.3 (karty, 14 Dec): pick the bank and the date the receipts carry in
  Tally, and press Find receipts to fix. It lists the receipts of that bank's voucher type from the bank ledger to the
  ledger the entries go to whose bank details Tally has not set yet, all ticked, with Select all and Unselect all.
  Receipts already saved in Tally, and hand-entered ones, are not listed.
- Fix the ticked receipts shows what will change (how many, the total and the company) and waits for Fix them in
  Tally. Each ticked voucher is then changed in place, one per request and found by its date, type and number: its bank
  details become Inter Bank Transfer by NEFT with that ledger as payment favouring and bank party. The date, number,
  ledgers, amount, narration and instrument date stay as Tally has them. It stops at the first one Tally refuses, then
  reads the date back and says which now show the new details.
- Receipts with more ledger lines than the app posts, no voucher number or two different amounts are listed to re-save
  by hand instead. It only works when that ledger is under a bank group in Tally, as Tally changes nothing otherwise.
# 0.10.3 — Posted receipts go into Tally's bank reconciliation
- Tally's own before and after of a receipt that was opened and saved again (karty, 14 Dec) showed what Tally changes
  on save: the ledger the entries go to (Suspense A/c. (SBI)) is a bank ledger in Tally, so Tally makes the bank line
  an Inter Bank Transfer by NEFT, with that ledger as payment favouring and bank party. The app had posted it as
  e-Fund Transfer with those left blank, which kept it out of the bank reconciliation until it was saved again.
- Before posting, the app now checks in Tally whether that ledger sits under a bank group (directly or through
  sub-groups). If it does, every line is posted the way Tally saves it, and the posting confirmation says so. The
  transaction type in Settings or from the search is not used then, as Tally replaces it on save anyway. If that ledger
  is not a bank ledger, posting is as before.
- Receipts posted before this version are not changed: they still need to be opened and saved once in Tally.
# 0.10.2 — Compare two vouchers reads Tally the way the other reads do
- Read vouchers found nothing in Tally (karty, 14 Dec): it asked for the Day Book report, which Tally did not send
  vouchers back for. It now asks for that date's vouchers the same way the check and the reconciliation do, naming
  each field it wants (the voucher, its ledger lines and their bank details), and tries the Day Book only if that
  fails.
- When nothing of the voucher type is found, the message now says how many vouchers Tally has on that date and which
  voucher types they are, or that Tally sent none, so a wrong date or type name is easy to see. The date to pick is
  the date the vouchers carry in Tally (the statement's date), which can differ from the day they were posted.
# 0.10.1 — License key window works from the .exe's temp folder
- The key window checked that requests came from its own page by comparing page addresses. The portable .exe
  runs from Windows' temp folder, whose address can be written differently (letter case, short folder names),
  which could make the window refuse its own key. It now checks by window instead, so the key can always be
  entered. Nothing else changes.

# 0.10.0 — License keys
- On first start the app asks for a license key (it starts with BRC-). Ask Karthik for one. The key is checked
  online once and then locks to this computer; a different computer needs a new key.
- After that the app checks the license without internet and renews it online once a day while it's used. It keeps
  working offline for up to 7 days. A cancelled or ended key stops the app at the next renewal.
- The only internet use is the key check with the license server: the key, the app's name and version, the
  computer's name and a fingerprint of its Windows id. Nothing else is sent.

# 0.9.9 — Compare two vouchers in Tally (read only)
- 0.9.8's change (payment mode Transacted on the bank details) did not bring posted receipts into Tally's own bank
  reconciliation, so the cause is something else that Tally fills in when a voucher is saved on its screen.
- Settings has a new section, Compare two vouchers in Tally: pick a date and the voucher type, press Read vouchers,
  then pick a receipt posted by the app that is still missing and one you opened and saved again in Tally, and press
  Compare. Every field Tally exports for both is listed where they differ, the likely cause first and the fields that
  differ between any two vouchers (numbers, amounts, ids, names, dates) after. Save as text writes the whole
  comparison, with every field of both vouchers, to a file you can send on.
- Read only: one Day Book request for that one date; nothing is written to Tally.

# 0.9.8 — Posted receipts show in Tally's own bank reconciliation
- Why they were missing: the bank details the app sent with each receipt had the date, instrument date and
  transaction type, but not the payment mode. Tally's bank reconciliation lists a bank line only when its payment mode
  is "Transacted". Saving the voucher on Tally's screen fills that in, which is why opening it and pressing Enter
  through to the end made it appear.
- Receipts posted from now on carry the bank details the way Tally's screen saves them: payment mode Transacted,
  status, a name for the bank line and the favouring name (the ledger the entry goes to).
- Receipts posted before this version stay as they are: the app does not change vouchers already in Tally. The bank
  reconciliation now marks them "Not in Tally BRS" (when other entries in the period have a payment mode), with a note
  in the summary, so you can open each one in Tally and save it once.

# 0.9.7 — Reconciliation tables get the screen
- The two tables (Bank statement and Tally bank ledger) together are now one screen tall. Scroll down and the
  summary moves up and out of view, so both tables fill the screen. Each table scrolls on its own, with its column
  headings kept at the top.
- Scrolling with the mouse over a table first scrolls the page until the table is fully in view, then scrolls the
  table itself; at the end of a table the page carries on. So moving through and between the two tables no longer
  jumps around.
- An Entries bar above the tables has Go to entries (scrolls the summary away) and Hide summary (takes the heading,
  the buttons and the summary off the page until Show summary is pressed). Show in the summary also goes to the
  entries.
- Slightly narrower amount and status columns, so the status shows without scrolling sideways on smaller screens.

# 0.9.6 — UTR search in Tally narration, shown and editable in Settings
- Why "UTR :97612" was not matched: the app only looked for numbers of 6 digits or more in the Tally narration. 97612
  has 5 digits, so it was never seen, and the line showed as not entered.
- Now a number written after a label counts too ("UTR :97612", "UTR NO. 123456789012", "UTR-…", letters such as SBIN
  before the digits are skipped). A number of 6 digits or more must end with the statement's 6 digits; a shorter one
  (4 or 5 digits) must be the end of them. Built-in labels: UTR, UTR NO, UTR NUMBER, REF NO, RRN. A short number with
  no label still does not count, so a bill or cheque number does not match by chance.
- Settings has a new section, UTR search in Tally narration: how the search works, the labels, a box to add your own
  labels (the word written before the UTR in your narrations, such as "Txn ID") and remove them, and a box to try a
  narration and see what is found and whether it matches a statement UTR.
- The UTR report uses the same search, and so does the bank reconciliation's UTR match.
- Settings: the note under Last serial number now says it is used only when Tally has no voucher of the type to follow.

# 0.9.5 — Select all / Unselect all in the posting preview
- The posting preview has Select all and Unselect all above the entries. Select all ticks every ready line; "To check"
  lines stay unticked, to be ticked one by one after checking them against the statement.
- Serial numbers in the preview now follow the ticked lines only, in order, and update as you tick (unticked lines
  show a dash). A line under the buttons shows how many are ticked and their total. The confirm pop-up uses the same
  numbers.

# 0.9.4 — Numbers checked again at Post
- Tally reserves no voucher numbers for a check or a preview. When you press Post, the app reads the voucher type's
  last number again; if it moved since the preview (someone entered a voucher of that type), nothing is posted and the
  preview comes back with the new serial numbers for you to check and confirm again.
- A number Tally already has for the voucher type is never sent: posting stops before it.

# 0.9.3 — Serial numbers from the voucher type
- The next serial number now comes from the voucher type in Settings, as Tally's Display > Statistics shows it, not
  from the bank ledger. Every voucher of that type counts, whichever ledger it uses (including cancelled ones, which
  keep their number). Tally is read one date per request: from today back to the latest date with a voucher of that
  type (up to 31 days), plus the date being entered; only number, date, narration and ledger lines are read.
- The last serial in Settings is used only when Tally has no voucher of that type in that time; it no longer wins
  over Tally when it is higher.
- The Last entry by serial number panel shows that voucher, and the preview says which number the serials follow.
- If Tally's last number changed between the preview and pressing Post, nothing is posted and the preview has to be
  opened again.

# 0.9.2 — Axis statements, one sheet per day
- Checked against an Axis statement in BOH's suspense tracker layout. The table ends at CLOSING BALANCE, so the
  numbered empty rows after it are ignored; numbered OPENING BALANCE and TRANSACTION TOTAL DR/CR rows are left out.
- A file with one sheet per day: the daily check uses the sheet with the most credits on the date being entered (the
  file line says which, out of how many). The reconciliation joins all sheets in date order, a line on two sheets once.
- UTR for NEFT/..., RTGS/..., IFT/..., IMPS/..., UPI/..., SAK/..., BRN/... lines: the first field after the type that
  has 6 or more digits is the transfer's reference, and its last 6 digits are the UTR (later fields can be the
  sender's account number). Other lines are read as before; SBI statements give the same UTRs as before.

# 0.9.1 — Statements that start at S.NO
- The other bank's statement is read: its table starts at the S.NO cell (row 21 or wherever it is), with
  Transaction Date, Particulars, Cheque, Amount, Debit/Credit and Balance, the layout BOH's suspense tracker reads.
  Only numbered rows are entries, so opening and closing balance and total rows are left out. Column names with words
  after them ("Amount (Rs.)", "Cheque Number") are found too. When the S.NO heading lacks a column, the message says which.
  Used by the daily check and the bank reconciliation. SBI statements read as before.

# 0.9.0 — Bank reconciliation, sections in the sidebar
- The sidebar no longer lists every date worked on. It has the sections: Daily check (the date's page, with the date
  under it), Bank reconciliation and Settings. Dates are moved with ‹ › and Change date as before.
- New Bank reconciliation window, read only toward Tally: the bank statement (credits and debits) on the left, the
  Tally bank ledger's entries on the right, for one date or a period of up to 31 days, Tally read one date at a time.
  Automatic matching by cheque no., UTR, then amount within 3 days; matched pairs greyed and linked, unmatched marked.
  Filters on both sides. Summary cards and a reconciliation from the Tally balance to the statement's closing balance
  through the unmatched items, with the difference left. Save as Excel.

# 0.8.1 — New logo
- New logo: a receipt with a blue check mark on a rounded square. It is in the sidebar (black in Day, white in Night)
  and is the Windows app icon. Source `build/logo.svg`; `scripts/render-logo.cjs` and `scripts/make-ico.py` rebuild
  `build/icon.png` and `build/icon.ico` (16 to 256 px).

# 0.8.0 — New look: Day and Night
- Simple, light design with small highlights: white panels with thin borders, black text over muted grey labels, one
  blue button for the main action (Post to Tally) and plain outlined buttons for the rest, a filled current date in
  the sidebar, segmented tabs, and status shown as small coloured dots. The last entry by serial number is the one
  filled card. Poppins font as before.
- Theme switch at the bottom of the sidebar: Day (default) or Night. The choice is remembered on this computer.
  Same behaviour as 0.7.0.

# 0.7.0 — Last entry by serial number
- After "Check with Tally" (with or without a statement), and in the posting preview, a panel shows the last entry in
  Tally by serial number for the bank's voucher type in the bank ledger: serial no., date, amount, Cr ledger, UTR and
  narration. It is the highest number on the date being entered or, if that day has none, on the latest of the 7 days
  before it, read one date at a time. Notes say when Settings has a higher last serial, when the number is in another
  form than Settings, or when two vouchers share the number. The confirmation pop-up repeats it in one line.

# 0.6.0 — Check first, transaction types by search, progress, confirmation
- "Check with Tally" works before a statement is uploaded: it lists that date's receipts already in the bank ledger.
  After upload, the full check runs as before.
- Search box over the statement after upload. Pick a transaction type and "Set for these lines" applies it to every
  matching line. Rules are saved per bank and reused on later dates; other lines use the default from Settings. Each
  line's type shows in the table and in the posting preview. No per-line editing.
- Progress bar with counts while checking with Tally and while posting.
- Confirmation pop-up before posting: entries, total, Tally company, Dr/Cr ledgers, entries and amount per transaction type.

# 0.5.0 — New look
- Dark navy design: sidebar with the dates and a highlighted current date, rounded panels, large figures over muted
  labels, a coloured bar per summary tile (blue statement, purple Tally, green cleared, amber to import, red to check,
  cyan in Tally only), blue gradient buttons. Poppins font bundled with the app (no web loading). Same behaviour.

# 0.4.0 — Post receipts into Tally
- "4. Post to Tally": reads Tally again for the date, previews each receipt (serial, date, amount, UTR, instrument date,
  narration) and the Tally company it posts into, and posts only after Post is pressed. "Not entered" lines come
  ticked; "To check" lines come unticked and post only if ticked; cleared and already-posted lines are never offered.
  With several companies open and none set in Settings, it stops. First posting asks to confirm the backup company.
- Voucher as entered by hand: Dr bank with bank allocation (transaction type, instrument date), Cr the pasted ledger,
  no bill-wise details, narration = description plus the amount (can be switched off in Settings).
- Serial numbers: Tally's own when the voucher type numbers automatically; otherwise follow the latest from Tally
  (one date per request, up to 7 days back) or the pasted last serial, whichever is higher.
- Posts one voucher per request, stops at the first refusal, then reads the date back from Tally and shows what landed.
- Writes are guarded: only Import Data of new vouchers (ACTION="Create"); no alter, delete or masters.
- Settings: transaction type per bank; "Add the credited amount to the narration".

# 0.3.1 — Import details in Settings
- Settings has, per bank (SBI and the other bank), the Tally voucher type, the last serial number used and the ledger
  the entries go to, pasted exactly as in Tally. Saved only; nothing is written to Tally yet.

# 0.3.0 — Date being entered, a page per date, summary and UTR report
- On start the app asks which date is being entered, showing today's date from the computer; ‹ › and "Change date" switch it later.
- Each date has its own page (list on the left), kept on disk: its statement per bank and its last check with Tally.
- After upload, every credit line's Txn Date is compared with the date being entered; any other date is shown as a
  date issue, and only the lines dated on the date being entered are checked with Tally (others go to "Other dates").
- Summary on the page: credit entries in the statement, receipts in Tally, already in Tally (cleared, never to be
  imported), not in Tally yet (to import), to check, and in Tally but not in the statement.
- UTR report: every Tally receipt of the date with its UTR, Tally amount, statement amount, difference and result.
- Excel adds Summary, UTR report and Other dates sheets; "Entered" is now "Entered (cleared)".

# 0.2.0 — Bank Receipt Check in its own repo
- Rebuilt the 0.1.0 test app in `kartyhere/Bank-Import`, with a Windows build that publishes the .exe on Releases.
- Tally connection reused from BOH's Tally Journals (read-only, Export requests only, ledger checked by name first,
  one quick filtered request per day with the Day Book as fallback).
- Statement reader finds the heading row anywhere in the first 80 rows; reads Excel date numbers and day/month/year text;
  handles separate Debit/Credit columns or one Amount column with Dr/Cr.
- Tally side: a receipt is any voucher of the day in which the bank ledger is debited; UTR searched in narration and
  instrument number.
