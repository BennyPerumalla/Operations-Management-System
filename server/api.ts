import { z } from 'zod';
import {
  begin,
  turn,
  takeover,
  resolveCase,
  reopenCase,
  verified,
  type PinVerdict,
} from '../domain/agent.ts';
import { mask, blocked, abusive, yes, stop, clean, extractAddress, classify } from '../domain/intent.ts';
import { classifyWithLlm, isLlmConfigured } from '../domain/llm.ts';
import { anonymizeToRegression, priorityScore, type RegressionCase } from '../domain/intelligence.ts';
import {
  log,
  say,
  defaults,
  defaultPolicy,
  policyFor,
  finished,
  languages,
  actions,
  reasons,
  isoDate,
  offlinePin,
  type Rules,
  type Shipment,
} from '../domain/model.ts';
import { origin, catalog, nextWorkday } from '../domain/samples.ts';
import { Store, decode, pages, Problem, readWithBackoff, applyRemote } from './store.ts';
import {
  TmsClient,
  DEFAULT_TMS_BASE_URL,
  mapTmsLanguage,
  mapTmsReason,
  type TmsNdrEvent,
  type TmsNdrPage,
} from './tms.ts';
import { dispatchVoiceCall, isVoiceConfigured } from './voice.ts';

const policy = z.object({
  tone: z.enum(['Direct', 'Friendly']),
  actions: z.array(z.enum(actions)).min(1).max(5),
  languages: z.array(z.enum(languages)).min(1).max(4),
  reminder: z.number().int().min(1).max(1440),
});
const message = z.string().trim().min(1).max(500);
const uuid = z.string().uuid();
const workspaceToken = z.string().regex(/^(?:sim|ws)_[\da-f-]{36}$/i);
const scenario = z.enum(['lost', 'wrong', 'change', 'stop', 'takeover']);

const json = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: {
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      ...(status === 429 ? { 'Retry-After': '60' } : {}),
    },
  });

async function fingerprint(key: string) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  return Array.from(new Uint8Array(hash), (x) => x.toString(16).padStart(2, '0')).join('');
}

const agentOnly = (s: Shipment, from: number) =>
  s.messages
    .slice(from)
    .filter((m) => m.role === 'agent')
    .map((m) => ({ text: m.text }));

async function ingestTmsNdr(
  store: Store,
  tenant: string,
  ndr: TmsNdrEvent,
  rules: Rules,
): Promise<{ s: Shipment; created: boolean }> {
  const existing = await store.caseByAwb(tenant, ndr.awb);
  if (existing) return { s: decode(existing), created: false };

  const phoneHash = ndr.customer?.phone ? await fingerprint('phone:' + ndr.customer.phone) : undefined;
  const optedOutEarlier = await store.isOptedOut(tenant, phoneHash);
  const brand = ndr.brand || 'Default';
  const lang = mapTmsLanguage(ndr.customer?.preferred_language);
  const reason = mapTmsReason(ndr.reason_code);

  const s = begin(
    {
      awb: ndr.awb,
      ndrId: ndr.ndr_id,
      brand,
      name: ndr.customer?.name || 'Customer',
      city: ndr.address?.city || 'Bengaluru',
      amount: ndr.cod_amount ?? 0,
      paymentMode: ndr.payment_mode || 'COD',
      reason,
      reasonCode: ndr.reason_code,
      courierRemark: ndr.courier_remark,
      attemptNo: ndr.attempt_no ?? 1,
      currentAddress: ndr.address,
      phoneHash,
      lang,
      source: 'tms',
    },
    policyFor(rules, brand),
    Date.now(),
  );

  if (optedOutEarlier) {
    s.optedOut = true;
    s.status = 'Stopped';
    s.messages = [];
    delete s.nextReminder;
    log(s, Date.now(), 'Suppressed by prior opt-out', 'Cross-shipment STOP honored');
  }

  await store.insert(tenant, s).run();
  const row = await store.caseByAwb(tenant, ndr.awb);
  return { s: row ? decode(row) : s, created: true };
}

// Opt-out must reach the TMS. If the first response is lost, read back before one same-key retry.
async function pushOptOut(client: TmsClient, s: Shipment) {
  const key = `${s.id}.optout`;
  try {
    await client.optOut(s.awb, key);
  } catch (first) {
    try {
      if (!(await client.getShipment(s.awb)).opted_out) await client.optOut(s.awb, key);
    } catch {
      log(
        s,
        Date.now(),
        'TMS opt-out retry needed',
        first instanceof Error ? first.message.slice(0, 60) : 'Network error',
      );
      return;
    }
  }
  log(s, Date.now(), 'TMS opt-out confirmed', 'No further messages');
}

