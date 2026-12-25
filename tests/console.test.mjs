// Operator console: API behaviour against a fault-injecting TMS, queue logic, and rendered states.
import { after, before, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { mockTms } from './mock-tms.mjs';
import { localStore } from '../sqlite.mjs';
import { api } from '../server/api.ts';
import { processDue } from '../server/reminders.mjs';
import { Store } from '../server/store.ts';
import { TmsClient, addressMismatch, clearTmsCaches, verifyTmsStateMatches } from '../server/tms.ts';
import { begin, reopenCase, resolveCase, takeover, turn } from '../domain/agent.ts';
import { slaState } from '../domain/intelligence.ts';
import { defaults, languages } from '../domain/model.ts';
import { nextWorkday, origin, seed } from '../domain/samples.ts';
import * as ui from '../app/logic.ts';

const MONDAY = Date.UTC(2026, 11, 21, 6, 30); // noon IST
mock.timers.enable({ apis: ['Date'], now: MONDAY });

let tms;
let vite;
before(async () => {
  tms = mockTms();
  process.env.TMS_BASE_URL = await tms.listen();
  delete process.env.VOICE_WEBHOOK_URL;
  vite = await createServer({
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: 'custom',
    logLevel: 'error',
    optimizeDeps: { noDiscovery: true },
  });
});
after(async () => {
  await vite.close();
  await tms.close();
});

function workspace() {
  const DB = localStore(':memory:');
  const post = async (path, body = {}, key = '') => {
    const res = await api(
      new Request('https://local.invalid/api/' + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
        body: JSON.stringify(body),
      }),
      { DB, ENABLE_EVAL_API: 'true' },
    );
    return { http: res.status, body: await res.json() };
  };
  return { DB, post };
}
let serial = 0;
async function connected() {
  clearTmsCaches();
  const w = workspace();
  const key = 'tms_console_test_' + String(++serial).padStart(4, '0');
  const link = await w.post('tms/connect', { api_key: key });
  assert.equal(link.http, 200);
  const cases = (await w.post('inbox', {}, key)).body.cases;
  return { ...w, key, cases, call: (path, body) => w.post(path, body, key) };
}
async function demo() {
  const w = workspace();
  const { key } = (await w.post('demo')).body;
  const cases = (await w.post('inbox', {}, key)).body.cases;
  return { ...w, key, cases, call: (path, body) => w.post(path, body, key) };
}
const fresh = (reason_code, language = 'en') => (w) =>
  w.call('tms/create-ndr', { reason_code, language, customer_name: 'Test Buyer' }).then((r) => r.body.s);
const labels = (s) => s.events.map((e) => e.label);

/* ---------- TMS connection ---------- */

test('Connect imports open NDRs once, and a rejected key is not mistaken for an expired session', async () => {
  const w = await connected();
  assert.ok(w.cases.length >= 5);
  const again = await w.call('tms/sync', {});
  assert.equal(again.body.synced, 0);
  assert.equal(again.body.skipped, w.cases.length);

  const bad = await w.post('tms/connect', { api_key: 'tms_bad_key' });
  assert.equal(bad.http, 401);
  assert.equal(bad.body.code, 'tms_rejected');
  assert.equal(bad.body.error, 'Invalid API key');
  const lapsed = await w.post('inbox', {}, 'tms_never_connected');
  assert.equal(lapsed.http, 401);
  assert.equal(lapsed.body.code, 'session_expired');
});

test('A lost write response is read back, written once, and shown as a before and after change', async () => {
  const w = await connected();
  const s = await fresh('ADDRESS_ISSUE')(w);
  const sent = tms.writes().length;
  const asked = await w.call('chat', { id: s.id, version: 0, text: 'House 14, Lane 3, near City Mall, Pune 411014' });
  const proposal = asked.body.s.events.find((e) => e.label === 'Proposal v1');
  assert.deepEqual(
    proposal.diff.find((d) => d.field === 'PIN'),
    { field: 'PIN', before: '411001', after: '411014' },
  );
  tms.setFault({ mode: 'drop', match: '/address' });
  const done = (await w.call('chat', { id: s.id, version: asked.body.s.version, text: 'Yes' })).body.s;
  assert.equal(done.status, 'Updated');
  assert.ok(labels(done).includes('Response lost'));
  assert.equal(tms.writes().length, sent + 1);
  assert.equal(done.currentAddress.pincode, '411014');
  assert.deepEqual(ui.latestDiff(done), proposal.diff);
});

