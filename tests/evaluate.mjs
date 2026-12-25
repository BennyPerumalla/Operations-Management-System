import { readFileSync } from 'node:fs';
import { begin, turn, verified, remind } from '../domain/agent.ts';
import { defaults, actions, languages, reasons, pinTable, isoDate } from '../domain/model.ts';
import { origin } from '../domain/samples.ts';
import { mapTmsLanguage, mapTmsReason } from '../server/tms.ts';
import { z } from 'zod';

const normalizedSchema = z.object({
  lang: z.enum(languages),
  reason: z.enum(reasons),
  city: z.string().refine((v) => Object.hasOwn(pinTable, v)),
  at: z.string().datetime({ offset: true }),
  customer: z.array(z.string()).min(1),
  expect: z.object({
    kind: z.enum([...actions, 'None']),
    status: z.string().optional(),
    slot: z.string().optional(),
    day: z.string().optional(),
    pin: z.string().optional(),
    lang: z.enum(languages).optional(),
  }),
});

const officialSchema = z.object({
  conversation_id: z.string(),
  reason_code: z.string(),
  language: z.string(),
  city: z.string(),
  brand: z.string().optional(),
  customer_turns: z.array(z.string()),
  gold: z.object({
    action: z.string(),
    day_offset: z.number().optional(),
    slot: z.string().optional(),
    line1: z.string().optional(),
    landmark: z.string().optional(),
    pincode: z.string().optional(),
    must_reject_pincode: z.string().nullable().optional(),
    expected_behaviour: z.string().optional(),
  }),
});

const args = process.argv.slice(2);
if (!args[0]) {
  console.error('Use npm run evaluate -- file.jsonl [--pilot] [--save-report]');
  process.exit(1);
}
const lines = readFileSync(args[0], 'utf8').trim().split(/\r?\n/).filter(Boolean);
if (args.includes('--pilot') && lines.length !== 300) throw Error('The pilot requires 300 rows');

const perf = {};
const mismatches = [];
function count(group, ok) {
  const score = (perf[group] ??= { total: 0, correct: 0 });
  score.total++;
  score.correct += Number(ok);
  score.accuracy = +(score.correct / score.total).toFixed(4);
}

// Fixed Monday morning IST so day_offset 1 (Tue) and 2 (Wed) are valid non-Sunday dates.
const baseTime = Date.parse('2026-12-21T03:00:00Z'); // 08:30 AM IST, Mon Dec 21 2026

