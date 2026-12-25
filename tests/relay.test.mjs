import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { api } from '../server/api.ts';
import { begin, turn, takeover, remind, verified } from '../domain/agent.ts';
import { origin, seed } from '../domain/samples.ts';
import { defaults, metrics } from '../domain/model.ts';
import { readWithBackoff, pages } from '../server/store.ts';

// "Tomorrow" is refused when it is a Sunday, so these conversations need a fixed weekday.
// Monday 21 December 2026, noon IST. console.test.mjs covers every day of the week.
mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 21, 6, 30) });

// D1's prepared statement surface, backed by a real SQLite memory database.
function fixture() {
  const sql = new DatabaseSync(':memory:');
  sql.exec(readFileSync('drizzle/0000_military_nemesis.sql', 'utf8'));
  const DB = {
    prepare(q) {
      const st = sql.prepare(q);
      return {
        bind(...args) {
          return {
            first: async () => st.get(...args),
            all: async () => ({ results: st.all(...args) }),
            run: async () => ({ meta: st.run(...args) }),
          };
        },
      };
    },
    batch: async (statements) => {
      sql.exec('BEGIN');
      try {
        const result = await Promise.all(statements.map((s) => s.run()));
        sql.exec('COMMIT');
        return result;
      } catch (e) {
        sql.exec('ROLLBACK');
        throw e;
      }
    },
  };
  const post = async (path, body = {}, key = '', enable = 'true') => {
    const res = await api(
      new Request('https://demo.invalid/api/' + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
        body: JSON.stringify(body),
      }),
      { DB, ENABLE_EVAL_API: enable },
    );
    return { status: res.status, ...(await res.json()) };
  };
  return { sql, post };
}
const at = Date.parse('2026-12-21T06:00:00Z'),
  policy = defaults().Northstar;
