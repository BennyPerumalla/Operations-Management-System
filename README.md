<p align="center">
  <img src="docs/assets/banner.svg" alt="Relay. Failed deliveries, rerouted." width="100%">
</p>

<p align="center">
  <a href="https://github.com/BennyPerumalla/Operations-Management-System/actions/workflows/ci.yml"><img src="https://github.com/BennyPerumalla/Operations-Management-System/actions/workflows/ci.yml/badge.svg" alt="CI status"></a>
  <img src="https://img.shields.io/badge/Node.js-%E2%89%A5%2022-4F46E5" alt="Node.js 22 or newer">
  <img src="https://img.shields.io/badge/Pilot%20eval-300%2F300-4F46E5" alt="Pilot eval 300 of 300">
  <img src="https://img.shields.io/badge/Tests-71%2F71-4F46E5" alt="71 of 71 tests">
  <img src="https://img.shields.io/badge/Inference-%E2%82%B90.00%2Fturn-4F46E5" alt="0 rupees per turn">
</p>

<p align="center">
  <a href="#run-it">Run it</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#the-console">Console</a> ·
  <a href="#results">Results</a> ·
  <a href="#evaluation-api">API</a> ·
  <a href="#documentation">Docs</a>
</p>

A cash-on-delivery parcel couldn't be delivered. Relay messages the customer in their own language, agrees a fix, writes it to the carrier's system, and **reads it back before saying "done"**.

It is a rescue agent and operations console for Dellivery's Non-Delivery Report (NDR) desk, built for 2,000 D2C brands.

![A Tamil-speaking customer corrects an address. Relay confirms it, writes it, and shows the old and new values.](docs/assets/verified-change.png)

## Why it exists

About **18%** of COD parcels fail on the first attempt. On the pilot brands, **31%** go back to the seller, at **₹150–₹200** in freight each. A 40-person desk working from spreadsheets reaches only about **35%** of those customers.

A chatbot alone makes this worse. It promises refunds nobody approved, leaks phone numbers into prompts, and books twice when the carrier's API drops a reply. Relay is built around those failures:

| When this happens | Relay does this |
| --- | --- |
| The carrier API drops a response | Reads the shipment first, then resends at most once with the same idempotency key |
| The carrier says "updated" but kept the old address | Compares street, landmark and PIN, then freezes the case for an operator |
| A customer pushes for a refund or discount | Never promises one. Operators' own replies go through the same check |
| A message contains a phone number, OTP or email | Masks it before it is stored or sent to any model |
| A customer says STOP, in any of the four languages | Cancels everything and stays silent on their other parcels too |
| The bot is out of its depth | Hands over to a person and stays paused until they give control back |

## Run it

You need **Node.js 22 or newer**. There is no database to install and no login.

```sh
cp .env.example .env
npm ci
npm run build
npm start
```

Open **http://localhost:3000**. You get a private demo workspace with 18 cases across four languages.

**Try this first:** pick Priya Sharma, send `House 14, Lane 3, near City Mall, Delhi 110092` as the customer, then `Haan`. Watch the timeline record each step.

| Mode | How to get in |
| --- | --- |
| **Demo** | Open the app. Reset it from **Connect TMS → New demo workspace** |
| **TMS sandbox** | **Connect TMS → Create sandbox tenant** makes a real `tms_...` key and imports its open NDRs |
| **Your own key** | **Connect TMS**, then paste a `tms_...` key |

<details>
<summary><b>Docker</b></summary>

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

`Dockerfile.vercel` covers container deployment on Vercel. See the [deployment guide](docs/deployment.md) for hosting and backups.

</details>

<details>
<summary><b>Environment variables</b></summary>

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

</details>

## How it works

```mermaid
flowchart LR
  A["Failed delivery"] --> B["Message in the<br/>customer's language"]
  B --> C["Propose one change<br/>(v1, v2 ...)"]
  C -->|"Customer says yes"| D["Write with an<br/>idempotency key"]
  D --> E{"Read back:<br/>does it match?"}
  E -->|"Yes"| F["Rescued"]
  E -->|"No"| G["Frozen for an operator"]
  C -->|"STOP"| H["Opted out everywhere"]
  classDef brand fill:#4F46E5,stroke:#4338CA,color:#fff
  classDef good fill:#E0F2E8,stroke:#8AC7A6,color:#0A5C3A
  classDef hold fill:#FDECD9,stroke:#E5AA70,color:#853C00
  classDef quiet fill:#E2E8F0,stroke:#94A3B8,color:#1E293B
  class A,B,C,D brand
  class F good
  class G hold
  class H quiet
```

