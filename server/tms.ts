import { type Diff } from '../domain/model.ts';
import { Problem } from './store.ts';

export const DEFAULT_TMS_BASE_URL = 'https://d2fx6o52qv8n2b.cloudfront.net';

export type TmsNdrEvent = {
  ndr_id: string;
  awb: string;
  brand: string;
  reason_code: string;
  courier_remark?: string;
  attempt_no?: number;
  attempted_at?: string;
  payment_mode?: string;
  cod_amount?: number;
  customer?: {
    name?: string;
    phone?: string;
    preferred_language?: string | null;
  };
  address?: {
    line1?: string;
    landmark?: string;
    city?: string;
    pincode?: string;
  };
  items?: { sku?: string; name?: string; qty?: number }[];
  status?: string;
};

export type TmsNdrPage = {
  data: TmsNdrEvent[];
  page: number;
  per_page: number;
  total?: number;
  next_page: number | null;
};

export type TmsShipment = {
  awb: string;
  brand?: string;
  status: string;
  payment_mode?: string;
  cod_amount?: number;
  address?: {
    line1?: string;
    landmark?: string;
    city?: string;
    pincode?: string;
  };
  next_attempt?: {
    date?: string;
    slot?: string;
  } | null;
  payment_link?: string | null;
  opted_out?: boolean;
  timeline?: { at: string; event: string; detail?: string }[];
};

export type TmsPincodeResult = {
  pincode: string;
  valid: boolean;
  serviceable: boolean;
};

export type TmsClientOptions = {
  baseUrl?: string;
  apiKey: string;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  maxPerMinute?: number;
  maxRetries?: number;
  timeoutMs?: number;
  onEvent?: (event: string, detail?: string) => void;
};

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const windowBuckets = new Map<string, number[]>();
const pincodeCache = new Map<string, { value: TmsPincodeResult; expires: number }>();
const pincodeInFlight = new Map<string, Promise<TmsPincodeResult>>();
const MAX_PINCODE_CACHE = 500;
const MAX_WINDOW_BUCKETS = 250;

export function clearTmsCaches() {
  windowBuckets.clear();
  pincodeCache.clear();
  pincodeInFlight.clear();
}

function pruneBuckets(now: number) {
  if (windowBuckets.size < MAX_WINDOW_BUCKETS) return;
  for (const [key, list] of windowBuckets) {
    const kept = list.filter((t) => now - t < 60000);
    if (kept.length === 0) windowBuckets.delete(key);
    else windowBuckets.set(key, kept);
  }
}

function setPincodeCache(key: string, value: TmsPincodeResult) {
  if (pincodeCache.size >= MAX_PINCODE_CACHE) {
    const oldestKey = pincodeCache.keys().next().value;
    if (oldestKey) pincodeCache.delete(oldestKey);
  }
  pincodeCache.set(key, { value, expires: Date.now() + 5 * 60000 });
}

export class TmsClient {
  readonly baseUrl: string;
  readonly apiKey: string;
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly maxPerMinute: number;
  private readonly maxRetries: number;
  private readonly timeoutMs: number;
  private readonly onEvent?: (event: string, detail?: string) => void;
  private readonly bucketKey: string;

  constructor(opts: TmsClientOptions) {
    this.baseUrl = (opts.baseUrl || process.env.TMS_BASE_URL || DEFAULT_TMS_BASE_URL).replace(/\/+$/, '');
    this.apiKey = opts.apiKey;
    this.fetchImpl = opts.fetchImpl || globalThis.fetch.bind(globalThis);
    this.sleep = opts.sleep || defaultSleep;
    this.maxPerMinute = opts.maxPerMinute ?? 28; // safety buffer below 30 req/min limit
    this.maxRetries = opts.maxRetries ?? 4;
    this.timeoutMs = opts.timeoutMs ?? 12000;
    this.onEvent = opts.onEvent;
    this.bucketKey = this.baseUrl + '::' + this.apiKey.slice(-8);
  }

  private async acquireSlot() {
    const now = Date.now();
    pruneBuckets(now);
    const list = (windowBuckets.get(this.bucketKey) || []).filter((t) => now - t < 60000);
    // Book the send time before sleeping, so concurrent waiters queue behind each other
    // instead of all firing when the oldest call leaves the window.
    const blocker = list[list.length - this.maxPerMinute];
    const sendAt = blocker === undefined ? now : Math.max(now, blocker + 60050);
    list.push(sendAt);
    windowBuckets.set(this.bucketKey, list);
    if (sendAt > now) {
      this.onEvent?.('TMS rate limit wait', `${Math.ceil((sendAt - now) / 1000)}s window`);
      await this.sleep(sendAt - now);
    }
  }

