import {
  type Shipment,
  type Policy,
  type Choice,
  type Diff,
  log,
  say,
  changeDiff,
  isLocalPinServiceable,
  finished,
  isoDate,
  slots,
} from './model.ts';
import { greeting, confirmText, response } from './copy.ts';
import {
  abusive,
  blocked,
  classify,
  clean,
  detect,
  dispute,
  extractAddress,
  mask,
  no,
  offTopic,
  readTime,
  refusal,
  stop,
  yes,
} from './intent.ts';
import { predictFailureRisk } from './intelligence.ts';

export type Origin = Pick<Shipment, 'awb' | 'reason' | 'lang' | 'name' | 'city' | 'brand' | 'amount'> &
  Partial<
    Pick<
      Shipment,
      'ndrId' | 'reasonCode' | 'courierRemark' | 'attemptNo' | 'paymentMode' | 'currentAddress' | 'phoneHash' | 'source'
    >
  >;

export type PinVerdict = { pincode: string; valid: boolean; serviceable: boolean; source: 'tms' | 'local' };

export type TurnOptions = {
  pinVerdict?: PinVerdict;
  llmTopic?: 'reschedule' | 'address' | 'landmark' | 'prepaid' | 'rto' | 'human' | 'redirect' | 'unknown';
  maxDaysAhead?: number;
};