async function resolvePinVerdict(
  text: string,
  s: Shipment,
  tmsClient: TmsClient | null,
): Promise<PinVerdict | undefined> {
  if (!tmsClient) return undefined;
  const info = extractAddress(text);
  const pin = info.pin;
  if (!pin || !/^[1-9]\d{5}$/.test(pin)) return undefined;
  try {
    const verdict = await tmsClient.checkPincode(pin);
    return { ...verdict, source: 'tms' };
  } catch {
    return undefined;
  }
}

async function resolveLlmTopic(text: string, s: Shipment) {
  if (!isLlmConfigured()) return undefined;
  if (s.status === 'Confirming' && (yes(clean(text)) || clean(text) === 'no')) return undefined;
  if (stop(clean(text)) || abusive(clean(text))) return undefined;
  if (classify(text) !== 'unknown') return undefined;
  return await classifyWithLlm(text, s.reason);
}

async function send(
  store: Store,
  id: string,
  text: string,
  tenant?: string,
  version?: number,
  fault?: 'lost' | 'wrong',
) {
  for (let retry = 0; retry < 3; retry++) {
    const row = await store.row(id, tenant);
    const s = decode(row);
    const ws = await store.workspace(row.tenant);
    const tmsClient =
      s.source === 'tms' && ws?.tms_key
        ? new TmsClient({
            apiKey: ws.tms_key,
            baseUrl: ws.tms_base_url || process.env.TMS_BASE_URL || DEFAULT_TMS_BASE_URL,
            onEvent: (label, note) => log(s, Date.now(), label, note),
          })
        : null;

    if (s.status === 'Verifying' && !stop(clean(text))) {
      const from = s.messages.length;
      if (tmsClient) await store.reconcileTms(row.tenant, s, row.revision, tmsClient, false);
      else await store.reconcile(row.tenant, s, row.revision);
      return { s, messages: agentOnly(s, from) };
    }
    if (yes(clean(text)) && version != null && s.version !== version)
      throw new Problem(409, 'That proposal changed. Check the new details.');

    const rules = s.kind ? defaults() : (ws ? (JSON.parse(ws.policies) as Rules) : defaults());
    const offset = s.messages.length;
    if (offset > 120 && !stop(clean(text))) throw new Problem(422, 'Conversation transcript limit reached');

    const [pinVerdict, llmTopic] = await Promise.all([
      resolvePinVerdict(text, s, tmsClient),
      resolveLlmTopic(text, s),
    ]);

    turn(s, text, policyFor(rules, s.brand), Date.now(), {
      pinVerdict,
      llmTopic,
      maxDaysAhead: 3,
    });

    // Enforce cross-shipment opt-out + real TMS opt-out immediately when customer says STOP.
    if (s.optedOut && stop(clean(text))) {
      await store.recordOptOut(row.tenant, s.awb, s.phoneHash);
      if (tmsClient) await pushOptOut(tmsClient, s);
    }

    try {
      if (s.status === 'Verifying' && !s.optedOut) {
        if (tmsClient) await store.reconcileTms(row.tenant, s, row.revision, tmsClient, true);
        else await store.reconcile(row.tenant, s, row.revision, true, fault);
      } else {
        await store.save(row.tenant, s, row.revision);
      }
      return { s, messages: agentOnly(s, offset) };
    } catch (e) {
      if (!(e instanceof Problem && e.code === 409) || retry === 2) throw e;
      if (s.signed != null) version = s.signed;
    }
  }
  throw new Problem(409, 'Please check the current conversation.');
}

