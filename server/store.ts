import {
  defaults,
  log,
  slots,
  finished,
  type Choice,
  type Diff,
  type Rules,
  type Shipment,
} from '../domain/model.ts';
import { remind, verified } from '../domain/agent.ts';
import { seedForTenant } from '../domain/samples.ts';
import { type RegressionCase } from '../domain/intelligence.ts';
import {
  TmsClient,
  tmsSlotName,
  addressMismatch,
  verifyTmsStateMatches,
  DEFAULT_TMS_BASE_URL,
  type TmsShipment,
} from './tms.ts';

// `kind` lets the console tell apart failures that share an HTTP status,
// such as an expired Relay session and a TMS that rejected its key.
export type ProblemKind =
  | 'session_expired'
  | 'policy_blocked'
  | 'conflict'
  | 'quota'
  | 'tms_rate_limited'
  | 'tms_unavailable'
  | 'tms_rejected';
export class Problem extends Error {
  code: number;
  kind?: ProblemKind;
  constructor(code: number, reason: string, kind?: ProblemKind) {
    super(reason);
    this.code = code;
    this.kind = kind ?? (code === 409 ? 'conflict' : undefined);
  }
}
export type Row = { tenant: string; revision: number; payload: string };
export type WorkspaceRow = {
  id: string;
  policies: string;
  created: number;
  mode: 'live' | 'sandbox' | 'demo';
  tms_key: string | null;
  tms_base_url: string | null;
};

const uuid = () => crypto.randomUUID();
const wait = (n: number) => new Promise<void>((r) => setTimeout(r, n));
export const decode = (r: Row) => JSON.parse(r.payload) as Shipment;

export async function readWithBackoff<T>(read: () => Promise<T>, delay = wait) {
  for (let i = 0; ; i++) {
    try {
      return await read();
    } catch (e) {
      if (i === 3 || (e instanceof Problem && e.code < 500)) throw e;
      await delay((100 << i) + Math.floor(Math.random() * 100));
    }
  }
}
export async function pages<T>(load: (cursor: number) => Promise<{ items: T[]; next: number | null }>) {
  const all: T[] = [];
  let cursor: number | null = 0;
  while (cursor !== null) {
    const page: { items: T[]; next: number | null } = await load(cursor);
    if (page.next !== null && page.next <= cursor) throw new Problem(502, 'Invalid page cursor');
    all.push(...page.items);
    cursor = page.next;
  }
  return all;
}

// Copy live TMS fields onto the case and report what changed.
export function applyRemote(s: Shipment, remote: Partial<TmsShipment>): Diff[] {
  const diff: Diff[] = [];
  const note = (field: string, before?: string | null, after?: string | null) => {
    if (after && after !== before) diff.push({ field, before: before || undefined, after });
  };
  if (remote.address) {
    note('Address', s.currentAddress?.line1, remote.address.line1);
    note('Landmark', s.currentAddress?.landmark, remote.address.landmark);
    note('PIN', s.currentAddress?.pincode, remote.address.pincode);
    s.currentAddress = remote.address;
  }
  if (remote.payment_mode) {
    note('Payment', s.paymentMode, remote.payment_mode);
    s.paymentMode = remote.payment_mode;
  }
  if (remote.payment_link && remote.payment_link !== s.paymentLink) {
    log(s, Date.now(), 'Payment link generated', 'Delivered by TMS', [
      { field: 'Payment link', before: s.paymentLink, after: remote.payment_link },
    ]);
    s.paymentLink = remote.payment_link;
  }
  return diff;
}
const tmsRejected = (err: unknown) =>
  err instanceof Problem && err.code >= 400 && err.code < 500 && err.code !== 429;
const reasonText = (err: unknown) => (err instanceof Error ? err.message.slice(0, 120) : 'Network error').replace(/[.\s]*$/, '.');

function logMismatch(s: Shipment, remote: TmsShipment, draft: Choice) {
  const diff = draft.kind === 'Address' || draft.kind === 'Landmark' ? addressMismatch(remote, draft) : [];
  log(
    s,
    Date.now(),
    'Carrier mismatch',
    diff.length
      ? 'TMS holds a different address. Operator check needed.'
      : `TMS status=${remote.status}. Operator check needed.`,
    diff.length ? diff : undefined,
  );
}

