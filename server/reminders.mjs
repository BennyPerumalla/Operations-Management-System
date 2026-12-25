// Background reminder and voice-escalation worker.
// Runs independently of browser refresh. Deadlines live in SQLite so a restart
// never creates a second reminder or loses a pending one.
import { remind } from '../domain/agent.ts';
import { log } from '../domain/model.ts';
import { Store, decode, Problem } from './store.ts';
import { dispatchVoiceCall } from './voice.ts';

const VOICE_ESCALATION_DELAY_MS = Number(process.env.VOICE_DELAY_MINUTES || 60) * 60000;

export async function processDue(db, now = Date.now()) {
  const store = new Store(db);
  const rows = await store
    .q(
      `SELECT tenant, revision, payload FROM cases
     WHERE json_extract(payload, '$.nextReminder') <= ?
       AND json_extract(payload, '$.status') = 'Waiting'
       AND awb NOT LIKE 'LAB%'
     ORDER BY json_extract(payload, '$.nextReminder') LIMIT 100`,
      now,
    )
    .all();
  let count = 0;
  for (const row of rows.results) {
    const s = decode(row);
    if (!remind(s, now)) continue;
    try {
      await store.save(row.tenant, s, row.revision);
      count++;
    } catch (err) {
      if (!(err instanceof Problem) || err.code !== 409) throw err;
    }
  }

  // Auto-queue outbound voice call once reminder has gone unanswered past threshold.
  const voiceRows = await store
    .q(
      `SELECT tenant, revision, payload FROM cases
     WHERE json_extract(payload, '$.reminded') = 1
       AND json_extract(payload, '$.status') = 'Waiting'
       AND json_extract(payload, '$.optedOut') IS NULL
       AND json_extract(payload, '$.voiceCall') IS NULL
       AND json_extract(payload, '$.changed') <= ?
       AND awb NOT LIKE 'LAB%'
     LIMIT 50`,
      now - VOICE_ESCALATION_DELAY_MS,
    )
    .all();
  for (const row of voiceRows.results) {
    const s = decode(row);
    if (s.optedOut || s.voiceCall || s.status !== 'Waiting' || !s.reminded) continue;
    try {
      const result = await dispatchVoiceCall(s);
      s.voiceCall = {
        id: result.id,
        status: result.status,
        at: now,
        externalRef: result.externalRef,
      };
      log(
        s,
        now,
        result.status === 'dispatched' ? 'Voice call dispatched' : 'Voice call queued',
        `Unanswered after reminder · ${result.id}`,
      );
      await store.saveVoiceCall(row.tenant, s.id, s.awb, result);
      await store.save(row.tenant, s, row.revision);
      count++;
    } catch (err) {
      if (!(err instanceof Problem) || err.code !== 409) throw err;
    }
  }

  return count;
}

export function startReminders(db) {
  let busy = false;
  async function tick() {
    if (busy) return;
    busy = true;
    try {
      await processDue(db);
    } catch {
      console.error('Reminder check failed. Will recheck on the next interval.');
    } finally {
      busy = false;
    }
  }
  void tick();
  const timer = setInterval(tick, 15000);
  timer.unref();
  return () => clearInterval(timer);
}
