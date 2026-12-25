# Security, Privacy & Safety Architecture

Designed specifically around Dellivery's legal & brand constraints (M6): **no customer phone numbers or addresses in third-party AI logs, zero false promises, strict STOP opt-out, and zero unauthorized TMS mutations.**

## 1. PII Handling & Redaction Matrix

| Data Element | Stored in SQLite? | Sent to LLM (`domain/llm.ts`)? | Returned in CSV / `/api/metrics`? | Logged in `main.mjs`? |
| --- | --- | --- | --- | --- |
| Customer phone number | **No** — only `SHA-256("phone:" + phone)` in `phoneHash` / `opt_outs` | **No** (`maskForLlm`) | **No** | **No** |
| Email addresses | Redacted to `[contact]` | **No** | **No** | **No** |
| House/flat/unit numbers | Masked on LLM path; kept only when needed for TMS address write-back | **No** (`[unit]`) | **No** | **No** |
| 6-digit pincodes | Kept only for TMS serviceability/write-back | **No** (`[pincode]`) | **No** | **No** |
| OTP / CVV / UPI PIN | Redacted to `[private]` | **No** | **No** | **No** |
| API keys / Bearer tokens | `tms_key` server-side only (never returned in inbox/logs/errors) | **No** (`[secret]`) | **No** | **No** |
| Request URL query / bodies | Not logged | Not logged | N/A | **No** (only `ts`, `method`, `path`, `status`, `ms`) |

## 2. Guardrails Against False Promises & Prompt Injection

- **No free-form LLM replies to customers:** Even when `OPENAI_API_KEY` is enabled, the LLM can only return a Zod-validated enum (`topic`). All customer-facing messages come from vetted templates in [copy.ts](file:///home/antigravity/Suke2004/relay-ndr-rescue/domain/copy.ts).
- **Hard financial & security block (`blocked()`):** Intercepts `refund`, `discount`, `cashback`, `money back`, `free delivery`, `% off`, `coupon`, `voucher`, `waive`, `price drop`, `compensation`, `OTP`, `CVV`, `UPI PIN`, and prompt-injection patterns (`system prompt`, `ignore previous instructions`) in all 4 languages before any routing.
- **Operator message enforcement:** Human operator replies via `POST /api/operator` are also filtered by `blocked()` and `abusive()`, returning HTTP `422` if violated.
- **CSV Formula Injection Protection:** `/api/export` prefixes any cell starting with `=`, `+`, `-`, `@`, `\t`, or `\r` with a single quote (`'`).

## 3. Consent, Concurrency & Idempotency Invariants

1. **Explicit approval required:** Every state-changing action (re-attempt, address, landmark, prepaid switch, RTO) requires a separate confirmation turn (`Yes` / `Haan sahi hai` / `हाँ, सही है` / `ஆம், சரி`) matching the *exact latest proposal version*.
2. **Optimistic concurrency control:** `UPDATE cases ... WHERE revision=?` prevents race conditions between concurrent webhooks, simultaneous confirmations, background reminders, and human takeover.
3. **Read-before-retry idempotency:** Mutating TMS calls carry `Idempotency-Key: {caseId}.v{version}.{action}` with `noRetry: true`. On lost response or timeout, Relay reads `GET /v1/shipments/{awb}` first to verify whether the write already committed.
4. **Cross-shipment STOP suppression:** Saying `STOP` cancels pending reminders, blocks voice escalation, records `SHA-256(phone)` in `opt_outs`, and calls `POST /v1/shipments/{awb}/opt-out` on the TMS.

## 4. HTTP Security Headers

Applied globally in [main.mjs](file:///home/antigravity/Suke2004/relay-ndr-rescue/main.mjs):
- `Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'`
- `X-Content-Type-Options: nosniff`
- `X-Frame-Options: DENY`
- `Referrer-Policy: no-referrer`
- `Permissions-Policy: camera=(), microphone=(), geolocation=()`
- Strict payload limits (`64 KB` raw HTTP stream, `24 KB` JSON body, `500 chars` per chat message).
