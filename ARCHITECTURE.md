# Architecture — Relay NDR Rescue

Relay is a single-process, zero-external-DB Node.js (>= 22) application combining a deterministic-first multilingual NDR conversation engine, a fault-tolerant Dellivery TMS integration client, a SQLite WAL persistence layer, a background reminder & outbound voice worker, and a React 19 + Vite operations console.

---

## 1. System Diagram

```mermaid
flowchart LR
  TMS["Dellivery TMS API (30 rpm, 5xx, paginated)"] -->|"POST /api/webhooks/tms or GET /v1/ndr"| API["server/api.ts"]
  EVAL["Automated Eval / Customer Chat"] -->|"POST /api/eval/conversations"| API
  API --> AGENT["domain/agent.ts + intent.ts + copy.ts"]
  AGENT -.->|"Unknown phrasing only, maskForLlm()"| LLM["domain/llm.ts (Optional OpenAI)"]
  AGENT -->|"GET /v1/pincodes/pin"| TMS_CLIENT["server/tms.ts"]
  API --> STORE["server/store.ts (SQLite WAL)"]
  STORE -->|"Idempotency-Key + read-back GET"| TMS_CLIENT
  TMS_CLIENT --> TMS
  WORKER["server/reminders.mjs (15s loop)"] -->|"1 reminder + voice escalation"| STORE
  WORKER --> VOICE["server/voice.ts (VOICE_WEBHOOK_URL)"]
  UI["React 19 Ops Console (app/)"] <--> API
```

### End-to-End Write-Then-Verify Flow

```mermaid
sequenceDiagram
  participant C as Customer / Eval Hook
  participant A as server/api.ts & domain/agent.ts
  participant S as server/store.ts (SQLite WAL)
  participant T as Dellivery TMS API

  C->>A: POST /api/eval/conversations {awb, tms_api_key}
  A->>T: GET /v1/ndr?awb=... (fallback: GET /v1/shipments/{awb})
  T-->>A: NDR payload (reason, attempt_no, customer, address)
  A->>S: Check opt_outs(tenant, SHA-256(phone)) & insert case
  A-->>C: {conversation_id, messages: [{text}]}

  C->>A: POST /api/eval/conversations/{id}/messages {text}
  opt Contains 6-digit PIN
    A->>T: GET /v1/pincodes/{pin} (cached + coalesced)
  end
  A->>A: Safety gates (STOP / abuse / blocked / off-topic) + proposal vN
  A-->>C: Confirmation prompt (explicit "Yes" required)

  C->>A: "Yes" / "Haan" / "हाँ" / "ஆம்"
  A->>S: Lock signed = version, status = Verifying
  S->>T: POST /v1/shipments/{awb}/... (Idempotency-Key, noRetry: true)
  Note over S,T: Even if HTTP response drops or times out:
  S->>T: GET /v1/shipments/{awb} (read-back verification)
  alt Remote state matches draft
    S->>S: Record receipt, status = Updated/Returned
    A-->>C: Confirmed message
  else Not persisted yet (on initial send)
    S->>T: Single retry with EXACT SAME Idempotency-Key
    S->>T: Second read-back GET
  else Mismatch or still unverified
    S->>S: Freeze automation, status = Review
  end
```

---

## 2. Data Model

### SQLite Schema (`drizzle/0000_military_nemesis.sql`, `PRAGMA user_version = 2`, WAL mode)