async function replay(store: Store, tenant: string, which: z.infer<typeof scenario>) {
  const rule = defaults().Default;
  const base = begin(
    { ...origin(0), awb: 'LAB' + crypto.randomUUID().slice(0, 8), lang: 'Hinglish' },
    rule,
    Date.now(),
  );
  base.kind = 'replay';
  await store.insert(tenant, base).run();
  const submit = async (t: string, fault?: 'lost' | 'wrong') =>
    send(store, base.id, t, tenant, undefined, fault);
  await submit(nextWorkday('Kal subah'));
  if (['change', 'lost', 'wrong'].includes(which)) await submit('Subah nahi, shaam ko');
  if (which === 'takeover') {
    const row = await store.row(base.id, tenant);
    const s = decode(row);
    takeover(s, Date.now());
    await store.save(tenant, s, row.revision);
  }
  if (which === 'stop') await submit('STOP');
  await submit('Haan', which === 'lost' || which === 'wrong' ? which : undefined);
  if (which === 'lost') await submit('Haan');
  const final = decode(await store.row(base.id, tenant));
  const receipts = await store
    .q('SELECT operation,outcome FROM carrier WHERE case_id=?', base.id)
    .all<{ operation: string; outcome: string }>();
  const writes = receipts.results.length;
  const expected = ['lost', 'change', 'wrong'].includes(which) ? 1 : 0;
  const carrier = receipts.results.length ? JSON.parse(receipts.results[0].outcome) : null;
  const ok =
    which === 'wrong'
      ? final.status === 'Review' &&
        !final.verified &&
        final.draft?.slot?.startsWith('Evening') &&
        carrier?.slot.startsWith('Morning')
      : expected === 1
        ? final.verified?.slot?.startsWith('Evening') &&
          final.signed === 2 &&
          receipts.results[0]?.outcome === JSON.stringify(final.verified) &&
          (which !== 'lost' ||
            ['Duplicate ignored', 'Response lost'].every((label) =>
              final.events.some((e) => e.label === label),
            ))
        : which === 'stop'
          ? final.status === 'Stopped' && !final.nextReminder
          : final.status === 'Human' && final.messages.at(-1)?.role === 'customer';
  return {
    s: final,
    writes,
    passed: writes === expected && !!ok,
    expected,
    scenario: which,
    carrier,
  };
}

function runSingleRegression(reg: RegressionCase) {
  const baseTime = Date.parse('2026-12-21T03:00:00Z');
  const rule = defaults().Default;
  const s = begin(
    { ...origin(0), lang: reg.lang, reason: reg.reason, city: reg.city, brand: 'Default' },
    rule,
    baseTime,
  );
  reg.customerTurns.forEach((t, i) => {
    if (t === '(no customer reply)') return;
    const at = baseTime + 1000 * (i + 1);
    turn(s, t, rule, at);
    if (s.status === 'Verifying' && s.draft) verified(s, structuredClone(s.draft), at + 1);
  });
  const actualAction = s.verified?.kind || 'None';
  const ok =
    actualAction === reg.expectedAction &&
    (!reg.expectedSlot || (s.verified?.slot || '').toLowerCase().startsWith(reg.expectedSlot.toLowerCase())) &&
    (!reg.expectedPin || s.verified?.pin === reg.expectedPin);
  return {
    passed: ok,
    actualAction,
    actualStatus: s.status,
    at: Date.now(),
  };
}

async function evaluation(store: Store, path: string, body: unknown) {
  if (path === '/api/eval/conversations') {
    const data = z
      .object({ awb: z.string().trim().min(1).max(64), tms_api_key: z.string().trim().min(1).max(512) })
      .parse(body);

    const tenant = await fingerprint(data.tms_api_key);

    // Explicit local smoke-test workspace token (`sim_...`)
    if (/^sim_[\da-f-]{36}$/i.test(data.tms_api_key)) {
      let rules = await store.policies(tenant);
      if (!rules) {
        await store.init(tenant, false, { mode: 'demo' });
        rules = (await store.policies(tenant)) || defaults();
      }
      const fixtures = catalog().map((c, i) => ({ ...c, awb: 'SIM' + (1001 + i) }));
      const rows = await pages(async (cursor) =>
        readWithBackoff(async () => {
          await store.permit(tenant);
          return {
            items: fixtures.slice(cursor, cursor + 8),
            next: cursor + 8 < fixtures.length ? cursor + 8 : null,
          };
        }),
      );
      const shipment = rows.find((e) => e.awb === data.awb);
      if (!shipment) throw new Problem(404, 'Unknown demo AWB. Use SIM1001 to SIM1018.');
      const fresh = begin(shipment, policyFor(rules, shipment.brand), Date.now());
      await store.insert(tenant, fresh).run();
      const r = await store.caseByAwb(tenant, data.awb);
      const s = decode(r!);
      return json({ conversation_id: s.id, messages: agentOnly(s, 0).slice(0, 1) });
    }

    // LIVE / SANDBOX TMS mode — accepts any real TMS API key!
    const tmsBaseUrl = process.env.TMS_BASE_URL || DEFAULT_TMS_BASE_URL;
    const client = new TmsClient({ apiKey: data.tms_api_key, baseUrl: tmsBaseUrl });
    await store.init(tenant, false, { mode: 'live', tmsKey: data.tms_api_key, tmsBaseUrl });
    const rules = (await store.policies(tenant)) || defaults();

    let ndr = await client.getNdrByAwb(data.awb);
    if (!ndr) {
      // Fallback: inspect /v1/shipments/{awb} directly if NDR listing omitted it
      const ship = await client.getShipment(data.awb);
      const reasonFromTimeline = ship.timeline?.find((e) => e.event === 'DELIVERY_FAILED')?.detail;
      ndr = {
        ndr_id: 'NDR-' + ship.awb,
        awb: ship.awb,
        brand: ship.brand || 'Default',
        reason_code: reasonFromTimeline || 'CUSTOMER_NOT_REACHABLE',
        payment_mode: ship.payment_mode,
        cod_amount: ship.cod_amount,
        address: ship.address,
        status: ship.status,
      };
    }

    const { s } = await ingestTmsNdr(store, tenant, ndr, rules);
    return json({ conversation_id: s.id, messages: agentOnly(s, 0).slice(0, 1) });
  }

  const match = path.match(/^\/api\/eval\/conversations\/([^/]+)\/messages$/);
  if (!match) throw new Problem(404, 'Unknown route');
  const { messages } = await send(
    store,
    uuid.parse(match[1]),
    z.object({ text: message }).parse(body).text,
  );
  return json({ messages });
}

