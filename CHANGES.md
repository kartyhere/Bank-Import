# 0.2.0 — Bank Receipt Check in its own repo
- Rebuilt the 0.1.0 test app in `kartyhere/Bank-Import`, with a Windows build that publishes the .exe on Releases.
- Tally connection reused from BOH's Tally Journals (read-only, Export requests only, ledger checked by name first,
  one quick filtered request per day with the Day Book as fallback).
- Statement reader finds the heading row anywhere in the first 80 rows; reads Excel date numbers and day/month/year text;
  handles separate Debit/Credit columns or one Amount column with Dr/Cr.
- Tally side: a receipt is any voucher of the day in which the bank ledger is debited; UTR searched in narration and
  instrument number.
