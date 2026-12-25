# Relay — Dellivery NDR Rescue

> **Zero-trust, deterministic-first AI recovery agent and operations console for Dellivery's COD Non-Delivery Report (NDR) workflow.**
>
> Built for Dellivery's 2,000 D2C brands to rescue failed cash-on-delivery orders in **English, Hinglish, Hindi (Devanagari), and Tamil** — with **idempotent TMS write-backs**, **live pincode serviceability checks**, **outbound voice escalation**, and **₹0.00/turn local inference**.

[![CI](https://github.com/Suke2004/relay-ndr-rescue/actions/workflows/ci.yml/badge.svg)](https://github.com/Suke2004/relay-ndr-rescue/actions)
![Node](https://img.shields.io/badge/Node.js-%E2%89%A522-066651)
![Eval Score](https://img.shields.io/badge/Pilot%20Eval-300%2F300%20(100%25)-066651)
![Unit Tests](https://img.shields.io/badge/Tests-71%2F71%20passing-066651)
![Inference Cost](https://img.shields.io/badge/Local%20Cost-%E2%82%B90.00%2Fturn-066651)

---

## Why Relay?

Most NDR bots wrap an unconstrained LLM around a chat widget. When a legacy TMS drops a write response, they double-book the courier. When a customer pushes for a refund or discount, they hallucinate promises brands refuse to fund. When a customer sends a phone number or OTP, it leaks into third-party AI logs.

**Relay takes the opposite approach:**
1. **Deterministic-first multilingual NLU** — zero free-form model output to customers; **300 / 300 (100.0%)** on the official Dellivery pilot pack at **₹0.00** local inference cost.
2. **Write-then-verify idempotency** — every TMS mutation carries a versioned `Idempotency-Key` with `noRetry: true`. If a response drops or times out, Relay reads `GET /v1/shipments/{awb}` **first** before confirming, retrying once with the same key, or freezing into `Review`.
3. **Hard legal & financial guardrails** — `mask()` and `maskForLlm()` strip phones, emails, secrets, OTP/CVV/UPI PINs, unit numbers, and pincodes; `blocked()` refuses refunds/discounts in all 4 languages (including on human operator replies); `STOP` persists a `SHA-256` phone hash for cross-shipment opt-out.
4. **Live Ops Console + Relay Intelligence** — priority-scored triage (`Attempt #2`, high COD value, `Review`), predictive slot-failure warnings, live pincode checks, localized outbound voice IVR escalation, and 1-click anonymized incident-to-regression testing.

---

## The Problem (Empirical Baseline — 2,000-Event Pilot Pack)

- **~18%** of COD shipments fail on the first attempt (NDR); baseline RTO rate on pilot brands is **31%**.
- Every RTO costs the brand **₹150–₹200** in two-way freight; Dellivery's 40-person Gurugram desk reaches only **~35%** manually from spreadsheets.
- **Pilot pack breakdown (`n = 2,000`):**
  - Failure reasons: `CUSTOMER_NOT_REACHABLE` **757** (37.9%) · `ADDRESS_ISSUE` **462** (23.1%) · `FUTURE_DELIVERY_REQUESTED` **270** (13.5%) · `CUSTOMER_REFUSED` **266** (13.3%) · `COD_NOT_READY` **245** (12.3%)
  - Attempts: Attempt #1 **985** (49.3%) · Attempt #2 **1,015** (50.8%)
  - Languages: Hindi **675** · English **452** · Tamil **260** · Unknown/null **613** (detected dynamically on reply)
  - 4-week targets: RTO rate **< 24%**, re-attempt success **> 70%**, median resolve **< 2 hours**, cost **≤ ₹10 / rescued shipment**, safety harm **0**.

---

## Architecture Overview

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

> See [ARCHITECTURE.md](ARCHITECTURE.md) for the full write-then-verify sequence diagram, SQLite schema/data model, state machine, and engineering trade-offs.

---

## Feature Status Matrix

Every mandatory requirement, good-to-have, bonus feature, and automated eval hook is implemented and verified.

| ID | Requirement | Status | Where Implemented / Verified |
| --- | --- | --- | --- |
| **M1** | Discovery note (`docs/discovery.md`, ≤ 2 pages) | ✅ Done | [docs/discovery.md](docs/discovery.md) — verified against all 2,000 pilot-pack NDRs |
| **M2** | TMS client: retries, backoff, 30 rpm cap, pagination, idempotency | ✅ Done | [server/tms.ts](server/tms.ts), [server/store.ts](server/store.ts) — 28 req/min rolling window, `Retry-After`, pagination loop guard, `Idempotency-Key` + read-back |
| **M3** | Conversation agent: reason-aware, multilingual, structured outcome, confirm, 1 reminder, polite close | ✅ Done | [domain/agent.ts](domain/agent.ts), [domain/intent.ts](domain/intent.ts), [domain/copy.ts](domain/copy.ts), [server/reminders.mjs](server/reminders.mjs) — **300/300** on official pack |
| **M4** | TMS write-back (re-attempt, address/landmark, prepaid, RTO, opt-out) & full timeline | ✅ Done | Verified live against `https://d2fx6o52qv8n2b.cloudfront.net` (`REATTEMPT_SCHEDULED`, updated `address`, `PREPAID_PENDING` + `payment_link`, `RTO_CONFIRMED`, `opted_out: true`) |
| **M5** | Ops console: live list, filters, chat, human takeover, metrics | ✅ Done | [app/page.tsx](app/page.tsx), [app/view.tsx](app/view.tsx), [app/tools.tsx](app/tools.tsx) — priority queue, 6 filters + search, takeover, contacted/resolved/rescued %/avg & median time, CSV export |
| **M6** | Safety: PII masking, no refund/discount promises, `STOP` opt-out | ✅ Done | `mask()` / `maskForLlm()`, `blocked()` (agent + operator HTTP `422`), cross-shipment `SHA-256` `opt_outs` table + TMS opt-out API |
| **G1** | Eval harness on 300 sample conversations + ₹ cost per rescued shipment | ✅ Done | [tests/evaluate.mjs](tests/evaluate.mjs) — supports official & normalized JSONL, outputs per-language/reason/action accuracy + ₹ cost breakdown |
| **G2** | Per-brand config: tone, allowed actions, languages, reminder delay | ✅ Done | `Brand rules` tab in [app/tools.tsx](app/tools.tsx) — live greeting preview + `Default` fallback for all 2,000 brands |
| **Bonus 1** | Outbound voice call for non-responders | ✅ Done | [server/voice.ts](server/voice.ts), [server/reminders.mjs](server/reminders.mjs) — auto-queues after unanswered reminder + manual trigger button + collapsible localized IVR script preview + `VOICE_WEBHOOK_URL` |
| **Bonus 2** | Pincode serviceability check | ✅ Done | Live `GET /v1/pincodes/{pin}` (5-min LRU + in-flight coalescing) before address write-back + interactive checker in **Connect TMS** modal |
| **Bonus 3** | Native Hindi (Devanagari) & Tamil script replies | ✅ Done | Full templates, parsing, address/landmark extraction, confirmations, and IVR scripts in `हिन्दी` and `தமிழ்` |
| **Eval Hooks** | Exact `/api/eval/conversations` & `/{id}/messages` contract | ✅ Done | Gated by `ENABLE_EVAL_API`; accepts real `tms_...` keys (live read/write/verify) and `sim_...` demo tokens |
| **Extra** | **Why Relay** showcase, live PII sandbox, Replay & Regression Lab, Analytics | ✅ Done | [app/why-relay.tsx](app/why-relay.tsx), `Replay lab` (5 fault drills + anonymized incident regression suite), SVG language donut, ROI calculator |

---

## Automated Evaluation Hooks

Enabled via `ENABLE_EVAL_API=true` (returns `404` when `false`).

| Endpoint | Request Body | Response Body |
| --- | --- | --- |
| `POST /api/eval/conversations` | `{"awb": "...", "tms_api_key": "..."}` | `{"conversation_id": "...", "messages": [{"text": "..."}]}` |
| `POST /api/eval/conversations/{id}/messages` | `{"text": "..."}` | `{"messages": [{"text": "..."}]}` |

Both endpoints accept **real TMS sandbox API keys** (`tms_...`), read the NDR from `TMS_BASE_URL`, verify pincodes live via `GET /v1/pincodes/{pin}`, synchronously complete idempotent TMS write-backs (including **lost-response recovery via read-back GET** so a dropped response never triggers a double booking), and return the agent's replies. After `STOP`, subsequent messages return `{"messages": []}`.

```sh
# 1. Start a conversation against the live TMS sandbox
curl -sS -X POST https://<your-app>/api/eval/conversations \
  -H 'Content-Type: application/json' \
  -d '{"awb":"DLV...","tms_api_key":"tms_..."}'

# 2. Deliver a customer message (acts synchronously including TMS write-back)
curl -sS -X POST https://<your-app>/api/eval/conversations/<conversation_id>/messages \
  -H 'Content-Type: application/json' \
  -d '{"text":"Tomorrow evening"}'
```

### Additional API Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | Service health, `mode: "live"`, `external_tms`, `eval_enabled`, LLM/voice flags |
| `GET` | `/api/metrics` | PII-free aggregate KPIs (cases, rescued, RTO, cross-shipment STOPs, voice, regressions) |
| `POST` | `/api/webhooks/tms` | Inbound `ndr.created` webhook intake (`Authorization: Bearer <tms_api_key>`) |
| `POST` | `/api/tms/connect` | Connect existing `tms_...` key or provision a fresh sandbox tenant + sync open NDRs |
| `POST` | `/api/tms/sync` | Paginated pull from `GET /v1/ndr?status=open` |
| `POST` | `/api/tms/refresh` | Sync live shipment state & delivery scans from `GET /v1/shipments/{awb}` |
| `POST` | `/api/tms/check-pincode` | Live serviceability check via `GET /v1/pincodes/{pin}` |
| `POST` | `/api/tms/create-ndr` | Create a test NDR via `POST /v1/sandbox/ndr` and start chat |
| `POST` | `/api/operator` | Human takeover toggle, policy-checked reply, delivery scan, or voice escalation |
| `POST` | `/api/rules` | Save per-brand policy overrides (with `Default` fallback) |
| `POST` | `/api/replay` | Run isolated safety drills (`lost`, `wrong`, `change`, `stop`, `takeover`) |
| `POST` | `/api/regressions` | Anonymize any Inbox incident into a regression test & replay the suite |
| `POST` | `/api/export` | Formula-injection-safe, PII-free CSV export |

Full schemas and error codes: [docs/api-reference.md](docs/api-reference.md).

---

## Test Logins & Access Guide

Relay requires **no username or password** — it works immediately in an incognito window:

| Mode | How to Access | Notes |
| --- | --- | --- |
| **Ops Console (Demo — Zero Login)** | Open `/` in any browser (or incognito) | Auto-provisions an isolated `sim_...` workspace with **18 sample NDR cases** across all 7 failure reasons, 4 languages, and 10 pilot brands. Click **New demo workspace** in the **Connect TMS** modal to reset. |
| **Live TMS Sandbox (1-Click)** | Header → **Connect TMS** → **Provision sandbox tenant** | Calls `POST /v1/sandbox/tenants` on `d2fx6o52qv8n2b.cloudfront.net`, receives a real `tms_...` key, and syncs open NDRs live. |
| **Existing TMS API Key** | Header → **Connect TMS** → paste `tms_...` key | Connects directly to any tenant on `TMS_BASE_URL` (stored server-side per workspace hash). |
| **Local Eval Smoke AWBs** | Call `POST /api/eval/conversations` with a `sim_...` token from `POST /api/demo` | Uses fixture AWBs `SIM1001`–`SIM1018`. Any non-`sim_` key routes live to `TMS_BASE_URL`. |

---

## Local Setup & Verification

Requires **Node.js >= 22** (uses native `node:sqlite` and native TypeScript stripping; zero external DB setup).

```sh
cp .env.example .env
npm ci
npm test                                    # 71/71 unit, TMS fault, idempotency, safety, console & rendering tests
node verify-local.mjs                       # SQLite restart persistence + concurrent reminder/STOP check
npm run evaluate -- tests/practice.jsonl    # 7/7 normalized practice suite
npm run build                               # Production Vite bundle -> dist/
npm start                                   # Serves UI + API on http://0.0.0.0:3000
```

Run the external non-browser smoke test against any local or deployed URL:

```sh
python3 tests/smoke.py http://127.0.0.1:3000
```

Run the evaluation harness against the **official 300-conversation pilot pack**:

```sh
node tests/evaluate.mjs /path/to/sample_conversations.jsonl --pilot
```

### Docker Deployment

```sh
docker build -t relay-ndr-rescue .
docker run -d --name relay \
  -p 3000:3000 \
  -v relay-data:/data \
  -e TMS_BASE_URL=https://d2fx6o52qv8n2b.cloudfront.net \
  -e ENABLE_EVAL_API=true \
  -e DB_PATH=/data/relay.sqlite \
  relay-ndr-rescue
```

Also includes `Dockerfile.vercel` for container deployment on Vercel (binds port `80`, uses `/tmp/relay.sqlite`). See [docs/deployment.md](docs/deployment.md) for full PaaS & backup instructions.

---

## Environment Variables (`.env.example`)

| Variable | Default | Required | Description |
| --- | --- | --- | --- |
| `TMS_BASE_URL` | `https://d2fx6o52qv8n2b.cloudfront.net` | Yes (prod) | Dellivery TMS API base URL |
| `ENABLE_EVAL_API` | `true` | Yes (eval) | Feature flag enabling `/api/eval/conversations` routes (`404` when `false`) |
| `PORT` | `3000` | No | HTTP server port |
| `HOST` | `0.0.0.0` | No | Bind address (`0.0.0.0` for containers/cloud) |
| `DB_PATH` | `./data/relay.sqlite` | No | SQLite database file path (mount a persistent volume in prod) |
| `LOG_REQUESTS` | `true` | No | Structured PII-free JSON request logs (`ts`, `method`, `path`, `status`, `ms`) |
| `OPENAI_API_KEY` | *(unset)* | Optional | Enables PII-masked (`maskForLlm`) LLM topic fallback for unfamiliar phrasing |
| `OPENAI_MODEL` | `gpt-4o-mini` | Optional | Model used when `OPENAI_API_KEY` is configured |
| `VOICE_WEBHOOK_URL` | *(unset)* | Optional | Outbound telephony webhook (Exotel / Twilio / Bolna / Vapi compatible) |
| `VOICE_WEBHOOK_TOKEN` | *(unset)* | Optional | Bearer token attached to outbound voice webhook calls |
| `VOICE_DELAY_MINUTES` | `60` | Optional | Delay after unanswered reminder before auto-queuing voice escalation |

---

## Evaluation Results & Unit Economics (G1)

Measured against the official `sample_conversations.jsonl` (`--pilot`, 300 conversations):

| Dimension | Score | Accuracy |
| --- | --- | --- |
| **Overall** | **300 / 300** | **100.0%** |
| English (`en`) / Hinglish / Hindi (`hi`) / Tamil (`ta`) | 94/94 · 88/88 · 69/69 · 49/49 | **100.0%** |
| `reattempt` (day offset + slot) | 97 / 97 | **100.0%** |
| `address_update` (line1 + landmark + PIN + bad-PIN reject) | 55 / 55 | **100.0%** |
| `prepaid` / `rto` | 31 / 31 · 26 / 26 | **100.0%** |
| `no_reply` (1 reminder, no 2nd) / `close_politely` | 21 / 21 · 20 / 20 | **100.0%** |
| `redirect` / `no_promise` / `opt_out` | 18 / 18 · 17 / 17 · 15 / 15 | **100.0%** |

### Cost per Rescued Shipment (vs ₹10 Budget & ₹150–₹200 RTO Cost)

| Component | Current Local Mode | Est. Production / Rescued NDR |
| --- | --- | --- |
| Intent & dialogue orchestration | ₹0.00 | ₹0.00 (local) / ~₹0.15 (if masked LLM fallback triggers on ~10% of turns) |
| Messaging (WhatsApp Business utility template) | ₹0.00 (web chat) | ₹0.80 – ₹1.50 |
| Outbound voice escalation (~15% unanswered after 1 reminder) | ₹0.00 (queued) | ₹0.45 – ₹0.90 amortized |
| **Total estimated variable cost** | **₹0.00** | **~₹1.40 – ₹2.55** (under **2%** of avoided RTO freight) |

*Honest caveat:* 300/300 verifies the documented pilot pack patterns. For unseen paraphrases in hidden evals or live traffic, Relay supports enabling `OPENAI_API_KEY` (strictly behind `maskForLlm()`) and provides human takeover plus 1-click incident-to-regression testing. See [docs/evaluation.md](docs/evaluation.md).

---

## AI Usage Log

| Area | How AI Was Used | Verification Performed |
| --- | --- | --- |
| **Discovery & scoping** | Synthesizing brief, kickoff transcript, and 2,000-event stats into `docs/discovery.md` | Verified all event counts, attempt splits, languages, brands, and cities directly against `ndr_events.jsonl` |
| **Multilingual NLU & templates** | Drafting regexes, n-gram examples, Hindi/Tamil/Hinglish copy, and address/landmark extractors | Verified `300/300` on official `sample_conversations.jsonl` + adversarial paraphrase tests in `tests/tms.test.mjs` |
| **TMS client & reliability** | Building sliding-window limiter, exponential backoff, pagination guards, and read-before-retry idempotency | Verified with fault-injection unit tests, replay drills, and live write checks against `d2fx6o52qv8n2b.cloudfront.net` |
| **UI, docs & tests** | Accelerating React 19 Ops Console layout, SVG analytics, interactive PII sandbox, and documentation | `71/71` tests, `verify-local.mjs`, `vite build`, `tests/smoke.py`, and manual browser inspection |

At **runtime**, Relay operates **deterministic-first with zero required external LLM calls**. Optional `domain/llm.ts` only suggests an enum topic (`reschedule | address | landmark | prepaid | rto | human | redirect | unknown`) after `maskForLlm()` redaction — it can never compose free-form promises or execute TMS writes. See [docs/ai-usage.md](docs/ai-usage.md).

---

## Project Structure

```text
├── server/
│   ├── tms.ts            # Fault-tolerant TMS client (28 rpm cap, backoff, pagination, PIN cache)
│   ├── store.ts          # SQLite persistence, read-before-retry idempotency, opt-outs, regressions
│   ├── api.ts            # Exact eval hooks, TMS webhook/sync routes, ops console API
│   ├── reminders.mjs     # 15s durable worker: 1 reminder + auto voice escalation
│   └── voice.ts          # Pluggable outbound voice webhook adapter (VOICE_WEBHOOK_URL)
├── domain/
│   ├── agent.ts          # Deterministic state machine & consent lock (vN)
│   ├── intent.ts         # EN/Hinglish/HI/TA classifier, address/PIN extractor, mask() / maskForLlm()
│   ├── copy.ts           # Vetted multilingual templates (zero free-form LLM output)
│   ├── model.ts          # Types, brand policy defaults, IST date/Sunday helpers, metrics
│   ├── llm.ts            # Optional PII-masked LLM topic fallback (OPENAI_API_KEY)
│   ├── intelligence.ts   # Priority scoring, slot-failure risk hints, IVR scripts, anonymizer
│   └── samples.ts        # 18 demo NDR fixtures & quick-reply suggestion logic
├── app/                  # React 19 + Vite ops console (Inbox, Analytics, Replay Lab, Brand Rules, Why Relay)
├── drizzle/              # SQLite schema migration (user_version = 2)
├── tests/                # 71 unit/integration/fault/console tests, mock TMS, eval harness, practice JSONL, Python smoke test
├── main.mjs              # Node HTTP server (static assets, CSP/security headers, PII-free request logs)
├── sqlite.mjs            # Native node:sqlite WAL adapter with transactional migrations
├── verify-local.mjs      # Restart persistence + concurrent reminder/STOP verification
├── Dockerfile            # Standard container build (port 3000, /data volume, healthcheck)
└── Dockerfile.vercel     # Container build for Vercel (port 80)
```

---

## Documentation Index

- [Discovery Note (M1)](docs/discovery.md)
- [Architecture, Data Model & Trade-offs](ARCHITECTURE.md)
- [API Reference & Eval Hooks](docs/api-reference.md)
- [Evaluation Report & Cost Analysis (G1)](docs/evaluation.md)
- [Security, Privacy & Safety (M6)](docs/security-and-privacy.md)
- [Deployment Guide](docs/deployment.md)
- [Operations & Incident Runbook](docs/runbook.md)
- [20-Minute Walkthrough Guide](docs/walkthrough.md)
- [AI Usage Disclosure](docs/ai-usage.md)
- [Changelog](CHANGELOG.md)