export class Store {
  db: D1Database;
  constructor(db: D1Database) {
    this.db = db;
  }
  q(sql: string, ...args: (number | string | null)[]) {
    return this.db.prepare(sql).bind(...args);
  }
  insert(tenant: string, s: Shipment) {
    return this.q(
      'INSERT OR IGNORE INTO cases (id,tenant,awb,revision,payload,updated) VALUES (?,?,?,0,?,?)',
      s.id,
      tenant,
      s.awb,
      JSON.stringify(s),
      s.changed,
    );
  }
  apply(s: Shipment, at: number) {
    return this.q(
      'INSERT OR IGNORE INTO carrier (case_id,operation,outcome,at) VALUES (?,?,?,?)',
      s.id,
      s.id + '.' + s.signed,
      JSON.stringify(s.draft),
      at,
    );
  }
  async init(
    tenant: string,
    withExamples: boolean,
    opts?: { mode?: 'live' | 'sandbox' | 'demo'; tmsKey?: string | null; tmsBaseUrl?: string | null },
  ) {
    const rules = defaults();
    const mode = opts?.mode || 'demo';
    const cases = withExamples && mode === 'demo' ? await seedForTenant(rules, Date.now(), tenant) : [];
    const commands = [
      this.q(
        'INSERT OR IGNORE INTO workspaces(id,policies,created,mode,tms_key,tms_base_url) VALUES(?,?,?,?,?,?)',
        tenant,
        JSON.stringify(rules),
        Date.now(),
        mode,
        opts?.tmsKey ?? null,
        opts?.tmsBaseUrl ?? (opts?.tmsKey ? process.env.TMS_BASE_URL || DEFAULT_TMS_BASE_URL : null),
      ),
    ];
    for (const s of cases) {
      commands.push(this.insert(tenant, s));
      if (s.verified) commands.push(this.apply(s, s.resultAt!));
    }
    await this.db.batch(commands);
    if (opts?.tmsKey) {
      await this.q(
        'UPDATE workspaces SET mode=?, tms_key=?, tms_base_url=? WHERE id=?',
        mode,
        opts.tmsKey,
        opts.tmsBaseUrl || process.env.TMS_BASE_URL || DEFAULT_TMS_BASE_URL,
        tenant,
      ).run();
    }
  }
  async workspace(tenant: string): Promise<WorkspaceRow | null> {
    return this.q(
      'SELECT id, policies, created, mode, tms_key, tms_base_url FROM workspaces WHERE id=?',
      tenant,
    ).first<WorkspaceRow>();
  }
  async policies(tenant: string) {
    const row = await this.workspace(tenant);
    return row ? (JSON.parse(row.policies) as Rules) : null;
  }
  async row(id: string, tenant?: string) {
    const row = await (
      tenant
        ? this.q('SELECT * FROM cases WHERE id=? AND tenant=?', id, tenant)
        : this.q('SELECT * FROM cases WHERE id=?', id)
    ).first<Row>();
    if (!row) throw new Problem(404, 'Unknown conversation');
    return row;
  }
  async caseByAwb(tenant: string, awb: string) {
    return this.q('SELECT * FROM cases WHERE tenant=? AND awb=?', tenant, awb).first<Row>();
  }
  async save(tenant: string, s: Shipment, rev: number) {
    const write = await this.q(
      'UPDATE cases SET payload=?, revision=revision+1, updated=? WHERE id=? AND tenant=? AND revision=?',
      JSON.stringify(s),
      s.changed,
      s.id,
      tenant,
      rev,
    ).run();
    if (!write.meta.changes)
      throw new Problem(409, 'Conversation changed. Refresh and check the latest proposal.');
  }
  async isOptedOut(tenant: string, phoneHash?: string | null): Promise<boolean> {
    if (!phoneHash) return false;
    const row = await this.q(
      'SELECT awb FROM opt_outs WHERE tenant=? AND phone_hash=?',
      tenant,
      phoneHash,
    ).first<{ awb: string }>();
    return Boolean(row);
  }
  async recordOptOut(tenant: string, awb: string, phoneHash?: string | null) {
    if (!phoneHash) return;
    await this.q(
      'INSERT OR IGNORE INTO opt_outs (tenant, phone_hash, awb, at) VALUES (?, ?, ?, ?)',
      tenant,
      phoneHash,
      awb,
      Date.now(),
    ).run();
  }
  async listRegressions(tenant: string): Promise<RegressionCase[]> {
    const rows = await this.q(
      'SELECT payload FROM regressions WHERE tenant=? ORDER BY created DESC LIMIT 100',
      tenant,
    ).all<{ payload: string }>();
    return rows.results.map((r) => JSON.parse(r.payload) as RegressionCase);
  }
  async saveRegression(tenant: string, reg: RegressionCase) {
    await this.q(
      'INSERT OR REPLACE INTO regressions (id, tenant, name, payload, created) VALUES (?, ?, ?, ?, ?)',
      reg.id,
      tenant,
      reg.name,
      JSON.stringify(reg),
      reg.createdAt,
    ).run();
  }
  async deleteRegression(tenant: string, id: string) {
    await this.q('DELETE FROM regressions WHERE tenant=? AND id=?', tenant, id).run();
  }
  async saveVoiceCall(
    tenant: string,
    caseId: string,
    awb: string,
    entry: { id: string; status: string; script: string; externalRef?: string },
  ) {
    const now = Date.now();
    await this.q(
      'INSERT OR REPLACE INTO voice_calls (id, tenant, case_id, awb, status, script, external_ref, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      entry.id,
      tenant,
      caseId,
      awb,
      entry.status,
      entry.script,
      entry.externalRef ?? null,
      now,
      now,
    ).run();
  }
  async permit(tenant: string) {
    const now = Date.now();
    const results = await this.db.batch([
      this.q('DELETE FROM calls WHERE tenant=? AND at <= ?', tenant, now - 60000),
      this.q(
        'INSERT INTO calls (id,tenant,at) SELECT ?,?,? WHERE (SELECT COUNT(*) FROM calls WHERE tenant=? AND at>?) < 30',
        uuid(),
        tenant,
        now,
        tenant,
        now - 60000,
      ),
    ]);
    if (!results[1].meta.changes)
      throw new Problem(429, 'Quota reached (30 req/min). Retry in one minute.', 'quota');
  }

