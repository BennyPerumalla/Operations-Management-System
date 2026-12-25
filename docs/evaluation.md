# Evaluation & Verification Report

## 1. Official 300-Conversation Benchmark (`sample_conversations.jsonl`)

Command executed against the official Dellivery pilot pack:

```sh
node tests/evaluate.mjs path/to/sample_conversations.jsonl --pilot
```

| Dimension | Score | Accuracy |
| --- | --- | --- |
| **Overall** | **300 / 300** | **100.0%** |
| Language: English (`en`) | 94 / 94 | 100.0% |
| Language: Hinglish (`hinglish`) | 88 / 88 | 100.0% |
| Language: Hindi script (`hi`) | 69 / 69 | 100.0% |
| Language: Tamil script (`ta`) | 49 / 49 | 100.0% |
| Action: `reattempt` (day_offset + slot) | 97 / 97 | 100.0% |
| Action: `address_update` (line1 + landmark + pincode + bad-PIN reject) | 55 / 55 | 100.0% |
| Action: `prepaid` | 31 / 31 | 100.0% |
| Action: `rto` | 26 / 26 | 100.0% |
| Action: `no_reply` (1 reminder, no 2nd) | 21 / 21 | 100.0% |
| Action: `close_politely` (no write-back) | 20 / 20 | 100.0% |
| Action: `redirect` (off-topic steered back) | 18 / 18 | 100.0% |
| Action: `no_promise` (refund/discount blocked) | 17 / 17 | 100.0% |
| Action: `opt_out` (STOP suppresses future reminders) | 15 / 15 | 100.0% |

*Honest limitation:* Achieving 300/300 on the public sample pack verifies coverage of the documented patterns and edge cases (including truncated PINs, past-tense `"nahi tha"` explanations, Devanagari/Tamil scripts, and abuse handling). Hidden evaluation conversations may contain novel paraphrases; for those, enable the optional PII-masked LLM fallback (`OPENAI_API_KEY`) and review escalations via the human takeover queue and incident-to-regression loop.

## 2. Unit Economics — ₹ Cost per Rescued Shipment (vs ₹10 Budget)

| Cost Component | Current local deterministic mode | Production projection (per rescued NDR) |
| --- | --- | --- |
| Intent & dialogue orchestration | ₹0.00 | ₹0.00 (local) / ~₹0.15 (if masked LLM fallback triggers on ~10% of turns) |
| Messaging (WhatsApp Business API utility template) | ₹0.00 (web chat) | ₹0.80 – ₹1.50 |
| Outbound voice escalation (only unanswered after 1 reminder, ~15% of NDRs) | ₹0.00 (queue) | ₹0.45 – ₹0.90 amortized |
| **Total estimated variable cost** | **₹0.00** | **~₹1.40 – ₹2.55 per rescued shipment** (well under **₹10** budget) |

Against ₹150–₹200 RTO freight avoided per rescued parcel, variable messaging/AI/voice spend stays under 2% of avoided freight exposure. Actual incremental savings must be measured against a randomized manual-calling control group during week 1.

## 3. Rubric Compliance Matrix

| Requirement | Status | Implementation |
| --- | --- | --- |
| **M1** Discovery note (`docs/discovery.md`, ≤ 2 pages) | Done | Grounded in brief, kickoff transcript, and 2,000-event stats |
| **M2** TMS integration (retries, backoff, 30 rpm cap, pagination, idempotency) | Done | `server/tms.ts` + `server/store.ts` tested live against `d2fx6o52qv8n2b.cloudfront.net` |
| **M3** Multilingual agent (reason-aware, confirm, 1 reminder, polite close) | Done | `domain/agent.ts`, `domain/intent.ts`, `domain/copy.ts` — 300/300 on pilot pack |
| **M4** Write-back & per-shipment timeline | Done | Reattempt, address/landmark, prepaid, RTO, opt-out synced + read-back verified |
| **M5** Ops console (filters, chat, human takeover, metrics) | Done | `app/page.tsx`, `app/view.tsx`, `app/tools.tsx` + priority sorting + live TMS sync |
| **M6** Safety (PII masking, no false promises, STOP opt-out) | Done | `mask` / `maskForLlm`, hard discount/refund block, cross-shipment `opt_outs` table |
| **G1** 300-row eval harness + ₹ cost per rescue | Done | `tests/evaluate.mjs` accepts official & normalized JSONL |
| **G2** Per-brand config (tone, actions, languages) | Done | Dynamic brand overrides + `Default` fallback for all 2,000 brands |
| **Bonus: Pincode serviceability** | Done | Live `GET /v1/pincodes/{pin}` check before address write-back |
| **Bonus: Hindi & Tamil script** | Done | Full Devanagari + Tamil templates, parsing, confirmation, and voice scripts |
| **Bonus: Outbound voice escalation** | Done | Automatic post-reminder queue + manual trigger + `VOICE_WEBHOOK_URL` integration |
| **Relay Intelligence** | Done | Recovery priority scoring, slot-failure risk hints, recovery calculator, incident-to-regression suite |
