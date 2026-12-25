# API Reference — Relay NDR Rescue

All endpoints accept and return `application/json` (except static frontend assets). All responses include `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`, and CORS headers (`Access-Control-Allow-Origin: *`) so automated graders, Python clients, and browsers all work without CSRF/403 friction.

## 1. Automated Evaluation Hooks (Exact Contract)

Enabled via `ENABLE_EVAL_API=true`.

### `POST /api/eval/conversations`
Starts (or idempotently retrieves) a rescue conversation for a shipment's NDR directly from the Dellivery TMS.

**Request:**
```json
{
  "awb": "DLVSAMPLE100000",
  "tms_api_key": "tms_..."
}
```
**Behavior:**
1. Validates `awb` and `tms_api_key`. (Tokens starting with `sim_` route to isolated demo fixtures `SIM1001`–`SIM1018`; all other keys connect live to `TMS_BASE_URL`.)
2. Queries `GET /v1/ndr?awb={awb}` (falling back to `GET /v1/shipments/{awb}` if absent from the NDR list).
3. Checks cross-shipment opt-out suppression using `SHA-256(phone)` (never stores raw phone numbers).
4. Creates or retrieves the conversation keyed by `(tenant_hash, awb)`.

**Response `200 OK`:**
```json
{
  "conversation_id": "550e8400-e29b-41d4-a716-446655440000",
  "messages": [{ "text": "Hi! Wakefit · We missed you on our delivery attempt. What day and time would work for another try?" }]
}
```

### `POST /api/eval/conversations/{conversation_id}/messages`
Delivers one customer message, executes any live pincode checks, runs policy/safety guardrails, synchronously completes any TMS write-back (with idempotency key + read-back verification), and returns the agent's replies.

**Request:**
```json
{ "text": "Tomorrow evening" }
```
**Response `200 OK`:**
```json
{
  "messages": [{ "text": "2026-12-22 · Evening (5–8 pm) IST. Is that correct? Reply Yes or send a correction." }]
}
```
*If the customer already opted out (`STOP`), returns `{"messages": []}` and sends no further messages.*

---

## 2. Health & Observability

### `GET /api/health`
```json
{
  "status": "ok",
  "mode": "live",
  "external_tms": true,
  "tms_base_url": "https://d2fx6o52qv8n2b.cloudfront.net",
  "eval_enabled": true,
  "llm_configured": false,
  "voice_configured": false
}
```

### `GET /api/metrics`
Returns aggregate PII-free operational KPIs across the instance:
```json
{
  "status": "ok",
  "timestamp": "2026-12-21T08:30:00.000Z",
  "workspaces": 2,
  "tms_workspaces": 1,
  "total_cases": 18,
  "active_cases": 9,
  "review_cases": 1,
  "resolved_cases": 8,
  "rescued_cases": 6,
  "rto_cases": 2,
  "cross_shipment_opt_outs": 1,
  "voice_escalations": 0,
  "regression_tests": 3
}
```

---

## 3. TMS Integration & Webhook Endpoints

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| `POST` | `/api/tms/connect` | None | Connect an existing `api_key` or set `create_sandbox: true` to provision a sandbox tenant and pull open NDRs. |
| `POST` | `/api/tms/sync` | `Bearer <key>` | Paginated pull from `GET /v1/ndr?status=open` (respects 28 req/min limiter & skips opted-out phones). |
| `POST` | `/api/tms/create-ndr` | `Bearer <key>` | Calls `POST /v1/sandbox/ndr` and ingests the created NDR. |
| `POST` | `/api/tms/refresh` | `Bearer <key>` | Calls `GET /v1/shipments/{awb}` and syncs live status, address, payment link, and delivery scan. |
| `POST` | `/api/tms/check-pincode` | `Bearer <key>` | Verifies a 4–6 digit pincode live against `GET /v1/pincodes/{pin}` (with in-flight deduplication & TTL cache). `source` is `tms`, or `offline` when a demo workspace cannot reach the TMS. Pass `caseId` to record the result on that case. |
| `POST` | `/api/webhooks/tms` | `Bearer <key>` | Receives `ndr.created` events pushed by the TMS webhook. Ignored non-NDR events return `{"received": true, "ignored": true}`. |

---

## 4. Ops Console & Relay Intelligence Endpoints

All require `Authorization: Bearer <workspace_key>`.

| Method | Path | Request Fields | Purpose |
| --- | --- | --- | --- |
| `POST` | `/api/demo` | `{ empty?: boolean }` | Creates an optional isolated demo workspace (`sim_...`). |
| `POST` | `/api/inbox` | `{}` | Lists up to 120 workspace cases (auto-runs due reminders & safe read-only TMS reconciliation on `Verifying` cases), policies, and live flags. Open cases come first; `total` is the full workspace count. |
| `POST` | `/api/chat` | `{ id, text, version }` | Sends a customer turn with optimistic concurrency check (`409` on stale proposal version). |
| `POST` | `/api/operator` | `{ id, action: "toggle"\|"reply"\|"resolve"\|"reopen"\|"scan"\|"voice", text?, control?: "operator"\|"agent" }` | Human takeover toggle, policy-checked operator reply, close without a carrier write (and undo), delivery scan, or outbound voice escalation. `control` names who should hold the case after a toggle; a stale request gets `409`. |
| `POST` | `/api/rules` | `{ rules: Record<Brand, Policy> }` | Updates per-brand tone, allowed actions, allowed languages, and reminder delay (`Default` fallback included). |
| `POST` | `/api/replay` | `{ scenario: "lost"\|"wrong"\|"change"\|"stop"\|"takeover" }` | Runs an isolated safety drill and verifies exact carrier receipt count. |
| `POST` | `/api/regressions` | `{ action: "list"\|"create"\|"run"\|"delete", ... }` | Anonymizes any inbox incident into a regression test and replays the full suite. |
| `POST` | `/api/export` | `{}` | Returns a formula-safe, PII-masked CSV export of every case (`filename`, `rows`, `csv`). |

## 5. Error Codes

Errors return `{ "error": "..." }`. Outside the evaluation routes they may also carry `code` (`policy_blocked`, `session_expired`, `quota`, `tms_rate_limited`, `tms_unavailable`, `tms_rejected`) and, on `429`, `retry_after` in seconds.

| Status | Meaning |
| --- | --- |
| `400` | Invalid JSON or Zod validation failure |
| `401` | Missing or unknown workspace (`session_expired`), or a key the TMS refused (`tms_rejected`) |
| `404` | Unknown route, conversation ID, or disabled eval API |
| `405` | Wrong HTTP method |
| `409` | Optimistic lock conflict (stale proposal version / locked case / opted-out voice block) |
| `413` | Payload > 64 KB (server) or > 24 KB (JSON parser) |
| `415` | Missing `application/json` content type |
| `422` | Operator message blocked by safety policy (refund/discount/abuse) |
| `429` | Rate limit reached (includes `Retry-After: 60`) |
| `502` | Upstream TMS unavailable after bounded retries or invalid pagination cursor |
