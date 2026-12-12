# Bank Receipt Check

A small Windows app that checks one day's bank credits against the receipts already entered in Tally Prime.
It only reads from Tally (Export requests over Tally's XML server); it never creates, changes or deletes anything there.

## Use

1. **Settings**: Tally computer (default `127.0.0.1`), port (default `9007`), company (optional), and the Tally bank
   ledger for SBI and for the other bank. *Test connection* and *Load ledger names* help pick them.
   In Tally Prime: F1 Help › Settings › Connectivity, client/server set to "Both" or "Server" on that port.
2. **Open statement**: pick the bank, then the day's statement (`.xlsx`, `.xls` or `.csv`). The heading row is found
   wherever it is (SBI statements often have it on row 20). Only credits are read; debits are left out.
3. **Check with Tally**: reads that day's receipts in the bank ledger (every voucher, not cancelled or optional, in
   which the bank ledger is debited) and matches each credit by UTR and amount.
4. **Save as Excel**: one workbook with the four tabs below.

## The four tabs

| Tab | What is in it |
|---|---|
| Not entered | Credit has a UTR, and no Tally receipt that day has that UTR. A note shows when Tally has a receipt for the same amount without the UTR. |
| To check | UTR found in Tally but the amount differs, or the credit has no usable UTR. |
| Entered | Same UTR and same amount in Tally. |
| In Tally only | Receipts in the bank ledger that day that no credit matched. |

**UTR used for matching** = the last six digits of the number after `UTR NO` (also `UTR No.`, `UTR:`, `UTR-`); if
there is none, the last six digits of the longest run of digits in the description. In Tally the six digits are looked
for in the voucher narration and the bank allocation's instrument number, as a number that is or ends with them.

## Build

Pushing to `main` runs `.github/workflows/build-windows.yml`: tests, then a portable
`Bank-Receipt-Check-<version>.exe` on the Releases page as `v<version>`.

Local: `npm ci`, `npm test`, `npm start`. Electron smokes (Linux):
`xvfb-run -a node_modules/.bin/electron --no-sandbox --disable-gpu test/electron-smoke.cjs` and
`test/check-electron-smoke.cjs` (runs the whole flow against a fake Tally).
