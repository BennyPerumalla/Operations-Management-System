'use client';
import { useState, useRef, useEffect, type ReactNode } from 'react';
import {
  Package,
  Copy,
  Check,
  CheckCheck,
  X,
  MessagesSquare,
  Clock3,
  CircleCheckBig,
  ShieldCheck,
  ChevronLeft,
  ChevronDown,
  CircleAlert,
  Search,
  UserRound,
  SlidersHorizontal,
  Headset,
  Bot,
  Send,
  MapPin,
  Truck,
  Languages,
  Store,
  ReceiptText,
  PackageCheck,
  CircleDollarSign,
  Info,
  Box,
  MessageCircle,
  PhoneCall,
  RefreshCw,
  Bug,
  AlertTriangle,
  Link2,
  Lock,
  EyeOff,
  ArrowUpDown,
  type LucideIcon,
} from 'lucide-react';
import {
  brands,
  reasons,
  languages,
  actions,
  timeIST,
  dateIST,
  metrics,
  finished,
  type Shipment,
} from '../domain/model';
import { priorityScore, voiceScript } from '../domain/intelligence';
import { suggested } from '../domain/samples';

export const join = (...items: (string | undefined | false)[]) => items.filter(Boolean).join(' ');
export const initial = (n: string) =>
  n
    .split(' ')
    .map((x) => x[0])
    .slice(0, 2)
    .join('');
export const duration = (n: number) => {
  const seconds = Math.round(n * 60);
  return (seconds >= 60 ? Math.floor(seconds / 60) + 'm ' : '') + (seconds % 60) + 's';
};
export type Call = (path: string, value?: object) => Promise<any>;
export type Act = (fn: () => Promise<void>) => Promise<void>;
export const tag = (s: Shipment) => (s.delivered ? 'Delivered' : s.status);
export const needsReview = (s: Shipment) => s.kind !== 'replay' && s.status === 'Review';
const shortReason: Record<string, string> = {
  Unreachable: 'Unreachable',
  'Missing landmark': 'No landmark',
  'Wrong address': 'Bad address',
  'Address incomplete': 'Bad address',
  'Not ordered': 'Not ordered',
  Refused: 'Refused',
  'COD issue': 'COD issue',
  'Future delivery': 'Reschedule',
};
export const color = (s: Shipment) =>
  s.delivered || s.status === 'Updated'
    ? 'green'
    : s.status === 'Confirming'
      ? 'amber'
      : ['Review', 'Returned'].includes(s.status)
        ? 'red'
        : s.status === 'Human'
          ? 'violet-chip'
          : s.status === 'In chat'
            ? 'blue'
            : 'grey';

export function Avatar({ name }: { name: string }) {
  const palette = ['peach', 'lavender', 'mint', 'sky', 'yellow', 'rose', 'blue-av'];
  const index = ['Aarav', 'Priya', 'Kavin', 'Neha', 'Aditya', 'Diya', 'Rohan'].indexOf(
    name.split(' ')[0],
  );
  return (
    <span className={'avatar ' + palette[index < 0 ? name.charCodeAt(0) % 7 : index]}>
      {initial(name)}
    </span>
  );
}

export function Chip({ s }: { s: Shipment }) {
  return <span className={'chip ' + color(s)}>{tag(s)}</span>;
}

export function PriorityChip({ s }: { s: Shipment }) {
  if (finished(s)) return null;
  const p = priorityScore(s);
  if (p.level === 'Normal') return null;
  return (
    <span className={'priority ' + p.level.toLowerCase()} title={p.reasons.join(' · ')}>
      {p.level}
    </span>
  );
}

export function CopyButton({ value, label }: { value: string; label: string }) {
  const [ok, set] = useState(false);
  const [fallback, show] = useState(false);
  return (
    <>
      <button
        type="button"
        className="icon sm"
        aria-label={ok ? 'Copied' : label}
        title={label}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            set(true);
            setTimeout(() => set(false), 1800);
          } catch {
            show(true);
          }
        }}
      >
        {ok ? <Check /> : <Copy />}
      </button>
      {fallback && (
        <input
          className="selectcopy"
          aria-label={label}
          value={value}
          readOnly
          onFocus={(e) => e.target.select()}
          onBlur={() => show(false)}
          autoFocus
        />
      )}
    </>
  );
}

