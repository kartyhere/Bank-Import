# Bank Receipt Check: instructions for Claude

Owner: Karthik (works in IST). Small Electron Windows app, separate from BOH (`kartyhere/BOH`). Reads from Tally pass
`assertReadOnly` in `src/tally.cjs` (Export only). The one write is posting new receipt vouchers (`src/post.cjs` →
`postXml`), which must pass `assertCreateVouchersOnly` (Import Data, Vouchers, ACTION="Create" only, no masters): never
alter, delete or create masters. Posting only after a preview and Karthik's press of Post; only lines not in Tally
(never cleared or "To check" lines, never a line posted before). Always ask Tally for one date per request, never a
range: a range can be hundreds of vouchers and crash the app.

## Privacy
Bank statements carry payer names, UPI handles and account numbers. Never put real statement values in code, tests,
notes, commits or reports; tests use made-up data only (`TEST PARTY`, `600000…` numbers, `9999…` accounts). Work on
uploads in a scratch folder outside the repo and report only shapes and counts. The same identifier rules as BOH's
CLAUDE.md §1 apply (GSTIN, PAN, Aadhaar, bank accounts, UPI IDs, phone numbers).

## Release workflow (every change)
1. Bump the version in `package.json`; add a line to the top of `CHANGES.md`.
2. `npm test` and the Electron smokes must pass: `test/electron-smoke.cjs`, `test/check-electron-smoke.cjs`, `test/filters-electron-smoke.cjs`, `test/multi-electron-smoke.cjs` and `test/utr-rules-electron-smoke.cjs` with
   `LICENSE_TEST_OFF=1 LOGIN_TEST_USER='TEST USER'`; `test/login-electron-smoke.cjs` with `LICENSE_TEST_OFF=1
   LOGIN_TEST_IDLE_MS=4000`; `test/license-login-electron-smoke.cjs` with no settings (its own fake key server), and again with `--restore`, `--reinstall` and `--update`.