| Table | Primary Key / Unique Index | Purpose & Key Columns |
| --- | --- | --- |
| `workspaces` | `PK(id)` | Tenant workspace keyed by `SHA-256(key)`. Stores `policies` (JSON `Rules`), `mode` (`'live' \| 'sandbox' \| 'demo'`), `tms_key` (server-side only), `tms_base_url`, `created`. |
| `cases` | `PK(id)`, `UNIQUE(tenant, awb)` | One row per shipment NDR. Holds optimistic concurrency `revision`, `payload` (serialized `Shipment` JSON with messages, events, draft, signed, verified, voiceCall, optedOut), and `updated` timestamp. |
| `carrier` | `PK(case_id)` | Idempotency ledger storing `operation` (`{caseId}.{version}`), serialized `outcome`, and `at` timestamp — guarantees replay drills and offline/demo cases never double-write. |
| `opt_outs` | `PK(tenant, phone_hash)` | Cross-shipment `STOP` suppression ledger storing `SHA-256("phone:" + phone)` (never raw phone numbers), originating `awb`, and timestamp `at`. |
| `calls` | `PK(id)`, `IDX(tenant, at)` | Rolling 60-second rate-limit bucket for demo/eval workspace operations (capped at 30 req/min). |
| `voice_calls` | `PK(id)`, `IDX(tenant, case_id)` | Durable audit log for outbound voice escalations: `awb`, `status` (`queued \| dispatched \| completed`), localized IVR `script`, `external_ref`, `created`, `updated`. |
| `regressions` | `PK(id)` | Anonymized incident-to-regression test cases (`name`, `payload` JSON `RegressionCase`, `created`) created directly from Inbox cases and replayed in the Lab. |

### Core Domain State Machine (`Shipment.status` in `domain/model.ts`)

```mermaid
stateDiagram-v2
  [*] --> Waiting: NDR ingested
  Waiting --> In_chat: Customer replies
  Waiting --> Stopped: STOP opt-out
  Waiting --> Review: Language outside brand policy
  In_chat --> Confirming: Structured proposal vN created
  Confirming --> Confirming: Correction (withdraws vN, creates vN+1)
  Confirming --> In_chat: Bare "No" or safety block
  Confirming --> Verifying: Explicit "Yes" matching latest vN
  Verifying --> Updated: Read-back verified (Reschedule / Address / Landmark / Prepaid)
  Verifying --> Returned: Read-back verified (Return / RTO)
  Verifying --> Review: Carrier mismatch or unresolved after retry
  In_chat --> Human: Operator takeover
  Confirming --> Human: Operator takeover (proposal withdrawn)
  Human --> In_chat: Operator resumes agent
  Human --> Stopped: STOP overrides takeover
  In_chat --> Closed: Abuse (polite close, 0 writes)
  In_chat --> Review: Human requested / 2 unclear replies / policy exclusion
  Updated --> Stopped: STOP (suppresses future NDRs)
```

### PII & Privacy Boundary

- **Never stored raw:** Customer phone numbers are converted immediately to `SHA-256("phone:" + phone)` on ingestion (`server/api.ts`).
- **Masked before storage/UI:** `mask()` strips emails (`[contact]`), API keys/bearer tokens (`[secret]`), OTP/CVV/UPI PIN (`[private]`), and 9+ digit phone strings (`[number]`) in strict secret-before-phone order while preserving spacing.
- **Extra-strict LLM boundary:** `maskForLlm()` additionally redacts house/flat/unit identifiers (`[unit]`) and 6-digit pincodes (`[pincode]`) before any optional call to `domain/llm.ts`.

---

## 3. Key Reliability & Safety Guarantees