function conversation(index = 0, ...turns) {
  const s = begin(origin(index), policy, at);
  turns.forEach((t, i) => turn(s, t, policy, at + 1000 * (i + 1)));
  return s;
}
for (const [text, confirmation, language] of [
  ['tomorrow morning', 'Yes', 'English'],
  ['Kal subah', 'haan', 'Hinglish'],
  ['कल सुबह', 'हाँ', 'हिन्दी'],
  ['நாளை காலை', 'ஆம்', 'தமிழ்'],
]) {
  test('Confirmation in ' + language, () => {
    const s = conversation(0, text, confirmation);
    assert.equal(s.signed, 1);
    assert.equal(s.lang, language);
    assert.equal(s.draft.day, '2026-12-22');
    assert.match(s.draft.slot, /Morning/);
  });
}
test('Correction withdraws old consent, no return on a bare no', () => {
  const s = conversation(0, 'Tomorrow morning', 'No', 'Yes');
  assert.ok(!s.draft && !s.signed);
  const next = conversation(0, 'Kal subah', 'subah nahi, shaam', 'haan');
  assert.equal(next.signed, 2);
  assert.match(next.draft.slot, /Evening/);
});
test('No conversion of an uncertain answer into RTO', () => {
  assert.equal(conversation(0, 'do not return it').signed, undefined);
  assert.equal(conversation(0, 'I never ordered this', 'Yes').draft.kind, 'Return');
  assert.equal(conversation(0, 'Return it?', 'Yes').signed, undefined);
  assert.equal(conversation(0, 'you idiot', 'yes').status, 'Closed');
});
test('No write on an expired or ambiguous slot', () => {
  for (const t of [
    '2025-12-22 morning',
    'tomorrow morning or evening',
    'today morning',
    '2026-12-29 evening',
    'tomorrow 11pm',
  ]) {
    assert.ok(!conversation(0, t, 'Yes').signed, t);
  }
});
test('Invalid PIN held, correction preserves address', () => {
  const s = conversation(1, '17 Rose Lane, 560034', '110001', 'yes');
  assert.equal(s.draft.pin, '110001');
  assert.equal(s.signed, 1);
  assert.ok(s.draft.street.includes('Rose Lane'));
  assert.equal(conversation(1, '17 Rose Lane, 000000', 'yes').signed, undefined);
});
test('Landmark and prepaid are distinct', () => {
  assert.equal(conversation(2, 'கோவில் அருகில்', 'ஆம்').draft.kind, 'Landmark');
  assert.equal(conversation(0, 'switch to prepaid', 'yes').draft.kind, 'Prepaid');
});
test('Reminder fires once and STOP also overrides takeover', () => {
  const s = conversation();
  assert.equal(remind(s, at + 1800000), true);
  assert.equal(remind(s, at + 3600000), false);
  takeover(s, at + 4000000);
  turn(s, 'STOP', policy, at + 4100000);
  const n = s.messages.length;
  turn(s, 'Hello', policy, at + 4200000);
  assert.equal(s.status, 'Stopped');
  assert.equal(s.messages.length, n);
  assert.equal(remind(conversation(0, 'stop'), at + 10000000), false);
});
test('Operator pause, safety, and policy controls', () => {
  const s = conversation(0, 'tomorrow afternoon');
  takeover(s, at + 2000);
  turn(s, 'Yes', policy, at + 3000);
  assert.equal(s.status, 'Human');
  assert.ok(!s.signed);
  assert.equal(s.messages.at(-1).role, 'customer');
  const x = conversation(0, 'Give me a refund, phone 9876543210');
  assert.ok(!JSON.stringify(x).includes('9876543210'));
  const y = conversation(0, 'Tomorrow afternoon');
  turn(y, 'yes', { ...policy, actions: [] }, at + 2000);
  assert.equal(y.status, 'Review');
});
test('Mismatched receipt escalates and metrics require a final scan', () => {
  const s = conversation(0, 'Tomorrow evening', 'Yes');
  verified(s, { kind: 'Prepaid', detail: 'x' }, at + 2000);
  assert.equal(s.status, 'Review');
  assert.equal(metrics([s]).resolved, 0);
  const all = metrics(seed(defaults(), at));
  assert.ok(all.updated > all.rescued);
});
test('Transient 500s are bounded and back off, pagination rejects loops', async () => {
  let n = 0;
  const sleeps = [];
  assert.equal(
    await readWithBackoff(
      async () => {
        if (n++ < 2) throw Error('500');
        return 42;
      },
      async (ms) => sleeps.push(ms),
    ),
    42,
  );
  assert.ok(sleeps[1] > sleeps[0]);
  await assert.rejects(pages(async (i) => ({ items: [], next: i })));
});
for (const scenario of ['lost', 'wrong', 'change', 'stop', 'takeover']) {
  test('Replay ' + scenario + ' checks persisted carrier state', async () => {
    const { post, sql } = fixture();
    const { key } = await post('demo', { empty: true });
    const r = await post('replay', { scenario }, key);
    assert.ok(r.passed, JSON.stringify(r));
    assert.equal(r.writes, sql.prepare('select count(*) as n from carrier').get().n);
    if (scenario === 'lost') {
      for (const label of ['Response lost', 'Duplicate ignored', 'Operation ID matched'])
        assert.ok(r.s.events.some((x) => x.label === label));
    }
  });
}
test('Evaluation paths, tenant boundary, duplicate AWB, simultaneous confirmation', async () => {
  const { post, sql } = fixture();
  const { key } = await post('demo', { empty: true });
  const other = (await post('demo', { empty: true })).key;
  const start = () => post('eval/conversations', { awb: 'SIM1018', tms_api_key: key });
  const r = await start();
  assert.equal(r.status, 200);
  assert.ok(r.messages[0].text);
  assert.equal((await start()).conversation_id, r.conversation_id);
  const path = 'eval/conversations/' + r.conversation_id + '/messages';
  await post(path, { text: 'Kal shaam' });
  const result = await Promise.all([post(path, { text: 'haan' }), post(path, { text: 'haan' })]);
  assert.ok(
    result.some((v) => v.messages?.length > 0),
    JSON.stringify(result),
  );
  assert.equal(sql.prepare('select count(*) as n from carrier').get().n, 1);
  assert.equal((await post('inbox', {}, other)).cases.length, 0);
  assert.equal(
    (await post('operator', { id: r.conversation_id, action: 'toggle' }, other)).status,
    404,
  );
  assert.equal((await post('eval/conversations', {}, key, 'false')).status, 404);
});
test('Thirty calls per rolling minute per workspace', async () => {
  const { post } = fixture();
  const { key } = await post('demo', { empty: true });
  for (let i = 0; i < 10; i++)
    assert.equal(
      (await post('eval/conversations', { awb: 'SIM1001', tms_api_key: key })).status,
      200,
    );
  assert.equal(
    (await post('eval/conversations', { awb: 'SIM1001', tms_api_key: key })).status,
    429,
  );
});