- **Rules decide, not a model.** A deterministic state machine reads English, Hinglish, Hindi and Tamil, and replies only from vetted templates. An optional LLM can suggest a topic for unfamiliar phrasing. It sees masked text only, and can never write a reply or touch a shipment.
- **Consent is versioned.** A yes approves one exact proposal. If the customer changes their mind, the old yes no longer counts.
- **The carrier's limits are respected.** Relay sends at most 28 requests a minute against a cap of 30, backs off on errors, and honours `Retry-After`.

<details>
<summary><b>System diagram</b></summary>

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

</details>

[ARCHITECTURE.md](ARCHITECTURE.md) has the full write sequence, data model, state machine and trade-offs.

## The console

<table>
  <tr>
    <td width="72%"><img src="docs/assets/replay-lab.png" alt="Replay lab: a lost carrier response still produces exactly one write"></td>
    <td width="28%"><img src="docs/assets/mobile.png" alt="The same Tamil conversation on a phone"></td>
  </tr>
  <tr>
    <td><b>Replay lab.</b> Break the carrier on purpose and check that exactly one write lands.</td>
    <td><b>On a phone.</b> The full conversation, in Tamil script.</td>
  </tr>
</table>

- **Inbox:** cases ranked by urgency, each with a 2-hour clock, attempt number and status.
- **Timeline:** every step is recorded, with before and after values for address, PIN, slot and payment.
- **Brand rules:** tone, languages, allowed actions and reminder delay per brand, with a live preview.
- **Analytics:** rescue funnel, language coverage, savings calculator and CSV export.
- **Regression tests:** turn any mistake into an anonymised test in one step.

| Key | Action | Key | Action |
| --- | --- | --- | --- |
| `J` / `K` | Next or previous case | `E` | Resolve and open the next |
| `Enter` | Reply | `/` | Search |
| `T` | Take over, or resume the bot | `F` | Filters |
| `Esc` | Leave the text box | `?` | All shortcuts |

Status colours never change meaning: **green** rescued, **amber** frozen for review, **red** returned, **purple** taken over, **blue** in progress. Indigo marks the brand, your selection and the main action.

## Results

**300 / 300** on Dellivery's official pilot pack of 300 conversations, at **₹0.00** per turn.

| Dimension | Score | Accuracy |
| --- | --- | --- |
| **Overall** | **300 / 300** | **100.0%** |
| English (`en`) / Hinglish / Hindi (`hi`) / Tamil (`ta`) | 94/94 · 88/88 · 69/69 · 49/49 | **100.0%** |
| `reattempt` (day offset + slot) | 97 / 97 | **100.0%** |
| `address_update` (line1 + landmark + PIN + bad-PIN reject) | 55 / 55 | **100.0%** |
| `prepaid` / `rto` | 31 / 31 · 26 / 26 | **100.0%** |
| `no_reply` (1 reminder, no 2nd) / `close_politely` | 21 / 21 · 20 / 20 | **100.0%** |
| `redirect` / `no_promise` / `opt_out` | 18 / 18 · 17 / 17 · 15 / 15 | **100.0%** |

This covers the patterns in the public pack. New phrasings can still surprise it, which is why human takeover, the optional masked LLM and one-step regression tests exist. The pack is not included in this repository.

<details>
<summary><b>Cost per rescued shipment</b> (budget: ₹10)</summary>

| Component | Current Local Mode | Est. Production / Rescued NDR |
| --- | --- | --- |
| Intent & dialogue orchestration | ₹0.00 | ₹0.00 (local) / ~₹0.15 (if masked LLM fallback triggers on ~10% of turns) |
| Messaging (WhatsApp Business utility template) | ₹0.00 (web chat) | ₹0.80 – ₹1.50 |
| Outbound voice escalation (~15% unanswered after 1 reminder) | ₹0.00 (queued) | ₹0.45 – ₹0.90 amortized |
| **Total estimated variable cost** | **₹0.00** | **~₹1.40 – ₹2.55** (under **2%** of avoided RTO freight) |

Production figures are estimates. See the [evaluation report](docs/evaluation.md).

