# Operations & Incident Runbook

## 1. Wrong Reschedule / Carrier Mismatch (`status = Review`)

**Symptom:** Case appears in the **Review** tab with timeline event `Carrier mismatch`.

**Immediate steps:**
1. **Do NOT retry the write manually** before inspecting `GET /v1/shipments/{awb}` (or clicking **Sync live state from TMS** in the shipment details pane).
2. Compare the approved proposal (`Proposed change`) against the live TMS `next_attempt` / `address`.
3. Contact dispatch if the run sheet has already been generated; confirm whether the rider slot can be updated.
4. Click **Take over** in the conversation pane, apologize transparently, and offer only slots dispatch can honor.
5. Click **Create regression test** — anonymizes the conversation, captures the wrong outcome and approved fix, and adds it to **Replay & regression lab**.
6. Fix root cause, run **Run all** in the regression lab + `npm test`, and deploy only when 100% green.

## 2. TMS 500 Storm / Upstream Outage

**Symptom:** Timeline shows `TMS error (502/500)` or `Response lost`, or `POST /api/tms/sync` returns `502`.

- **Built-in behavior:** Read calls retry up to 4 times with exponential backoff + jitter. Mutating calls use `noRetry: true` and read back `GET /v1/shipments/{awb}` before issuing at most one retry with the **exact same `Idempotency-Key`**.
- **Action:** Pause bulk `/api/tms/sync` polling if upstream is returning sustained 5xx. Monitor `GET /api/metrics` (`review_cases`). Once upstream recovers, refresh the inbox — stuck `Verifying` cases reconcile automatically via read-only GET.

## 3. TMS Rate Limit Saturation (`429`)

**Symptom:** Timeline shows `TMS rate limited (429)`.

- Client automatically enforces **28 req/min per key** (buffer below the 30 req/min limit) and honors the `Retry-After` header.
- Concurrent pincode lookups are deduplicated in-flight and cached for 5 minutes (bounded LRU, max 500 entries).
- If running multiple processes with the same TMS key, lower `maxPerMinute` per process proportionally or run a single sync worker.

## 4. Post-STOP Contact Investigation (Zero Tolerance)

**Symptom:** Any report of a customer receiving a message after sending `STOP`.

1. Check shipment timeline for `Opted out` and `TMS opt-out confirmed`.
2. Check `opt_outs` SQLite table for the customer's `SHA-256` phone hash (no raw phones stored).
3. If `TMS opt-out retry needed` appears on the timeline, re-issue `POST /v1/shipments/{awb}/opt-out` immediately using the shipment's idempotency key `{caseId}.optout`.
4. Audit outbound voice queue (`voice_calls` table) — `server/reminders.mjs` and `server/api.ts` both block calls when `s.optedOut === true`.

## 5. Non-Browser Evaluator Returning HTTP 403

- Confirm the hosting platform/CDN (e.g., Cloudflare Bot Fight Mode) is **not** challenging `POST /api/*`.
- Confirm `ENABLE_EVAL_API=true` via `GET /api/health`.
- Re-run `python3 tests/smoke.py https://<public-url>` from outside the local network.

## 6. Release Gate Checklist

Before every production deploy:
```sh
npm test                                    # Unit, TMS fault, idempotency, security tests
node verify-local.mjs                       # SQLite restart + concurrent reminder check
npm run evaluate -- tests/practice.jsonl    # Practice regression check
npm run build                               # Clean Vite production bundle
```
If the official pilot file is available locally:
```sh
node tests/evaluate.mjs /path/to/sample_conversations.jsonl --pilot
```
