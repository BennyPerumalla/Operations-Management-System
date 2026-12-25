import {
  finished,
  type Action,
  type Choice,
  type Language,
  type Reason,
  type Shipment,
} from './model.ts';
import { mask } from './intent.ts';

export type PriorityLevel = 'Critical' | 'High' | 'Normal';

export function priorityScore(s: Shipment, now = Date.now()): {
  score: number;
  level: PriorityLevel;
  reasons: string[];
} {
  let score = 0;
  const reasons: string[] = [];
  const attempt = s.attemptNo ?? 1;

  if (attempt >= 2) {
    score += 40;
    reasons.push(`Attempt #${attempt} (high RTO risk)`);
  } else {
    score += 15;
  }

  if (s.status === 'Review') {
    score += 35;
    reasons.push('Needs manual review');
  } else if (s.status === 'Confirming') {
    score += 20;
    reasons.push('Pending customer yes');
  }

  if (s.amount >= 1500) {
    score += 20;
    reasons.push(`High value (₹${s.amount.toLocaleString('en-IN')})`);
  } else if (s.amount >= 800) {
    score += 10;
  }

  if (s.reason === 'Wrong address' || s.reason === 'COD issue') {
    score += 10;
    reasons.push(`${s.reason} (high rescue ROI)`);
  }

  const ageMin = Math.max(0, (now - s.created) / 60000);
  if (s.reminded && !s.voiceCall && s.status === 'Waiting') {
    score += 18;
    reasons.push('Unanswered after reminder');
  } else if (ageMin > 25 && s.status === 'Waiting') {
    score += 12;
    reasons.push('Approaching 30m SLA');
  }

  const level: PriorityLevel = score >= 60 ? 'Critical' : score >= 35 ? 'High' : 'Normal';
  return { score, level, reasons };
}

// Pilot target: median resolution under two hours from the NDR (docs/discovery.md).
export const RESOLVE_SLA_MINUTES = 120;
export type Sla = { level: 'ok' | 'due' | 'breached'; minutesLeft: number; label: string };
export function slaState(s: Shipment, now = Date.now()): Sla | null {
  if (finished(s) || s.delivered) return null;
  const minutesLeft = Math.floor(RESOLVE_SLA_MINUTES - (now - s.created) / 60000);
  const span = Math.abs(minutesLeft);
  const text =
    span >= 1440
      ? Math.floor(span / 1440) + 'd'
      : span >= 60
        ? Math.floor(span / 60) + 'h ' + String(span % 60).padStart(2, '0') + 'm'
        : span + 'm';
  return minutesLeft <= 0
    ? { level: 'breached', minutesLeft, label: text + ' over' }
    : { level: minutesLeft <= 30 ? 'due' : 'ok', minutesLeft, label: text + ' left' };
}

export function predictFailureRisk(s: Shipment, choice: Choice): string | null {
  if (choice.kind !== 'Reschedule') return null;
  const attempt = s.attemptNo ?? 1;
  if (attempt >= 2 && s.reason === 'Unreachable' && choice.slot?.startsWith('Morning')) {
    return 'High repeat-failure risk: customer was unreachable on prior attempt(s). Morning slots often miss office-goers — consider asking if evening works better.';
  }
  if (attempt >= 2 && s.reason === 'COD issue') {
    return 'Repeat COD failure risk: offer prepaid conversion so cash readiness does not block the next run.';
  }
  return null;
}

export function voiceScript(s: Shipment): string {
  const brand = s.brand;
  if (s.lang === 'हिन्दी') {
    return `नमस्ते ${s.name.split(' ')[0]}, हम ${brand} की डिलीवरी टीम से बात कर रहे हैं। आपके ऑर्डर की डिलीवरी पूरी नहीं हो सकी। कृपया 1 दबाएँ दोबारा डिलीवरी के लिए, 2 दबाएँ प्रीपेड लिंक के लिए, या 0 दबाएँ ऑपरेटर से बात करने के लिए।`;
  }
  if (s.lang === 'தமிழ்') {
    return `வணக்கம் ${s.name.split(' ')[0]}, ${brand} டெலிவரி குழுவிலிருந்து அழைக்கிறோம். உங்கள் ஆர்டரை டெலிவரி செய்ய முடியவில்லை. மீண்டும் டெலிவரிக்கு 1, ஆன்லைன் கட்டண இணைப்புக்கு 2, அல்லது உதவியாளரிடம் பேச 0 ஐ அழுத்தவும்.`;
  }
  if (s.lang === 'Hinglish') {
    return `Namaste ${s.name.split(' ')[0]}, ${brand} delivery team se baat kar rahe hain. Aapka order deliver nahi ho paaya. Dobara delivery ke liye 1 dabayein, prepaid link ke liye 2, ya operator se baat karne ke liye 0.`;
  }
  return `Hello ${s.name.split(' ')[0]}, this is an automated delivery follow-up for your ${brand} order. Press 1 to pick a new delivery slot, press 2 to request a prepaid payment link, or press 0 to speak with our operations desk.`;
}

export type RegressionCase = {
  id: string;
  name: string;
  sourceAwbMasked: string;
  reason: Reason;
  lang: Language;
  city: string;
  customerTurns: string[];
  wrongOutcome: string;
  expectedAction: Action | 'None';
  expectedSlot?: string;
  expectedPin?: string;
  note?: string;
  createdAt: number;
  lastRun?: {
    passed: boolean;
    actualAction: string;
    actualStatus: string;
    at: number;
  };
};

export function anonymizeToRegression(
  s: Shipment,
  input: {
    name: string;
    wrongOutcome: string;
    expectedAction: Action | 'None';
    expectedSlot?: string;
    expectedPin?: string;
    note?: string;
  },
  now = Date.now(),
): RegressionCase {
  const customerTurns = s.messages
    .filter((m) => m.role === 'customer')
    .map((m) => mask(m.text.replace(new RegExp(s.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '[customer]')));
  return {
    id: 'reg_' + crypto.randomUUID().slice(0, 12),
    name: mask(input.name.trim()).slice(0, 120),
    sourceAwbMasked: s.awb.slice(0, 4) + '••••' + s.awb.slice(-3),
    reason: s.reason,
    lang: s.lang,
    city: s.city,
    customerTurns: customerTurns.length ? customerTurns : ['(no customer reply)'],
    wrongOutcome: mask(input.wrongOutcome.trim()).slice(0, 200),
    expectedAction: input.expectedAction,
    expectedSlot: input.expectedSlot,
    expectedPin: input.expectedPin,
    note: input.note ? mask(input.note.trim()).slice(0, 300) : undefined,
    createdAt: now,
  };
}