  getRateLimitStatus(): { used: number; limit: number; windowMs: number } {
    const now = Date.now();
    const list = (windowBuckets.get(this.bucketKey) || []).filter((t) => t <= now && now - t < 60000);
    return { used: list.length, limit: this.maxPerMinute, windowMs: 60000 };
  }

  async request<T>(
    method: 'GET' | 'POST',
    path: string,
    opts?: { body?: unknown; idempotencyKey?: string; auth?: boolean; noRetry?: boolean },
  ): Promise<T> {
    const useAuth = opts?.auth !== false;
    const url = this.baseUrl + path;
    const retries = opts?.noRetry ? 0 : this.maxRetries;
    let lastError: unknown;

    for (let attempt = 0; attempt <= retries; attempt++) {
      if (useAuth) await this.acquireSlot();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      try {
        const headers: Record<string, string> = { Accept: 'application/json' };
        if (useAuth) headers.Authorization = 'Bearer ' + this.apiKey;
        if (opts?.body !== undefined) headers['Content-Type'] = 'application/json';
        if (opts?.idempotencyKey) headers['Idempotency-Key'] = opts.idempotencyKey;
        const res = await this.fetchImpl(url, {
          method,
          headers,
          body: opts?.body !== undefined ? JSON.stringify(opts.body) : undefined,
          signal: controller.signal,
        });
        clearTimeout(timer);

        if (res.status === 429) {
          const retryHeader = Number(res.headers.get('retry-after') || '0');
          const backoff = retryHeader > 0 ? Math.min(retryHeader * 1000, 20000) : Math.min(1000 << attempt, 10000);
          this.onEvent?.('TMS rate limited (429)', attempt < retries ? `Retry ${attempt + 1}/${retries} in ${Math.round(backoff / 1000)}s` : 'No retries left');
          if (attempt < retries) {
            await this.sleep(backoff);
            continue;
          }
          throw new Problem(429, 'TMS rate limit exceeded. Please retry shortly.', 'tms_rate_limited');
        }

        if (res.status >= 500) {
          const backoff = (200 << attempt) + Math.floor(Math.random() * 150);
          this.onEvent?.(`TMS error (${res.status})`, attempt < retries ? `Retry ${attempt + 1}/${retries}` : 'No automatic resend');
          if (attempt < retries) {
            await this.sleep(backoff);
            continue;
          }
          throw new Problem(502, `TMS unavailable (HTTP ${res.status}).`, 'tms_unavailable');
        }

        const text = await res.text();
        let json: any = null;
        if (text) {
          try {
            json = JSON.parse(text);
          } catch {
            if (!res.ok) throw new Problem(res.status, 'TMS returned invalid error response.', 'tms_rejected');
            throw new Problem(502, 'TMS returned invalid JSON.', 'tms_unavailable');
          }
        }
        if (!res.ok) {
          const rawDetail = json?.error ?? json?.message ?? json?.detail;
          const detail =
            typeof rawDetail === 'string'
              ? rawDetail
              : rawDetail && typeof rawDetail === 'object'
                ? rawDetail.message || rawDetail.detail || rawDetail.code || JSON.stringify(rawDetail)
                : `TMS rejected request (HTTP ${res.status})`;
          throw new Problem(res.status, String(detail), 'tms_rejected');
        }
        return json as T;
      } catch (err) {
        clearTimeout(timer);
        if (err instanceof Problem && err.code < 500 && err.code !== 429) throw err;
        lastError = err;
        if (attempt >= retries) break;
        const backoff = (200 << attempt) + Math.floor(Math.random() * 150);
        this.onEvent?.('TMS transport retry', `Attempt ${attempt + 1}/${retries}`);
        await this.sleep(backoff);
      }
    }
    if (lastError instanceof Problem) throw lastError;
    throw new Problem(
      502,
      lastError instanceof Error ? `TMS request failed: ${lastError.message}` : 'TMS request failed.',
      'tms_unavailable',
    );
  }