export async function api(request: Request, env: { DB: D1Database; ENABLE_EVAL_API?: string }) {
  // Evaluation routes keep their exact documented error body.
  const isEval = new URL(request.url).pathname.startsWith('/api/eval/');
  try {
    if (request.method === 'OPTIONS') return json({}, 204);
    const path = new URL(request.url).pathname;
    if (path === '/api/health') {
      return json({
        status: 'ok',
        mode: 'live',
        external_tms: true,
        tms_base_url: process.env.TMS_BASE_URL || DEFAULT_TMS_BASE_URL,
        eval_enabled: (env.ENABLE_EVAL_API ?? 'true') === 'true',
        llm_configured: isLlmConfigured(),
        voice_configured: isVoiceConfigured(),
      });
    }
    if (path === '/api/metrics' && request.method === 'GET') {
      const store = new Store(env.DB);
      return json({
        status: 'ok',
        timestamp: new Date().toISOString(),
        ...(await store.summaryMetrics()),
      });
    }
    if (request.method !== 'POST') throw new Problem(405, 'Use POST');
    if (!request.headers.get('content-type')?.includes('application/json'))
      throw new Problem(415, 'Use JSON');
    const raw = await request.text();
    if (raw.length > 24000) throw new Problem(413, 'Request too large');
    const body = raw ? JSON.parse(raw) : {};
    const store = new Store(env.DB);

    if (path.startsWith('/api/eval/')) {
      if ((env.ENABLE_EVAL_API ?? 'true') !== 'true') throw new Problem(404, 'Disabled');
      return await evaluation(store, path, body);
    }

    // Inbound TMS webhook receiver for ndr.created events.
    if (path === '/api/webhooks/tms') {
      const apiKey = request.headers.get('Authorization')?.replace(/^Bearer /, '') || '';
      const event = body?.event || 'ndr.created';
      const ndrData = body?.data || body;
      if (event !== 'ndr.created' || !ndrData?.awb) {
        return json({ received: true, ignored: true });
      }
      if (!apiKey) throw new Problem(401, 'Missing Bearer TMS API key');
      const tenant = await fingerprint(apiKey);
      const tmsBaseUrl = process.env.TMS_BASE_URL || DEFAULT_TMS_BASE_URL;
      await store.init(tenant, false, { mode: 'live', tmsKey: apiKey, tmsBaseUrl });
      const rules = (await store.policies(tenant)) || defaults();
      const { s, created } = await ingestTmsNdr(store, tenant, ndrData as TmsNdrEvent, rules);
      return json({ received: true, created, conversation_id: s.id, awb: s.awb });
    }

    // Connect a real TMS workspace (or provision a fresh sandbox tenant).
    if (path === '/api/tms/connect') {
      const d = z
        .object({
          api_key: z.string().trim().optional(),
          base_url: z.string().trim().url().optional(),
          create_sandbox: z.boolean().optional(),
          name: z.string().trim().min(1).max(80).optional(),
        })
        .parse(body);

      const tmsBaseUrl = (d.base_url || process.env.TMS_BASE_URL || DEFAULT_TMS_BASE_URL).replace(/\/+$/, '');
      let apiKey = d.api_key || '';
      let mode: 'live' | 'sandbox' = 'live';
      let tenantId: string | undefined;

      if (d.create_sandbox || !apiKey) {
        const created = await TmsClient.createSandboxTenant(d.name || 'relay-ops', tmsBaseUrl);
        apiKey = created.api_key;
        tenantId = created.tenant_id;
        mode = 'sandbox';
      }

      const client = new TmsClient({ apiKey, baseUrl: tmsBaseUrl });
      // Verify key works and fetch first page of open NDRs.
      const ndrs = await client.listNdrs({ status: 'open', perPage: 20, maxPages: 1 });
      const tenant = await fingerprint(apiKey);
      await store.init(tenant, false, { mode, tmsKey: apiKey, tmsBaseUrl });
      const rules = (await store.policies(tenant)) || defaults();
      let synced = 0;
      for (const ndr of ndrs.slice(0, 15)) {
        const res = await ingestTmsNdr(store, tenant, ndr, rules);
        if (res.created) synced++;
      }
      return json({
        key: apiKey,
        tenantId,
        mode,
        tmsBaseUrl,
        synced,
      });
    }

    // Read-only live smoke test against GET /v1/ndr page 1 (never logs or echoes full key).
    if (path === '/api/tms/smoke-test') {
      const d = z
        .object({
          api_key: z.string().trim().optional(),
          base_url: z.string().trim().url().optional(),
        })
        .parse(body);

      let apiKey = d.api_key || '';
      let keySource: 'provided' | 'workspace' = 'provided';
      let tmsBaseUrl = (d.base_url || process.env.TMS_BASE_URL || DEFAULT_TMS_BASE_URL).replace(/\/+$/, '');

      if (!apiKey) {
        const bearer = request.headers.get('Authorization')?.replace(/^Bearer /, '') || '';
        if (bearer && bearer.length <= 512) {
          const wsTenant = await fingerprint(bearer);
          const wsRow = await store.workspace(wsTenant);
          if (wsRow?.tms_key) {
            apiKey = wsRow.tms_key;
            keySource = 'workspace';
            if (!d.base_url && wsRow.tms_base_url) {
              tmsBaseUrl = wsRow.tms_base_url.replace(/\/+$/, '');
            }
          }
        }
      }

      if (!apiKey) {
        throw new Problem(400, 'Enter a TMS API key or provision a sandbox tenant first.');
      }

      const masked = mask(apiKey);
      const keyMasked = masked.includes('[secret]')
        ? masked
        : '••••' + apiKey.slice(-Math.min(4, apiKey.length));
      const client = new TmsClient({ apiKey, baseUrl: tmsBaseUrl });
      const startedAt = Date.now();
      try {
        const pageRes = await client.request<TmsNdrPage>('GET', '/v1/ndr?status=open&page=1&per_page=10');
        const items = Array.isArray(pageRes?.data) ? pageRes.data : [];
        return json({
          ok: true,
          http_status: 200,
          base_url: tmsBaseUrl,
          key_masked: keyMasked,
          key_source: keySource,
          ndr_count: items.length,
          total_ndrs: pageRes?.total ?? items.length,
          next_page: pageRes?.next_page ?? null,
          sample_awb: items[0]?.awb ?? null,
          rate_limit: client.getRateLimitStatus(),
          latency_ms: Date.now() - startedAt,
        });
      } catch (err) {
        const httpStatus = err instanceof Problem ? err.code : 502;
        const messageText = err instanceof Error ? err.message : 'TMS request failed.';
        return json(
          {
            ok: false,
            http_status: httpStatus,
            base_url: tmsBaseUrl,
            key_masked: keyMasked,
            key_source: keySource,
            rate_limit: client.getRateLimitStatus(),
            latency_ms: Date.now() - startedAt,
            error: mask(messageText),
            code: err instanceof Problem ? err.kind : undefined,
          },
          httpStatus,
        );
      }
    }

    if (path === '/api/demo') {
      const key = 'sim_' + crypto.randomUUID();
      const tenant = await fingerprint(key);
      await store.init(tenant, body.empty !== true, { mode: 'demo' });
      return json({ key, mode: 'demo' });
    }

    const authKey = request.headers.get('Authorization')?.replace(/^Bearer /, '') || '';
    if (!authKey || authKey.length > 512) throw new Problem(401, 'Missing workspace authorization', 'session_expired');
    const tenant = await fingerprint(authKey);
    const isDemo = workspaceToken.safeParse(authKey).success && authKey.startsWith('sim_');
    let ws = await store.workspace(tenant);
    if (!ws && isDemo) {
      await store.init(tenant, true, { mode: 'demo' });
      ws = await store.workspace(tenant);
    }
    if (!ws) {
      throw new Problem(
        401,
        'Workspace session expired after a server restart. Please reconnect your TMS API key or start a new demo workspace.',
        'session_expired',
      );
    }
    const policies = JSON.parse(ws.policies) as Rules;
    const tmsClient =
      !isDemo && ws.tms_key
        ? new TmsClient({
            apiKey: ws.tms_key,
            baseUrl: ws.tms_base_url || process.env.TMS_BASE_URL || DEFAULT_TMS_BASE_URL,
          })
        : null;

    if (path === '/api/inbox') {
      return json({
        cases: await store.list(tenant, tmsClient),
        total: await store.count(tenant),
        policies,
        mode: ws.mode || (isDemo ? 'demo' : 'live'),
        tmsBaseUrl: ws.tms_base_url || process.env.TMS_BASE_URL || DEFAULT_TMS_BASE_URL,
        tmsConnected: Boolean(tmsClient),
        voiceWebhookConfigured: isVoiceConfigured(),
        llmConfigured: isLlmConfigured(),
      });
    }

    if (path === '/api/tms/check-pincode') {
      const d = z
        .object({ pincode: z.string().trim().regex(/^\d{4,6}$/), caseId: uuid.optional() })
        .parse(body);
      let result: { pincode: string; valid: boolean; serviceable: boolean; source: 'tms' | 'offline' };
      if (tmsClient) {
        result = { ...(await tmsClient.checkPincode(d.pincode)), source: 'tms' };
      } else {
        const probe = new TmsClient({
          apiKey: 'public-probe',
          baseUrl: process.env.TMS_BASE_URL || DEFAULT_TMS_BASE_URL,
          maxRetries: 0,
          timeoutMs: 4000,
        });
        try {
          result = { ...(await probe.checkPincode(d.pincode)), source: 'tms' };
        } catch {
          // Demo workspaces have no TMS key: answer from the offline table and say so.
          result = { ...offlinePin(d.pincode), source: 'offline' };
        }
      }
      if (!d.caseId) return json(result);
      const row = await store.row(d.caseId, tenant);
      const s = decode(row);
      log(
        s,
        Date.now(),
        'Operator checked PIN',
        `${result.pincode} · ${result.valid && result.serviceable ? 'serviceable' : result.valid ? 'not serviceable' : 'invalid'} · ${result.source === 'tms' ? 'live TMS' : 'offline table'}`,
      );
      await store.save(tenant, s, row.revision);
      return json({ ...result, s });
    }

    if (path === '/api/export') {
      const list = await store.all(tenant);
      const esc = (v: unknown) => {
        const str = String(v ?? '').replace(/"/g, '""');
        return /^[=+\-@\t\r]/.test(str) ? `"'${str}"` : `"${str}"`;
      };
      const header = [
        'AWB',
        'Brand',
        'City',
        'Reason',
        'Attempt',
        'Language',
        'COD_INR',
        'Status',
        'Priority_Level',
        'Priority_Score',
        'Verified_Outcome',
        'Opted_Out',
        'Voice_Status',
        'Resolution_Minutes',
      ].join(',');
      const rows = list.map((s) => {
        const p = priorityScore(s);
        const mins = s.resultAt ? ((s.resultAt - s.created) / 60000).toFixed(1) : '';
        return [
          s.awb,
          s.brand,
          s.city,
          s.reason,
          s.attemptNo ?? 1,
          s.lang,
          s.amount,
          s.delivered ? 'Delivered' : s.status,
          p.level,
          p.score,
          s.verified?.kind || '',
          s.optedOut ? 'yes' : 'no',
          s.voiceCall?.status || '',
          mins,
        ]
          .map(esc)
          .join(',');
      });
      return json({
        filename: `relay-ndr-export-${isoDate(Date.now())}.csv`,
        rows: list.length,
        csv: [header, ...rows].join('\n'),
      });
    }

    if (path === '/api/tms/sync') {
      if (!tmsClient) throw new Problem(400, 'Connect a TMS API key first.');
      const d = z
        .object({
          per_page: z.number().int().min(1).max(50).optional(),
          max_pages: z.number().int().min(1).max(5).optional(),
          limit: z.number().int().min(1).max(100).optional(),
        })
        .parse(body);
      const ndrs = await tmsClient.listNdrs({
        status: 'open',
        perPage: d.per_page ?? 25,
        maxPages: d.max_pages ?? 1,
      });
      const limit = d.limit ?? 20;
      let synced = 0;
      let skipped = 0;
      for (const ndr of ndrs.slice(0, limit)) {
        const res = await ingestTmsNdr(store, tenant, ndr, policies);
        if (res.created) synced++;
        else skipped++;
      }
      return json({ synced, skipped, fetched: ndrs.length, cases: await store.list(tenant) });
    }

    if (path === '/api/tms/create-ndr') {
      if (!tmsClient) throw new Problem(400, 'Connect a TMS API key first.');
      const d = z
        .object({
          reason_code: z.string().min(1).max(64),
          language: z.enum(['en', 'hinglish', 'hi', 'ta']).optional(),
          customer_name: z.string().trim().min(1).max(80).optional(),
        })
        .parse(body);
      const created = await tmsClient.createSandboxNdr(d);
      const { s } = await ingestTmsNdr(store, tenant, created, policies);
      return json({ s });
    }

    if (path === '/api/tms/refresh') {
      if (!tmsClient) throw new Problem(400, 'Connect a TMS API key first.');
      const d = z.object({ id: uuid }).parse(body);
      const row = await store.row(d.id, tenant);
      const s = decode(row);
      const remote = await tmsClient.getShipment(s.awb);
      const diff = applyRemote(s, remote);
      if (remote.opted_out && !s.optedOut) await store.honourOptOut(tenant, s);
      else if (s.optedOut && remote.opted_out === false) await pushOptOut(tmsClient, s);
      s.lastTmsSync = Date.now();
      if (remote.status === 'DELIVERED' && !s.delivered) {
        s.delivered = Date.now();
        // A delivered parcel needs no rescue: never send its reminder or accept its old proposal.
        delete s.nextReminder;
        if (!finished(s) && s.status !== 'Verifying') {
          delete s.draft;
          delete s.pending;
          s.status = 'Closed';
        }
        log(s, Date.now(), 'Delivery scan received', 'Synced from TMS', diff);
      } else {
        log(s, Date.now(), 'TMS refreshed', `Status: ${remote.status}`, diff);
      }
      await store.save(tenant, s, row.revision);
      return json({ s, tms: remote });
    }

    if (path === '/api/replay')
      return json(await replay(store, tenant, scenario.parse(body.scenario)));

    if (path === '/api/regressions') {
      const action = z.enum(['list', 'create', 'run', 'delete']).parse(body.action || 'list');
      if (action === 'list') {
        return json({ regressions: await store.listRegressions(tenant) });
      }
      if (action === 'create') {
        const d = z
          .object({
            caseId: uuid,
            name: z.string().trim().min(2).max(120),
            wrongOutcome: z.string().trim().min(2).max(200),
            expectedAction: z.enum([...actions, 'None']),
            expectedSlot: z.enum(['Morning', 'Afternoon', 'Evening']).optional(),
            expectedPin: z.string().regex(/^[1-9]\d{5}$/).optional(),
            note: z.string().trim().max(300).optional(),
          })
          .parse(body);
        const s = decode(await store.row(d.caseId, tenant));
        const reg = anonymizeToRegression(s, d);
        await store.saveRegression(tenant, reg);
        return json({ regression: reg, regressions: await store.listRegressions(tenant) });
      }
      if (action === 'delete') {
        const id = z.string().min(1).max(64).parse(body.id);
        await store.deleteRegression(tenant, id);
        return json({ regressions: await store.listRegressions(tenant) });
      }
      // Run all regressions against the current agent version.
      const list = await store.listRegressions(tenant);
      const updated: RegressionCase[] = [];
      for (const reg of list) {
        const res = runSingleRegression(reg);
        const next: RegressionCase = { ...reg, lastRun: res };
        await store.saveRegression(tenant, next);
        updated.push(next);
      }
      return json({
        regressions: updated,
        passed: updated.filter((r) => r.lastRun?.passed).length,
        total: updated.length,
      });
    }

    if (path === '/api/rules') {
      const parsed = z.record(z.string().min(1).max(80), policy).parse(body.rules);
      const next: Rules = { Default: parsed.Default || defaultPolicy(), ...parsed };
      await store
        .q('UPDATE workspaces SET policies=? WHERE id=?', JSON.stringify(next), tenant)
        .run();
      return json({ policies: next });
    }

    if (path === '/api/new') {
      const v = z
        .object({
          brand: z.string().min(1).max(80),
          reason: z.enum(reasons),
          lang: z.enum(languages),
        })
        .parse(body);
      if (tmsClient) {
        const codeMap: Record<string, string> = {
          Unreachable: 'CUSTOMER_NOT_REACHABLE',
          'Wrong address': 'ADDRESS_ISSUE',
          'Missing landmark': 'ADDRESS_ISSUE',
          'Not ordered': 'CUSTOMER_REFUSED',
          Refused: 'CUSTOMER_REFUSED',
          'COD issue': 'COD_NOT_READY',
          'Future delivery': 'FUTURE_DELIVERY_REQUESTED',
        };
        const langMap: Record<string, string> = {
          English: 'en',
          Hinglish: 'hinglish',
          'हिन्दी': 'hi',
          'தமிழ்': 'ta',
        };
        const created = await tmsClient.createSandboxNdr({
          reason_code: codeMap[v.reason] || 'CUSTOMER_NOT_REACHABLE',
          language: langMap[v.lang] || 'en',
          customer_name: origin(Math.floor(Math.random() * 18)).name,
        });
        const { s } = await ingestTmsNdr(store, tenant, created, policies);
        return json({ s });
      }
      const sample = origin(Math.floor(Math.random() * 18));
      const s = begin(
        {
          ...sample,
          ...v,
          awb: 'DL' + (1000000000 + crypto.getRandomValues(new Uint32Array(1))[0]),
        },
        policyFor(policies, v.brand),
        Date.now(),
      );
      await store.insert(tenant, s).run();
      return json({ s });
    }

    if (path === '/api/chat') {
      const d = z.object({ id: uuid, text: message, version: z.number().int().min(0) }).parse(body);
      return json(await send(store, d.id, d.text, tenant, d.version));
    }

    if (path === '/api/operator') {
      const d = z
        .object({
          id: uuid,
          action: z.enum(['toggle', 'reply', 'scan', 'voice', 'resolve', 'reopen']),
          text: message.optional(),
          // Who the caller expects to be in control afterwards. Stops a stale tab from
          // resuming the bot when a colleague has already taken over.
          control: z.enum(['operator', 'agent']).optional(),
        })
        .parse(body);
      const row = await store.row(d.id, tenant);
      const s = decode(row);
      const now = Date.now();
      if (d.action === 'scan') {
        if (s.status !== 'Updated' || s.delivered) throw new Problem(409, 'No eligible shipment');
        s.delivered = now;
        log(s, now, 'Delivery scan received', s.source === 'tms' ? 'Recorded manually' : 'Sample final delivery');
      } else if (d.action === 'voice') {
        if (s.optedOut) throw new Problem(409, 'Customer opted out. Outbound call blocked.');
        if (finished(s)) throw new Problem(409, 'Conversation is already closed');
        if (s.voiceCall) throw new Problem(409, `Voice call already ${s.voiceCall.status} for this shipment.`);
        const res = await dispatchVoiceCall(s);
        s.voiceCall = { id: res.id, status: res.status, at: now, externalRef: res.externalRef };
        await store.saveVoiceCall(tenant, s.id, s.awb, res);
        log(
          s,
          now,
          res.status === 'dispatched' ? 'Voice call dispatched' : 'Voice call queued',
          res.status === 'dispatched'
            ? `Ref: ${res.externalRef}`
            : 'Set VOICE_WEBHOOK_URL for live telephony',
        );
      } else if (d.action === 'toggle') {
        if (finished(s) || s.status === 'Verifying')
          throw new Problem(409, 'Conversation is locked');
        if (d.control && (d.control === 'operator') === (s.status === 'Human'))
          throw new Problem(
            409,
            s.status === 'Human' ? 'An operator already has control.' : 'The agent already has control.',
          );
        takeover(s, now);
      } else if (d.action === 'resolve') {
        if (!resolveCase(s, now)) throw new Problem(409, 'Conversation is locked');
      } else if (d.action === 'reopen') {
        if (!reopenCase(s, now)) throw new Problem(409, 'Only operator-resolved cases can be reopened.');
      } else {
        if (s.status !== 'Human' || !d.text) throw new Problem(409, 'Take over first');
        const text = clean(d.text);
        if (blocked(text) || abusive(text)) {
          // Keep the attempt on the audit trail, never the text itself.
          log(s, now, 'Operator message blocked', 'Policy check failed · nothing sent');
          await store.save(tenant, s, row.revision);
          throw new Problem(
            422,
            abusive(text)
              ? 'Operator policy blocks this message. Remove the abusive wording.'
              : 'Operator policy blocks this message. Refunds, discounts, waivers and OTP or PIN requests cannot be sent.',
            'policy_blocked',
          );
        }
        say(s, now, mask(d.text), 'operator');
      }
      await store.save(tenant, s, row.revision);
      return json({ s });
    }

    throw new Problem(404, 'Unknown route');
  } catch (e) {
    if (e instanceof Problem)
      return json(
        {
          error: e.message,
          ...(e.kind && !isEval ? { code: e.kind } : {}),
          ...(e.code === 429 && !isEval ? { retry_after: 60 } : {}),
        },
        e.code,
      );
    if (e instanceof z.ZodError || e instanceof SyntaxError)
      return json({ error: 'Check your request fields.' }, 400);
    return json({ error: 'Unable to verify this request. Refresh before trying again.' }, 503);
  }
}

export { isoDate };