  // Real TMS idempotent write-back with lost-response recovery & read-back verification.
  async reconcileTms(tenant: string, s: Shipment, rev: number, client: TmsClient, send = false) {
    if (s.status !== 'Verifying' || s.signed !== s.version || !s.draft) return s;
    const draft = s.draft;
    const idemKey = `${s.id}.v${s.version}.${draft.kind.toLowerCase()}`;

    if (send) {
      log(s, Date.now(), 'Write submitted', `v${s.signed} · ${draft.kind} · key ${idemKey.slice(-12)}`);
      await this.save(tenant, s, rev++);
      try {
        let result;
        if (draft.kind === 'Reschedule') {
          result = await client.scheduleReattempt(
            s.awb,
            {
              date: draft.day!,
              slot: tmsSlotName(draft.slot),
              note: `Customer confirmed via Relay (${s.lang})`,
            },
            idemKey,
          );
        } else if (draft.kind === 'Address') {
          result = await client.updateAddress(
            s.awb,
            {
              line1: draft.street || s.currentAddress?.line1 || '',
              landmark: draft.landmark || s.currentAddress?.landmark || '',
              city: s.city,
              pincode: draft.pin || s.currentAddress?.pincode || '',
            },
            idemKey,
          );
        } else if (draft.kind === 'Landmark') {
          result = await client.updateAddress(
            s.awb,
            {
              line1: s.currentAddress?.line1 || '',
              landmark: draft.landmark || draft.detail,
              city: s.city,
              pincode: s.currentAddress?.pincode || '',
            },
            idemKey,
          );
        } else if (draft.kind === 'Prepaid') {
          result = await client.switchToPrepaid(s.awb, idemKey);
        } else if (draft.kind === 'Return') {
          result = await client.confirmRto(s.awb, 'Customer confirmed return via chat', idemKey);
        }
        if (result) applyRemote(s, result);
      } catch (err) {
        log(
          s,
          Date.now(),
          tmsRejected(err) ? 'TMS rejected write' : 'Response lost',
          `${reasonText(err)} Checking TMS before retry.`,
        );
      }
    }

    // ALWAYS read back the live shipment from TMS to verify state before confirming or retrying.
    let remote = null;
    try {
      remote = await client.getShipment(s.awb);
    } catch (err) {
      if (Date.now() - s.changed < 15000) {
        await this.save(tenant, s, rev);
        return s;
      }
      s.status = 'Review';
      log(
        s,
        Date.now(),
        'Write unresolved',
        `Could not verify shipment state on TMS (${reasonText(err)}). Needs operator.`,
      );
      await this.save(tenant, s, rev);
      return s;
    }

    applyRemote(s, remote);
    if (remote.opted_out) s.optedOut = true;
    s.lastTmsSync = Date.now();

    if (verifyTmsStateMatches(remote, draft)) {
      log(s, Date.now(), 'TMS state matched', `v${s.version} · ${remote.status}`);
      await this.apply(s, Date.now()).run();
      verified(s, structuredClone(draft), Date.now());
    } else if (send) {
      // Response may have been lost before write reached TMS — retry once with the EXACT SAME Idempotency-Key!
      log(s, Date.now(), 'Idempotent retry', `Same key ${idemKey.slice(-12)}`);
      try {
        if (draft.kind === 'Reschedule') {
          await client.scheduleReattempt(
            s.awb,
            { date: draft.day!, slot: tmsSlotName(draft.slot), note: `Customer confirmed via Relay (${s.lang})` },
            idemKey,
          );
        } else if (draft.kind === 'Address') {
          await client.updateAddress(
            s.awb,
            {
              line1: draft.street || s.currentAddress?.line1 || '',
              landmark: draft.landmark || s.currentAddress?.landmark || '',
              city: s.city,
              pincode: draft.pin || s.currentAddress?.pincode || '',
            },
            idemKey,
          );
        } else if (draft.kind === 'Landmark') {
          await client.updateAddress(
            s.awb,
            {
              line1: s.currentAddress?.line1 || '',
              landmark: draft.landmark || draft.detail,
              city: s.city,
              pincode: s.currentAddress?.pincode || '',
            },
            idemKey,
          );
        } else if (draft.kind === 'Prepaid') {
          await client.switchToPrepaid(s.awb, idemKey);
        } else if (draft.kind === 'Return') {
          await client.confirmRto(s.awb, 'Customer confirmed return via chat', idemKey);
        }
        const recheck = await client.getShipment(s.awb);
        applyRemote(s, recheck);
        if (verifyTmsStateMatches(recheck, draft)) {
          log(s, Date.now(), 'TMS state matched', `v${s.version} · ${recheck.status}`);
          await this.apply(s, Date.now()).run();
          verified(s, structuredClone(draft), Date.now());
        } else {
          s.status = 'Review';
          logMismatch(s, recheck, draft);
        }
      } catch (err) {
        s.status = 'Review';
        log(
          s,
          Date.now(),
          'Write unresolved',
          `TMS did not confirm the write. ${reasonText(err)} Held for operator.`,
        );
      }
    } else {
      s.status = 'Review';
      logMismatch(s, remote, draft);
    }

    await this.save(tenant, s, rev);
    return s;
  }