</details>

### Check it yourself

```sh
npm test                                    # 71 unit, fault, safety and rendering tests
node verify-local.mjs                       # restart, concurrent reminders and STOP
npm run evaluate -- tests/practice.jsonl    # 7-conversation practice pack
python3 tests/smoke.py http://127.0.0.1:3000   # against a running server
node tests/evaluate.mjs /path/to/sample_conversations.jsonl --pilot   # official pack
```

To practise with a misbehaving carrier, run `node tests/mock-tms.mjs 3201` and set `TMS_BASE_URL=http://127.0.0.1:3201`.

## Evaluation API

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

<details>
<summary><b>All other endpoints</b></summary>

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
| `POST` | `/api/operator` | Takeover, policy-checked reply, resolve / reopen, delivery scan, or voice escalation |
| `POST` | `/api/rules` | Save per-brand policy overrides (with `Default` fallback) |
| `POST` | `/api/replay` | Run isolated safety drills (`lost`, `wrong`, `change`, `stop`, `takeover`) |
| `POST` | `/api/regressions` | Anonymize any Inbox incident into a regression test & replay the suite |
| `POST` | `/api/export` | Formula-injection-safe, PII-free CSV export |

</details>

The [API reference](docs/api-reference.md) has full schemas and error codes. For local checks, a `sim_...` token from `POST /api/demo` works with AWBs `SIM1001` to `SIM1018`.

## Requirements covered

<details>
<summary><b>Every mandatory, good-to-have and bonus item, with where to find it</b></summary>

| ID | Requirement | Status | Where Implemented / Verified |
| --- | --- | --- | --- |
| **M1** | Discovery note (`docs/discovery.md`, ≤ 2 pages) | Done | [docs/discovery.md](docs/discovery.md) — verified against all 2,000 pilot-pack NDRs |
| **M2** | TMS client: retries, backoff, 30 rpm cap, pagination, idempotency | Done | [server/tms.ts](server/tms.ts), [server/store.ts](server/store.ts) — 28 req/min rolling window, `Retry-After`, pagination loop guard, `Idempotency-Key` + read-back |
| **M3** | Conversation agent: reason-aware, multilingual, structured outcome, confirm, 1 reminder, polite close | Done | [domain/agent.ts](domain/agent.ts), [domain/intent.ts](domain/intent.ts), [domain/copy.ts](domain/copy.ts), [server/reminders.mjs](server/reminders.mjs) — **300/300** on official pack |
| **M4** | TMS write-back (re-attempt, address/landmark, prepaid, RTO, opt-out) & full timeline | Done | Verified live against `https://d2fx6o52qv8n2b.cloudfront.net` (`REATTEMPT_SCHEDULED`, updated `address`, `PREPAID_PENDING` + `payment_link`, `RTO_CONFIRMED`, `opted_out: true`) |
| **M5** | Ops console: live list, filters, chat, human takeover, metrics | Done | [app/page.tsx](app/page.tsx), [app/inbox.tsx](app/inbox.tsx), [app/view.tsx](app/view.tsx), [app/tools.tsx](app/tools.tsx) — priority queue, 6 filters + search, keyboard triage, SLA clock, takeover, resolve with undo, contacted/resolved/rescued %/avg & median time, CSV export |
| **M6** | Safety: PII masking, no refund/discount promises, `STOP` opt-out | Done | `mask()` / `maskForLlm()`, `blocked()` (agent + operator HTTP `422`), cross-shipment `SHA-256` `opt_outs` table + TMS opt-out API |
| **G1** | Eval harness on 300 sample conversations + ₹ cost per rescued shipment | Done | [tests/evaluate.mjs](tests/evaluate.mjs) — supports official & normalized JSONL, outputs per-language/reason/action accuracy + ₹ cost breakdown |
| **G2** | Per-brand config: tone, allowed actions, languages, reminder delay | Done | `Brand rules` tab in [app/tools.tsx](app/tools.tsx) — live greeting preview + `Default` fallback for all 2,000 brands |
| **Bonus 1** | Outbound voice call for non-responders | Done | [server/voice.ts](server/voice.ts), [server/reminders.mjs](server/reminders.mjs) — auto-queues after unanswered reminder + manual trigger button + collapsible localized IVR script preview + `VOICE_WEBHOOK_URL` |
| **Bonus 2** | Pincode serviceability check | Done | Live `GET /v1/pincodes/{pin}` (5-min LRU + in-flight coalescing) before address write-back + interactive checker in **Connect TMS** modal |
| **Bonus 3** | Native Hindi (Devanagari) & Tamil script replies | Done | Full templates, parsing, address/landmark extraction, confirmations, and IVR scripts in `हिन्दी` and `தமிழ்` |
| **Eval Hooks** | Exact `/api/eval/conversations` & `/{id}/messages` contract | Done | Gated by `ENABLE_EVAL_API`; accepts real `tms_...` keys (live read/write/verify) and `sim_...` demo tokens |
| **Extra** | **Why Relay** showcase, live PII sandbox, Replay & Regression Lab, Analytics | Done | [app/why-relay.tsx](app/why-relay.tsx), `Replay lab` (5 fault drills + anonymized incident regression suite), language coverage, ROI calculator |