// The parcel already carries ADDRESS_UPDATED from an earlier change, so status proves nothing.
async function secondAddressChange(fault) {
  const w = await connected();
  const s = await fresh('ADDRESS_ISSUE')(w);
  const parcel = tms.shipments.get(s.awb);
  parcel.status = 'ADDRESS_UPDATED';
  const asked = await w.call('chat', { id: s.id, version: 0, text: 'House 14, Lane 3, near City Mall, Pune 411001' });
  const sent = tms.writes().length;
  tms.setFault({ match: '/address', ...fault });
  const done = (await w.call('chat', { id: s.id, version: asked.body.s.version, text: 'Yes' })).body.s;
  tms.setFault(null);
  return { done, parcel, writes: tms.writes().length - sent };
}

test('A failed write is resent, not confirmed, when an older address update is still on the record', async () => {
  const { done, parcel, writes } = await secondAddressChange({ mode: '500' });
  assert.equal(done.status, 'Updated');
  assert.ok(labels(done).includes('Idempotent retry'));
  assert.equal(writes, 1);
  assert.equal(parcel.address.line1, 'House 14, Lane 3');
});

test('A TMS that says yes but keeps the old address goes to review with both values', async () => {
  const { done, writes } = await secondAddressChange({ mode: 'ignore', count: 9 });
  assert.equal(writes, 0);
  assert.equal(done.status, 'Review');
  assert.ok(!done.verified);
  const event = done.events.findLast((e) => e.label === 'Carrier mismatch');
  assert.equal(event.note, 'TMS holds a different address. Operator check needed.');
  assert.deepEqual(event.diff.map((d) => d.field), ['Address (approved → recorded)', 'Landmark (approved → recorded)']);
  assert.equal(event.diff[0].before, 'House 14, Lane 3');
  assert.match(event.diff[0].after, /Old Mill Road/);
});

test('An address counts as verified only when street, landmark and PIN all match', () => {
  const choice = { kind: 'Address', street: 'Flat 12/3, MG Road', landmark: 'City Mall', pin: '560038' };
  const on = { line1: 'Flat 12/3, MG Road', landmark: 'City Mall', pincode: '560038' };
  const check = (address, c = choice) =>
    verifyTmsStateMatches({ awb: 'X', status: 'ADDRESS_UPDATED', address }, c);
  assert.equal(check(on), true);
  assert.equal(check({ ...on, line1: ' flat 12/3  MG ROAD ' }), true);
  assert.equal(check({ ...on, line1: 'Flat 1/23, MG Road' }), false);
  assert.equal(check({ ...on, landmark: 'City Mall 2' }), false);
  assert.equal(check({ ...on, pincode: '560001' }), false);
  assert.equal(check({ line1: on.line1, pincode: on.pincode }), false);
  assert.equal(check(undefined), false);
  // A landmark the customer never mentioned is not theirs to approve.
  assert.equal(check({ ...on, landmark: 'Old Temple' }, { ...choice, landmark: undefined }), true);

  const temple = { kind: 'Landmark', detail: 'கோவில்', landmark: 'கோவில்' };
  assert.equal(check({ landmark: 'கோவில்' }, temple), true);
  assert.equal(check({ landmark: 'கோவல்' }, temple), false); // one vowel sign differs
  assert.deepEqual(addressMismatch({ awb: 'X', status: 'ADDRESS_UPDATED', address: {} }, temple), [
    { field: 'Landmark (approved → recorded)', before: 'கோவில்', after: 'None' },
  ]);
});