  // Local receipt-verified ledger (used for replay lab & offline/demo cases).
  async reconcile(tenant: string, s: Shipment, rev: number, send = false, fault?: 'lost' | 'wrong') {
    if (s.status !== 'Verifying' || s.signed !== s.version || !s.draft) return s;
    if (send) {
      await this.permit(tenant);
      log(s, Date.now(), 'Write submitted', 'v' + s.signed + ' · idempotency ledger');
      s.withheld = fault === 'lost';
      await this.save(tenant, s, rev++);
      try {
        const submitted =
          fault === 'wrong' && s.kind === 'replay'
            ? {
                ...s,
                draft: { ...s.draft, slot: slots[0], detail: s.draft.day + ' · ' + slots[0] + ' IST' },
              }
            : s;
        await this.apply(submitted, Date.now()).run();
        if (fault === 'lost') throw new Error('Injected response loss');
      } catch {
        log(s, Date.now(), 'Response lost', 'Check the record before retrying');
      }
    }
    const record = await readWithBackoff(async () => {
      await this.permit(tenant);
      return this.q('SELECT operation,outcome FROM carrier WHERE case_id=?', s.id).first<{
        operation: string;
        outcome: string;
      }>();
    });
    if (!record) {
      if (Date.now() - s.changed < 15000) return s;
      s.status = 'Review';
      log(s, Date.now(), 'Write unresolved', 'No matching carrier record. Needs an operator.');
    } else if (record.operation !== s.id + '.' + s.version) {
      s.status = 'Review';
      log(s, Date.now(), 'Different operation found', 'Inspect before changing shipment');
    } else {
      log(s, Date.now(), 'Operation ID matched', 'v' + s.version + ' · checking saved fields');
      verified(s, JSON.parse(record.outcome) as Choice, Date.now());
    }
    await this.save(tenant, s, rev);
    return s;
  }