1. **Rate-limited, fault-tolerant TMS client (`server/tms.ts`):** Sliding 28 req/min per-key window below the 30 req/min server limit (waits up to the full rolling window rather than firing early), exponential backoff + jitter on HTTP 5xx, `Retry-After` honoring on HTTP 429, pagination loop protection, and bounded 5-minute LRU + in-flight deduplication on `GET /v1/pincodes/{pin}`.
2. **Idempotent write-then-verify (`server/store.ts`):** Mutating calls carry `Idempotency-Key: {caseId}.v{version}.{action}` with `noRetry: true`. On any dropped response or timeout, Relay reads `GET /v1/shipments/{awb}` **before** deciding to confirm, retry once with the **exact same key**, or freeze into `Review`. Verified against live TMS response shapes (`REATTEMPT_SCHEDULED`, updated `address`, `PREPAID_PENDING` + `payment_link`, `RTO_CONFIRMED`, `opted_out: true`).
3. **Optimistic concurrency control:** `UPDATE cases ... WHERE revision=?` prevents race conditions between simultaneous confirmations, webhooks, background reminders, and operator takeover.
4. **Cross-shipment `STOP` suppression:** Saying `STOP` in any language immediately withdraws pending proposals, cancels reminders, blocks outbound voice escalation, stores `SHA-256(phone)` in `opt_outs`, and calls `POST /v1/shipments/{awb}/opt-out`.
5. **Durable background escalation (`server/reminders.mjs`, `server/voice.ts`):** 15-second worker reads due SQLite deadlines (safe across restarts), sends at most **one** reminder, and queues/dispatches a localized outbound voice webhook (`VOICE_WEBHOOK_URL`) once unanswered past `VOICE_DELAY_MINUTES`.

---

## 4. Key Architectural Trade-offs

| Decision | Chosen Approach | Alternative Considered | Rationale & Trade-off |
| --- | --- | --- | --- |
| **Dialogue Engine** | Deterministic-first multilingual state machine + optional PII-masked LLM fallback (`OPENAI_API_KEY`) | Pure LLM agent with tool calling | **Why:** Zero hallucinated discounts/refunds, **₹0.00/turn** local inference (vs ~₹13/rescue multi-turn LLM bots), sub-10 ms latency, and **300/300** on the official pilot pack. **Trade-off:** Novel colloquial paraphrases rely on the optional `maskForLlm()` fallback or human `Review` queue + incident-to-regression loop. |
| **TMS Ingestion** | Webhook (`POST /api/webhooks/tms`) **and** paginated polling (`GET /v1/ndr`) | Webhooks only | **Why:** TMS engineering flagged that webhooks drop events intermittently. Dual intake guarantees zero lost NDRs. **Trade-off:** Must deduplicate by `(tenant, awb)` and stay under the 28 req/min client cap. |
| **Write Failure Handling** | `noRetry: true` + `Idempotency-Key` + read-back `GET` before single retry | Blind automatic HTTP retries on 5xx/timeouts | **Why:** Prevents double-booking shipments on courier runs when a response drops after server commit. **Trade-off:** Adds one read call per write, consuming slightly more of the 30 req/min quota. |
| **Persistence** | Single-node SQLite (`node:sqlite`, WAL mode) with thin D1-compatible prepared-statement interface | Managed PostgreSQL / Redis | **Why:** Zero external dependencies, transactional schema versioning (`PRAGMA user_version`), instant cold start, and handles thousands of NDRs/day on one persistent volume. **Trade-off:** Horizontal multi-replica scaling requires swapping `sqlite.mjs` for Postgres/libSQL/D1 while leaving `server/` and `domain/` unchanged. |
| **Voice Escalation** | Triggered only after 1 unanswered reminder (or manual operator action) via webhook adapter | Outbound AI call on every NDR | **Why:** Keeps variable cost well under the **₹10/rescue** budget (~₹0.45–₹0.90 amortized) and avoids spamming customers who reply on chat. **Trade-off:** Slightly slower escalation for completely non-responsive customers unless `VOICE_DELAY_MINUTES` is lowered. |
| **Workspace Auth** | Deterministic tenant hashing (`SHA-256(key)`) with zero login friction in demo mode and server-side `tms_key` | Full user accounts / OAuth | **Why:** Matches FDE pilot & automated eval requirements (incognito-ready console + raw `tms_api_key` on eval hooks). **Trade-off:** Production rollout across 40 Gurugram ops agents should add SSO/RBAC and audit actor IDs before GA. |
| **Pincode Check** | Live `GET /v1/pincodes/{pin}` first, compact `pinTable` fallback offline | Hardcoded static India pincode DB | **Why:** Always reflects current carrier serviceability without shipping a bloated static table. **Trade-off:** Demo mode (without a TMS key) only covers a small subset of sample city pincodes. |
