export const languages = ['English', 'Hinglish', 'हिन्दी', 'தமிழ்'] as const;
export type Language = (typeof languages)[number];
export const reasons = [
  'Unreachable',
  'Wrong address',
  'Not ordered',
  'Refused',
  'Missing landmark',
  'COD issue',
  'Future delivery',
] as const;
export type Reason = (typeof reasons)[number];
export const actions = ['Reschedule', 'Address', 'Landmark', 'Prepaid', 'Return'] as const;
export type Action = (typeof actions)[number];
export type Status =
  | 'Waiting'
  | 'In chat'
  | 'Confirming'
  | 'Human'
  | 'Review'
  | 'Verifying'
  | 'Updated'
  | 'Returned'
  | 'Stopped'
  | 'Closed';
export const brands = [
  'Wakefit',
  'Plum',
  'boAt',
  'Bewakoof',
  'Mamaearth',
  'Snitch',
  'Sugar Cosmetics',
  'Lenskart Lite',
  'The Souled Store',
  'Bombay Shaving Co',
  'Northstar',
  'Bloom & Co',
  'Studio Nine',
] as const;
export type Brand = string;
export type Policy = {
  tone: 'Friendly' | 'Direct';
  actions: Action[];
  languages: Language[];
  reminder: number;
};
export type Rules = Record<string, Policy>;
export const defaultPolicy = (tone: 'Friendly' | 'Direct' = 'Friendly'): Policy => ({
  tone,
  actions: [...actions],
  languages: [...languages],
  reminder: 30,
});
export const defaults = (): Rules => {
  const rules: Rules = { Default: defaultPolicy('Friendly') };
  brands.forEach((name, i) => {
    rules[name] = defaultPolicy(i % 4 === 2 ? 'Direct' : 'Friendly');
  });
  return rules;
};
export const policyFor = (rules: Rules | undefined, brand: string): Policy =>
  rules?.[brand] || rules?.Default || defaultPolicy('Friendly');