test('A lost payment-mode response still records the payment link', async () => {
  const w = await connected();
  const s = await fresh('COD_NOT_READY')(w);
  const asked = (await w.call('chat', { id: s.id, version: 0, text: 'Send me a payment link please' })).body.s;
  tms.setFault({ mode: 'drop', match: '/payment-mode' });
  const done = (await w.call('chat', { id: s.id, version: asked.version, text: 'Yes' })).body.s;
  assert.equal(done.status, 'Updated');
  assert.ok(labels(done).includes('Payment link generated'));
});

test('A TMS that stays down freezes the case with the exact cause', async () => {
  const w = await connected();
  const s = await fresh('COD_NOT_READY')(w);
  const asked = (await w.call('chat', { id: s.id, version: 0, text: 'Send me a payment link please' })).body.s;
  tms.setFault({ mode: '500', count: 9, match: '/payment-mode' });
  const held = (await w.call('chat', { id: s.id, version: asked.version, text: 'Yes' })).body.s;
  tms.setFault(null);
  assert.equal(held.status, 'Review');
  assert.equal(
    ui.freezeReason(held),
    'Write unresolved. TMS did not confirm the write. TMS unavailable (HTTP 500). Held for operator.',
  );
  assert.equal(tms.shipments.get(s.awb).payment_mode, 'COD');
});

test('Concurrent calls never exceed 28 in any rolling minute', async () => {
  clearTmsCaches();
  const start = Date.now();
  let offset = 0;
  const sends = [];
  const make = () => {
    let wait = 0;
    return new TmsClient({
      apiKey: 'tms_limiter_check',
      baseUrl: 'https://tms.invalid',
      sleep: async (ms) => void (wait = ms),
      fetchImpl: async () => {
        sends.push(start + wait);
        return Response.json({ data: [], next_page: null });
      },
    });
  };
  await Promise.all(Array.from({ length: 90 }, () => make().request('GET', '/v1/ndr' + '?n=' + offset++)));
  sends.sort((a, b) => a - b);
  assert.equal(sends.length, 90);
  for (let i = 28; i < sends.length; i++) assert.ok(sends[i] - sends[i - 28] >= 60000, `call ${i}`);
  clearTmsCaches();
});

test('Refresh closes delivered parcels, cancels their reminder, and honours a STOP made elsewhere', async () => {
  const w = await connected();
  const parcel = await fresh('CUSTOMER_NOT_REACHABLE')(w);
  tms.shipments.get(parcel.awb).status = 'DELIVERED';
  const closed = (await w.call('tms/refresh', { id: parcel.id })).body.s;
  assert.ok(closed.delivered);
  assert.equal(closed.status, 'Closed');
  assert.equal(closed.nextReminder, undefined);

  const quiet = await fresh('CUSTOMER_NOT_REACHABLE')(w);
  tms.shipments.get(quiet.awb).opted_out = true;
  const stopped = (await w.call('tms/refresh', { id: quiet.id })).body.s;
  assert.equal(stopped.status, 'Stopped');
  assert.equal(stopped.optedOut, true);
  assert.equal(stopped.nextReminder, undefined);
});

/* ---------- Operator actions ---------- */

test('Operator policy blocks return the exact reason, leave an audit entry, and send nothing', async () => {
  const w = await demo();
  const s = w.cases.find((c) => c.status === 'Waiting');
  await w.call('operator', { id: s.id, action: 'toggle', control: 'operator' });
  for (const text of ['I can give you a full refund', 'I can give you a full re\u200bfund', 'Share the OTP with me']) {
    const r = await w.call('operator', { id: s.id, action: 'reply', text });
    assert.equal(r.http, 422, text);
    assert.equal(r.body.code, 'policy_blocked');
    assert.match(r.body.error, /^Operator policy blocks this message\. Refunds/);
  }
  const now = (await w.call('inbox')).body.cases.find((c) => c.id === s.id);
  assert.equal(now.messages.filter((m) => m.role === 'operator').length, 0);
  assert.equal(labels(now).filter((l) => l === 'Operator message blocked').length, 3);
  assert.ok(!JSON.stringify(now.events).includes('refund'));
});

