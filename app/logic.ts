// Console behaviour with no React or DOM in it, so `node --test` can cover it directly.
import { finished, type Event, type Shipment } from '../domain/model.ts';
import { resolveCase, reopenCase, takeover } from '../domain/agent.ts';
import { priorityScore } from '../domain/intelligence.ts';
import { mask } from '../domain/intent.ts';

/* ---------- Status tokens: the only place colour gets a meaning ---------- */

export type Tone = 'rescued' | 'review' | 'takeover' | 'optout' | 'rto' | 'live' | 'idle';
export type Token = { tone: Tone; label: string };

export function statusToken(s: Shipment): Token {
  if (s.delivered && s.verified && s.verified.kind !== 'Return')
    return { tone: 'rescued', label: 'Rescued' };
  if (s.delivered) return { tone: 'rescued', label: 'Delivered' };
  switch (s.status) {
    case 'Updated':
      // Demo cases count as rescued only once a delivery scan lands (see metrics()).
      return { tone: 'rescued', label: s.source === 'tms' ? 'Rescued' : 'Verified' };
    case 'Returned':
      return { tone: 'rto', label: 'RTO' };
    case 'Stopped':
      return { tone: 'optout', label: 'Opted out' };
    case 'Human':
      return { tone: 'takeover', label: 'Takeover' };
    case 'Review':
      return { tone: 'review', label: 'Review' };
    case 'Confirming':
    case 'Verifying':
    case 'In chat':
      return { tone: 'live', label: s.status };
    default:
      return { tone: 'idle', label: s.status };
  }
}
export const statusLabels = [
  'Waiting',
  'In chat',
  'Confirming',
  'Verifying',
  'Review',
  'Takeover',
  'Verified',
  'Rescued',
  'Delivered',
  'RTO',
  'Opted out',
  'Closed',
];
export const needsReview = (s: Shipment) => s.kind !== 'replay' && s.status === 'Review';

/* ---------- Queue ---------- */

export type View = 'Active' | 'Review' | 'Takeover' | 'Done' | 'All';
export const views: View[] = ['Active', 'Review', 'Takeover', 'Done', 'All'];
export type Filters = {
  reason: string;
  lang: string;
  brand: string;
  status: string;
  outcome: string;
  date: string;
};
export const noFilters: Filters = {
  reason: '',
  lang: '',
  brand: '',
  status: '',
  outcome: '',
  date: '',
};
export type SortBy = 'priority' | 'recent';

const inView = (s: Shipment, view: View) =>
  view === 'All' ||
  (view === 'Active' && !finished(s)) ||
  (view === 'Done' && finished(s)) ||
  (view === 'Review' && needsReview(s)) ||
  (view === 'Takeover' && s.status === 'Human');

export function matches(s: Shipment, f: Filters, query = '') {
  const q = query.trim().toLowerCase();
  return (
    (!f.brand || s.brand === f.brand) &&
    (!f.reason || s.reason === f.reason) &&
    (!f.lang || s.lang === f.lang) &&
    (!f.status || statusToken(s).label === f.status) &&
    (!f.outcome || s.verified?.kind === f.outcome) &&
    (!f.date || new Date(s.created + 19800000).toISOString().slice(0, 10) === f.date) &&
    (!q || [s.name, s.awb, s.brand, s.city, s.reason].join(' ').toLowerCase().includes(q))
  );
}

export function triage(
  items: Shipment[],
  opts: { view: View; filters: Filters; query: string; sortBy: SortBy },
) {
  const found = items.filter((s) => matches(s, opts.filters, opts.query));
  const counts = Object.fromEntries(
    views.map((v) => [v, found.filter((s) => inView(s, v)).length]),
  ) as Record<View, number>;
  const shown = found
    .filter((s) => inView(s, opts.view))
    .sort(
      (a, b) =>
        (opts.sortBy === 'priority' ? priorityScore(b).score - priorityScore(a).score : 0) ||
        b.changed - a.changed,
    );
  return { shown, counts };
}

// Next selection for j/k. When the current case has left the list (it was just resolved),
// carry on from the row it used to occupy instead of jumping back to the top.
export function step(ids: string[], current: string, lastIndex: number, by: 1 | -1) {
  if (!ids.length) return '';
  const at = ids.indexOf(current);
  const next = at >= 0 ? at + by : by === 1 ? lastIndex : lastIndex - 1;
  return ids[Math.min(Math.max(next, 0), ids.length - 1)];
}

/* ---------- Optimistic previews ---------- */

