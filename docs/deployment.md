# Deployment Guide — Relay NDR Rescue

Relay runs as a single Node.js >= 22 process serving both the compiled Vite React bundle (`dist/`) and the JSON API (`/api/*`), backed by SQLite (WAL mode) with zero external database dependencies.

## 1. Environment Variables

| Variable | Default | Required | Purpose |
| --- | --- | --- | --- |
| `TMS_BASE_URL` | `https://d2fx6o52qv8n2b.cloudfront.net` | Yes (prod) | Target Dellivery TMS base URL |
| `ENABLE_EVAL_API` | `true` | Yes (eval) | Enables `/api/eval/conversations` and `/api/eval/conversations/{id}/messages` |
| `PORT` | `3000` | No | Listening port |
| `HOST` | `0.0.0.0` | No | Bind address (`0.0.0.0` for containers/PaaS) |
| `DB_PATH` | `./data/relay.sqlite` | No | Persistent SQLite file path (mount a volume in prod!) |
| `LOG_REQUESTS` | `true` | No | Emit structured PII-free JSON request logs (`false` to silence) |
| `OPENAI_API_KEY` | *(unset)* | Optional | Enables PII-masked LLM intent fallback (`domain/llm.ts`) |
| `OPENAI_MODEL` | `gpt-4o-mini` | Optional | Model used by masked LLM fallback |
| `VOICE_WEBHOOK_URL` | *(unset)* | Optional | Outbound telephony webhook (Exotel / Twilio / Bolna / Vapi compatible) |
| `VOICE_WEBHOOK_TOKEN` | *(unset)* | Optional | Bearer token sent to `VOICE_WEBHOOK_URL` |
| `VOICE_DELAY_MINUTES` | `60` | Optional | Delay after unanswered reminder before auto-queuing voice call |

## 2. Docker Deployment (Recommended)

```sh
docker build -t relay-ndr-rescue:latest .
docker run -d --name relay \
  -p 3000:3000 \
  -v relay-data:/data \
  -e TMS_BASE_URL=https://d2fx6o52qv8n2b.cloudfront.net \
  -e ENABLE_EVAL_API=true \
  -e DB_PATH=/data/relay.sqlite \
  relay-ndr-rescue:latest
```

Verify health:
```sh
curl -sS http://127.0.0.1:3000/api/health
curl -sS http://127.0.0.1:3000/api/metrics
```

## 3. Cloud PaaS Checklist (Railway / Fly.io / Render / DigitalOcean App Platform)

1. Connect `https://github.com/Suke2004/relay-ndr-rescue` (Dockerfile auto-detected).
2. Attach a **persistent volume** mounted at `/data` and set `DB_PATH=/data/relay.sqlite`.
3. Set `ENABLE_EVAL_API=true` and `TMS_BASE_URL=https://d2fx6o52qv8n2b.cloudfront.net`.
4. Ensure HTTPS/TLS is terminated at the platform edge and **do not enable aggressive bot-challenge rules (e.g., Cloudflare JS challenge) on `/api/*`**, which previously caused HTTP 403 for non-browser Python evaluators.
5. Configure health check path: `GET /api/health` expecting HTTP `200`.
6. After deploy, verify from an external Python client (NOT only a browser!):
   ```sh
   python3 tests/smoke.py https://<your-deployed-domain>
   ```

## 4. Database Backups & Upgrades

- SQLite runs in `WAL` mode (`busy_timeout = 3500`).
- Safe online backup (zero downtime):
  ```sh
  sqlite3 /data/relay.sqlite ".backup '/backups/relay-$(date +%F).sqlite'"
  ```
- Schema versioning uses `PRAGMA user_version` (currently `v2`) and upgrades `v1 → v2` automatically and transactionally on startup ([sqlite.mjs](file:///home/antigravity/Suke2004/relay-ndr-rescue/sqlite.mjs)).

## 5. Production Readiness Note on Multi-Replica Scaling

SQLite on a persistent volume safely handles thousands of NDRs/day on a single node (vertical scaling). If scaling horizontally beyond one replica behind a load balancer, swap the thin prepared-statement adapter in `sqlite.mjs` for PostgreSQL/libSQL/D1 while keeping `server/store.ts`, `server/api.ts`, and `domain/` unchanged.
