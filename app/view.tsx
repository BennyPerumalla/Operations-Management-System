'use client';
import { useState, useRef, useEffect, type ReactNode } from 'react';
import {
  Copy,
  Check,
  X,
  ShieldCheck,
  ChevronLeft,
  ChevronDown,
  CircleAlert,
  Headset,
  Bot,
  Send,
  PackageCheck,
  Info,
  PhoneCall,
  RefreshCw,
  Bug,
  LoaderCircle,
  CircleCheckBig,
  RotateCcw,
} from 'lucide-react';
import { timeIST, dateIST, metrics, finished, type Diff, type Shipment } from '../domain/model';
import { priorityScore, slaState, voiceScript } from '../domain/intelligence';
import { suggested } from '../domain/samples';
import {
  eventTone,
  freezeReason,
  langTag,
  latestDiff,
  needsReview,
  statusToken,
  takeoverSince,
  type Notice,
} from './logic';

export const join = (...items: (string | undefined | false)[]) => items.filter(Boolean).join(' ');
export const duration = (n: number) => {
  const seconds = Math.round(n * 60);
  return (seconds >= 60 ? Math.floor(seconds / 60) + 'm ' : '') + (seconds % 60) + 's';
};
export type Call = (path: string, value?: object) => Promise<any>;
export type Act = (fn: () => Promise<void>) => Promise<boolean>;

export function Tag({ s }: { s: Shipment }) {
  const t = statusToken(s);
  return <span className={'tag ' + t.tone}>{t.label}</span>;
}
export function AttemptTag({ s }: { s: Shipment }) {
  const n = s.attemptNo ?? 1;
  return (
    <span className={join('tag plain', n > 1 && 'strong')} title={`Delivery attempt ${n}`}>
      Att {n}
    </span>
  );
}
export function SlaTag({ s }: { s: Shipment }) {
  const sla = slaState(s);
  if (!sla) return null;
  return (
    <span className={'sla ' + sla.level} title="Time left to resolve (2-hour pilot target)">
      {sla.label}
    </span>
  );
}
export function Kbd({ children }: { children: ReactNode }) {
  return <kbd aria-hidden>{children}</kbd>;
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

// Two clicks for anything that cannot be undone.
export function ConfirmButton({
  onConfirm,
  confirmText,
  className,
  disabled,
  label,
  children,
}: {
  onConfirm: () => void;
  confirmText: string;
  className: string;
  disabled?: boolean;
  label?: string;
  children: ReactNode;
}) {
  const [armed, arm] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(() => arm(false), 4000);
    return () => clearTimeout(timer);
  }, [armed]);
  return (
    <button
      type="button"
      className={armed ? 'danger' : className}
      aria-label={armed ? confirmText : label}
      disabled={disabled}
      onBlur={() => arm(false)}
      onClick={() => {
        if (armed) onConfirm();
        arm(!armed);
      }}
    >
      {armed ? confirmText : children}
    </button>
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
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      // mousedown, not click: selecting text and releasing outside must not close the dialog.
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="modal">
        <div className="bar modalHead">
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
        <ChevronDown size={14} />
      </span>
    </label>
  );
}

export function ErrorNotice({
  notice,
  dismiss,
  retry,
  busy,
}: {
  notice: Notice;
  dismiss: () => void;
  retry?: () => void;
  busy?: boolean;
}) {
  const [left, setLeft] = useState(notice.retryAfter || 0);
  useEffect(() => {
    setLeft(notice.retryAfter || 0);
    if (!notice.retryAfter) return;
    const until = Date.now() + notice.retryAfter * 1000;
    const timer = setInterval(() => {
      const next = Math.max(0, Math.ceil((until - Date.now()) / 1000));
      setLeft(next);
      if (!next) clearInterval(timer);
    }, 500);
    return () => clearInterval(timer);
  }, [notice]);
  return (
    <div className="alert" role="alert">
      <CircleAlert size={16} />
      <div className="alertText">
        <b>
          {notice.title}
          {notice.status > 0 && <span className="httpCode">HTTP {notice.status}</span>}
        </b>
        <span>{notice.message}</span>
      </div>
      {retry && notice.retryable && (
        <button type="button" className="outline" disabled={busy || left > 0} onClick={retry}>
          <RotateCcw size={13} />
          {left > 0 ? `Retry in ${left}s` : 'Retry'}
        </button>
      )}
      <button type="button" className="icon sm" onClick={dismiss} aria-label="Dismiss">
        <X />
      </button>
    </div>
  );
}