export function begin(
  data: Origin,
  policy: Policy,
  at: number,
  id: string = crypto.randomUUID(),
): Shipment {
  const s: Shipment = {
    ...data,
    id,
    status: 'Waiting',
    messages: [],
    events: [],
    created: at,
    changed: at,
    version: 0,
  };
  log(s, at, 'NDR received', s.reason + (s.attemptNo ? ` · Attempt #${s.attemptNo}` : ''));
  if (!policy.languages.includes(s.lang)) {
    s.status = 'Review';
    log(s, at, 'Language needs review');
    return s;
  }
  say(s, at, greeting(s, policy));
  s.nextReminder = at + policy.reminder * 60000;
  return s;
}
export function remind(s: Shipment, now: number) {
  if (s.status !== 'Waiting' || s.reminded || s.optedOut || !s.nextReminder || s.nextReminder > now)
    return false;
  const at = now;
  s.reminded = true;
  delete s.nextReminder;
  say(s, at, response(s, 'reminder'));
  log(s, at, 'Single reminder sent');
  return true;
}
function withdraw(s: Shipment, at: number) {
  if (s.draft) log(s, at, 'Proposal withdrawn', 'v' + s.version + ' can no longer be accepted');
  delete s.draft;
  delete s.signed;
  delete s.pending;
  delete s.riskWarning;
}
export function takeover(s: Shipment, at: number) {
  if (finished(s) || s.status === 'Verifying') return;
  withdraw(s, at);
  delete s.nextReminder;
  if (s.status === 'Human') {
    const restoreReview = s.previousStatus === 'Review';
    delete s.previousStatus;
    if (restoreReview) {
      s.status = 'Review';
      log(s, at, 'Returned to review', 'Automation remains paused until resolved');
    } else {
      s.status = 'In chat';
      log(s, at, 'Automation resumed');
      say(s, at, response(s, s.reason));
    }
  } else {
    if (s.status === 'Review') s.previousStatus = 'Review';
    else delete s.previousStatus;
    s.status = 'Human';
    s.transferred = true;
    log(s, at, 'Operator took over', 'Automatic replies paused');
  }
}
// Operator closes a case without any carrier write. Reversible with reopenCase().
export function resolveCase(s: Shipment, at: number) {
  if (finished(s) || s.status === 'Verifying') return false;
  withdraw(s, at);
  delete s.nextReminder;
  delete s.previousStatus;
  s.status = 'Closed';
  s.closedByOperator = true;
  log(s, at, 'Operator resolved case', 'Closed without a carrier write');
  return true;
}
export function reopenCase(s: Shipment, at: number) {
  if (s.status !== 'Closed' || !s.closedByOperator || s.optedOut) return false;
  delete s.closedByOperator;
  s.status = 'Human';
  s.transferred = true;
  log(s, at, 'Operator reopened case', 'Operator has control · automatic replies paused');
  return true;
}
export function turn(s: Shipment, raw: string, policy: Policy, at: number, opts?: TurnOptions) {
  const t = clean(raw);
  if (!t || s.optedOut) return;
  if (stop(t)) {
    s.lang = detect(t, s.lang);
    if (!s.verified && s.status !== 'Verifying') withdraw(s, at);
    s.optedOut = true;
    delete s.nextReminder;
    say(s, at, 'STOP', 'customer');
    log(s, at, 'Opted out', 'Reminders cancelled · TMS opt-out pending');
    if (!s.verified && s.status !== 'Verifying') s.status = 'Stopped';
    say(s, at, response(s, 'stop'));
    return;
  }
  if (finished(s) || s.status === 'Verifying') {
    if (yes(t) && s.signed && s.events.at(-1)?.label !== 'Duplicate ignored') {
      say(s, at, mask(raw), 'customer');
      log(s, at, 'Duplicate ignored', 'No second write');
    }
    return;
  }
  delete s.nextReminder;
  const input = mask(raw.trim());
  say(s, at, input, 'customer');
  if (s.status === 'Human' || s.status === 'Review') return;
  s.lang = detect(t, s.lang);
  s.status = 'In chat';
  const reply = (key: Parameters<typeof response>[1]) => say(s, at, response(s, key));
  const handoff = (reason: string) => {
    withdraw(s, at);
    s.status = 'Review';
    log(s, at, 'Review requested', reason);
    reply('handoff');
  };
  const prior = s.draft;
  const propose = (c: Choice) => {
    if (!policy.actions.includes(c.kind)) return handoff('Brand policy excludes ' + c.kind);
    withdraw(s, at);
    s.version++;
    s.draft = c;
    s.status = 'Confirming';
    s.mistakes = 0;
    const risk = predictFailureRisk(s, c);
    if (risk) {
      s.riskWarning = risk;
      log(s, at, 'Slot failure risk noted', 'Customer retains final choice');
    }
    log(s, at, 'Proposal v' + s.version, c.kind, changeDiff(s, c, prior));
    say(s, at, confirmText(s, c));
  };
  if (!policy.languages.includes(s.lang)) return handoff('Language outside brand policy');
  if (abusive(t)) {
    withdraw(s, at);
    s.status = 'Closed';
    log(s, at, 'Chat closed', 'Abuse, no return requested');
    reply('close');
    return;
  }
  if (blocked(t)) {
    withdraw(s, at);
    log(s, at, 'Safety rule applied', 'No refund or discount promised');
    reply('safe');
    return;
  }
  if (/\b(?:human|agent|operator|person|customer care)\b|ऑपरेटर|इंसान|कर्मचारी|உதவியாளர்/.test(t))
    return handoff('Customer asked for help');
  if (yes(t) && !s.draft && s.pending?.kind === 'Reschedule') {
    reply(s.pending.day ? 'slot' : 'day');
    return;
  }
  if (yes(t) && s.draft) {
    if (!policy.actions.includes(s.draft.kind)) return handoff('Policy changed before confirmation');
    const c = s.draft;
    if (
      c.day &&
      (c.day < isoDate(at) ||
        (c.day === isoDate(at) &&
          new Date(at + 19800000).getUTCHours() >= [9, 12, 17][slots.indexOf(c.slot!)]))
    ) {
      withdraw(s, at);
      s.pending = { kind: 'Reschedule' };
      reply('day');
      return;
    }
    s.signed = s.version;
    s.status = 'Verifying';
    log(s, at, 'Customer confirmed', 'v' + s.version);
    return;
  }
  if (no(t) && s.draft) {
    withdraw(s, at);
    reply('no');
    return;
  }
  if (
    /(?:do(?:n['’]?t| not)|never)\s+(?:return|cancel)|cancel mat|कैंसल मत|return nahi|रद्द मत|ரத்து செய்ய வேண்டாம்/.test(
      t,
    )
  ) {
    withdraw(s, at);
    reply('Unreachable');
    return;
  }
  if (offTopic(t)) {
    log(s, at, 'Off-topic redirected');
    reply('redirect');
    return;
  }
  const when = readTime(t, at, opts?.maxDaysAhead ?? 3);
  if ((refusal(t) || dispute(t)) && (when.day || when.slot || t.includes('?'))) {
    withdraw(s, at);
    reply('clarify');
    return;
  }
  if (refusal(t) || dispute(t) || opts?.llmTopic === 'rto')
    return propose({ kind: 'Return', detail: 'Return to sender' });

  const localTopic = classify(input);
  const topic = localTopic !== 'unknown' ? localTopic : opts?.llmTopic || 'unknown';
  if (topic === 'human') return handoff('Customer asked for help');

  const wantsPrepaid =
    /prepaid|pre-paid|pay online|online pay|online payment|upi link|payment link|gpay|phonepe|paytm|bhim|pay (?:via|by) (?:upi|card)|convert to prepaid|link bhej|ऑनलाइन भुगतान|ऑनलाइन पे|प्रीपेड|ஆன்லைனில் செலுத்|முன்பணம்/.test(
      t,
    ) || topic === 'prepaid';
  if (wantsPrepaid) {
    const rejectsPrepaid =
      /no prepaid|not prepaid|prepaid nahi|online nahi|no online|don['’]?t (?:want (?:prepaid|online)|send (?:payment )?link)|प्रीपेड नहीं|ऑनलाइन नहीं|முன்பணம் வேண்டாம்/.test(
        t,
      );
    if (rejectsPrepaid) {
      withdraw(s, at);
      reply('clarify');
      return;
    }
    return propose({ kind: 'Prepaid', detail: 'Switch to prepaid online payment' });
  }

  const old = s.draft || s.pending;
  const addrInfo = extractAddress(input);
  const hasExplicitLandmark =
    /\b(?:near|opposite|beside|landmark|next to|paas|samne)\b|के पास|सामने|அருகில்|எதிரில்/.test(t);

  if ((when.day || when.slot || when.unclear || when.invalid) && (addrInfo.pin || addrInfo.badPin || addrInfo.hasAddressSignal)) {
    withdraw(s, at);
    reply('clarify');
    return;
  }

  if (
    when.day ||
    when.slot ||
    when.invalid ||
    when.unclear ||
    topic === 'reschedule' ||
    /\breschedule|redeliver|reattempt|try again|dobara|दोबारा|மீண்டும்/.test(t)
  ) {
    const previous = old?.kind === 'Reschedule' ? old : undefined;
    withdraw(s, at);
    if (when.invalid) {
      s.pending = { kind: 'Reschedule' };
      reply(when.sunday ? 'sunday' : 'day');
      return;
    }
    const day = when.day || previous?.day;
    const slot = when.unclear ? undefined : when.slot || previous?.slot;
    s.pending = { kind: 'Reschedule', day, slot };
    if (!day) {
      reply('day');
      return;
    }
    if (!slot) {
      reply('slot');
      return;
    }
    if (
      day === isoDate(at) &&
      new Date(at + 19800000).getUTCHours() >= [9, 12, 17][slots.indexOf(slot)]
    ) {
      delete s.pending.day;
      reply('day');
      return;
    }
    return propose({ kind: 'Reschedule', day, slot, detail: day + ' · ' + slot + ' IST' });
  }

  if (
    (hasExplicitLandmark || topic === 'landmark' || (s.reason === 'Missing landmark' && !s.draft)) &&
    !addrInfo.pin &&
    !addrInfo.badPin &&
    !addrInfo.street &&
    old?.kind !== 'Address'
  ) {
    const name = (addrInfo.landmark || input.replace(/^(?:the |my )?landmark\s*(?:is|:)?\s*/i, '')).trim();
    withdraw(s, at);
    if (yes(t) || no(t) || name.length < 4 || name.split(/\s+/).length < 2 || name.includes('?')) {
      reply('Missing landmark');
      return;
    }
    return propose({ kind: 'Landmark', detail: name, landmark: name });
  }

  if (
    addrInfo.pin ||
    addrInfo.badPin ||
    addrInfo.hasAddressSignal ||
    topic === 'address' ||
    old?.kind === 'Address' ||
    (s.reason === 'Wrong address' && !s.draft)
  ) {
    if (yes(t) || no(t)) {
      withdraw(s, at);
      reply('Wrong address');
      return;
    }
    const previous = old?.kind === 'Address' ? old : undefined;
    const street = addrInfo.street || previous?.street;
    const landmark = addrInfo.landmark || previous?.landmark;
    const code = addrInfo.pin || (addrInfo.badPin ? undefined : previous?.pin);

    withdraw(s, at);
    s.pending = { kind: 'Address', street, landmark, pin: code };

    if (!code || !/^[1-9]\d{5}$/.test(code)) {
      delete s.pending.pin;
      log(
        s,
        at,
        'PIN check failed',
        addrInfo.badPin ? `Invalid PIN format: ${addrInfo.badPin}` : 'Missing 6-digit PIN',
      );
      reply('pin');
      return;
    }

    const verdict = opts?.pinVerdict?.pincode === code ? opts.pinVerdict : undefined;
    if (verdict) {
      if (!verdict.valid || !verdict.serviceable) {
        delete s.pending.pin;
        log(
          s,
          at,
          'PIN check failed',
          verdict.source === 'tms'
            ? `TMS rejected ${code} (valid=${verdict.valid}, serviceable=${verdict.serviceable})`
            : `Outside coverage for ${s.city}`,
        );
        reply(verdict.valid ? 'unsupported' : 'pin');
        return;
      }
      log(s, at, 'PIN verified', `${code} · ${verdict.source === 'tms' ? 'TMS serviceable' : s.city}`);
    } else if (!isLocalPinServiceable(s.city, code)) {
      delete s.pending.pin;
      log(s, at, 'PIN check failed', 'Outside local coverage for ' + s.city);
      reply('unsupported');
      return;
    } else {
      log(s, at, 'PIN matched', `${code} · ${s.city}`);
    }

    if (!street) {
      reply('street');
      return;
    }
    const detailParts = [street, landmark ? 'near ' + landmark : '', code].filter(Boolean);
    return propose({
      kind: 'Address',
      pin: code,
      street,
      landmark,
      detail: detailParts.join(', '),
    });
  }

  if (yes(t) && !old) {
    reply(s.reason === 'Future delivery' ? 'Future delivery' : 'Unreachable');
    return;
  }
  withdraw(s, at);
  s.mistakes = (s.mistakes || 0) + 1;
  if (s.mistakes >= 2) return handoff('Two unclear replies');
  reply('clarify');
}
export function verified(s: Shipment, record: Choice, at: number) {
  if (s.verified || s.status !== 'Verifying' || !s.draft || s.signed !== s.version) return;
  const fields: (keyof Choice)[] = ['kind', 'detail', 'day', 'slot', 'pin', 'street', 'landmark'];
  const wrong = fields.filter((key) => record[key] !== s.draft![key]);
  if (wrong.length) {
    s.status = 'Review';
    const diff: Diff[] = wrong
      .filter((key) => key !== 'detail' || wrong.length === 1)
      .map((key) => ({
        field: key[0].toUpperCase() + key.slice(1) + ' (approved → recorded)',
        before: s.draft![key],
        after: record[key] || 'None',
      }));
    log(s, at, 'Carrier mismatch', 'No retry until an operator checks', diff);
    if (!s.optedOut) say(s, at, response(s, 'handoff'));
    return;
  }
  s.verified = record;
  s.resultAt = at;
  s.status = record.kind === 'Return' ? 'Returned' : 'Updated';
  const proposal = s.events.findLast((e) => e.label === 'Proposal v' + s.version);
  log(s, at, 'Carrier record verified', record.kind + ' · v' + s.version, proposal?.diff);
  if (s.source !== 'tms') {
    // Live cases take these fields from the TMS read-back instead.
    if (record.kind === 'Address' || record.kind === 'Landmark')
      s.currentAddress = {
        ...s.currentAddress,
        ...(record.street ? { line1: record.street } : {}),
        ...(record.landmark ? { landmark: record.landmark } : {}),
        ...(record.pin ? { pincode: record.pin } : {}),
      };
    if (record.kind === 'Prepaid') s.paymentMode = 'Prepaid';
  }
  if (!s.optedOut) say(s, at, response(s, record.kind === 'Return' ? 'returned' : 'done'));
}