export function Modal({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="modal">
        <div className="bar">
          <h2>{title}</h2>
          <button type="button" className="icon" aria-label="Close" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

export function Select({
  value,
  onChange,
  options,
  label,
  all,
}: {
  value: string;
  onChange: (v: string) => void;
  options: readonly string[];
  label: string;
  all?: string;
}) {
  return (
    <label className="field">
      {label}
      <span className="select">
        <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
          {all && <option value="">{all}</option>}
          {options.map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
        <ChevronDown size={15} />
      </span>
    </label>
  );
}

const cards: [LucideIcon, string, string, string][] = [
  [MessagesSquare, 'Contacted', 'teal', 'Shipments with an opening message'],
  [CircleCheckBig, 'Resolved', 'blue', 'Confirmed TMS changes, including returns'],
  [PackageCheck, 'Rescued', 'violet', 'Non-RTO verified updates / delivered scans divided by contacted'],
  [Clock3, 'Avg. resolution', 'orange', 'Time from NDR to verified TMS update'],
];

export function Stats({ items }: { items: Shipment[] }) {
  const m = metrics(items);
  const values = [m.contacted, m.resolved, m.rate + '%', m.resolved ? duration(m.mean) : '—'];
  return (
    <div className="stats">
      {cards.map(([I, title, c, hint], i) => (
        <div className="metric" title={hint} key={c}>
          <div className={'boxicon ' + c}>
            <I />
          </div>
          <div className="metricBody">
            <div className="muted">{title}</div>
            <div className="number">
              {values[i]}
              {i === 2 && (
                <small>
                  {m.rescued} of {m.contacted}
                </small>
              )}
              {i === 1 && m.returns > 0 && <small>{m.returns} RTO</small>}
            </div>
            {i === 2 && (
              <div className="miniBar" aria-hidden>
                <div style={{ width: `${Math.min(100, m.rate)}%` }} />
              </div>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

export function Timeline({ s }: { s: Shipment }) {
  return (
    <ol className="timeline">
      {s.events
        .slice()
        .reverse()
        .map((e, i) => {
          const I = /lost|withdrawn|failed|mismatch|unresolved|risk/.test(e.label)
            ? CircleAlert
            : /verified|matched|confirmed|Delivery scan|TMS refreshed/.test(e.label)
              ? Check
              : /NDR/.test(e.label)
                ? Package
                : /Operator/.test(e.label)
                  ? Headset
                  : /Voice/.test(e.label)
                    ? PhoneCall
                    : /replied/.test(e.label)
                      ? MessageCircle
                      : /submitted|retry/.test(e.label)
                        ? Truck
                        : ReceiptText;
          return (
            <li key={i} className={join(i === 0 && 'latest', I === CircleAlert && 'warn')}>
              <span className="node">
                <I size={12} />
              </span>
              <div>
                <div>{e.label}</div>
                {e.note && <small>{e.note}</small>}
                <time>
                  {dateIST(e.at)} · {timeIST(e.at)}
                </time>
              </div>
            </li>
          );
        })}
    </ol>
  );
}

export function Evidence({ s }: { s: Shipment }) {
  const c = s.verified || s.draft;
  return (
    <div className={'receipt ' + (s.verified ? 'verified' : '')}>
      <div className="bar">
        <b>{s.verified ? 'Verified change' : s.draft ? 'Proposed change' : 'Next step'}</b>
        {c && <span className="mono">v{s.version}</span>}
      </div>
      {c ? (
        <>
          <div className="recTitle">{c.kind}</div>
          <p>{c.detail}</p>
          <div className="recState">
            {s.verified ? <ShieldCheck size={14} /> : <Clock3 size={14} />}
            {s.verified
              ? s.source === 'tms'
                ? 'Verified in live TMS'
                : 'Matched receipt ledger'
              : s.status === 'Review'
                ? 'Needs manual review'
                : s.signed
                  ? 'Verifying with TMS'
                  : 'Awaiting customer confirmation'}
          </div>
        </>
      ) : (
        <p>
          {s.status === 'Stopped'
            ? 'Customer opted out. Cross-shipment reminders & calls stopped.'
            : s.status === 'Human'
              ? 'Operator has control. Automatic replies paused.'
              : s.status === 'Review'
                ? 'An operator needs to review the chat before any write.'
                : s.status === 'Closed'
                  ? 'Conversation closed politely. No change made.'
                  : s.status === 'Waiting'
                    ? s.voiceCall
                      ? `Voice call ${s.voiceCall.status}. Waiting for customer.`
                      : s.reminded
                        ? 'Reminder sent. Ready for voice escalation if unanswered.'
                        : 'Waiting for a customer response.'
                    : 'Collecting details from customer.'}
        </p>
      )}
    </div>
  );
}

export function Details({
  s,
  close,
  scan,
  refreshTms,
  triggerVoice,
  createRegression,
  busy,
}: {
  s: Shipment;
  close: () => void;
  scan: () => void;
  refreshTms: () => void;
  triggerVoice: () => void;
  createRegression: () => void;
  busy: boolean;
}) {
  const p = priorityScore(s);
  const cells: [LucideIcon, string, string][] = [
    [Store, 'Brand', s.brand],
    [CircleDollarSign, 'COD value', '₹' + s.amount.toLocaleString('en-IN')],
    [MapPin, 'City', s.city],
    [Languages, 'Language', s.lang],
    [CircleAlert, 'NDR reason', `${s.reason}${s.attemptNo && s.attemptNo > 1 ? ` (#${s.attemptNo})` : ''}`],
    [AlertTriangle, 'Priority', finished(s) ? 'Closed' : `${p.level} (${p.score})`],
  ];
  return (
    <aside className="details">
      <div className="bar">
        <h3>Shipment details</h3>
        <button
          type="button"
          className="icon sm mobileOnly"
          aria-label="Close details"
          onClick={close}
        >
          <X />
        </button>
      </div>
      <div className="awb">
        <Box size={15} />
        <strong>{s.awb}</strong>
        <CopyButton value={s.awb} label="Copy AWB" />
        <span className={'sourceTag ' + (s.source === 'tms' ? 'live' : '')}>
          {s.source === 'tms' ? 'Live TMS' : 'Demo'}
        </span>
      </div>
      <div className="metaGrid">
        {cells.map(([I, k, v]) => (
          <div className="metaCell" key={k} title={k === 'Priority' ? p.reasons.join(' · ') : v}>
            <span>
              <I size={12} />
              {k}
            </span>
            <strong>{v}</strong>
          </div>
        ))}
      </div>
      {s.paymentLink && (
        <div className="receipt" style={{ padding: '8px 10px', marginBottom: 10 }}>
          <div className="bar">
            <span className="muted" style={{ fontSize: '0.73rem', display: 'inline-flex', gap: 5, alignItems: 'center' }}>
              <Link2 size={13} />
              Prepaid link issued
            </span>
            <CopyButton value={s.paymentLink} label="Copy payment link" />
          </div>
          <div className="mono" style={{ fontSize: '0.72rem', marginTop: 4, overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {s.paymentLink}
          </div>
        </div>
      )}
      {s.riskWarning && (
        <div className="riskBox">
          <AlertTriangle size={14} />
          <span>{s.riskWarning}</span>
        </div>
      )}
      <Evidence s={s} />
      <div className="detailActions">
        {s.source === 'tms' && (
          <button type="button" className="soft full" disabled={busy} onClick={refreshTms}>
            <RefreshCw size={14} />
            Sync live state from TMS
          </button>
        )}
        {s.source !== 'tms' && s.status === 'Updated' && !s.delivered && (
          <button type="button" className="soft full" disabled={busy} onClick={scan}>
            <PackageCheck size={14} />
            Record delivery scan
          </button>
        )}
        {!finished(s) && !s.optedOut && !s.voiceCall && (
          <button type="button" className="outline full" disabled={busy} onClick={triggerVoice}>
            <PhoneCall size={14} />
            Trigger voice escalation
          </button>
        )}
        {s.voiceCall && (
          <div className="voiceStatus" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 4 }}>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <PhoneCall size={13} />
              <span>Voice {s.voiceCall.status} · {s.voiceCall.id}</span>
            </div>
            <details style={{ width: '100%' }}>
              <summary style={{ cursor: 'pointer', fontSize: '0.72rem', opacity: 0.85 }}>
                View localized IVR script ({s.lang})
              </summary>
              <p style={{ margin: '6px 0 0', fontSize: '0.74rem', lineHeight: 1.45, opacity: 0.95 }}>
                {voiceScript(s)}
              </p>
            </details>
          </div>
        )}
        <button type="button" className="outline full" disabled={busy} onClick={createRegression}>
          <Bug size={14} />
          Create regression test
        </button>
      </div>
      <div className="timelineHead">
        <h3>Audit timeline</h3>
        <span className="counter">{s.events.length}</span>
      </div>
      <Timeline s={s} />
    </aside>
  );
}

export function ChatLog({ s }: { s: Shipment }) {
  const log = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [s.id, s.messages.length]);
  return (
    <div className="chatlog" ref={log}>
      <div className="stream" aria-live="polite">
        {s.messages.map((m, i) => (
          <div key={i} className={'line ' + m.role}>
            {(i === 0 || dateIST(s.messages[i - 1].at) !== dateIST(m.at)) && (
              <span className="dayLabel">
                {dateIST(m.at) === dateIST(Date.now()) ? 'Today' : dateIST(m.at)}
              </span>
            )}
            <div className="bubble">
              {m.role !== 'customer' && (
                <div className="bubbleHeader">
                  <b>
                    {m.role === 'agent' ? <Bot size={12} /> : <Headset size={12} />}
                    {m.role === 'agent' ? 'Relay agent' : 'Human operator'}
                  </b>
                </div>
              )}
              {m.text}
              <time>
                {timeIST(m.at)}
                {m.role === 'customer' && <CheckCheck size={14} />}
              </time>
            </div>
          </div>
        ))}
        {s.messages.length === 0 && (
          <span className="dayLabel">
            {s.optedOut ? 'Suppressed by prior cross-shipment STOP' : 'Pending language policy review'}
          </span>
        )}
      </div>
    </div>
  );
}

type Filters = {
  reason: string;
  lang: string;
  brand: string;
  status: string;
  outcome: string;
  date: string;
};
const empty: Filters = { reason: '', lang: '', brand: '', status: '', outcome: '', date: '' };
const match = (s: Shipment, f: Filters) =>
  (!f.brand || s.brand === f.brand) &&
  (!f.reason || f.reason === s.reason) &&
  (!f.lang || f.lang === s.lang) &&
  (!f.status || f.status === tag(s)) &&
  (!f.outcome || f.outcome === s.verified?.kind) &&
  (!f.date || new Date(s.created + 19800000).toISOString().slice(0, 10) === f.date);
const statuses = [
  'Waiting',
  'In chat',
  'Confirming',
  'Review',
  'Human',
  'Verifying',
  'Updated',
  'Returned',
  'Stopped',
  'Closed',
  'Delivered',
];

export function Queue({
  items,
  s,
  pick,
  filter,
  setFilter,
}: {
  items: Shipment[];
  s?: Shipment;
  pick: (id: string) => void;
  filter: string;
  setFilter: (v: string) => void;
}) {
  const [q, setQ] = useState(''),
    [show, open] = useState(false),
    [sortBy, setSortBy] = useState<'priority' | 'recent'>('priority'),
    [f, setF] = useState<Filters>(empty);
  const [draft, setDraft] = useState<Filters>(empty);
  const allBrands = Array.from(new Set([...brands, ...items.map((v) => v.brand)]));
  const filtered = items.filter(
    (v) =>
      match(v, f) &&
      [v.name, v.awb, v.brand, v.city, v.reason]
        .join(' ')
        .toLowerCase()
        .includes(q.trim().toLowerCase()),
  );
  const activeCount = filtered.filter((v) => !finished(v)).length;
  const reviewCount = filtered.filter(needsReview).length;
  const tabs = ['Active', 'All', 'Review'];
  const shown = filtered
    .filter((v) =>
      filter === 'Active' ? !finished(v) : filter === 'All' || needsReview(v),
    )
    .slice()
    .sort((a, b) =>
      sortBy === 'priority'
        ? priorityScore(b).score - priorityScore(a).score || b.changed - a.changed
        : b.changed - a.changed,
    );
  const count = Object.values(f).filter(Boolean).length;
  const fields: [keyof Filters, string, readonly string[]][] = [
    ['reason', 'NDR reason', reasons],
    ['lang', 'Language', languages],
    ['brand', 'Brand', allBrands],
    ['status', 'Status', statuses],
    ['outcome', 'Verified outcome', actions],
  ];
  return (
    <section className="queue">
      <div className="searchBar">
        <label className="search">
          <Search size={15} />
          <input
            placeholder="Search name, AWB, brand"
            aria-label="Search shipments"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          {q && (
            <button
              type="button"
              aria-label="Clear search"
              className="icon sm"
              onClick={() => setQ('')}
            >
              <X />
            </button>
          )}
        </label>
        <button
          type="button"
          aria-label="Filter shipments"
          title="Filter shipments"
          className={join('icon outline', count > 0 && 'applied')}
          onClick={() => {
            setDraft(f);
            open(true);
          }}
        >
          <SlidersHorizontal size={15} />
          {count > 0 && count}
        </button>
      </div>
      <div className="tabs">
        {tabs.map((t) => (
          <button
            type="button"
            key={t}
            onClick={() => setFilter(t)}
            className={filter === t ? 'chosen' : ''}
          >
            {t}
            {t === 'Active' && <span className="counter">{activeCount}</span>}
            {t === 'Review' && reviewCount > 0 && (
              <span className="counter warn">{reviewCount}</span>
            )}
          </button>
        ))}
        <button
          type="button"
          className="sortBtn"
          title="Toggle sort order"
          onClick={() => setSortBy(sortBy === 'priority' ? 'recent' : 'priority')}
        >
          <ArrowUpDown size={11} />
          {sortBy === 'priority' ? 'Priority' : 'Recent'}
        </button>
      </div>
      <div className="rows">
        {shown.map((v) => (
          <button
            type="button"
            key={v.id}
            className={join('case', v.id === s?.id && 'selected')}
            onClick={() => pick(v.id)}
          >
            <Avatar name={v.name} />
            <div className="caseBody">
              <div className="bar">
                <strong>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {v.name}
                  </span>
                </strong>
                <time>
                  {dateIST(v.changed) === dateIST(Date.now()) ? timeIST(v.changed) : dateIST(v.changed)}
                </time>
              </div>
              <div className="bar minor">
                <div className="minorMeta">
                  <span className="minorText">
                    {v.brand} · {shortReason[v.reason] || v.reason}
                  </span>
                  {v.attemptNo && v.attemptNo > 1 && (
                    <span className="attemptTag">#{v.attemptNo}</span>
                  )}
                </div>
              </div>
              <div className="caseBadges">
                <PriorityChip s={v} />
                <Chip s={v} />
              </div>
            </div>
          </button>
        ))}
        {!shown.length && (
          <div className="empty">
            <Search size={22} />
            <b>No matching shipments</b>
            <button
              type="button"
              className="soft"
              onClick={() => {
                setQ('');
                setF(empty);
                setFilter('All');
              }}
            >
              Show all shipments
            </button>
          </div>
        )}
      </div>
      {show && (
        <Modal title="Filter shipments" close={() => open(false)}>
          <div className="fieldgrid">
            {fields.map(([k, l, opts]) => (
              <Select
                key={k}
                value={draft[k]}
                onChange={(v) => setDraft({ ...draft, [k]: v })}
                label={l}
                all="Any"
                options={opts}
              />
            ))}
            <label className="field">
              NDR date (IST)
              <input
                type="date"
                value={draft.date}
                onChange={(e) => setDraft({ ...draft, date: e.target.value })}
              />
            </label>
          </div>
          <div className="btns">
            <button
              type="button"
              className="ghost"
              onClick={() => {
                setF(empty);
                open(false);
              }}
            >
              Clear filters
            </button>
            <button
              type="button"
              className="primary"
              onClick={() => {
                setF(draft);
                setFilter('All');
                open(false);
              }}
            >
              Apply filters
            </button>
          </div>
        </Modal>
      )}
    </section>
  );
}

export function Conversation({
  s,
  back,
  more,
  busy,
  submit,
  toggle,
}: {
  s: Shipment;
  back: () => void;
  more: () => void;
  busy: boolean;
  submit: (text: string, human: boolean) => Promise<boolean>;
  toggle: () => void;
}) {
  const [text, set] = useState('');
  const [customer, asCustomer] = useState(false);
  const human = s.status === 'Human' && !customer;
  const locked = finished(s) || s.status === 'Verifying';
  const send = async (t: string) => {
    if (t.trim() && !busy && (await submit(t.trim(), human))) set('');
  };
  const consentLabel = s.optedOut
    ? { cls: 'stop', text: 'STOP opt-out enforced' }
    : s.verified
      ? { cls: 'ok', text: `Verified v${s.version} (${s.verified.kind})` }
      : s.draft
        ? { cls: 'warn', text: `Consent lock v${s.version} · awaiting yes` }
        : s.status === 'Review'
          ? { cls: 'warn', text: 'Write paused · review' }
          : { cls: '', text: 'Zero-write until confirmed' };

  return (
    <section className="conversation">
      <header className="person">
        <button type="button" aria-label="Back to inbox" className="icon back" onClick={back}>
          <ChevronLeft />
        </button>
        <Avatar name={s.name} />
        <div className="personName">
          <h3>{s.name}</h3>
          <div>
            {s.lang} <span>·</span> {s.brand} <span>·</span>{' '}
            <span className="mono">{s.awb}</span>
          </div>
        </div>
        {!locked && (
          <button
            type="button"
            className="outline take"
            disabled={busy}
            onClick={() => {
              asCustomer(false);
              toggle();
            }}
          >
            {s.status === 'Human' ? <Bot size={15} /> : <Headset size={15} />}
            {s.status === 'Human' ? 'Resume agent' : 'Take over'}
          </button>
        )}
        {locked && <Chip s={s} />}
        <button
          type="button"
          className="icon mobileOnly"
          onClick={more}
          aria-label="Shipment details"
        >
          <Info />
        </button>
      </header>
      <div className="guardStrip" aria-label="Zero-trust guardrail status">
        <span className="guardPill ok">
          <EyeOff />
          PII Masked
        </span>
        <span className="guardPill ok">
          <ShieldCheck />
          No-Promise Guard
        </span>
        <span className={join('guardPill', consentLabel.cls)}>
          <Lock />
          {consentLabel.text}
        </span>
        <span className={join('guardPill', s.source === 'tms' && 'ok')}>
          {s.source === 'tms' ? 'Live TMS Sync' : 'Demo Ledger'}
        </span>
      </div>
      <ChatLog s={s} />
      {locked ? (
        <div className="closed">
          <ShieldCheck size={17} />
          {s.optedOut
            ? 'Opted out. Cross-shipment reminders & calls suppressed.'
            : s.status === 'Verifying'
              ? 'Verifying TMS record via read-back…'
              : s.delivered
                ? 'Delivery confirmed'
                : s.status === 'Returned'
                  ? 'Return (RTO) confirmed'
                  : s.status === 'Closed'
                    ? 'Chat closed politely — zero carrier changes'
                    : s.source === 'tms'
                      ? 'Verified in live TMS.'
                      : 'Change verified in ledger. Awaiting delivery scan.'}
        </div>
      ) : (
        <div className={join('compose', human && 'operatorMode')}>
          <div className="suggest">
            {s.status === 'Human' ? (
              <>
                {human && (
                  <span className="operatorModeBadge">
                    <Headset size={12} />
                    Operator reply mode
                  </span>
                )}
                <button
                  type="button"
                  className="soft"
                  onClick={() => {
                    asCustomer(!customer);
                    set('');
                  }}
                >
                  {human ? 'Switch to customer view' : 'Switch to operator reply'}
                </button>
              </>
            ) : s.status === 'Review' ? (
              <span>Automation paused for safety. Click Take over to respond.</span>
            ) : (
              suggested(s).map((t) => (
                <button type="button" key={t} disabled={busy} onClick={() => send(t)}>
                  {t}
                </button>
              ))
            )}
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void send(text);
            }}
          >
            <div className="write">
              {human ? <Headset size={16} /> : <UserRound size={16} />}
              <input
                maxLength={500}
                value={text}
                aria-label={human ? 'Reply as operator' : 'Reply as customer'}
                onChange={(e) => set(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    if (text.trim() && !busy) void send(text);
                  }
                }}
                placeholder={
                  human
                    ? 'Reply as operator (policy-checked)…'
                    : 'Type a customer message (EN, Hinglish, हिन्दी, தமிழ்)…'
                }
              />
            </div>
            <button
              type="submit"
              className="primary send"
              disabled={busy || !text.trim()}
              aria-label="Send message"
            >
              <Send />
            </button>
          </form>
        </div>
      )}
    </section>
  );
}
