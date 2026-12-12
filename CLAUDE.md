# Bank Receipt Check: instructions for Claude

Owner: Karthik (works in IST). Small Electron Windows app, separate from BOH (`kartyhere/BOH`). Read-only towards Tally:
every request must pass `assertReadOnly` in `src/tally.cjs` (Export only). Posting into Tally is a later, separate step
and must not be added without Karthik asking.

## Privacy
Bank statements carry payer names, UPI handles and account numbers. Never put real statement values in code, tests,
notes, commits or reports; tests use made-up data only (`TEST PARTY`, `600000…` numbers, `9999…` accounts). Work on
uploads in a scratch folder outside the repo and report only shapes and counts. The same identifier rules as BOH's
CLAUDE.md §1 apply (GSTIN, PAN, Aadhaar, bank accounts, UPI IDs, phone numbers).

## Release workflow (every change)
1. Bump the version in `package.json`; add a line to the top of `CHANGES.md`.
2. `npm test` and both Electron smokes (`test/electron-smoke.cjs`, `test/check-electron-smoke.cjs`) must pass.
3. Push to `main` without asking (Karthik's standing preference). The Windows build puts
   `Bank-Receipt-Check-<version>.exe` on Releases as `v<version>`; check the run and the release, and fix and push again
   if it fails. End commit messages with the attribution lines the session gives.

## Map
- `src/main.cjs` window and IPC, `src/preload.cjs` bridge, `src/index.html` + `renderer.js` + `style.css` page (strict
  CSP, no inline script or handlers, escape every shown value).
- `src/days.cjs` one page per working date (`<userData>/days/<date>.json`), date check.
- `src/statement.cjs` heading detection, credits, UTR extraction. `src/match.cjs` the four tabs, summary, UTR report and the Excel. Cleared (entered) lines must never be imported.
- `src/tally.cjs` read-only Tally XML connection taken from BOH `src/payment/tally-journal.cjs`.