3. Push to `main` without asking (Karthik's standing preference). The Windows build puts
   `Bank-Receipt-Check-<version>.exe` on Releases as `v<version>`; check the run and the release, and fix and push again
   if it fails. End commit messages with the attribution lines the session gives.

## Map
- Sign-in (0.19.0, karty 21 Dec 2026): after the license key (`src/license/`), `src/login/gate.cjs` shows the sign-in
  window every start (`login.html`, `login-renderer.js`, `login.css`, own preload; the license window uses the same
  css). `src/login/users.cjs` keeps people in `<userData>/users.json` (scrypt hash + salt, never the password; 4+ chars
  of two kinds; 5 wrong tries then a 30 s wait). New computer = setup of the first person; setup at any other time (people file deleted or damaged) needs this computer's license key (`setupNeedsKey`, 0.19.1; `keyTypedNow` only for the start where the key was just typed). Forgot password? resets with
  this computer's activated license key (`keyMatches` in `client.cjs`, `licenseKeyMatches` in gate). main.cjs:
  `currentUser`; `handle()` answers "Sign in first." while nobody is signed in; `lock()` hides the main window (the page
  keeps its place) and shows the sign-in window; idle sign-out after `IDLE_MS` (5 min) with no input (`before-input-event`
  keys, renderer `session:active` pings for clicks/scroll at most every 20 s) and no IPC call running. Settings panel
  `people`, sidebar `#whoName`/`#signOut`. Test-only (unpackaged): `LOGIN_TEST_USER` skips sign-in, `LOGIN_TEST_IDLE_MS`.
- License files `src/license/client.cjs`, `gate.cjs`, `preload.cjs` are copies of AuthApp `client/license/` (0.19.2,
  21 Dec 2026: action `restore` finds the key locked to this PC when license.json is gone; each start checks online
  once in the background; Check again in the key window; `keyMatches` is async and may ask the server once;
  `info().keySaved`). Kept here: `backgroundColor '#121316'`, the block-look `license.html`/`license-renderer.js`
  (style from `../login/login.css`). 0.20.1 (karty 21 Dec 2026: a key is shown only once in Key Admin, so it can't be typed again): sign-in setup
  never asks for the key. Instead a copy of the people (hashes only) is kept in license.json `extra.people`
  (`licenseExtra`, client `getExtra`/`setExtra`), and users.cjs restores users.json from it when the file is missing
  or damaged. Deleting both files (or a fresh Windows profile) does reset sign-in: then the key is found online and
  the first person sets up again. Password rule: 4+ characters of any kind. `.table-wrap` is its own layer
  (`will-change: transform; contain: layout paint`) for page scrolling.
- Several days in one statement (0.22.0, karty 22 Dec 2026): sidebar `#navMulti`, view `#multiView`, page script
  `src/multi.js` (uses the `window.BRCPage` hook in renderer.js to open a date's page and its posting preview; comes
  back to the section when `#postDialog` closes). `src/multiday.cjs` `readDays` reads every sheet (both layouts), keeps
  a line on two sheets once, groups credits by row date (max 62 dates); `dayStatement` is one date's page statement
  (`multiDay` marks it); `carryPosted` keeps posted marks by date+amount+description+UTR when a page is replaced.
  `src/multi-ipc.cjs` IPC `multi:get/open/drop/add/check`: the file is staged in memory until Bring in; the list of
  dates is kept in `<userData>/multi/<bank>.json`; `multi:check` calls main's `checkDay` one date after another
  (stops at the first error, 400 ms pause, progress phase `multi`). Posting stays the daily page's `post:preview`/
  `post:run`, one date per run, earliest date first (karty: one day per check and one day per import, never all at once).
  Smoke: `test/multi-electron-smoke.cjs` (fake Tally counts requests at once and dates per request).
- UTR search and column rules (0.23.0, karty 22 Dec 2026: entries in Tally with their reference were missed). Cause:
  one number per statement line (`extractUtr` of the description only) and Tally read only in narration + bank
  instrument no. Now `matchCredits` step 1c tries `statementUtrs` (the UTR, then every 6+ digit number of the
  description and the Ref No. column, same amount only, after the primary UTR and posted steps) and `utrHit`/`tallyUtr`
  read `tallyTexts` (narration, instruments, voucher REFERENCE, bill names; `ledgerVouchersRequest` fetches `Reference`
  and `AllLedgerEntries.BillAllocations.Name`). Settings `utrSearch` ({refColumn, everyNumber, instrument, reference,
  bills}, all true by default, `cleanUtrSearch`), `utrIgnore` (numbers after these words are never a UTR); main calls
  `setUtrSearch(s)` on load/save. Entered lines matched in 1c carry `matchedUtr`/`matchedFrom`. Column rules: a rule's
  text may start with "[Ref No.] " or "[Description] " (`ruleScope`, `scopedMatch`, `ruleMatches` in tally.cjs; the same
  in renderer.js `ruleScope`/`ruleHit`); every rule kind and the don't-import list use it. UI `#searchIn` (Look in) and
  `[data-r="in"]` in Settings. Filters file adds `utrIgnore` and `utrSearch` (format still 1; null when absent). Smoke:
  `test/utr-rules-electron-smoke.cjs`.
- Save and load filters (0.21.0, karty 22 Dec 2026): `src/filters.cjs` (`build`, `read`, `plan`, `join`). The file
  (kind `bank-receipt-check-filters`, format 1, JSON) holds per bank id, name, Tally bank ledger and the five rule lists
  (LedgerRules, TypeRules, RefRules, BranchRules, SkipWords), plus utrLabels and interBankPairs. Never the Tally
  connection, company, voucher types, serials, default ledgers/types, license, people or colours. Loading joins: the
  file's entries first (same text takes the file's value), then this computer's others, each list keeping its limit;
  banks match by name, then ledger, then same id with no ledger yet (takes the file's name and ledger), else added.
  IPC `filters:save`, `filters:open` (plan only, kept in `pendingFilters`), `filters:apply` (re-plans, saves),
  `filters:cancel`. Settings panel `filters`; `#rulesFile` in the rules box opens it. Smoke:
  `test/filters-electron-smoke.cjs` with `LICENSE_TEST_OFF=1 LOGIN_TEST_USER='TEST USER'`.
- Page wheel (0.23.1, karty 22 Dec 2026): `.main` has no side padding, `.view` has it (wheel there scrolls natively);
  renderer.js `pageWheel(area, pageOf, tables)` on `.main` (shown `.view`, `#table, #multiTable`) and `#postDialog`
  (`#postBody`, `#postTable`): outside the page = scroll the page; over a table, down scrolls the page until the table's
  bottom is in view, then the table, then the page; up scrolls the table, then the page. Reco keeps its own handler
  (it calls preventDefault first, so pageWheel skips it).
- `src/main.cjs` window and IPC, `src/preload.cjs` bridge, `src/index.html` + `renderer.js` + `style.css` page (strict
  CSP, no inline script or handlers, escape every shown value).
- `src/style.css` karty's simple block design (as BOH and CSD Receipt, 0.18.0): `--t-*` tokens on `html[data-theme]`
  dark (default) and light, square hairline blocks, Inter/Archivo/Geist Mono woff2 in `src/fonts/` (SIL OFL,
  `src/fonts/OFL.txt`; never load fonts from the web). The light theme adds dark sidebar, top bar, table headers and
  section bands (karty, 19 Dec 2026: light was too white), coloured by `--band-*`. Colours (0.20.0, karty 21 Dec 2026):
  `src/theme.js` (loaded in the head of the main, sign-in and license windows; `window.BRCTheme`, and module.exports for
  `test/theme.test.cjs`) keeps `brc-theme` (dark/light; old day/night map), `brc-palette` (graphite default, black,
  ocean = Blue and green, custom) and `brc-custom` ({bg, primary, highlight}) in localStorage. Graphite's colours are in
  style.css; the others are derived (`derive`) and set as inline CSS variables on <html>, every text pair checked to
  4.5:1. Custom's light/dark follows its background, so `#themeToggle` is off there. Settings panel `look`.
  Contrast check: `test/contrast-audit.cjs` (`PAGE_AUDIT`, copies :hover rules onto a test class) runs in the check
  smoke (11 colour sets) and the login smoke; any text under 4.5:1 (3:1 large) at rest or hovered fails. Never give a
  child of an inverted (hovered, current, open) control its own fill without clearing it there.
- Bank accounts (0.18.0, karty 19 Dec 2026): `settings.banks` [{id, name}] (`cleanBanks`, `newBankId`, max 12); ids
  'sbi' and 'other' for the first two, `bankN` later. Every per-bank setting is `${id}Field` (`BANK_TEXT`: Ledger,
  VoucherType, LastSerial, TargetLedger, TransactionType; plus NarrationAmount, TypeRules, RefRules, BranchRules,
  SkipWords, LedgerRules). A removed bank's keys are dropped by `cleanSettings`; its day pages stay. IPC `bank:add`,
  `bank:remove`; main's `bankOf` refuses an id not in settings. Every bank posts with a ledger per line
  (`importSettings` `perEntry: true`). Settings is one dialog with `#setNav` and a panel per bank made from
  `#bankSetTemplate` (ids `${id}Ledger`...), rules staged in `ruleEdit` until Save.
- Lines the app posted (`day.banks[b].posted`) are cleared by `matchCredits(..., { posted, keyOf })` when Tally has the
  voucher number they were given; otherwise they carry `postedAs`. `plan` still leaves posted lines out on its own.
- Logo: `build/logo.svg` (the same mark is inline in `src/index.html`, coloured by theme); `build/icon.ico` is the
  Windows icon (package.json build.win.icon), rebuilt with `scripts/render-logo.cjs` then `scripts/make-ico.py`.
- `src/days.cjs` one page per working date (`<userData>/days/<date>.json`), date check.
- `src/statement.cjs` heading detection (an S.NO row first, as BOH's suspense tracker; then exact names, then name prefixes), credits, UTR extraction (reference field after NEFT/RTGS/IFT/IMPS/UPI/SAK/BRN first). S.NO tables stop at CLOSING BALANCE; a file with one sheet per day: readStatement picks the sheet for the date, readLines joins them. `src/match.cjs` the four tabs (UTR in Tally: `utrHit` = labelled number, built-in labels `BUILT_IN_UTR_LABELS` in tally.cjs plus `utrLabels` from Settings set by `setUtrLabels` in main's load/save, or a 6+ digit run; `explainUtr` for the Settings try box), summary, UTR report and the Excel. Cleared (entered) lines must never be imported.
- `src/tally.cjs` Tally XML connection taken from BOH `src/payment/tally-journal.cjs`, plus the create-only write guard.
- `src/post.cjs` the receipt voucher (Dr bank with bank allocation, Cr the pasted ledger, no bill-wise), serial numbers
  (Tally's own when Automatic, else the voucher type's last number in Tally, any ledger, as Statistics shows it: read with
  `fetchTypeVouchers` one date per request from today back, up to 31 days, plus the date being entered; the pasted last
  serial only when Tally has none; `post:run` returns `{moved, plan}` with fresh numbers if it moved since the preview; `post` stops before a number in
  `takenNumbers`), the plan (fresh read of Tally) and posting one voucher per request.
- Transaction type per line: search rules `<bank>TypeRules` in settings (`cleanRules`, `typeFor` in `src/tally.cjs`),
  first match wins, else the default `<bank>TransactionType`. Progress goes to the page on the `progress` IPC event;
  posting always passes through the confirmation pop-up.
- Bank reconciliation (read only): `src/reco.cjs` (`periodDays` max 31, `reconcile` matching cheque no. → UTR →
  amount within 3 days, `totals`, `recoWorkbook`), `readLines` in `src/statement.cjs` (in and out, balance column),
  `fetchBankEntries` (one date) in `src/tally.cjs`; IPC `reco:*` in `src/main.cjs`, kept in
  `<userData>/reco/<bank>.json`. The check (karty, 14 Dec 2026): every statement row in Tally, and the statement's
  total for the period against Tally's total for the same dates; opening and closing balances are not used (the
  ledger balance is no longer read). The sidebar has sections (`navDaily` = SBI, `navOther` = second bank, `navReco`), no
  list of dates; `currentBank` in renderer.js replaces the old `#bank` select (0.17.0).
  Layout (karty, 12 Dec 2026): `#recoBar` + `#recoSplit` are one screen tall (`calc(100vh - 70px)`) so the summary
  scrolls away; tables scroll on their own (`overscroll-behavior: contain`) and a wheel handler on `#recoSplit` scrolls
  the page first until the hovered side is fully in view. `#recoFocus` toggles `.reco-focus` (hides the summary).
- Bank details on a posted receipt (`voucherXml`): NAME (unique), TRANSACTIONTYPE, PAYMENTFAVOURING, STATUS No and
  PAYMENTMODE Transacted. Without PAYMENTMODE Tally's own BRS leaves the receipt out until it is re-saved on screen
  (karty, 12 Dec 2026). `bankEntriesFrom` gives `bankDetails` (transacted / no-mode / none); reco marks no-mode lines.
- 0.9.8's PAYMENTMODE fix did NOT bring posted receipts into Tally's BRS (karty, 12 Dec 12:00). Real cause unknown:
  Settings > Compare two vouchers (`fetchVoucherDetails`/`flattenVoucher`, IPC `diag:vouchers`, `diag:save`) diffs a
  posted receipt and a re-saved one, read only, one date. 0.10.2: reads via collection `BRCFullVouchers`
  (`FULL_VOUCHER_FETCH`, named fields) first, Day Book only as fallback; real Tally sent nothing from the Day Book. Fix the posting from that diff, not from guesses.
- The cause, from Tally's own before/after of a re-saved receipt (karty, 14 Dec 2026): the Cr ledger (Suspense A/c. (SBI))
  is a bank ledger, and on save Tally changes the bank line to TRANSACTIONTYPE Inter Bank Transfer, TRANSFERMODE NEFT,
  PAYMENTFAVOURING and BANKPARTYNAME = the Cr ledger (posted: e-Fund Transfer, others blank). 0.10.3: `plan` reads the
  Cr ledger's group chain (`groupsRequest`, `isBankGroup`) and, when it is a bank ledger, posts every line that way
  (`INTER_BANK`), overriding the set or searched transaction type. Not a bank ledger: unchanged.
- 0.11.0 Fix receipts (karty chose a button, 14 Dec): `src/fix.cjs` `plan` (read only, one date, via
  `fetchFullVouchers`) and `run`; Tally write is `alterXml` behind `assertAlterOneVoucherOnly` (one VOUCHER,
  ACTION Alter, DATE + TAGNAME "Voucher Number" + TAGVALUE), built by `voucherXml` with `v.alter`. IPC `fix:read`,
  `fix:run` (re-plans, refuses if the company or ticked numbers changed). UI confirm `#fixConfirm` before any write.
  Untested on real Tally: whether Alter by voucher number replaces the ledger lines as expected.
- 0.12.0: karty's Suspense is NOT under a bank group (14 Dec), yet Tally still makes the line Inter Bank Transfer on save.
  Settings `interBankPairs` [{bank, ledger}] (`cleanPairs`, `pairListed`); `postsInterBank` = pair listed OR bank
  group; used by `plan` and `fix.plan`. UI: `#interBankPairs`, `#ibBank`, `#ibLedger`, `#ibAdd`.
- 0.13.0 (karty, 14 Dec): per bank `${b}RefRules` (search texts, `cleanRefRules`, `refRuleFor`); `narrationFor(c,
  withAmount, withRef)` puts "Ref No. <ref>" after the description, before the amount, skipped when the description
  already has the ref. UI: `#applyRef`, `#refRules` in the filter bar; Ref No. cell flag "in narration".
- 0.17.0 (karty, 16 Dec 2026) second bank ('other') only: a Cr ledger per line. `otherLedgerRules` ({match, ledger},
  `cleanLedgerRules`, `ledgerRuleFor` in tally.cjs); picks per date per line in the day page `banks.other.ledgers`
  (`setLedger` in days.cjs, IPC `day:pickLedger`, keyed by `creditKey`). `ledgerFor` in post.cjs: pick > rule > Settings;
  `plan` returns `perEntry` and `ledgers` (every ledger but the bank's, with `billWise` from ISBILLWISEON and
  `interBank`); a bill-wise ledger gets `<BILLALLOCATIONS.LIST>` On Account; unknown ledger → `ledgerMissing`, no type →
  `noType`, never posted. `post:run` has a `postingNow` lock and checks `expectLedgers` against the fresh plan. UI:
  `#ledgerTools` (`#searchLedger`, `#applyLedger`), `#ledgerRules`, Cr ledger column (`ledgerCell`), preview
  `.ledger-pick` inputs with `#postLedgerList`; renderer `posting` flag keeps Post off mid-run.
  0.17.1: never search the group list per ledger (froze the main process on a large company): use
  `bankGroupChecker(groups)` (indexed, memoised) and Maps; `post.test.cjs` times a 20,000-ledger plan.
  Second bank posts in `ledgerBatches` order (default ledger, then rule ledgers in rule order, then picks); `plan`
  orders and numbers the preview the same way; `post` waits GAP_MS between vouchers and BATCH_GAP_MS between ledgers.
  0.17.2: `#sbiInterBank`/`#otherInterBank` ticks are views of `interBankPairs` (bank ledger → target ledger);
  `fix.cjs` second bank covers every ledger paired with its bank (`targetLedgers`).
  0.17.3: second bank with its default pair ticked (`plan.allInterBank`): every line Inter Bank Transfer, mode from
  `transferModeFor` (RTGS if the line says so, else NEFT), bank party = Cr ledger; `fix.cjs` `anyLedger` covers any Cr
  ledger and keeps one whole-amount On Account bill.
- Last entry by serial number: `lastEntry`/`publicLast` in `src/post.cjs`, used by the check, the plan and the read-back
  after posting; one date per Tally request, up to `LOOK_BACK_DAYS` back. Never from the bank ledger (karty, 12 Dec 2026).
  The check smoke reads from the computer's today back to 10/12/2026, so it needs today within 31 days of that date.
- 0.16.0 (karty, 15 Dec 2026: cash deposits have no UTR, one cash deposit per branch a day): `readStatement` reads the
  branch column (`HEADS.branch`: SBI "Branch Code", Axis "Branch Name(SOL)", prefix "branch") into `credit.branch`;
  per bank `${b}BranchRules` (same cleaning as RefRules, `branchRuleFor`); `narrationFor(c, withAmount, withRef,
  withBranch)` adds "Branch <branch>" after the Ref No., before the amount, not when the description already has it.
  UI: `#applyBranch`, `#branchRules`, Branch column (`branchCell`) in the tables; Excel bank sheets have a Branch column.
- 0.15.0 don't-import list (karty, 15 Dec 2026: counter cheques are entered on receipt, clear 2-3 days later): per bank
  `${b}SkipWords` (`cleanSkipWords`, max 500; `skipWordFor`: digits-only = whole number, leading zeros ignored, else
  substring of description + ref). `applySkip` in match.cjs moves notEntered/toCheck lines to `skipped` (with `from`,
  `skipWord`) and can be re-applied to a saved result (`day:open`, `result:save`); `plan` never offers them. UI:
  `#applySkip`, `#skipRules` (filter bar), Settings `#skipBank`/`#skipNew`/`#skipWords`, tab `#skippedTab`. Reco ignores the list.

- 0.17.4 (removed in 0.17.6): a year-wide taken-number check.
  the voucher type already has. This is the one deliberate exception to one date per request: it spans the financial
  year (1 Apr to 31 Mar) but is filtered by voucher type and exact numbers, so Tally returns only the few vouchers that
  clash. Numbering goes on after the highest clash (up to 5 rounds); `takenNumbers` feeds the guard in `post()`; a
  failed read stops the plan. Hand entries on older dates were reusing the app's numbers (karty, 16 Dec 2026).
- 0.17.5: `fillTable`/`moreRows` in `src/renderer.js` draw the page's lists 200 rows at a time and add more on scroll
  (2,000 rows took 0.3-0.4 s of layout each redraw). The posting preview and the reconciliation tables still draw every
  row: the preview's ticks and Select all, and the reconciliation's pairing, need every row in the page. `Post.readOnce`
  keeps the ledger and group lists for one plan.
- 0.17.6: the 0.17.4 year-wide `BRCTakenNumbers` request froze karty's Tally (17 Dec 2026) and was removed with
  `fetchTakenNumbers`. Never ask Tally for more than one date again, however tightly filtered. `lastEntry` now reads
  the last `SURE_DAYS` (10) dates one per request and takes the highest number in the pattern among them.
- 0.17.7: transaction type order per line is pick (`typePicks`, kept as `day.banks[b].types`) > search rule > Inter Bank
  (pair, bank-group ledger or everyLine) > Settings default. Never let Inter Bank replace a type the person chose: it
  posted karty's Cash lines as transfers (17 Dec 2026). `postRun` checks `expectTypes` like `expectLedgers`.
  `SURE_DAYS` is 5.
- 0.17.8: the read-back fetch includes `AllLedgerEntries.BankAllocations.TransactionType`; `Post.landed` gives
  `sentTransType`, `tallyTransType` and `typeDiffers`, shown in the posted list.
- Amount in narration per date (0.24.0, karty 23 Dec 2026): `${bank}NarrationAmount` in Settings is the account's
  usual choice; `days.setNarrationAmount(date, bank, true|false|null)` keeps a choice for one bank on one date
  (`entry.narrationAmount`, kept by `setStatement`); IPC `day:narrationAmount`. `Post.plan(..., { narrationAmount })`
  returns `narrationAmountDefault`, `narrationAmountFrom` ('settings'|'date') and each voucher's `otherNarration`, so
  the preview box `#postAmount` swaps narrations without reading Tally again. `post:run` takes `expectAmount` and
  posts nothing when it differs.