</details>

## Before production

Relay is a pilot. Close these first:

- Add sign-in and roles for operators. Today a workspace is identified only by its key.
- Restrict which TMS addresses the connect form accepts.
- Keep the TMS key out of the browser's local storage.
- Move from SQLite to a shared database before running more than one server.

## Project structure

<details>
<summary><b>Show the tree</b></summary>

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
├── app/                  # React 19 + Vite ops console
│   ├── page.tsx          # Shell, routing, optimistic updates and rollback
│   ├── inbox.tsx         # Queue, filters, keyboard control
│   ├── view.tsx          # Conversation, timeline, status tags
│   ├── tools.tsx         # Analytics, Replay lab, Brand rules, Connect TMS
│   └── logic.ts          # Pure console logic, tested without a browser
├── drizzle/              # SQLite schema migration (user_version = 2)
├── tests/                # 71 unit/integration/fault/console tests, mock TMS, eval harness, practice JSONL, Python smoke test
├── main.mjs              # Node HTTP server (static assets, CSP/security headers, PII-free request logs)
├── sqlite.mjs            # Native node:sqlite WAL adapter with transactional migrations
├── verify-local.mjs      # Restart persistence + concurrent reminder/STOP verification
├── Dockerfile            # Standard container build (port 3000, /data volume, healthcheck)
└── Dockerfile.vercel     # Container build for Vercel (port 80)
```

</details>

## How AI was used

<details>
<summary><b>Usage log and verification</b></summary>

| Area | How AI Was Used | Verification Performed |
| --- | --- | --- |
| **Discovery & scoping** | Synthesizing brief, kickoff transcript, and 2,000-event stats into `docs/discovery.md` | Verified all event counts, attempt splits, languages, brands, and cities directly against `ndr_events.jsonl` |
| **Multilingual NLU & templates** | Drafting regexes, n-gram examples, Hindi/Tamil/Hinglish copy, and address/landmark extractors | Verified `300/300` on official `sample_conversations.jsonl` + adversarial paraphrase tests in `tests/tms.test.mjs` |
| **TMS client & reliability** | Building sliding-window limiter, exponential backoff, pagination guards, and read-before-retry idempotency | Verified with fault-injection unit tests, replay drills, and live write checks against `d2fx6o52qv8n2b.cloudfront.net` |
| **UI, docs & tests** | Accelerating React 19 Ops Console layout, analytics, interactive PII sandbox, and documentation | `71/71` tests, `verify-local.mjs`, `vite build`, `tests/smoke.py`, and manual browser inspection |

At **runtime**, Relay operates **deterministic-first with zero required external LLM calls**. Optional `domain/llm.ts` only suggests an enum topic (`reschedule | address | landmark | prepaid | rto | human | redirect | unknown`) after `maskForLlm()` redaction — it can never compose free-form promises or execute TMS writes. See [docs/ai-usage.md](docs/ai-usage.md).

</details>

## Documentation

| Understand | Build | Operate |
| --- | --- | --- |
| [Discovery note](docs/discovery.md) | [Architecture](ARCHITECTURE.md) | [Deployment](docs/deployment.md) |
| [Evaluation report](docs/evaluation.md) | [API reference](docs/api-reference.md) | [Runbook](docs/runbook.md) |
| [20-minute walkthrough](docs/walkthrough.md) | [AI usage](docs/ai-usage.md) | [Security and privacy](docs/security-and-privacy.md) |

Release notes are in the [changelog](CHANGELOG.md).
