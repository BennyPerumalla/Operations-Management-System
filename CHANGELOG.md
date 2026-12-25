# Changelog — Relay NDR Rescue

## 2026-12-25 — Console redesign, state integrity & fault coverage

### Console
- New design tokens in `app/globals.css`: colour is reserved for case status (Rescued, Review, Takeover, Opted out, RTO); everything else is ink, white and hairlines.
- Inbox triage: sticky search and filters, SLA clock (2-hour pilot target), attempt and priority tags, and keyboard control (`J`/`K`, `Enter`, `T`, `E`, `/`, `F`, `?`).
- Resolve without a carrier write, with Undo. Before and after values in the timeline for address, PIN, slot and payment.
- Optimistic updates that roll back with the exact server error. One request at a time, loading skeletons, and drafts that survive polling and case switches.

### Fixed
- An address change counted as verified on the `ADDRESS_UPDATED` status alone. Street, landmark and PIN must now all match the TMS record.
- Replay drills and "tomorrow" quick replies failed on Saturdays, because tomorrow was a Sunday.
- A TMS that rejected its key dropped the operator into a new demo workspace.
- Concurrent TMS calls could exceed 28 per minute after a wait.
- Parcels delivered or opted out in the TMS kept their reminders in Relay.
- Zero-width characters bypassed the operator policy check.
- A stale tab could resume the bot during a takeover, and voice calls could be sent twice.
- CSV export stopped at 120 rows and garbled Hindi and Tamil in Excel.
- Polling discarded unsaved Brand Rules.

### Tests
- `tests/console.test.mjs` and `tests/mock-tms.mjs` (new). `npm test` is `71 / 71` and no longer depends on the weekday.

## 2026-12-22 — Modern UI Redesign, USP Showcase & Verification Hardening

### Unique Selling Point Showcase (`#why-relay`)
- Added [`app/why-relay.tsx`](app/why-relay.tsx) highlighting Relay's **Zero-Trust Deterministic AI** differentiator against generic LLM chatbots:
  - Editorial hero with core proof metrics (`300 / 300` public pilot pack, `₹0.00` local inference/turn, `0` blind retries on dropped writes).
  - **Interactive Zero-Trust Guardrail Sandbox** running the exact production `clean()`, `maskForLlm()`, `blocked()`, `abusive()`, `stop()`, `classify()`, and `extractAddress()` functions from `domain/intent.ts` directly in the browser with preset test chips.
  - **5-Step Write-Then-Verify Architecture Flow** (`Inbound NDR` → `Deterministic NLU` → `Consent Lock (vN)` → `Idempotent Write` → `Read-Back Verify`).
  - **Head-to-Head Comparison Matrix** (Generic LLM NDR Bot vs Relay across cost, hallucination/discount risk, dropped responses, PII leakage, bad PIN handling, multilingual accuracy, cross-shipment STOP, and regression loop).
  - **Live Instance Telemetry** reading real `GET /api/health` and `GET /api/metrics` with sequence-guarded refresh.

### Modern UI Redesign & UX Fixes
- **Design System (`app/globals.css`, `index.html`)**: Rebuilt design tokens with sticky frosted navigation header (`rgba(255,255,255,0.96)`), tabular numerals, WCAG-friendly contrast, smooth transitions with `prefers-reduced-motion` support, SEO metadata, and clean viewport fitting for `1280×720` and `1440×900` (removed duplicate `.voiceStatus` rule and eliminated bottom composer clipping).
- **App Shell & Routing (`app/page.tsx`)**:
  - Unified 5-tab navigation (`Inbox`, `Analytics`, `Replay lab`, `Brand rules`, `Why Relay`) with consistent hash URL routing (`#inbox`, `#analytics`, `#replay`, `#rules`, `#why-relay`) using `history.pushState` so browser Back/Forward works seamlessly.
  - Fixed default selection bug so the highest-priority active shipment (`Aditya Singh`, Critical Review) is selected automatically, matching Queue row #1.
  - Added live `Review` count badge on the `Inbox` nav tab, unified workspace status pill (`Demo workspace` / `TMS sandbox` / `TMS live`), non-shifting bottom-right toast notifications, and error clearing on modal close.
- **Inbox (`app/view.tsx`)**: Added a live **Zero-Trust Guardrail Strip** inside each conversation (`PII Masked`, `No-Promise Guard`, `Consent lock vN`, `Live TMS Sync / Demo Ledger`), compact KPI rescue progress bar, live `Review` count badge in Queue tabs (aligned with top-nav count excluding replay items), and compact 2-column shipment metadata grid.
- **Analytics, Replay Lab, Brand Rules & Modal (`app/tools.tsx`)**:
  - **Analytics**: Added inline SVG **Language Coverage Donut Chart**, inline rescue-rate progress bars by failure reason, and **Relay vs Generic LLM Bot** unit-economics benchmark inside the interactive ROI calculator.
  - **Replay Lab**: Replaced sparse idle canvas with 3-step scenario preview (`Trigger → Fault / Event → Assertion`), per-drill session pass/fail checkmarks, Idempotency Ledger diff card, and inline error banner inside `RegressionModal`.
  - **Brand Rules**: Expanded to full width matching all other tabs, added live opening greeting preview powered by `domain/copy.ts` `greeting()`, replaced key-order-sensitive `JSON.stringify` with order-independent `samePolicy()`, synced draft on external updates, and distinguished saved `Custom` overrides from amber `Unsaved` edits.
  - **Connect TMS Modal**: Widened to prevent CloudFront URL truncation, added clearly bordered pincode check input with status pill, and clarified endpoint descriptions (2 eval endpoints + 1 webhook endpoint).

### Security & Parsing Fixes (Caught by QA & Independent Review)
- **`domain/intent.ts`**:
  - Fixed **secret-before-phone redaction ordering** in `mask()` so API secrets containing 9+ consecutive digits (e.g., `sk-proj1234567890`) redact cleanly to `[secret]` without leaking prefixes.
  - Fixed phone regex trailing-whitespace capture in `mask()` (`[number] or mail` instead of `[number]or mail`).
  - Expanded OTP/CVV/UPI PIN separator handling (`OTP is`, `OTP -`) and scrubbed them before 6-digit PIN extraction in `extractAddress()` so OTP codes are never mistaken for delivery PIN codes.
- **`tests/tms.test.mjs`**: Added deterministic regression tests covering secret redaction ordering, trailing-space preservation, and OTP-vs-PIN parsing (`40 / 40` passing).

### Verification Summary
- `git diff --check` → exit `0`
- `npm test` → exit `0` (`40 / 40` passing)
- `node verify-local.mjs` → exit `0` (all 5 replay scenarios + SQLite restart + concurrent reminders + STOP suppression verified)
- `npm run evaluate -- tests/practice.jsonl` → exit `0` (`7 / 7`, 100% accuracy, `0` mismatches)
- `npm run build` → exit `0` (`dist/index.html 0.73 kB`, `dist/assets/index-DgJBv7x9.css 33.07 kB`, `dist/assets/index-DPF_DMff.js 296.19 kB`)
- `python3 tests/smoke.py http://127.0.0.1:3000` & full live API matrix → exit `0`
- Fresh-origin browser verification at `1440×900` (`http://127.0.0.1:3000`) → verified `#inbox` composer fit, `#rules` `Unsaved` badge & live greeting preview, `#why-relay` redacted sandbox output (`[number] or mail`, `BLOCKED`, `PIN 560038`), left-aligned comparison headers, and live telemetry with zero console/HTTP errors.
