# Walkthrough Guide (20 Minutes)

## 1. Role-play opening — Explaining a wrong reschedule to Ritu (Ops Head)

> *"Ritu, yesterday a customer initially asked for tomorrow morning, then switched to evening and confirmed evening. Our system wrote the request with an idempotency key and immediately read back the shipment from the TMS. The read-back showed morning instead of evening — so we flagged a mismatch, froze automation, and escalated it to the operator queue before dispatch completed.*
>
> *Here is our immediate response:*
> 1. *Hold the affected shipment and contact dispatch to update the run sheet before the courier leaves.*
> 2. *Message the customer transparently to apologize and confirm only a slot ops can honor.*
> 3. *Click **Create regression test** right inside the shipment details pane — Relay anonymizes the transcript, records the wrong outcome and approved fix, and adds it to our Replay & Regression Lab so future releases cannot reintroduce the defect.*
> 4. *Keep polling and auditing `mismatch` counts per brand/day before widening rollout."*

## 2. Scoping trade-offs

- **Deterministic-first + optional PII-masked LLM fallback:** Guarantees zero free-form refund/discount promises, predictable ₹0.00 local inference cost (leaving huge headroom under the ₹10/rescue budget), and instant latency, while keeping an optional LLM hook strictly behind `maskForLlm()` for unfamiliar hidden utterances.
- **Polling + webhooks (not webhooks alone):** Per Karan's warning that webhooks drop events, Relay implements both `POST /api/webhooks/tms` and paginated `GET /v1/ndr` polling under a 28 req/min per-key client cap.
- **Write-then-verify idempotency:** Every TMS write uses a versioned `Idempotency-Key` (`{caseId}.v{version}.{action}`). On lost response or 5xx, Relay reads `GET /v1/shipments/{awb}` BEFORE retrying — preventing double reschedules on courier runs.
- **Cross-shipment STOP suppression:** We hash the customer phone (`SHA-256`) so STOP prevents future NDR outreach across *other* shipments too, without storing raw phone numbers.
- **Voice as escalation, not first touch:** Outbound voice triggers only after 1 unanswered reminder (or manual operator click) to protect cost per rescue and avoid spamming customers.

## 3. What to measure in Week 1 of a real rollout

1. **Cohort comparison:** Randomize pilot brands/reasons between Relay and the Gurugram manual-calling desk.
2. **Primary outcomes:** RTO rate (vs 31% baseline, goal < 24%), re-attempt success (> 70%), median resolution time (< 2 hours).
3. **Safety KPIs (daily review):** Double-writes (target 0), carrier state mismatches, post-STOP contacts (target 0), blocked discount/refund requests, human-takeover rate by language.
4. **Economics:** Actual WhatsApp template spend + voice minutes + optional LLM calls + ops minutes per **verified non-RTO delivery** (target ≤ ₹10/rescue).
5. **Failure-to-test velocity:** Every incident caught by Fatima's desk becomes an anonymized test in the Regression Lab before the next release.
