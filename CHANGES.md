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