  async listNdrs(opts?: { status?: 'open' | 'closed'; perPage?: number; maxPages?: number }): Promise<TmsNdrEvent[]> {
    const status = opts?.status || 'open';
    const perPage = Math.min(Math.max(opts?.perPage ?? 50, 1), 100);
    const maxPages = opts?.maxPages ?? 5;
    const all: TmsNdrEvent[] = [];
    let page: number | null = 1;
    const seen = new Set<number>();

    while (page !== null && seen.size < maxPages) {
      if (seen.has(page)) throw new Problem(502, 'Invalid TMS pagination loop detected.');
      seen.add(page);
      const res: TmsNdrPage = await this.request(
        'GET',
        `/v1/ndr?status=${encodeURIComponent(status)}&page=${page}&per_page=${perPage}`,
      );
      if (Array.isArray(res.data)) all.push(...res.data);
      if (res.next_page !== null && res.next_page !== undefined && res.next_page <= page) {
        throw new Problem(502, 'Invalid TMS next_page cursor.');
      }
      page = res.next_page ?? null;
    }
    return all;
  }

  async getNdrByAwb(awb: string): Promise<TmsNdrEvent | null> {
    const res = await this.request<TmsNdrPage>('GET', `/v1/ndr?awb=${encodeURIComponent(awb)}`);
    return res.data?.[0] || null;
  }

  async getShipment(awb: string): Promise<TmsShipment> {
    return this.request<TmsShipment>('GET', `/v1/shipments/${encodeURIComponent(awb)}`);
  }

  async checkPincode(pincode: string): Promise<TmsPincodeResult> {
    const key = this.baseUrl + '::' + pincode;
    const cached = pincodeCache.get(key);
    if (cached && cached.expires > Date.now()) return cached.value;
    const existing = pincodeInFlight.get(key);
    if (existing) return existing;
    const work = (async () => {
      try {
        const result = await this.request<TmsPincodeResult>('GET', `/v1/pincodes/${encodeURIComponent(pincode)}`);
        const normalized: TmsPincodeResult = {
          pincode: String(result.pincode ?? pincode),
          valid: Boolean(result.valid),
          serviceable: Boolean(result.serviceable),
        };
        setPincodeCache(key, normalized);
        return normalized;
      } finally {
        pincodeInFlight.delete(key);
      }
    })();
    pincodeInFlight.set(key, work);
    return work;
  }

  async scheduleReattempt(
    awb: string,
    body: { date: string; slot: 'morning' | 'afternoon' | 'evening'; note?: string },
    idempotencyKey: string,
  ): Promise<TmsShipment> {
    return this.request<TmsShipment>('POST', `/v1/shipments/${encodeURIComponent(awb)}/reattempt`, {
      body,
      idempotencyKey,
      noRetry: true,
    });
  }

  async updateAddress(
    awb: string,
    body: { line1: string; landmark: string; city: string; pincode: string },
    idempotencyKey: string,
  ): Promise<TmsShipment> {
    return this.request<TmsShipment>('POST', `/v1/shipments/${encodeURIComponent(awb)}/address`, {
      body,
      idempotencyKey,
      noRetry: true,
    });
  }

  async switchToPrepaid(awb: string, idempotencyKey: string): Promise<TmsShipment> {
    return this.request<TmsShipment>('POST', `/v1/shipments/${encodeURIComponent(awb)}/payment-mode`, {
      body: { mode: 'prepaid' },
      idempotencyKey,
      noRetry: true,
    });
  }

  async confirmRto(awb: string, reason: string, idempotencyKey: string): Promise<TmsShipment> {
    return this.request<TmsShipment>('POST', `/v1/shipments/${encodeURIComponent(awb)}/rto`, {
      body: { reason },
      idempotencyKey,
      noRetry: true,
    });
  }

  async optOut(awb: string, idempotencyKey: string): Promise<TmsShipment> {
    return this.request<TmsShipment>('POST', `/v1/shipments/${encodeURIComponent(awb)}/opt-out`, {
      body: {},
      idempotencyKey,
      noRetry: true,
    });
  }

  async registerWebhook(url: string): Promise<unknown> {
    return this.request('POST', '/v1/webhooks', { body: { url } });
  }

  async createSandboxNdr(body: {
    reason_code: string;
    language?: string;
    customer_name?: string;
  }): Promise<TmsNdrEvent> {
    return this.request<TmsNdrEvent>('POST', '/v1/sandbox/ndr', { body });
  }