test('Every confirmation chip approves its own current proposal', async () => {
  const { suggested } = await import('../domain/samples.ts');
  for (const text of ['tomorrow evening', 'Kal subah', 'कल सुबह', 'நாளை காலை']) {
    const s = conversation(0, text);
    turn(s, suggested(s)[0], policy, at + 3000);
    assert.equal(s.signed, 1, text);
  }
});
test('A bad PIN never falls back to a previously submitted valid PIN', () => {
  const s = conversation(1, '19 Krishna Street, 110001', 'wrong pin 12345', 'Yes');
  assert.equal(s.signed, undefined);
  assert.equal(conversation(1, '19 Krishna Street, 110001').draft.street, '19 Krishna Street');
});
test('Stale UI approval cannot sign the new version', async () => {
  const { post } = fixture();
  const { key } = await post('demo', { empty: true });
  const { conversation_id: id } = await post('eval/conversations', {
    awb: 'SIM1001',
    tms_api_key: key,
  });
  await post('chat', { id, text: 'Tomorrow morning', version: 0 }, key);
  await post('chat', { id, text: 'Evening instead', version: 1 }, key);
  assert.equal((await post('chat', { id, text: 'Yes, confirm', version: 1 }, key)).status, 409);
  assert.equal(
    (await post('chat', { id, text: 'Yes, confirm', version: 2 }, key)).s.status,
    'Updated',
  );
});

test('A Hinglish return needs a separate yes', () => {
  assert.equal(conversation(0, 'Wapas bhejo').signed, undefined);
  assert.equal(conversation(0, 'Wapas bhejo', 'haan').signed, 1);
});

test('A rejected day clears consent in every supported language', () => {
  for (const correction of [
    'not tomorrow',
    'kal nahi',
    'कल नहीं',
    'நாளை வேண்டாம்',
    'cannot receive it tomorrow',
    'tomorrow won’t work',
    'not on Thursday',
    'tomorrow or Friday',
    'not at 6 pm',
    '6pm or 7pm',
    'not on 2026-12-22',
  ]) {
    const s = conversation(0, 'Tomorrow evening', correction, 'yes');
    assert.ok(!s.draft && !s.signed, correction);
  }
  const again = conversation(0, 'Tomorrow evening', 'not tomorrow', 'Wednesday morning', 'yes');
  assert.equal(again.signed, 2);
  assert.equal(again.draft.day, '2026-12-23');
});
test('A slot correction stays usable, and a rejected time cannot be reused', () => {
  for (const correction of [
    'not morning, evening',
    'subah nahi, shaam ko',
    'सुबह नहीं शाम',
    'காலை வேண்டாம் மாலை',
  ]) {
    const s = conversation(0, 'Tomorrow morning', correction, 'yes');
    assert.match(s.draft.slot, /Evening/);
    assert.equal(s.signed, 2);
  }
  for (const text of [
    'tomorrow morning nahi',
    'not tomorrow morning',
    'do not deliver tomorrow morning',
    'not in the evening',
  ]) {
    assert.ok(!conversation(0, 'Tomorrow morning', text, 'yes').signed, text);
  }
});
test('A STOP that arrives before processing a due reminder suppresses it', async () => {
  const { post, sql } = fixture();
  const { key } = await post('demo', { empty: true });
  const { conversation_id: id } = await post('eval/conversations', {
    awb: 'SIM1001',
    tms_api_key: key,
  });
  sql
    .prepare("UPDATE cases SET payload=json_set(payload,'$.nextReminder',?) WHERE id=?")
    .run(Date.now() - 5000, id);
  await post('eval/conversations/' + id + '/messages', { text: 'STOP' });
  const s = (await post('inbox', {}, key)).cases[0];
  assert.equal(s.status, 'Stopped');
  assert.ok(!s.reminded && !s.nextReminder);
  assert.equal(s.messages.length, 3);
});