export type OperatorAction = 'toggle' | 'resolve' | 'reopen' | 'scan' | 'voice';

export function previewAction(s: Shipment, action: OperatorAction, now: number): Shipment {
  const next = structuredClone(s);
  if (action === 'resolve') resolveCase(next, now);
  else if (action === 'reopen') reopenCase(next, now);
  else if (action === 'scan') next.delivered = now;
  else if (action === 'toggle') {
    // Preview the lock state only. A resumed agent's reply comes from the server.
    const messages = next.messages.length;
    takeover(next, now);
    next.messages.length = messages;
  }
  return next;
}
export function previewMessage(s: Shipment, text: string, operator: boolean, now: number) {
  const next = structuredClone(s);
  next.messages.push({ role: operator ? 'operator' : 'customer', text: mask(text.trim()), at: now });
  return next;
}
// After a dropped response: did the server store the message anyway?
export function wasDelivered(before: Shipment, after: Shipment | undefined, text: string, operator: boolean) {
  const role = operator ? 'operator' : 'customer';
  return Boolean(
    after?.messages
      .slice(before.messages.length)
      .some((m) => m.role === role && m.text === mask(text.trim())),
  );
}

/* ---------- Errors ---------- */

export class ApiError extends Error {
  status: number;
  code?: string;
  retryAfter?: number;
  constructor(status: number, message: string, code?: string, retryAfter?: number) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}
export type Notice = {
  title: string;
  message: string;
  status: number;
  retryable: boolean;
  retryAfter?: number;
};
export function toNotice(e: unknown): Notice {
  const message = e instanceof Error && e.message ? e.message : 'The request did not complete.';
  if (!(e instanceof ApiError))
    return {
      title: 'No connection to Relay',
      message: 'The server did not answer. Nothing was changed on this screen.',
      status: 0,
      retryable: true,
    };
  const { status, code, retryAfter } = e;
  const title =
    code === 'policy_blocked'
      ? 'Blocked by policy'
      : code === 'tms_rate_limited'
        ? 'TMS rate limit reached'
        : code === 'quota'
          ? 'Workspace limit reached'
          : code === 'tms_unavailable'
            ? 'TMS unavailable'
            : code === 'tms_rejected'
              ? 'TMS rejected the request'
              : code === 'session_expired'
                ? 'Session expired'
                : status === 409
                  ? 'Case changed'
                  : status === 429
                    ? 'Too many requests'
                    : status >= 500
                      ? 'Server error'
                      : 'Request refused';
  return {
    title,
    message,
    status,
    retryable: status === 429 || status >= 500,
    ...(status === 429 ? { retryAfter: retryAfter || 60 } : {}),
  };
}

/* ---------- Timeline ---------- */

const alarm = /lost|failed|mismatch|unresolved|rejected|blocked|risk|retry needed|error|rate limit/i;
const good = /verified|matched|confirmed|Delivery scan|Payment link/;
const operatorEvent = /^Operator|Automation resumed|Returned to review/;
const customerEvent = /^Customer|Opted out/;
export function eventTone(label: string): 'alarm' | 'good' | 'operator' | 'customer' | 'plain' {
  return alarm.test(label)
    ? 'alarm'
    : operatorEvent.test(label)
      ? 'operator'
      : customerEvent.test(label)
        ? 'customer'
        : good.test(label)
          ? 'good'
          : 'plain';
}
const freezing =
  /^(Review requested|Language needs review|Carrier mismatch|Write unresolved|Different operation found|Returned to review)$/;
export function freezeReason(s: Shipment): string {
  const e: Event | undefined = s.events.findLast((x) => freezing.test(x.label));
  if (!e) return 'An operator needs to check this case.';
  return e.label === 'Review requested' && e.note ? e.note : [e.label, e.note].filter(Boolean).join('. ');
}
export const takeoverSince = (s: Shipment) =>
  s.events.findLast((e) => /^Operator (took over|reopened case)$/.test(e.label))?.at;
export const latestDiff = (s: Shipment) =>
  s.events.findLast((e) => e.label === 'Proposal v' + s.version)?.diff;

/* ---------- Misc ---------- */

// Excel reads a CSV without a byte-order mark as ANSI, which garbles हिन्दी and தமிழ்.
export const csvForExcel = (csv: string) => '\ufeff' + csv;
export const langTag = (text: string, fallback = 'en') =>
  /[\u0b80-\u0bff]/.test(text) ? 'ta' : /[\u0900-\u097f]/.test(text) ? 'hi' : fallback;