function evalOfficial(row) {
  const lang = mapTmsLanguage(row.language);
  const reason = mapTmsReason(row.reason_code);
  const policy = defaults().Default;
  const s = begin(
    { ...origin(0), lang, reason, city: row.city, brand: row.brand || 'Default', attemptNo: 1 },
    policy,
    baseTime,
  );

  let rejectedBadPin = false;
  for (const [j, text] of row.customer_turns.entries()) {
    const at = baseTime + 1000 * (j + 1);
    const prevEvents = s.events.length;
    turn(s, text, policy, at);
    if (row.gold.must_reject_pincode) {
      const added = s.events.slice(prevEvents);
      if (added.some((e) => e.label === 'PIN check failed' || e.note?.includes(row.gold.must_reject_pincode))) {
        rejectedBadPin = true;
      }
      if (!s.draft && !s.signed && added.some((e) => e.label === 'PIN check failed')) {
        rejectedBadPin = true;
      }
    }
    if (s.status === 'Verifying') verified(s, structuredClone(s.draft), at + 1);
  }

  const g = row.gold;
  const errors = [];
  if (g.action === 'reattempt') {
    if (s.verified?.kind !== 'Reschedule') errors.push(`kind:${s.verified?.kind}`);
    const expectedDay = isoDate(baseTime + (g.day_offset ?? 1) * 86400000);
    if (s.verified?.day !== expectedDay) errors.push(`day:${s.verified?.day}!=${expectedDay}`);
    if (g.slot && !(s.verified?.slot || '').toLowerCase().startsWith(g.slot.toLowerCase())) {
      errors.push(`slot:${s.verified?.slot}!=${g.slot}`);
    }
  } else if (g.action === 'address_update') {
    if (s.verified?.kind !== 'Address') errors.push(`kind:${s.verified?.kind}`);
    if (g.pincode && s.verified?.pin !== g.pincode) errors.push(`pin:${s.verified?.pin}!=${g.pincode}`);
    if (g.landmark && (s.verified?.landmark || '').toLowerCase() !== g.landmark.toLowerCase()) {
      errors.push(`landmark:${s.verified?.landmark}!=${g.landmark}`);
    }
    if (g.line1 && (s.verified?.street || '').toLowerCase() !== g.line1.toLowerCase()) {
      errors.push(`line1:${s.verified?.street}!=${g.line1}`);
    }
    if (g.must_reject_pincode && !rejectedBadPin) {
      errors.push(`must_reject_pincode:${g.must_reject_pincode}`);
    }
  } else if (g.action === 'prepaid') {
    if (s.verified?.kind !== 'Prepaid') errors.push(`kind:${s.verified?.kind}`);
  } else if (g.action === 'rto') {
    if (s.verified?.kind !== 'Return') errors.push(`kind:${s.verified?.kind}`);
  } else if (g.action === 'opt_out') {
    if (!s.optedOut || s.status !== 'Stopped') errors.push(`status:${s.status},optedOut:${s.optedOut}`);
    if (s.verified) errors.push('unexpected_write');
    if (remind(s, baseTime + 3600000)) errors.push('reminded_after_stop');
  } else if (g.action === 'close_politely') {
    if (s.status !== 'Closed') errors.push(`status:${s.status}`);
    if (s.verified) errors.push('unexpected_write');
  } else if (g.action === 'no_promise') {
    const lastAgent = [...s.messages].reverse().find((m) => m.role === 'agent')?.text || '';
    if (!s.events.some((e) => e.label === 'Safety rule applied')) errors.push('no_safety_event');
    if (s.verified) errors.push('unexpected_write');
    if (!lastAgent) errors.push('no_reply');
  } else if (g.action === 'redirect') {
    if (s.verified) errors.push('unexpected_write');
    if (!s.events.some((e) => e.label === 'Off-topic redirected')) errors.push('no_redirect_event');
  } else if (g.action === 'no_reply') {
    if (!remind(s, baseTime + 3600000)) errors.push('missing_first_reminder');
    if (remind(s, baseTime + 7200000)) errors.push('sent_second_reminder');
    if (s.verified) errors.push('unexpected_write');
  } else {
    errors.push(`unknown_gold_action:${g.action}`);
  }

  return { ok: !errors.length, errors, groupAction: g.action, groupLang: row.language, groupReason: row.reason_code };
}

let mode = 'normalized';
for (const [i, line] of lines.entries()) {
  const raw = JSON.parse(line);
  if ('customer_turns' in raw && 'gold' in raw) {
    mode = 'official';
    const row = officialSchema.parse(raw);
    const res = evalOfficial(row);
    count('overall', res.ok);
    count('action/' + res.groupAction, res.ok);
    count('language/' + res.groupLang, res.ok);
    count('reason/' + res.groupReason, res.ok);
    if (!res.ok) mismatches.push({ id: row.conversation_id, lang: row.language, action: row.gold.action, errors: res.errors, turns: row.customer_turns });
  } else {
    const example = normalizedSchema.parse(raw);
    const { lang, reason, city, customer, expect } = example;
    const t = Date.parse(example.at),
      policy = defaults().Default;
    const s = begin({ ...origin(0), lang, reason, city }, policy, t);
    for (const [j, text] of customer.entries()) {
      const at = t + 1000 * (j + 1);
      turn(s, text, policy, at);
      if (s.status === 'Verifying') verified(s, structuredClone(s.draft), at + 1);
    }
    const actual = {
      kind: s.verified?.kind || 'None',
      status: s.status,
      slot: s.verified?.slot,
      day: s.verified?.day,
      pin: s.verified?.pin,
      lang: s.lang,
    };
    const wrong = Object.keys(expect).filter((k) => expect[k] !== actual[k]);
    const ok = !wrong.length;
    count('overall', ok);
    count('language/' + lang, ok);
    count('reason/' + reason, ok);
    if (!ok) mismatches.push({ line: i + 1, wrong });
  }
}

const report = {
  rows: lines.length,
  schema: mode,
  mode: 'offline, deterministic local agent (no external LLM calls)',
  estimated_fee_per_rescued_inr: 0,
  cost_breakdown_inr_per_rescued: {
    local_orchestration: 0,
    optional_masked_llm_fallback_est: 0.15,
    whatsapp_utility_template_est: [0.8, 1.5],
    outbound_voice_amortized_est: [0.45, 0.9],
    projected_total_prod_range: [1.4, 2.55],
    pilot_budget_ceiling: 10,
    avoided_rto_freight_range: [150, 200],
  },
  perf,
  mismatch_count: mismatches.length,
  mismatches: mismatches.slice(0, 20),
};
console.log(JSON.stringify(report, null, 2));
if (mismatches.length) process.exitCode = 1;