export function Skeleton({ rows = 6, label = 'Loading' }: { rows?: number; label?: string }) {
  return (
    <div className="skeletons" role="status" aria-label={label}>
      {Array.from({ length: rows }, (_, i) => (
        <div className="skeletonRow" key={i}>
          <i style={{ width: 46 + ((i * 17) % 34) + '%' }} />
          <i style={{ width: 30 + ((i * 23) % 40) + '%' }} />
        </div>
      ))}
    </div>
  );
}
export function InboxSkeleton() {
  return (
    <>
      <div className="stats" aria-hidden>
        {Array.from({ length: 7 }, (_, i) => (
          <div className="metric" key={i}>
            <i className="bone" style={{ width: '60%' }} />
            <i className="bone tall" style={{ width: '40%' }} />
          </div>
        ))}
      </div>
      <div className="desk contentbox">
        <section className="queue">
          <Skeleton rows={9} label="Opening workspace" />
        </section>
        <section className="conversation">
          <Skeleton rows={4} label="Loading conversation" />
        </section>
        <aside className="details">
          <Skeleton rows={6} label="Loading shipment" />
        </aside>
      </div>
    </>
  );
}

export function Stats({ items }: { items: Shipment[] }) {
  const m = metrics(items);
  const cells: [string, string | number, string, string, string?][] = [
    ['Active', m.active, `of ${m.total}`, 'Open cases still being worked'],
    ['Review', items.filter(needsReview).length, 'frozen', 'Writes held for an operator', 'review'],
    ['Contacted', m.contacted, '', 'Shipments with an opening message'],
    ['Rescued', m.rate + '%', `${m.rescued} of ${m.contacted}`, 'Non-RTO verified or delivered, divided by contacted', 'rescued'],
    ['RTO', m.returns, 'returned', 'Customer-confirmed returns', 'rto'],
    ['Opted out', m.optedOut, 'STOP', 'Customers who sent STOP', 'optout'],
    ['Avg. resolution', m.resolved ? duration(m.mean) : '—', `${m.resolved} ${m.resolved === 1 ? 'case' : 'cases'}`, 'NDR received to verified carrier update'],
  ];
  return (
    <dl className="stats">
      {cells.map(([title, value, note, hint, tone]) => (
        <div className={join('metric', tone)} title={hint} key={title}>
          <dt>{title}</dt>
          <dd>
            <b>{value}</b>
            {note && <small>{note}</small>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function DiffRows({ diff }: { diff: Diff[] }) {
  return (
    <dl className="diff">
      {diff.map((d) => (
        <div key={d.field}>
          <dt>{d.field}</dt>
          <dd>
            {d.before === d.after ? (
              <span lang={langTag(d.after)}>{d.after} (unchanged)</span>
            ) : (
              <>
                <del lang={langTag(d.before || '')}>{d.before || 'None'}</del>
                <span className="srOnly"> changed to </span>
                <ins lang={langTag(d.after)}>{d.after}</ins>
              </>
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function Timeline({ s }: { s: Shipment }) {
  return (
    <ol className="timeline">
      {s.events
        .slice()
        .reverse()
        .map((e, i) => (
          <li key={s.events.length - i} className={eventTone(e.label)}>
            <time>
              {timeIST(e.at)}
              {dateIST(e.at) !== dateIST(Date.now()) && <span>{dateIST(e.at)}</span>}
            </time>
            <div>
              <div className="eventLabel">{e.label}</div>
              {e.note && <small>{e.note}</small>}
              {e.diff && <DiffRows diff={e.diff} />}
            </div>
          </li>
        ))}
    </ol>
  );
}

export function Evidence({ s }: { s: Shipment }) {
  const c = s.verified || s.draft;
  if (!c) return null;
  const diff = latestDiff(s);
  return (
    <section className={join('change', s.verified ? 'rescued' : s.status === 'Review' ? 'review' : 'live')}>
      <div className="bar">
        <h3>{s.verified ? 'Verified change' : 'Proposed change'}</h3>
        <span className="mono">
          {c.kind} v{s.version}
        </span>
      </div>
      {diff ? <DiffRows diff={diff} /> : <p>{c.detail}</p>}
      <small>
        {s.verified
          ? s.source === 'tms'
            ? 'Read back from the live TMS'
            : 'Matched in the demo ledger'
          : s.status === 'Review'
            ? 'Held. Not confirmed on the carrier side.'
            : s.signed
              ? 'Checking the carrier record'
              : 'Nothing is written until the customer says yes'}
      </small>
    </section>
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
  const on = s.currentAddress;
  const rows: [string, ReactNode][] = [
    ['Brand', s.brand],
    ['COD value', '₹' + s.amount.toLocaleString('en-IN')],
    ['Payment', s.paymentMode || 'COD'],
    ['Reason', s.reason],
    ['Attempt', s.attemptNo ?? 1],
    ['Language', s.lang],
    ['Address', [on?.line1, on?.landmark && `near ${on.landmark}`].filter(Boolean).join(', ') || 'Not on file'],
    ['City / PIN', [s.city, on?.pincode].filter(Boolean).join(' ')],
    [
      'Priority',
      finished(s) ? 'Closed' : <span title={p.reasons.join(' · ')}>{`${p.level} (${p.score})`}</span>,
    ],
  ];
  return (
    <aside className="details" aria-label="Shipment details">
      <div className="bar detailsHead">
        <strong className="mono">{s.awb}</strong>
        <CopyButton value={s.awb} label="Copy AWB" />
        <span className={join('sourceTag', s.source === 'tms' && 'live')}>
          {s.source === 'tms' ? 'Live TMS' : 'Demo'}
        </span>
        <button
          type="button"
          className="icon sm mobileOnly"
          aria-label="Close details"
          onClick={close}
        >
          <X />
        </button>
      </div>
      <dl className="kv">
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
        {s.paymentLink && (
          <div>
            <dt>Pay link</dt>
            <dd className="withCopy">
              <span className="mono clip">{s.paymentLink}</span>
              <CopyButton value={s.paymentLink} label="Copy payment link" />
            </dd>
          </div>
        )}
      </dl>
      {s.riskWarning && (
        <p className="riskBox">
          <b>Repeat-failure risk.</b> {s.riskWarning}
        </p>
      )}
      <Evidence s={s} />
      <div className="detailActions">
        {s.source === 'tms' && (
          <button type="button" className="outline" disabled={busy} onClick={refreshTms}>
            <RefreshCw size={14} />
            Sync from TMS
          </button>
        )}
        {s.source !== 'tms' && s.status === 'Updated' && !s.delivered && (
          <button type="button" className="outline" disabled={busy} onClick={scan}>
            <PackageCheck size={14} />
            Record delivery scan
          </button>
        )}
        {!finished(s) && !s.optedOut && !s.voiceCall && (
          <button type="button" className="outline" disabled={busy} onClick={triggerVoice}>
            <PhoneCall size={14} />
            Voice call
          </button>
        )}
        <button type="button" className="outline" disabled={busy} onClick={createRegression}>
          <Bug size={14} />
          Regression test
        </button>
      </div>
      {s.voiceCall && (
        <details className="voiceStatus">
          <summary>
            Voice {s.voiceCall.status} <span className="mono">{s.voiceCall.id}</span>
          </summary>
          <p lang={langTag(voiceScript(s))}>{voiceScript(s)}</p>
        </details>
      )}
      <div className="bar timelineHead">
        <h3>Audit timeline</h3>
        <span className="counter">{s.events.length}</span>
      </div>
      <Timeline s={s} />
    </aside>
  );
}

export function ChatLog({ s, sending }: { s: Shipment; sending?: boolean }) {
  const log = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [s.id, s.messages.length]);
  return (
    <div className="chatlog" ref={log}>
      <div className="stream" aria-live="polite">
        {s.messages.map((m, i) => {
          const pending = sending && i === s.messages.length - 1;
          return (
            <div key={i} className={join('line', m.role, pending && 'pending')}>
              {(i === 0 || dateIST(s.messages[i - 1].at) !== dateIST(m.at)) && (
                <span className="dayLabel">
                  {dateIST(m.at) === dateIST(Date.now()) ? 'Today' : dateIST(m.at)}
                </span>
              )}
              <div className="bubble">
                <div className="bubbleHeader">
                  <b>{m.role === 'agent' ? 'Relay agent' : m.role === 'operator' ? 'Operator' : 'Customer'}</b>
                  <time>{pending ? 'Sending…' : timeIST(m.at)}</time>
                </div>
                <div lang={langTag(m.text)}>{m.text}</div>
              </div>
            </div>
          );
        })}
        {s.messages.length === 0 && (
          <span className="dayLabel">
            {s.optedOut ? 'No messages: customer opted out on another shipment' : 'No messages: language needs review'}
          </span>
        )}
      </div>
    </div>
  );
}

function stateLine(s: Shipment): { tone: string; title: string; text: string } {
  const tone = statusToken(s).tone;
  if (s.status === 'Human') {
    const since = takeoverSince(s);
    return {
      tone,
      title: 'Takeover active — bot paused',
      text: `${since ? `Since ${timeIST(since)}. ` : ''}No automatic replies or carrier writes.`,
    };
  }
  if (s.status === 'Review') return { tone, title: 'Frozen for review', text: freezeReason(s) };
  if (s.status === 'Stopped')
    return { tone, title: 'Opted out', text: 'Messages, reminders and calls are suppressed for this phone.' };
  if (s.status === 'Verifying')
    return { tone, title: 'Verifying', text: 'Reading the carrier record back before confirming.' };
  if (s.status === 'Confirming')
    return { tone, title: `Waiting for yes on v${s.version}`, text: s.draft?.detail || '' };
  if (s.status === 'Returned')
    return { tone, title: 'RTO confirmed', text: 'The customer approved the return.' };
  if (s.status === 'Closed')
    return {
      tone,
      title: s.delivered ? 'Delivered' : 'Closed',
      text: s.delivered
        ? 'Delivery scan received. No rescue needed.'
        : s.closedByOperator
          ? 'Resolved by an operator. No carrier write.'
          : 'Closed politely. No carrier write.',
    };
  if (s.status === 'Updated')
    return {
      tone,
      title: 'Carrier record verified',
      text: s.optedOut
        ? 'Customer has since opted out. No further messages.'
        : s.delivered
          ? 'Delivery confirmed.'
          : s.source === 'tms'
            ? s.verified?.detail || ''
            : `${s.verified?.detail || ''} · awaiting delivery scan`,
    };
  return {
    tone,
    title: s.status === 'Waiting' ? 'Waiting for customer' : 'Bot active',
    text: s.voiceCall
      ? `Voice call ${s.voiceCall.status}.`
      : s.reminded
        ? 'Reminder sent. Voice call is the next step.'
        : 'Nothing is written until the customer confirms.',
  };
}

export function Conversation({
  s,
  back,
  more,
  busy,
  sending,
  slow,
  submit,
  toggle,
  resolve,
  reopen,
  draft,
  saveDraft,
  error,
}: {
  s: Shipment;
  back: () => void;
  more: () => void;
  busy: boolean;
  sending: boolean;
  slow: boolean;
  submit: (text: string, human: boolean) => Promise<boolean>;
  toggle: () => void;
  resolve: () => void;
  reopen: () => void;
  draft: string;
  saveDraft: (text: string) => void;
  error?: (retry: () => void) => ReactNode;
}) {
  const [text, set] = useState(draft);
  const [customer, asCustomer] = useState(false);
  const taken = s.status === 'Human';
  const human = taken && !customer;
  const locked = finished(s) || s.status === 'Verifying';
  const state = stateLine(s);
  const write = (t: string) => {
    set(t);
    saveDraft(t);
  };
  const send = async (t: string, typed = true) => {
    const value = t.trim();
    if (!value || busy) return;
    // Clear at once; the preview bubble shows the text. Put it back if the server refuses it.
    if (typed) write('');
    if (!(await submit(value, human)) && typed) {
      saveDraft(value);
      set((now) => now || value);
    }
  };
  const quick = taken || s.status === 'Review' ? [] : suggested(s);

  return (
    <section className={join('conversation', taken && 'isTaken')} aria-label={`Conversation with ${s.name}`}>
      <header className="person">
        <button type="button" aria-label="Back to inbox" className="icon back" onClick={back}>
          <ChevronLeft />
        </button>
        <div className="personName">
          <h2>{s.name}</h2>
          <div>
            {s.lang} · {s.brand} · <span className="mono">{s.awb}</span>
          </div>
        </div>
        {!locked && (
          <>
            <button
              type="button"
              className={taken ? 'primary takeoverBtn' : 'outline'}
              disabled={busy}
              onClick={() => {
                asCustomer(false);
                toggle();
              }}
            >
              {taken ? <Bot size={14} /> : <Headset size={14} />}
              {taken ? 'Resume bot' : 'Take over'}
              <Kbd>T</Kbd>
            </button>
            <button
              type="button"
              className="outline"
              disabled={busy}
              onClick={resolve}
              title="Close this case without a carrier write"
            >
              <CircleCheckBig size={14} />
              Resolve
              <Kbd>E</Kbd>
            </button>
          </>
        )}
        {s.status === 'Closed' && s.closedByOperator && (
          <button type="button" className="outline" disabled={busy} onClick={reopen}>
            <RotateCcw size={14} />
            Reopen
          </button>
        )}
        <button type="button" className="icon mobileOnly" onClick={more} aria-label="Shipment details">
          <Info />
        </button>
      </header>
      <div className={'stateLine ' + state.tone} role="status">
        <b>{state.title}</b>
        <span>{state.text}</span>
      </div>
      <ChatLog s={s} sending={sending} />
      {error?.(() => void send(text))}
      {slow && (
        <div className="slowNote" role="status">
          <LoaderCircle size={14} className="spin" />
          Still working. TMS calls are limited to 28 a minute, so this can take up to a minute.
        </div>
      )}
      {locked ? (
        <div className="closed">
          <ShieldCheck size={15} />
          {s.status === 'Verifying' ? 'Locked while the carrier record is checked' : 'This conversation is closed'}
        </div>
      ) : (
        <div className={join('compose', human && 'operatorMode')}>
          {taken ? (
            <div className="segmented" role="group" aria-label="Reply as">
              <button type="button" className={human ? 'on' : ''} aria-pressed={human} onClick={() => asCustomer(false)}>
                Reply as operator
              </button>
              <button type="button" className={human ? '' : 'on'} aria-pressed={!human} onClick={() => asCustomer(true)}>
                Simulate customer
              </button>
            </div>
          ) : s.status === 'Review' ? (
            <p className="composeHint">Take over to reply. Text sent now is recorded as the customer.</p>
          ) : (
            quick.length > 0 && (
              <div className="suggest" role="group" aria-label="Simulated customer replies">
                {quick.map((t) => (
                  <button type="button" key={t} lang={langTag(t)} disabled={busy} onClick={() => void send(t, false)}>
                    {t}
                  </button>
                ))}
              </div>
            )
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void send(text);
            }}
          >
            <input
              id="reply"
              maxLength={500}
              value={text}
              autoComplete="off"
              aria-label={human ? 'Reply as operator' : 'Reply as customer'}
              onChange={(e) => write(e.target.value)}
              onKeyDown={(e) => {
                // Enter while composing Hindi or Tamil picks a candidate; it must not send.
                if (e.key === 'Enter' && e.nativeEvent.isComposing) e.preventDefault();
              }}
              placeholder={human ? 'Reply as operator' : 'Simulate a customer message'}
            />
            <button
              type="submit"
              className="primary send"
              disabled={busy || !text.trim()}
              aria-label="Send message"
            >
              {sending ? <LoaderCircle className="spin" /> : <Send />}
            </button>
          </form>
        </div>
      )}
    </section>
  );
}