export type Choice = {
  kind: Action;
  detail: string;
  day?: string;
  slot?: string;
  pin?: string;
  street?: string;
  landmark?: string;
};
export type Diff = { field: string; before?: string; after: string };
export type Event = { label: string; at: number; note?: string; diff?: Diff[] };
export type Message = { role: 'customer' | 'agent' | 'operator'; text: string; at: number };
export type VoiceState = {
  id: string;
  status: 'queued' | 'dispatched' | 'completed';
  at: number;
  externalRef?: string;
};
export type Shipment = {
  id: string;
  awb: string;
  ndrId?: string;
  name: string;
  city: string;
  brand: Brand;
  amount: number;
  paymentMode?: string;
  paymentLink?: string;
  reason: Reason;
  reasonCode?: string;
  courierRemark?: string;
  attemptNo?: number;
  currentAddress?: { line1?: string; landmark?: string; city?: string; pincode?: string };
  phoneHash?: string;
  lang: Language;
  status: Status;
  previousStatus?: Status;
  source?: 'tms' | 'demo';
  created: number;
  changed: number;
  messages: Message[];
  events: Event[];
  version: number;
  draft?: Choice;
  pending?: Partial<Choice>;
  signed?: number;
  verified?: Choice;
  resultAt?: number;
  nextReminder?: number;
  reminded?: boolean;
  voiceCall?: VoiceState;
  transferred?: boolean;
  mistakes?: number;
  withheld?: boolean;
  delivered?: number;
  kind?: 'replay';
  optedOut?: boolean;
  lastTmsSync?: number;
  riskWarning?: string;
  closedByOperator?: boolean;
};
export type Workspace = {
  cases: Shipment[];
  total?: number;
  policies: Rules;
  mode?: 'live' | 'sandbox' | 'demo';
  tmsBaseUrl?: string | null;
  tmsConnected?: boolean;
  voiceWebhookConfigured?: boolean;
  llmConfigured?: boolean;
};
export const finished = (s: Shipment) => ['Updated', 'Returned', 'Stopped', 'Closed'].includes(s.status);
export const log = (s: Shipment, at: number, label: string, note?: string, diff?: Diff[]) => {
  s.events.push(diff?.length ? { label, at, note, diff } : { label, at, note });
  s.changed = at;
};
// Before/after fields for a proposed change. `prior` is the proposal it replaces, if any.
export function changeDiff(s: Shipment, c: Choice, prior?: Choice): Diff[] {
  const on = s.currentAddress;
  const same = prior?.kind === c.kind ? prior : undefined;
  if (c.kind === 'Reschedule')
    return [{ field: 'Slot', before: same?.detail, after: c.detail }];
  if (c.kind === 'Prepaid')
    return [{ field: 'Payment', before: s.paymentMode || 'COD', after: 'Prepaid' }];
  if (c.kind === 'Return')
    return [{ field: 'Disposition', before: 'Deliver', after: 'Return to sender' }];
  const rows: Diff[] = [];
  if (c.street) rows.push({ field: 'Address', before: same?.street || on?.line1, after: c.street });
  if (c.landmark)
    rows.push({ field: 'Landmark', before: same?.landmark || on?.landmark, after: c.landmark });
  if (c.pin) rows.push({ field: 'PIN', before: same?.pin || on?.pincode, after: c.pin });
  return rows;
}
export const say = (s: Shipment, at: number, text: string, role: Message['role'] = 'agent') => {
  s.messages.push({ role, text, at });
  log(
    s,
    at,
    role === 'agent' ? 'Agent replied' : role === 'customer' ? 'Customer replied' : 'Operator replied',
  );
};
export function metrics(items: Shipment[]) {
  const cases = items.filter((c) => c.kind !== 'replay');
  const contacted = cases.filter((c) => c.messages.some((m) => m.role === 'agent')).length;
  const resolved = cases.filter((c) => c.verified && c.resultAt);
  const minutes = resolved.map((c) => (c.resultAt! - c.created) / 60000).sort((a, b) => a - b);
  const rescued = cases.filter(
    (c) => (c.delivered || (c.source === 'tms' && c.verified)) && c.verified?.kind !== 'Return',
  ).length;
  const delivered = cases.filter((c) => c.delivered && c.verified?.kind !== 'Return').length;
  const returns = resolved.filter((c) => c.verified?.kind === 'Return').length;
  const optedOut = cases.filter((c) => c.optedOut).length;
  const voiceEscalated = cases.filter((c) => !!c.voiceCall).length;
  return {
    total: cases.length,
    contacted,
    resolved: resolved.length,
    returns,
    rescued,
    delivered,
    optedOut,
    voiceEscalated,
    active: cases.filter((s) => !finished(s)).length,
    updated: resolved.length - returns,
    rate: contacted ? Math.round((100 * rescued) / contacted) : 0,
    mean: minutes.length ? minutes.reduce((a, b) => a + b, 0) / minutes.length : 0,
    median: minutes.length
      ? (minutes[Math.floor((minutes.length - 1) / 2)] + minutes[Math.floor(minutes.length / 2)]) / 2
      : 0,
  };
}
export const pinTable: Record<string, string[]> = {
  Bengaluru: ['560001', '560034', '560038', '560066', '560103'],
  Hyderabad: ['500001', '500032', '500072', '500081'],
  Chennai: ['600001', '600017', '600020', '600028', '600042', '600096'],
  Coimbatore: ['641001', '641012', '641018', '641035'],
  Mumbai: ['400001', '400012', '400013', '400021', '400050', '400053', '400076'],
  Delhi: ['110001', '110016', '110017', '110019', '110033', '110092'],
  Pune: ['411001', '411014', '411021', '411028', '411045'],
  Lucknow: ['226001', '226010', '226016'],
  Patna: ['800001', '800012', '800020'],
  Kolkata: ['700001', '700019', '700091'],
  Ahmedabad: ['380001', '380009', '380015'],
  Warangal: ['506001', '506002', '506004'],
  Jaipur: ['302001', '302017'],
};
export const pinRanges: Record<string, [number, number][]> = {
  Chennai: [[600001, 600130]],
  Bengaluru: [[560001, 560110]],
  Mumbai: [[400001, 400104]],
  Delhi: [
    [110001, 110097],
    [122001, 122052], // Gurugram
    [201301, 201318], // Noida
  ],
  NCR: [
    [110001, 110097],
    [122001, 122052],
    [201301, 201318],
  ],
  Gurugram: [[122001, 122052]],
  Noida: [[201301, 201318]],
  Hyderabad: [[500001, 500100]],
  Pune: [[411001, 411062]],
  Kolkata: [[700001, 700160]],
  Ahmedabad: [[380001, 382481]],
};
export const unserviceableTestPins = new Set(['600999', '999999', '000000']);
export function isLocalPinServiceable(city: string, pincode: string): boolean {
  if (!/^[1-9]\d{5}$/.test(pincode) || unserviceableTestPins.has(pincode)) return false;
  if (pinTable[city]?.includes(pincode)) return true;
  const ranges = pinRanges[city];
  if (ranges) {
    const n = Number(pincode);
    return ranges.some(([lo, hi]) => n >= lo && n <= hi);
  }
  return !pinTable[city];
}
// Offline coverage lookup used when no live TMS answer is available.
export function offlinePin(pincode: string) {
  const valid = /^[1-9]\d{5}$/.test(pincode);
  const city = valid
    ? Object.keys(pinTable).find((name) => isLocalPinServiceable(name, pincode))
    : undefined;
  return { pincode, valid, serviceable: Boolean(city), city };
}
export const timeIST = (n: number) =>
  new Date(n)
    .toLocaleTimeString('en-IN', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
      timeZone: 'Asia/Kolkata',
    })
    .replace(/am|pm/gi, (x) => x.toUpperCase());
export const dateIST = (n: number) =>
  new Date(n).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
export const isoDate = (n: number) => new Date(n + 19800000).toISOString().slice(0, 10);
export const isSundayIST = (iso: string) => {
  const parsed = Date.parse(iso + 'T00:00:00Z');
  if (!Number.isFinite(parsed)) return false;
  return new Date(parsed).getUTCDay() === 0;
};
export const slots = ['Morning (9 am–12 pm)', 'Afternoon (12–5 pm)', 'Evening (5–8 pm)'];