  static async createSandboxTenant(
    name: string,
    baseUrl?: string,
    fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis),
  ): Promise<{ tenant_id: string; api_key: string; ndr_events: number }> {
    const base = (baseUrl || process.env.TMS_BASE_URL || DEFAULT_TMS_BASE_URL).replace(/\/+$/, '');
    let res: Response;
    try {
      res = await fetchImpl(base + '/v1/sandbox/tenants', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ name }),
        signal: AbortSignal.timeout(12000),
      });
    } catch {
      throw new Problem(502, 'Could not reach the TMS to create a sandbox tenant.', 'tms_unavailable');
    }
    if (!res.ok)
      throw new Problem(
        res.status,
        `Could not create TMS sandbox tenant (HTTP ${res.status}).`,
        res.status === 429 ? 'tms_rate_limited' : res.status >= 500 ? 'tms_unavailable' : 'tms_rejected',
      );
    return (await res.json()) as { tenant_id: string; api_key: string; ndr_events: number };
  }
}

export function tmsSlotName(slot?: string): 'morning' | 'afternoon' | 'evening' {
  if (!slot) return 'afternoon';
  const s = slot.toLowerCase();
  if (s.startsWith('morning')) return 'morning';
  if (s.startsWith('evening')) return 'evening';
  return 'afternoon';
}

export function mapTmsReason(code?: string) {
  switch ((code || '').toUpperCase()) {
    case 'ADDRESS_ISSUE':
    case 'WRONG_ADDRESS':
    case 'INCOMPLETE_ADDRESS':
      return 'Wrong address' as const;
    case 'MISSING_LANDMARK':
    case 'LANDMARK_MISSING':
      return 'Missing landmark' as const;
    case 'NOT_ORDERED':
    case 'FAKE_ORDER':
      return 'Not ordered' as const;
    case 'CUSTOMER_REFUSED':
    case 'REFUSED':
      return 'Refused' as const;
    case 'COD_NOT_READY':
    case 'CASH_NOT_READY':
    case 'PAYMENT_ISSUE':
      return 'COD issue' as const;
    case 'FUTURE_DELIVERY_REQUESTED':
    case 'RESCHEDULE_REQUESTED':
      return 'Future delivery' as const;
    case 'CUSTOMER_NOT_REACHABLE':
    case 'UNREACHABLE':
    default:
      return 'Unreachable' as const;
  }
}

export function mapTmsLanguage(lang?: string | null) {
  switch ((lang || '').toLowerCase()) {
    case 'hi':
    case 'hindi':
      return 'हिन्दी' as const;
    case 'ta':
    case 'tamil':
      return 'தமிழ்' as const;
    case 'hinglish':
    case 'hi-latn':
      return 'Hinglish' as const;
    case 'en':
    case 'english':
    default:
      return 'English' as const;
  }
}

// Ignores case, spacing and punctuation, but no letter, digit or vowel sign.
const plain = (v?: string | number | null) =>
  String(v ?? '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim();

type AddressChoice = { kind: string; detail?: string; pin?: string; street?: string; landmark?: string };

// Which approved address fields the TMS record does not hold. The ADDRESS_UPDATED status alone
// proves nothing: it is still set from an earlier change when a later write is lost.
export function addressMismatch(shipment: TmsShipment, choice: AddressChoice): Diff[] {
  const on = shipment.address;
  const landmark = choice.landmark || (choice.kind === 'Landmark' ? choice.detail : undefined);
  const approved: [string, string | undefined, string | undefined][] = [
    ['Address', choice.street, on?.line1],
    ['Landmark', landmark, on?.landmark],
    ['PIN', choice.pin, on?.pincode],
  ];
  return approved
    .filter(([, want, got]) => want && plain(want) !== plain(got))
    .map(([field, want, got]) => ({
      field: field + ' (approved → recorded)',
      before: want,
      after: got ? String(got) : 'None',
    }));
}

export function verifyTmsStateMatches(
  shipment: TmsShipment,
  choice: AddressChoice & { day?: string; slot?: string },
): boolean {
  if (choice.kind === 'Reschedule') {
    const expectedSlot = tmsSlotName(choice.slot);
    return (
      shipment.status === 'REATTEMPT_SCHEDULED' &&
      shipment.next_attempt?.date === choice.day &&
      (shipment.next_attempt?.slot || '').toLowerCase() === expectedSlot
    );
  }
  if (choice.kind === 'Address' || choice.kind === 'Landmark')
    return addressMismatch(shipment, choice).length === 0;
  if (choice.kind === 'Prepaid') {
    return (
      (shipment.payment_mode || '').toUpperCase().includes('PREPAID') ||
      Boolean(shipment.payment_link)
    );
  }
  if (choice.kind === 'Return') {
    return (shipment.status || '').toUpperCase().includes('RTO');
  }
  return false;
}