test('A stale tab cannot resume the bot, and customer text during takeover gets no reply', async () => {
  const w = await demo();
  const s = w.cases.find((c) => c.status === 'Waiting');
  const taken = await w.call('operator', { id: s.id, action: 'toggle', control: 'operator' });
  assert.equal(taken.body.s.status, 'Human');
  const stale = await w.call('operator', { id: s.id, action: 'toggle', control: 'operator' });
  assert.equal(stale.http, 409);
  assert.equal(stale.body.error, 'An operator already has control.');
  const said = (await w.call('chat', { id: s.id, version: s.version, text: 'Yes' })).body.s;
  assert.equal(said.status, 'Human');
  assert.equal(said.messages.at(-1).role, 'customer');
});

test('Resolve closes without a carrier write, stops the reminder, and can be undone', async () => {
  const w = await demo();
  const s = w.cases.find((c) => c.status === 'Waiting');
  const resolved = (await w.call('operator', { id: s.id, action: 'resolve' })).body.s;
  assert.equal(resolved.status, 'Closed');
  assert.ok(!resolved.verified && !resolved.nextReminder);
  assert.equal((await w.call('operator', { id: s.id, action: 'resolve' })).http, 409);
  await processDue(w.DB, Date.now() + 86400000);
  const later = (await w.call('inbox')).body.cases.find((c) => c.id === s.id);
  assert.equal(later.messages.length, s.messages.length);
  const reopened = (await w.call('operator', { id: s.id, action: 'reopen' })).body.s;
  assert.equal(reopened.status, 'Human');
  const returned = w.cases.find((c) => c.status === 'Returned');
  assert.equal((await w.call('operator', { id: returned.id, action: 'reopen' })).http, 409);
});

test('One shipment gets one voice call', async () => {
  const w = await demo();
  const s = w.cases.find((c) => c.status === 'Waiting');
  assert.equal((await w.call('operator', { id: s.id, action: 'voice' })).http, 200);
  const twice = await w.call('operator', { id: s.id, action: 'voice' });
  assert.equal(twice.http, 409);
  assert.match(twice.body.error, /already queued/);
});

test('Pincode checks can be recorded on the case, and a demo falls back to the offline table', async () => {
  clearTmsCaches();
  const live = await connected();
  const s = live.cases[0];
  const r = (await live.call('tms/check-pincode', { pincode: '110999', caseId: s.id })).body;
  assert.deepEqual([r.valid, r.serviceable, r.source], [true, false, 'tms']);
  assert.equal(r.s.events.at(-1).note, '110999 · not serviceable · live TMS');
  const offline = (await (await demo()).call('tms/check-pincode', { pincode: '560038' })).body;
  assert.deepEqual([offline.valid, offline.serviceable, offline.source], [true, true, 'offline']);
});

