import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { api } from './server/api.ts';
import { localStore } from './sqlite.mjs';
import { processDue } from './server/reminders.mjs';
import { nextWorkday } from './domain/samples.ts';

const folder = mkdtempSync(join(tmpdir(), 'relay-check-'));
const file = join(folder, 'test.sqlite');
let db = localStore(file);
async function post(path, data, key = '') {
  const res = await api(
    new Request('https://local.invalid/api/' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify(data),
    }),
    { DB: db, ENABLE_EVAL_API: 'true' },
  );
  assert.equal(res.status, 200);
  return await res.json();
}
try {
  const { key } = await post('demo', { empty: true });
  const c = await post('eval/conversations', { awb: 'SIM1001', tms_api_key: key });
  const path = 'eval/conversations/' + c.conversation_id + '/messages';
  await post(path, { text: nextWorkday('Kal subah', Date.now()) });
  await post(path, { text: 'Subah nahi, shaam ko' });
  db.close();
  db = localStore(file);
  await post(path, { text: 'Haan' });
  await post(path, { text: 'Haan' });
  const { cases } = await post('inbox', {}, key);
  assert.equal(cases.length, 1);
  assert.equal(cases[0].signed, 2);
  assert.match(cases[0].verified.slot, /Evening/);
  for (const scenario of ['lost', 'change', 'wrong', 'stop', 'takeover']) {
    const result = await post('replay', { scenario }, key);
    assert.ok(result.passed);
    console.log(scenario, 'passed, stored changes', result.writes);
  }
  const pending = await post('eval/conversations', { awb: 'SIM1002', tms_api_key: key });
  const declined = await post('eval/conversations', { awb: 'SIM1003', tms_api_key: key });
  await post('eval/conversations/' + declined.conversation_id + '/messages', { text: 'STOP' });
  db.close();
  db = localStore(file);
  const later = Date.now() + 3600000;
  assert.equal(await processDue(db), 0);
  const runs = await Promise.all([processDue(db, later), processDue(db, later)]);
  assert.equal(runs[0] + runs[1], 1);
  assert.equal(await processDue(db, later + 60000), 0);
  const getCase = (id) =>
    JSON.parse(db.prepare('SELECT payload FROM cases WHERE id=?').bind(id).first().payload);
  const events = getCase(pending.conversation_id).events;
  assert.equal(events.filter((e) => e.label === 'Single reminder sent').length, 1);
  assert.equal(getCase(declined.conversation_id).reminded, undefined);
  console.log(
    'Verified one reminder across concurrent checks after restart. STOP suppressed the other.',
  );
  console.log('Verified SQLite restart, corrected confirmation and all replay scenarios.');
} finally {
  db.close();
  rmSync(folder, { recursive: true, force: true });
}
