import { begin, turn, verified, takeover, type Origin } from './agent.ts';
import {
  log,
  brands,
  pinTable,
  isoDate,
  isSundayIST,
  policyFor,
  type Rules,
  type Reason,
  type Language,
  type Shipment,
} from './model.ts';

const roster: [string, string, Reason, Language, number, string[], number][] = [
  [
    'Aarav Mehta',
    'Mumbai',
    'Unreachable',
    'English',
    1499,
    ['I was at work. Can you try tomorrow?', 'Evening works for me'],
    2,
  ],
  ['Priya Sharma', 'Delhi', 'Wrong address', 'Hinglish', 849, ['Mera address galat hai'], 1],
  ['Kavin Kumar', 'Chennai', 'Missing landmark', 'தமிழ்', 2190, [], 2],
  ['Neha Rao', 'Bengaluru', 'COD issue', 'English', 1299, ['I want to pay online'], 1],
  ['Aditya Singh', 'Pune', 'Not ordered', 'हिन्दी', 599, ['मुझे ऑपरेटर से बात करनी है'], 2],
  ['Diya Kapoor', 'Hyderabad', 'Refused', 'English', 1799, [], 2],
  ['Rohan Das', 'Kolkata', 'Wrong address', 'English', 999, ['14 Park Street'], 1],
  ['Meera Iyer', 'Chennai', 'Unreachable', 'தமிழ்', 679, ['நாளை காலை'], 1],
  ['Zoya Khan', 'Mumbai', 'Unreachable', 'English', 1899, ['Can I talk to an operator?'], 2],
  ['Arjun Reddy', 'Hyderabad', 'COD issue', 'Hinglish', 759, ['Prepaid kar do', 'Haan'], 1],
  ['Nisha Patel', 'Pune', 'Refused', 'English', 525, ['Return it', 'Yes'], 2],
  ['Dev Gupta', 'Delhi', 'Unreachable', 'हिन्दी', 1099, ['कल शाम', 'हाँ'], 1],
  ['Anjali Menon', 'Bengaluru', 'Missing landmark', 'English', 999, ['Near Maple Library', 'Yes'], 1],
  ['Vikram Roy', 'Kolkata', 'Wrong address', 'English', 1549, ['17 Lake Road, 700019', 'Yes'], 2],
  ['Navya Rani', 'Lucknow', 'Future delivery', 'English', 2499, ['Tomorrow afternoon', 'Yes'], 1],
  ['Tara Shah', 'Jaipur', 'Not ordered', 'English', 699, ['I never ordered this', 'Yes'], 2],
  ['Kabir Jain', 'Coimbatore', 'COD issue', 'English', 1890, ['Prepaid', 'Yes'], 1],
  ['Akhil Nair', 'Patna', 'Unreachable', 'Hinglish', 1399, ['Kal subah', 'Haan'], 2],
];
const streets = ['Station Road', 'Lake View Street', 'Market Lane', 'Temple Road', 'Garden Street', 'Old Mill Road'];
export function origin(i: number): Origin {
  const [name, city, reason, lang, amount, , attemptNo] = roster[i % roster.length];
  return {
    awb: 'DL' + (8245910361 + i * 71),
    name,
    city,
    brand: brands[i % 10],
    amount,
    reason,
    lang,
    attemptNo,
    paymentMode: 'COD',
    currentAddress: {
      line1: `${7 + (i % roster.length) * 4} ${streets[i % streets.length]}`,
      city,
      pincode: pinTable[city]?.at(-1),
    },
    source: 'demo',
  };
}
export function catalog() {
  return roster.map((_, i) => origin(i));
}
async function demoCaseId(tenant: string, index: number): Promise<string> {
  const bytes = new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${tenant}:demo:${index}`)),
  );
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes.slice(0, 16), (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}
export function seed(rules: Rules, now: number, ids?: string[]) {
  return roster.map((row, i) => {
    const data = origin(i),
      rule = policyFor(rules, data.brand);
    const age = i < 9 ? (5 + i * 2) * 60000 : (2 + (i - 9) * 0.9) * 86400000;
    const at = now - age;
    const s = begin(data, rule, at, ids?.[i]);
    const spacing = i < 9 ? 75000 : ((i % 6) + 1) * 65000;
    row[5].forEach((t, n) => turn(s, t, rule, at + spacing * (n + 1)));
    if (i === 8) takeover(s, at + spacing * 2);
    if (s.status === 'Verifying' && s.draft) {
      log(s, s.changed + 500, 'Write submitted', 'Demo ledger');
      verified(s, s.draft, s.changed + 500);
      if (i >= 11 && s.verified?.kind !== 'Return') {
        s.delivered = s.resultAt! + 86400000;
        log(s, s.delivered, 'Delivery scan received', 'Sample completed delivery');
      }
    }
    return s;
  });
}
export async function seedForTenant(rules: Rules, now: number, tenant: string) {
  const ids = await Promise.all(roster.map((_, i) => demoCaseId(tenant, i)));
  return seed(rules, now, ids);
}
// The TMS does not deliver on Sundays, so Saturday's quick replies skip to Monday.
export function nextWorkday(phrase: string, now = Date.now()) {
  if (!isSundayIST(isoDate(now + 86400000))) return phrase;
  return phrase
    .replace(/^Tomorrow /, 'Monday ')
    .replace(/^Kal /, 'Parso ')
    .replace(/^कल /, 'परसों ')
    .replace(/^நாளை /, 'நாளை மறுநாள் ');
}
export function suggested(s: Shipment, now = Date.now()): string[] {
  return quickReplies(s).map((phrase) => nextWorkday(phrase, now));
}
function quickReplies(s: Shipment): string[] {
  const lang = s.lang;
  if (s.status === 'Confirming' && s.draft?.kind !== 'Reschedule')
    return lang === 'தமிழ்'
      ? ['ஆம்', 'இல்லை']
      : lang === 'हिन्दी'
        ? ['हाँ', 'नहीं']
        : lang === 'Hinglish'
          ? ['Haan', 'Nahi']
          : ['Yes, confirm', 'No'];
  if (s.status === 'Human' || s.status === 'Review') return [];
  const periods = {
    English: ['Morning', 'Afternoon', 'Evening'],
    Hinglish: ['Subah', 'Dopahar', 'Shaam'],
    'हिन्दी': ['सुबह', 'दोपहर', 'शाम'],
    'தமிழ்': ['காலை', 'மதியம்', 'மாலை'],
  }[lang];
  if (s.status === 'Confirming') {
    const alternate = periods[s.draft?.slot?.startsWith('Morning') ? 2 : 0];
    return lang === 'தமிழ்'
      ? ['ஆம்', 'இல்லை', alternate]
      : lang === 'हिन्दी'
        ? ['हाँ', 'नहीं', alternate]
        : lang === 'Hinglish'
          ? ['Haan', 'Nahi', alternate]
          : ['Yes, confirm', 'Change to ' + alternate.toLowerCase(), 'No'];
  }
  if (s.pending?.kind === 'Reschedule') return s.pending.day ? periods : [];
  const fallbackPin = pinTable[s.city]?.[0] || '560038';
  if (s.reason === 'Wrong address' && s.lang === 'தமிழ்')
    return ['12 ரோஜா தெரு, கோவில் அருகில், ' + fallbackPin, 'உதவியாளர்'];
  if (s.reason === 'Wrong address' && s.lang === 'हिन्दी')
    return ['12 पार्क गली, मंदिर के पास, ' + fallbackPin, 'ऑपरेटर'];
  if (s.reason === 'Wrong address') {
    const address = '12 Rose Lane, near SBI ATM, ' + fallbackPin;
    return [address, 'Talk to operator'];
  }
  if (s.reason === 'Missing landmark')
    return lang === 'தமிழ்'
      ? ['கோவில் அருகில்', 'பள்ளி எதிரில்']
      : ['Near the library', 'Opposite the park'];
  if (s.reason === 'COD issue' && s.lang === 'தமிழ்') return ['முன்பணம்', 'நாளை மாலை'];
  if (s.reason === 'COD issue' && s.lang === 'हिन्दी') return ['प्रीपेड', 'कल शाम'];
  if (s.reason === 'COD issue') return ['Switch to prepaid', 'Tomorrow evening'];
  if (s.reason === 'Not ordered' || s.reason === 'Refused')
    return lang === 'தமிழ்'
      ? ['திருப்பி அனுப்புங்கள்', 'நாளை மாலை']
      : lang === 'हिन्दी'
        ? ['वापस भेजें', 'कल शाम']
        : lang === 'Hinglish'
          ? ['Wapas bhejo', 'Kal shaam']
          : ['Return it', 'Tomorrow evening'];
  return lang === 'தமிழ்'
    ? ['நாளை காலை', 'நாளை மாலை']
    : lang === 'हिन्दी'
      ? ['कल सुबह', 'कल शाम']
      : lang === 'Hinglish'
        ? ['Kal subah', 'Kal shaam']
        : ['Tomorrow morning', 'Tomorrow evening', 'Talk to operator'];
}