test('The evaluation route cannot write an earlier proposal after a date rejection', async () => {
  const { post, sql } = fixture();
  const { key } = await post('demo', { empty: true });
  const start = await post('eval/conversations', { awb: 'SIM1001', tms_api_key: key });
  const path = 'eval/conversations/' + start.conversation_id + '/messages';
  for (const text of ['Tomorrow evening', 'Not tomorrow', 'Yes']) {
    assert.equal((await post(path, { text })).status, 200);
  }
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM carrier').get().n, 0);
  await post(path, { text: 'Day after tomorrow morning' });
  await post(path, { text: 'Yes' });
  const { cases } = await post('inbox', {}, key);
  assert.equal(cases[0].signed, 2);
  assert.match(cases[0].verified.slot, /Morning/);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM carrier').get().n, 1);
});

test('Quick replies never reintroduce a rejected date or overwrite the selected day', async () => {
  const { suggested } = await import('../domain/samples.ts');
  for (const t of ['not tomorrow', 'kal nahi', 'कल नहीं', 'நாளை வேண்டாம்']) {
    const s = conversation(0, 'Tomorrow evening', t);
    assert.deepEqual(suggested(s), []);
    turn(s, 'Yes', policy, at + 5000);
    assert.deepEqual(suggested(s), []);
    assert.ok(!s.signed);
  }
  for (const t of ['Day after tomorrow morning', 'Parso subah', 'परसों सुबह', 'நாளை மறுநாள் காலை']) {
    const s = conversation(0, t);
    const chip = suggested(s)[s.lang === 'English' ? 1 : 2];
    turn(s, chip, policy, at + 6000);
    assert.equal(s.draft.day, '2026-12-23', t);
    assert.match(s.draft.slot, /Evening/);
  }
  assert.deepEqual(suggested(conversation(0, 'Wednesday')), ['Morning', 'Afternoon', 'Evening']);
});

test('Demo workspaces rehydrate seamlessly across fresh DB instances with deterministic tenant-scoped IDs', async () => {
  const simKey = 'sim_' + crypto.randomUUID();
  const otherKey = 'sim_' + crypto.randomUUID();

  // Container A creates demo workspace and gets case IDs
  const a = fixture();
  const inboxA = await a.post('inbox', {}, simKey);
  assert.equal(inboxA.status, 200);
  assert.equal(inboxA.cases.length, 18);
  const aarav = inboxA.cases.find((c) => c.name === 'Aarav Mehta');
  assert.ok(aarav);

  // Container B (completely empty DB simulating restart / multi-instance Vercel) receives requests with same simKey
  const b = fixture();
  const replayB = await b.post('replay', { scenario: 'lost' }, simKey);
  assert.equal(replayB.status, 200);
  assert.equal(replayB.passed, true);

  const inboxB = await b.post('inbox', {}, simKey);
  assert.equal(inboxB.status, 200);
  assert.equal(inboxB.cases.length, 18);
  assert.equal(inboxB.cases.find((c) => c.name === 'Aarav Mehta').id, aarav.id);

  // Clicking an Inbox message button with Container A's case ID works directly on Container B
  const chatB = await b.post('chat', { id: aarav.id, text: 'Yes, confirm', version: aarav.version }, simKey);
  assert.equal(chatB.status, 200);

  // Different demo tenant gets distinct UUIDs (isolation preserved)
  const otherInbox = await b.post('inbox', {}, otherKey);
  assert.notEqual(otherInbox.cases.find((c) => c.name === 'Aarav Mehta').id, aarav.id);

  // Eval route with a fresh sim_ key on a cold instance auto-initializes empty workspace instead of 403
  const c = fixture();
  const evalCold = await c.post('eval/conversations', { awb: 'SIM1001', tms_api_key: 'sim_' + crypto.randomUUID() });
  assert.equal(evalCold.status, 200);
  assert.ok(evalCold.conversation_id);

  // Non-demo unknown key still returns 401 with reconnect guidance
  const expiredTms = await c.post('inbox', {}, 'tms_unknown_expired_key_123');
  assert.equal(expiredTms.status, 401);
  assert.match(expiredTms.error, /reconnect/i);
});
