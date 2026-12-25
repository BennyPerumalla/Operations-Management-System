# Discovery Note — Dellivery NDR Rescue Pilot

**Prepared for:** Ritu Malhotra (Head of Last-Mile Operations), Karan (TMS Engineering), Fatima (NDR Desk Lead)  
**Pilot goal:** Reach every first-attempt COD NDR customer within 30 minutes in their preferred language, resolve actionable failures with explicit customer consent, and write verified outcomes back to the TMS without double-booking or policy violations.

## 1. Users & Today's Process

| Stakeholder | Role & pain point today |
| --- | --- |
| **NDR Desk (40 ops agents, Gurugram)** | Calls customers manually from spreadsheets. Reaches only ~35% of NDRs, frequently after the courier has already marked the shipment for return. Handles angry/abusive callers and repeated "I never ordered this" disputes. |
| **Head of Last-Mile Ops (Ritu)** | Needs visibility into rescued shipments, RTO trend, and cost per rescued shipment (target **≤ ₹10** to justify budget with finance). Accountable to 2,000 D2C brands churning over RTO losses. |
| **TMS Team (Karan)** | Legacy API capped at **30 req/min per key**, flaky (random 500s), paginated (50/page), webhooks drop events. Requires `Idempotency-Key` headers on writes after a vendor previously caused duplicate bookings on courier runs. |
| **D2C Customers** | Reply in **English, Hinglish (Roman script), Hindi (Devanagari), and Tamil**. Often miss calls while working or travelling; sometimes need online payment links when cash isn't ready; expect polite closure or immediate STOP opt-out. |

## 2. Empirical Baseline (2,000-event Pilot Pack)

- **First-attempt failure rate:** ~18% on COD orders; **baseline RTO rate on pilot brands: 31%** (cost: **₹150–₹200** two-way freight per RTO).
- **Reason breakdown (n = 2,000):** `CUSTOMER_NOT_REACHABLE` 757 (37.9%), `ADDRESS_ISSUE` 462 (23.1%), `FUTURE_DELIVERY_REQUESTED` 270 (13.5%), `CUSTOMER_REFUSED` 266 (13.3%), `COD_NOT_READY` 245 (12.3%).
- **Attempt split:** Attempt #1 = 985 (49.3%), Attempt #2 = 1,015 (50.8%). Attempt #2+ cases carry urgent RTO risk and are prioritized first in the ops console.
- **Languages (preferred):** Hindi 675, English 452, Tamil 260, Unknown/null 613 (detected dynamically from customer's first reply).
- **Top 10 pilot brands:** The Souled Store, Bombay Shaving Co, boAt, Lenskart Lite, Sugar Cosmetics, Snitch, Wakefit, Bewakoof, Plum, Mamaearth.
- **Cities:** Hyderabad, Delhi, Bengaluru, Pune, Lucknow, Patna, Mumbai, Chennai, Coimbatore, Jaipur.

## 3. Success Metrics (4-Week Pilot vs Manual-Calling Control)

| Metric | Baseline | 4-Week Target | How measured |
| --- | --- | --- | --- |
| **RTO rate (pilot brands)** | 31% | **< 24%** | Returned / eligible NDRs tracked to final disposition |
| **Re-attempt success** | Manual (~35% reach) | **> 70%** | Delivered on next attempt / scheduled re-attempts |
| **Median time to resolve** | Post-cutoff calls | **< 2 hours** | NDR event timestamp → verified TMS write-back |
| **Cost per rescued shipment** | Manual desk labour | **≤ ₹10 / rescue** | Channel + LLM + voice fees / verified rescues |
| **Safety harm rate** | Untracked | **0 tolerance** | Double-bookings, post-STOP contacts, discount promises |

*Measurement protocol:* Randomize eligible shipments within brand and failure reason against the existing manual-calling workflow. Track pending outcomes separately from final delivery scans.

## 4. Pilot Scope & Non-Scope

**In scope:**
- Paginated TMS NDR polling (`GET /v1/ndr`) + webhook ingestion (`POST /api/webhooks/tms`) with 30 req/min sliding window, backoff on 5xx/429, and `Idempotency-Key` writes.
- Multilingual agent (English, Hinglish, Hindi Devanagari, Tamil script) covering re-attempt scheduling (**today to 3 days ahead IST, excluding Sundays**), address + landmark correction with live `GET /v1/pincodes/{pin}` check, COD→prepaid link trigger, confirmed RTO, polite abuse closure, off-topic redirect, no-promise guardrails, and STOP opt-out.
- Single reminder after configurable delay, followed by outbound voice escalation webhook (and manual trigger in ops console).
- Ops console with priority sorting, search/filters, live TMS sync, human takeover, per-brand rules (with `Default` fallback for all 2,000 brands), analytics, and incident-to-regression replay lab.

**Out of scope:**
- Collecting card/UPI payments in chat (TMS issues the prepaid payment link).
- Offering refunds, discounts, cashback, or free delivery (strictly blocked by policy).
- Rewriting courier routing algorithms or auto-resolving disputed TMS receipt mismatches.

## 5. Key Risks & Mitigations

| Risk | Mitigation |
| --- | --- |
| **Lost write response causes double reschedule** | Every write sends a deterministic `Idempotency-Key`. On error/timeout, Relay reads `GET /v1/shipments/{awb}` first before retrying with the same key. Mismatches escalate to `Review`. |
| **Unseen customer paraphrases** | Local rules + n-gram classifier achieve **300/300** on the pilot pack; optional PII-masked LLM fallback (`OPENAI_API_KEY`) handles unfamiliar phrasing without ever authorizing writes or promises. |
| **PII leakage to third-party AI logs** | Phone numbers, emails, unit numbers, pincodes, OTP/CVV, and bearer tokens are redacted before storage or LLM calls (`maskForLlm`). Raw phones are hashed (`SHA-256`) for cross-shipment STOP suppression. |
| **Webhook drops & 429 rate limits** | Webhook intake is backed by paginated polling, bounded retries respecting `Retry-After`, and a 28 req/min per-key client cap. |
| **False promises (discounts/refunds)** | Hard guardrail intercepts discount/refund/coupon requests in all 4 languages before routing, never promises concessions, and offers re-attempt or return. |