test('CSV export covers every case, not just the page the console loads', async () => {
  const w = await demo();
  const { tenant } = w.DB.prepare('SELECT tenant FROM cases LIMIT 1').bind().first();
  const store = new Store(w.DB);
  for (let i = 0; i < 125; i++) {
    const brand = i ? 'Plum' : '=HYPERLINK("x")';
    store.insert(tenant, begin({ ...origin(i % 18), awb: 'BULK' + i, brand }, policy, Date.now())).run();
  }
  const inbox = (await w.call('inbox')).body;
  assert.equal(inbox.cases.length, 120);
  assert.equal(inbox.total, 143);
  const out = (await w.call('export')).body;
  assert.equal(out.rows, 143);
  assert.equal(out.csv.split('\n').length, 144);
  assert.ok(out.csv.includes(`"'=HYPERLINK(""x"")"`));
  assert.deepEqual([...Buffer.from(ui.csvForExcel(out.csv)).subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  assert.ok(out.csv.includes('हिन्दी') && out.csv.includes('தமிழ்'));
});

test('Evaluation error bodies stay exactly { error }', async () => {
  const w = workspace();
  const { key } = (await w.post('demo', { empty: true })).body;
  const unknown = await w.post('eval/conversations', { awb: 'NOPE', tms_api_key: key });
  assert.equal(unknown.http, 404);
  assert.deepEqual(Object.keys(unknown.body), ['error']);
  clearTmsCaches();
  const refused = await w.post('eval/conversations', { awb: 'X', tms_api_key: 'tms_bad_key' });
  assert.equal(refused.http, 401);
  assert.deepEqual(Object.keys(refused.body), ['error']);
});

test('Every fault drill passes on every day of the week', async () => {
  try {
    for (let day = 0; day < 7; day++) {
      mock.timers.setTime(MONDAY + day * 86400000);
      const w = await demo();
      for (const scenario of ['lost', 'wrong', 'change', 'stop', 'takeover']) {
        const r = (await w.call('replay', { scenario })).body;
        assert.equal(r.passed, true, `${scenario} on day ${day}`);
      }
    }
    // Saturday: "tomorrow" is a Sunday, so chips offer the next working day.
    const saturday = MONDAY + 5 * 86400000;
    assert.equal(nextWorkday('Kal subah', saturday), 'Parso subah');
    assert.equal(nextWorkday('நாளை காலை', saturday), 'நாளை மறுநாள் காலை');
    assert.equal(nextWorkday('Kal subah', MONDAY), 'Kal subah');
  } finally {
    mock.timers.setTime(MONDAY);
  }
});

/* ---------- Console logic ---------- */

const policy = defaults().Default;
const sample = (i = 0, extra = {}) => begin({ ...origin(i), ...extra }, policy, Date.now());

test('Queue views, filters and search agree with their counts', () => {
  const items = seed(defaults(), Date.now());
  for (const view of ui.views) {
    const q = ui.triage(items, { view, filters: ui.noFilters, query: '', sortBy: 'priority' });
    assert.equal(q.shown.length, q.counts[view], view);
  }
  const hindi = ui.triage(items, { view: 'All', filters: { ...ui.noFilters, lang: 'हिन्दी' }, query: '', sortBy: 'recent' });
  assert.ok(hindi.shown.length && hindi.shown.every((s) => s.lang === 'हिन्दी'));
  const one = ui.triage(items, { view: 'All', filters: ui.noFilters, query: ' ' + items[3].awb.toLowerCase(), sortBy: 'recent' });
  assert.deepEqual(one.shown.map((s) => s.id), [items[3].id]);
});

test('J and K stop at the ends and carry on from a row that was just resolved', () => {
  const ids = ['a', 'b', 'c'];
  assert.equal(ui.step(ids, 'a', 0, 1), 'b');
  assert.equal(ui.step(ids, 'c', 2, 1), 'c');
  assert.equal(ui.step(ids, 'a', 0, -1), 'a');
  assert.equal(ui.step(ids, 'gone', 1, 1), 'b');
  assert.equal(ui.step(ids, 'gone', 1, -1), 'a');
  assert.equal(ui.step([], 'a', 0, 1), '');
});

test('Optimistic previews never touch the stored case, so dropping one is the rollback', () => {
  const s = sample();
  const stored = JSON.stringify(s);
  assert.equal(ui.previewAction(s, 'toggle', Date.now()).status, 'Human');
  assert.equal(ui.previewAction(s, 'resolve', Date.now()).status, 'Closed');
  const typed = ui.previewMessage(s, 'Call 9876543210', false, Date.now());
  assert.ok(!typed.messages.at(-1).text.includes('9876543210'));
  assert.equal(JSON.stringify(s), stored);
  // The reply was stored although its response was lost: do not send it again.
  assert.equal(ui.wasDelivered(s, typed, 'Call 9876543210', false), true);
  assert.equal(ui.wasDelivered(s, s, 'Call 9876543210', false), false);
});

test('Server errors keep their exact words, and only transient ones offer a retry', () => {
  const blocked = ui.toNotice(new ui.ApiError(422, 'Operator policy blocks this message.', 'policy_blocked'));
  assert.deepEqual([blocked.title, blocked.message, blocked.retryable], ['Blocked by policy', 'Operator policy blocks this message.', false]);
  const limited = ui.toNotice(new ui.ApiError(429, 'Slow down', 'tms_rate_limited', 60));
  assert.deepEqual([limited.title, limited.retryable, limited.retryAfter], ['TMS rate limit reached', true, 60]);
  assert.equal(ui.toNotice(new ui.ApiError(502, 'TMS unavailable (HTTP 503).', 'tms_unavailable')).retryable, true);
  assert.equal(ui.toNotice(new TypeError('Failed to fetch')).title, 'No connection to Relay');
});

test('SLA clock turns due, then breached, and stops when the case closes', () => {
  const s = sample();
  const at = (m) => slaState(s, s.created + m * 60000);
  assert.equal(at(1).level, 'ok');
  assert.equal(at(115).level, 'due');
  assert.equal(at(121).level, 'breached');
  resolveCase(s, Date.now());
  assert.equal(slaState(s, Date.now()), null);
  assert.equal(reopenCase(s, Date.now()), true);
});

/* ---------- Rendered states ---------- */

const view = () => vite.ssrLoadModule('/app/view.tsx');
const noop = () => {};
async function conversation(s, extra = {}) {
  const { Conversation } = await view();
  return renderToStaticMarkup(
    h(Conversation, {
      s, busy: false, sending: false, slow: false, draft: '', error: null,
      back: noop, more: noop, submit: noop, toggle: noop, resolve: noop, reopen: noop, saveDraft: noop,
      ...extra,
    }),
  );
}

test('Takeover shows an unmistakable lock, and a closed case has no reply box', async () => {
  const s = sample();
  assert.ok(!(await conversation(s)).includes('bot paused'));
  takeover(s, Date.now());
  const locked = await conversation(s);
  assert.match(locked, /Takeover active — bot paused/);
  assert.match(locked, /Resume bot/);
  assert.match(locked, /Reply as operator/);
  resolveCase(s, Date.now());
  assert.ok(!(await conversation(s)).includes('id="reply"'));
});

test('Hindi and Tamil text is rendered intact and tagged for the right font', async () => {
  for (const [lang, tag, text] of [
    ['हिन्दी', 'hi', 'कल सुबह'],
    ['தமிழ்', 'ta', 'நாளை காலை'],
  ]) {
    assert.ok(languages.includes(lang));
    const s = sample(0, { lang });
    turn(s, text, policy, Date.now());
    const html = await conversation(s);
    assert.ok(html.includes(`<div lang="${tag}">${text}</div>`), lang);
    assert.ok(!html.includes('\ufffd'));
  }
});

test('Timeline shows old and new values, and never presents an unchanged one as a change', async () => {
  const { DiffRows } = await view();
  const html = renderToStaticMarkup(
    h(DiffRows, { diff: [{ field: 'Address', before: 'Old Road', after: 'New Road' }, { field: 'PIN', before: '560038', after: '560038' }] }),
  );
  assert.match(html, /<del[^>]*>Old Road<\/del>/);
  assert.match(html, /<ins[^>]*>New Road<\/ins>/);
  assert.ok(!html.includes('<del lang="en">560038'));
  assert.ok(html.includes('560038 (unchanged)'));
});

test('Errors show the HTTP status, and a rate limit counts down before Retry unlocks', async () => {
  const { ErrorNotice, InboxSkeleton } = await view();
  const render = (e) => renderToStaticMarkup(h(ErrorNotice, { notice: ui.toNotice(e), dismiss: noop, retry: noop }));
  assert.match(render(new ui.ApiError(422, 'Operator policy blocks this message.', 'policy_blocked')), /HTTP 422/);
  assert.match(render(new ui.ApiError(429, 'Slow down', 'tms_rate_limited', 60)), /<button[^>]*disabled/);
  assert.match(renderToStaticMarkup(h(InboxSkeleton)), /role="status" aria-label="Opening workspace"/);
});