  async list(tenant: string, tmsClient?: TmsClient | null) {
    const rows = await this.q(
      // Open cases first, so a busy workspace never pushes live work past the page limit.
      `SELECT * FROM cases WHERE tenant=? AND awb NOT LIKE 'LAB%'
       ORDER BY json_extract(payload,'$.status') IN ('Updated','Returned','Stopped','Closed'), updated DESC
       LIMIT 120`,
      tenant,
    ).all<Row>();
    const results: Shipment[] = [];
    for (const row of rows.results) {
      let s = decode(row);
      if (s.kind) continue;
      try {
        if (remind(s, Date.now())) await this.save(tenant, s, row.revision);
        else if (s.status === 'Verifying') {
          if (s.source === 'tms' && tmsClient) {
            s = await this.reconcileTms(tenant, s, row.revision, tmsClient, false);
          } else if (s.source !== 'tms') {
            s = await this.reconcile(tenant, s, row.revision);
          }
        }
      } catch (e) {
        if (e instanceof Problem && (e.code === 409 || e.code === 429))
          s = decode(await this.row(s.id, tenant));
        else throw e;
      }
      results.push(s);
    }
    return results;
  }

  async count(tenant: string) {
    const row = await this.q(
      "SELECT COUNT(*) AS n FROM cases WHERE tenant=? AND awb NOT LIKE 'LAB%'",
      tenant,
    ).first<{ n: number }>();
    return Number(row?.n ?? 0);
  }
  // Every case in the workspace, read-only: an export must not trigger reminders or TMS calls.
  async all(tenant: string): Promise<Shipment[]> {
    const rows = await this.q(
      "SELECT * FROM cases WHERE tenant=? AND awb NOT LIKE 'LAB%' ORDER BY updated DESC",
      tenant,
    ).all<Row>();
    return rows.results.map(decode).filter((s) => !s.kind);
  }
  // The TMS says this customer opted out: stop the case and suppress the phone everywhere.
  async honourOptOut(tenant: string, s: Shipment) {
    s.optedOut = true;
    delete s.nextReminder;
    if (!finished(s) && s.status !== 'Verifying') {
      delete s.draft;
      delete s.pending;
      delete s.signed;
      s.status = 'Stopped';
    }
    log(s, Date.now(), 'Opted out in TMS', 'Reminders and calls suppressed');
    await this.recordOptOut(tenant, s.awb, s.phoneHash);
  }

  async summaryMetrics() {
    const workspaces = await this.q('SELECT COUNT(*) AS n FROM workspaces').first<{ n: number }>();
    const tmsWorkspaces = await this.q(
      "SELECT COUNT(*) AS n FROM workspaces WHERE tms_key IS NOT NULL AND mode != 'demo'",
    ).first<{ n: number }>();
    const optOuts = await this.q('SELECT COUNT(*) AS n FROM opt_outs').first<{ n: number }>();
    const voiceCalls = await this.q('SELECT COUNT(*) AS n FROM voice_calls').first<{ n: number }>();
    const regressions = await this.q('SELECT COUNT(*) AS n FROM regressions').first<{ n: number }>();
    const cases = await this.q(
      "SELECT payload FROM cases WHERE awb NOT LIKE 'LAB%' ORDER BY updated DESC LIMIT 500",
    ).all<{ payload: string }>();
    let total = 0;
    let active = 0;
    let resolved = 0;
    let rescued = 0;
    let review = 0;
    let returns = 0;
    for (const row of cases.results) {
      const s = JSON.parse(row.payload) as Shipment;
      if (s.kind) continue;
      total++;
      if (!['Updated', 'Returned', 'Stopped', 'Closed'].includes(s.status)) active++;
      if (s.status === 'Review') review++;
      if (s.verified) {
        resolved++;
        if (s.verified.kind === 'Return') returns++;
        else if (s.delivered || s.source === 'tms') rescued++;
      }
    }
    return {
      workspaces: Number(workspaces?.n ?? 0),
      tms_workspaces: Number(tmsWorkspaces?.n ?? 0),
      total_cases: total,
      active_cases: active,
      review_cases: review,
      resolved_cases: resolved,
      rescued_cases: rescued,
      rto_cases: returns,
      cross_shipment_opt_outs: Number(optOuts?.n ?? 0),
      voice_escalations: Number(voiceCalls?.n ?? 0),
      regression_tests: Number(regressions?.n ?? 0),
    };
  }
}
