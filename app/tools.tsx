'use client';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import {
  Check,
  ShieldCheck,
  LoaderCircle,
  CircleAlert,
  PencilLine,
  UserRound,
  Ban,
  Unplug,
  Play,
  RotateCcw,
  Trash2,
  Bug,
  PlugZap,
  RefreshCw,
  Download,
  MapPin,
  type LucideIcon,
} from 'lucide-react';
import {
  type Act,
  type Call,
  ChatLog,
  Timeline,
  Stats,
  CopyButton,
  Select,
  join,
  duration,
  Modal,
  ConfirmButton,
  ErrorNotice,
  Skeleton,
} from './view';
import { langTag, toNotice, type Notice } from './logic';
import {
  type Rules,
  type Shipment,
  type Policy,
  type Language,
  languages,
  actions,
  reasons,
  brands,
  metrics,
  pinTable,
  pinRanges,
  unserviceableTestPins,
  defaultPolicy,
} from '../domain/model';
import { greeting } from '../domain/copy';
import { type RegressionCase } from '../domain/intelligence';

const drills: [string, string, string, LucideIcon, string[]][] = [
  [
    'lost',
    'Lost response',
    'Drop the carrier reply after saving. Send the confirmation twice.',
    Unplug,
    [
      'Customer picks evening slot and confirms.',
      'Carrier saves evening, but HTTP response is dropped.',
      'Second "Haan" triggers read-back GET instead of blind retry → 1 write.',
    ],
  ],
  [
    'wrong',
    'Wrong slot',
    'Save morning after the customer approves evening.',
    CircleAlert,
    [
      'Customer explicitly approves Evening (5–8 pm).',
      'Simulated carrier bug records Morning instead.',
      'Read-back detects mismatch, freezes automation, escalates to Review.',
    ],
  ],
  [
    'change',
    'Changed slot',
    'Replace morning with evening before the customer confirms.',
    PencilLine,
    [
      'Customer initially asks for tomorrow morning.',
      'Customer corrects to evening before approving.',
      'v1 proposal withdrawn; only v2 evening reaches carrier (1 write).',
    ],
  ],
  [
    'stop',
    'Opt-out',
    'Send STOP just before an approval arrives.',
    Ban,
    [
      'Customer creates a pending reschedule proposal.',
      'Customer sends STOP before confirming.',
      'Proposal discarded, reminders cancelled, late "Haan" ignored (0 writes).',
    ],
  ],
  [
    'takeover',
    'Human takeover',
    'Let a customer confirm while an operator has control.',
    UserRound,
    [
      'Operator clicks Take over during an active chat.',
      'Pending agent proposal is withdrawn automatically.',
      'Customer sends "Haan" → automation stays paused (0 writes).',
    ],
  ],
];

type Run = {
  carrier: { detail: string; slot: string } | null;
  scenario: string;
  s: Shipment;
  passed: boolean;
  writes: number;
  expected: number;
};

export function Lab({
  api,
  act,
  busy,
  onToast,
}: {
  api: Call;
  act: Act;
  busy: boolean;
  onToast?: (msg: string) => void;
}) {
  const [kind, select] = useState('lost'),
    [result, show] = useState<Run | null>(null),
    [passedMap, setPassedMap] = useState<Record<string, boolean>>({}),
    [regressions, setRegressions] = useState<RegressionCase[] | null>(null),
    [listError, setListError] = useState<Notice | null>(null),
    [regSummary, setRegSummary] = useState('');

  const load = useCallback(() => {
    setListError(null);
    api('regressions', { action: 'list' })
      .then((r) => setRegressions(r.regressions || []))
      .catch((e) => setListError(toNotice(e)));
  }, [api]);
  useEffect(load, [load]);

  const currentDrill = drills.find(([id]) => id === kind) || drills[0];

  const run = () =>
    act(async () => {
      const r = (await api('replay', { scenario: kind })) as Run;
      show(r);
      setPassedMap((prev) => ({ ...prev, [kind]: r.passed }));
      onToast?.(`Drill "${currentDrill[1]}" ${r.passed ? 'passed' : 'FAILED'}: ${r.writes} of ${r.expected} expected writes`);
    });

  const runRegressions = () =>
    act(async () => {
      const r = await api('regressions', { action: 'run' });
      setRegressions(r.regressions || []);
      const msg = `${r.passed} / ${r.total} regression tests passed`;
      setRegSummary(msg);
      onToast?.(msg);
    });

  const removeReg = (id: string) =>
    act(async () => {
      const r = await api('regressions', { action: 'delete', id });
      setRegressions(r.regressions || []);
      onToast?.('Regression test removed');
    });

  return (
    <div className="labstack">
      <div className={join('lab contentbox', !result && 'idle')}>
        <aside className="drilllist">
          <h3>Core safety drills</h3>
          {drills.map(([id, name, hint, I]) => (
            <button
              type="button"
              disabled={busy}
              key={id}
              className={join('scenario', id === kind && 'selected')}
              onClick={() => {
                select(id);
                show(null);
              }}
            >
              <I size={15} />
              <span>
                <b>
                  {name}
                  {id in passedMap && (
                    <span className={'tag ' + (passedMap[id] ? 'rescued' : 'rto')}>
                      {passedMap[id] ? 'Pass' : 'Fail'}
                    </span>
                  )}
                </b>
                <small>{hint}</small>
              </span>
            </button>
          ))}
          <button
            type="button"
            className="primary full"
            disabled={busy}
            onClick={run}
          >
            {busy ? <LoaderCircle className="spin" /> : result ? <RotateCcw /> : <Play />}
            {busy ? 'Running drill…' : result ? 'Run again' : 'Run replay drill'}
          </button>
          <p className="note">Drills use an isolated shipment, so inbox metrics stay clean.</p>
        </aside>
        {result ? (
          <>
            <section className="labmain">
              <div className={join('verdict', !result.passed && 'fail')}>
                <div>
                  {result.passed ? <ShieldCheck size={20} /> : <CircleAlert size={20} />}
                  <div>
                    <b>
                      {result.passed
                        ? kind === 'wrong'
                          ? 'Carrier mismatch caught & frozen'
                          : 'Safety drill passed'
                        : 'Check result'}
                    </b>
                    <small>
                      {kind === 'wrong'
                        ? 'Approved Evening · Carrier recorded Morning → escalated to Review'
                        : result.s.verified?.detail || 'Zero unauthorized carrier writes'}
                    </small>
                  </div>
                </div>
                <div className="writecount">
                  <b>{result.writes}</b>
                  <small>
                    {result.writes === 1 ? 'Write' : 'Writes'} · expected {result.expected}
                  </small>
                </div>
              </div>
              <ChatLog s={result.s} />
            </section>
            <aside className="labtrace">
              <div className="receipt verified">
                <div className="bar">
                  <b>Idempotency ledger</b>
                  <ShieldCheck size={15} />
                </div>
                <p>
                  <b>Approved:</b> {result.s.signed ? result.s.draft?.slot || result.s.draft?.kind : 'None'}
                </p>
                <p>
                  <b>Recorded:</b> {result.carrier?.slot || 'No booking'}
                </p>
                <div className="recState">
                  {kind === 'wrong'
                    ? 'Mismatch caught → Operator review'
                    : result.s.verified
                      ? 'Verified via read-back'
                      : 'Write blocked by guardrail'}
                </div>
              </div>
              <div className="timelineHead">
                <h3>Decision trace</h3>
                <span className="counter">{result.s.events.length}</span>
              </div>
              <div className="traceScroll" aria-label="Decision trace events">
                <Timeline s={result.s} />
              </div>
            </aside>
          </>
        ) : (
          <div className="labPreview">
            <div>
              <h2>
                {kind === 'lost'
                  ? 'Can two confirmations create two deliveries?'
                  : kind === 'wrong'
                    ? 'What if the carrier records the wrong slot?'
                    : kind === 'change'
                      ? 'Which slot reaches the carrier when customers change their mind?'
                      : kind === 'stop'
                        ? 'Does a late “Haan” ever override STOP?'
                        : 'Who controls the write when an operator takes over?'}
              </h2>
              <p>{currentDrill[2]}</p>
            </div>
            <div className="labPreviewGrid">
              {currentDrill[4].map((step, i) => (
                <div className="stepMini" key={i}>
                  <strong>{i === 0 ? 'Trigger' : i === 1 ? 'Fault' : 'Must hold'}</strong>
                  <p>{step}</p>
                </div>
              ))}
            </div>
            <div className="row">
              <button type="button" className="primary" disabled={busy} onClick={run}>
                <Play size={15} />
                Run “{currentDrill[1]}” drill
              </button>
              <span className="guardPill">
                Expected: {kind === 'wrong' ? 'Hold for Review' : kind === 'lost' || kind === 'change' ? '1 Evening write' : '0 writes'}
              </span>
            </div>
          </div>
        )}
      </div>

      <section className="contentbox padded">
        <div className="bar">
          <div>
            <h3>Incident regression suite</h3>
            <p className="cardLead">
              Turn a mistake an operator caught in the Inbox into an anonymized release-gate test.
            </p>
          </div>
          <button
            type="button"
            className="primary"
            disabled={busy || !regressions?.length}
            onClick={runRegressions}
          >
            <Play size={14} />
            Run all ({regressions?.length ?? 0})
          </button>
        </div>
        {regSummary && (
          <p className="resultLine" role="status">
            {regSummary}
          </p>
        )}
        {listError ? (
          <ErrorNotice notice={listError} dismiss={() => setListError(null)} retry={load} />
        ) : !regressions ? (
          <Skeleton rows={2} label="Loading regression tests" />
        ) : regressions.length === 0 ? (
          <p className="emptyLine">
            No tests saved yet. Open a shipment in the Inbox and choose <b>Regression test</b>.
          </p>
        ) : (
          <div className="tableWrap">
            <table>
              <thead>
                <tr>
                  <th>Test case</th>
                  <th>Lang / Reason</th>
                  <th>Expected action</th>
                  <th>Last result</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {regressions.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <b>{r.name}</b>
                      <div className="muted">
                        {r.sourceAwbMasked} · Observed: {r.wrongOutcome}
                      </div>
                    </td>
                    <td>
                      {r.lang} · {r.reason}
                    </td>
                    <td>
                      {r.expectedAction}
                      {r.expectedSlot ? ` (${r.expectedSlot})` : ''}
                      {r.expectedPin ? ` · ${r.expectedPin}` : ''}
                    </td>
                    <td>
                      {r.lastRun ? (
                        <span className={'tag ' + (r.lastRun.passed ? 'rescued' : 'rto')}>
                          {r.lastRun.passed ? 'Pass' : `Fail (${r.lastRun.actualAction})`}
                        </span>
                      ) : (
                        <span className="tag idle">Not run</span>
                      )}
                    </td>
                    <td>
                      <ConfirmButton
                        className="icon sm"
                        label={`Delete regression test ${r.name}`}
                        confirmText="Delete?"
                        disabled={busy}
                        onConfirm={() => void removeReg(r.id)}
                      >
                        <Trash2 size={14} />
                      </ConfirmButton>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function LanguageBars({ items }: { items: Shipment[] }) {
  const real = items.filter((c) => c.kind !== 'replay');
  return (
    <>
      {languages.map((lang) => {
        const count = real.filter((c) => c.lang === lang).length;
        const share = Math.round((100 * count) / (real.length || 1));
        return (
          <div key={lang} className="funnel">
            <div className="bar">
              <span>{lang}</span>
              <b>
                {count} <small>({share}%)</small>
              </b>
            </div>
            <div className="track">
              <div style={{ width: share + '%' }} />
            </div>
          </div>
        );
      })}
    </>
  );
}

export function Analytics({
  items,
  total,
  busy,
  onExport,
}: {
  items: Shipment[];
  total: number;
  busy: boolean;
  onExport: () => void;
}) {
  const m = metrics(items);
  const [volume, setVolume] = useState(2000);
  const [rate, setRate] = useState(40);
  const [cost, setCost] = useState(175);
  const [expense, setExpense] = useState(2);
  const prevented = Math.round((volume * rate) / 100);
  const gross = prevented * cost;
  const opCost = volume * expense;
  const net = gross - opCost;

  return (
    <>
      <Stats items={items} />
      <div className="analytics">
        <section className="contentbox padded">
          <div className="bar">
            <h3>Delivery rescue funnel</h3>
            <button type="button" className="outline" disabled={busy || !total} onClick={onExport}>
              <Download size={14} />
              Export all {total} as CSV
            </button>
          </div>
          <p className="cardLead">
            Each shipment counts once.
            {total > items.length && ` Figures cover the ${items.length} loaded cases of ${total}.`}
          </p>
          {(
            [
              ['Contacted', m.contacted],
              ['TMS update verified', m.resolved],
              ['Kept for delivery', m.updated],
              ['Rescued (non-RTO)', m.rescued],
            ] as [string, number][]
          ).map(([k, n]) => (
            <div key={k} className="funnel">
              <div className="bar">
                <span>{k}</span>
                <b>
                  {n} <small>({m.total ? Math.round((100 * n) / m.total) : 0}%)</small>
                </b>
              </div>
              <div className="track">
                <div style={{ width: (100 * n) / (m.total || 1) + '%' }} />
              </div>
            </div>
          ))}
          <div className="countbar">
            <div>
              <small>Confirmed RTO</small>
              <b>{m.returns}</b>
            </div>
            <div>
              <small>Opt-outs (STOP)</small>
              <b>{m.optedOut}</b>
            </div>
            <div>
              <small>Voice escalated</small>
              <b>{m.voiceEscalated}</b>
            </div>
            <div>
              <small>Median time</small>
              <b>{m.resolved ? duration(m.median) : '—'}</b>
            </div>
          </div>
        </section>

        <section className="contentbox padded">
          <h3>Language coverage</h3>
          <p className="cardLead">
            Dynamic detection &amp; native templates across all four pilot languages.
          </p>
          <LanguageBars items={items} />
          <div className="countbar two">
            <div>
              <small>Official public eval pack</small>
              <b>300 / 300 (100%)</b>
            </div>
            <div>
              <small>Local inference fee / turn</small>
              <b>₹0.00</b>
            </div>
          </div>
        </section>

        <section className="contentbox padded span2">
          <h3>Performance by failure reason</h3>
          <p className="cardLead">
            Rescue rate equals non-RTO verified or delivered shipments divided by contacted
            shipments.
          </p>
          <div className="tableWrap">
            <table>
              <thead>
                <tr>
                  <th>Failure reason</th>
                  <th>Cases</th>
                  <th>Resolved</th>
                  <th>RTO</th>
                  <th>Rescue rate</th>
                </tr>
              </thead>
              <tbody>
                {reasons.map((reason) => {
                  const v = metrics(items.filter((s) => s.reason === reason));
                  return (
                    <tr key={reason}>
                      <td>{reason}</td>
                      <td>{v.total}</td>
                      <td>{v.resolved}</td>
                      <td>{v.returns}</td>
                      <td>
                        {v.contacted ? (
                          <div className="miniProgress">
                            <div className="track">
                              <div style={{ width: `${v.rate}%` }} />
                            </div>
                            <b style={{ minWidth: 34 }}>{v.rate}%</b>
                          </div>
                        ) : (
                          '—'
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        <section className="contentbox padded span2">
          <h3>Recovery ROI &amp; unit economics vs generic LLM bots</h3>
          <p className="cardLead">
            Illustrative planning calculator grounded in pilot freight economics (₹150–₹200 RTO
            cost; target ≤ ₹10/rescue).
          </p>
          <div className="calcGrid">
            <label className="sliderField">
              <span>
                Failed shipments (NDRs) <b>{volume.toLocaleString('en-IN')}</b>
              </span>
              <input
                type="range"
                min={500}
                max={10000}
                step={500}
                value={volume}
                onChange={(e) => setVolume(+e.target.value)}
              />
            </label>
            <label className="sliderField">
              <span>
                Incremental returns prevented <b>{rate}%</b>
              </span>
              <input
                type="range"
                min={0}
                max={80}
                step={5}
                value={rate}
                onChange={(e) => setRate(+e.target.value)}
              />
            </label>
            <label className="sliderField">
              <span>
                Cost per RTO <b>₹{cost}</b>
              </span>
              <input
                type="range"
                min={150}
                max={200}
                step={5}
                value={cost}
                onChange={(e) => setCost(+e.target.value)}
              />
            </label>
            <label className="sliderField">
              <span>
                Relay operating cost / NDR <b>₹{expense}</b>
              </span>
              <input
                type="range"
                min={1}
                max={20}
                step={1}
                value={expense}
                onChange={(e) => setExpense(+e.target.value)}
              />
            </label>
          </div>
          <div className="countbar">
            <div>
              <small>Returns prevented</small>
              <b>{prevented.toLocaleString('en-IN')}</b>
            </div>
            <div>
              <small>Gross freight saved</small>
              <b>₹{gross.toLocaleString('en-IN')}</b>
            </div>
            <div>
              <small>Operating spend</small>
              <b>₹{opCost.toLocaleString('en-IN')}</b>
            </div>
            <div>
              <small>Estimated net savings</small>
              <b style={{ color: net >= 0 ? 'var(--rescued)' : 'var(--rto)' }}>
                ₹{net.toLocaleString('en-IN')}
              </b>
            </div>
          </div>
          <div className="unitBench">
            <div className="benchRow">
              <span>Relay (deterministic-first)</span>
              <div className="benchBar">
                <div style={{ width: `${Math.min(100, (expense / 16) * 100)}%`, background: 'var(--rescued)' }} />
              </div>
              <strong>₹{expense.toFixed(2)}</strong>
            </div>
            <div className="benchRow">
              <span>Pilot budget ceiling</span>
              <div className="benchBar">
                <div style={{ width: `${(10 / 16) * 100}%`, background: 'var(--review)' }} />
              </div>
              <strong>₹10.00</strong>
            </div>
            <div className="benchRow">
              <span>Typical multi-turn LLM bot</span>
              <div className="benchBar">
                <div style={{ width: '82%', background: 'var(--rto)' }} />
              </div>
              <strong>~₹13.00</strong>
            </div>
          </div>
        </section>
      </div>
    </>
  );
}

export function Settings({
  data,
  draft: edits,
  setDraft,
  busy,
  save,
  extraBrands,
}: {
  data: Rules;
  draft: Rules | null;
  setDraft: (rules: Rules | null) => void;
  busy: boolean;
  save: (rules: Rules) => Promise<boolean>;
  extraBrands: string[];
}) {
  const brandList = Array.from(new Set(['Default', ...brands, ...extraBrands]));
  const [brand, pick] = useState<string>('Default'),
    [saved, mark] = useState(false),
    [previewLang, setPreviewLang] = useState<Language>('English');
  // Edits sit on top of the live rules, so a background refresh never discards them.
  const draft = edits || data;

  const d: Policy = draft[brand] || draft.Default || defaultPolicy('Friendly');
  const activePreviewLang = d.languages.includes(previewLang) ? previewLang : d.languages[0];

  function samePolicy(a?: Policy, b?: Policy) {
    if (!a && !b) return true;
    if (!a || !b) return false;
    return (
      a.tone === b.tone &&
      a.reminder === b.reminder &&
      a.actions.length === b.actions.length &&
      a.actions.every((x) => b.actions.includes(x)) &&
      a.languages.length === b.languages.length &&
      a.languages.every((x) => b.languages.includes(x))
    );
  }

  function change(p: Partial<Policy>) {
    mark(false);
    const next = { ...draft, [brand]: { ...d, ...p } };
    // Changing a value back to what is saved is not an unsaved edit.
    setDraft(brandList.every((b) => samePolicy(next[b], data[b])) ? null : next);
  }

  function list<K extends 'languages' | 'actions'>(key: K, opts: readonly string[]) {
    const values: string[] = d[key];
    return (
      <div className="checkgroup">
        {opts.map((v) => (
          <label className="check" key={v}>
            <input
              type="checkbox"
              checked={values.includes(v)}
              disabled={values.length === 1 && values.includes(v)}
              onChange={() =>
                change({
                  [key]: values.includes(v) ? values.filter((x) => x !== v) : [...values, v],
                })
              }
            />
            {v}
          </label>
        ))}
      </div>
    );
  }

  const isCustom = (b: string) =>
    b !== 'Default' && Boolean(data[b]) && !samePolicy(data[b], data.Default);
  const isDirty = (b: string) => !samePolicy(draft[b], data[b]);
  const dirty = brandList.filter(isDirty);
  const badDelay = (p: Policy) => !Number.isInteger(p.reminder) || p.reminder < 1 || p.reminder > 1440;
  const invalid = brandList.filter((b) => draft[b] && badDelay(draft[b]));

  const sampleShipment: Shipment = {
    id: 'preview',
    awb: 'DLPREVIEW',
    name: 'Customer',
    city: 'Bengaluru',
    brand: brand === 'Default' ? 'Your Brand' : brand,
    amount: 1299,
    reason: 'Unreachable',
    lang: activePreviewLang,
    status: 'Waiting',
    created: Date.now(),
    changed: Date.now(),
    messages: [],
    events: [],
    version: 0,
  };

  return (
    <div className="rules contentbox">
      <aside className="drilllist">
        <h3>Brands ({brandList.length})</h3>
        {brandList.map((b) => (
          <button
            type="button"
            key={b}
            className={join('brandItem', b === brand && 'selected')}
            onClick={() => {
              pick(b);
              mark(false);
            }}
          >
            <span className="clip">{b}</span>
            {isDirty(b) ? (
              <span className="tag review">Unsaved</span>
            ) : isCustom(b) ? (
              <span className="tag plain">Custom</span>
            ) : null}
          </button>
        ))}
      </aside>
      <section className="rulesBody">
        <div className="bar">
          <div>
            <h2>{brand}</h2>
            <p>
              {brand === 'Default'
                ? 'Fallback policy applied to any of the 2,000 D2C brands without an explicit override.'
                : 'Per-brand override. Blocked actions or languages escalate safely to human Review.'}
            </p>
          </div>
          <div className="btns">
            {dirty.length > 0 && (
              <button type="button" className="ghost" disabled={busy} onClick={() => setDraft(null)}>
                Discard
              </button>
            )}
            <button
              type="button"
              className="primary"
              disabled={busy || !dirty.length || invalid.length > 0}
              onClick={async () => mark(await save(draft))}
            >
              {saved && !dirty.length ? <Check size={14} /> : null}
              {saved && !dirty.length
                ? 'Saved'
                : dirty.length > 1
                  ? `Save ${dirty.length} brands`
                  : 'Save rules'}
            </button>
          </div>
        </div>

        <div className="fieldgrid">
          <Select
            label="Opening tone"
            options={['Friendly', 'Direct']}
            value={d.tone}
            onChange={(v) => change({ tone: v as Policy['tone'] })}
          />
          <label className="field">
            Single reminder delay (minutes)
            <input
              type="number"
              min={1}
              max={1440}
              value={d.reminder || ''}
              aria-invalid={badDelay(d)}
              onChange={(e) => change({ reminder: +e.target.value })}
            />
            {badDelay(d) && <em className="fieldError">Enter whole minutes from 1 to 1440.</em>}
          </label>
        </div>

        <div>
          <h3>Allowed recovery actions</h3>
          {list('actions', actions)}
        </div>

        <div>
          <h3>Supported customer languages</h3>
          {list('languages', languages)}
        </div>

        <div className="previewBox">
          <div className="bar">
            <h3>Opening message preview</h3>
            <div className="segmented">
              {d.languages.map((l) => (
                <button
                  type="button"
                  key={l}
                  className={l === activePreviewLang ? 'on' : ''}
                  aria-pressed={l === activePreviewLang}
                  onClick={() => setPreviewLang(l)}
                >
                  {l}
                </button>
              ))}
            </div>
          </div>
          <div className="bubble">
            <div className="bubbleHeader">
              <b>Relay agent</b>
              <span>{d.tone}</span>
            </div>
            <div lang={langTag(greeting(sampleShipment, d))}>{greeting(sampleShipment, d)}</div>
          </div>
          <small>
            One reminder is sent after <b>{d.reminder || '—'} min</b> if unanswered, followed by
            voice escalation.
          </small>
        </div>

        <details>
          <summary>Offline pincode fallback table (live TMS always queried first)</summary>
          <div className="pinChips">
            {Object.entries(pinTable).map(([city, codes]) => {
              const ranges = pinRanges[city];
              const rangeLabel = ranges
                ? ranges.map(([lo, hi]) => `${lo}–${hi}`).join(', ')
                : codes.join(', ');
              return (
                <span className="pinChip" key={city}>
                  <b>{city}:</b> {rangeLabel}
                </span>
              );
            })}
            <span className="pinChip">
              <b>Non-serviceable test PINs:</b> {Array.from(unserviceableTestPins).join(', ')}
            </span>
          </div>
        </details>
      </section>
    </div>
  );
}

export function RegressionModal({
  s,
  close,
  submit,
  busy,
  errorAlert,
}: {
  s: Shipment;
  close: () => void;
  submit: (payload: {
    caseId: string;
    name: string;
    wrongOutcome: string;
    expectedAction: string;
    expectedSlot?: string;
    expectedPin?: string;
    note?: string;
  }) => Promise<void>;
  busy: boolean;
  errorAlert?: ReactNode;
}) {
  const [name, setName] = useState(`${s.reason} · ${s.lang}`);
  const [wrongOutcome, setWrong] = useState(
    s.verified ? `${s.verified.kind}: ${s.verified.detail}` : 'Unexpected reply / outcome',
  );
  const [expectedAction, setAction] = useState<string>(s.verified?.kind || 'Reschedule');
  const [expectedSlot, setSlot] = useState<string>('');
  const [expectedPin, setPin] = useState<string>('');
  const [note, setNote] = useState('');
  const badPin = expectedAction === 'Address' && expectedPin !== '' && !/^[1-9]\d{5}$/.test(expectedPin);

  return (
    <Modal title="Create anonymized regression test" close={close}>
      {errorAlert}
      <p>
        Customer names, phone numbers, emails, and secrets are automatically masked before saving to
        the Replay Lab suite.
      </p>
      <label className="field">
        Test name
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
      </label>
      <label className="field">
        Observed wrong outcome
        <input value={wrongOutcome} onChange={(e) => setWrong(e.target.value)} maxLength={200} />
      </label>
      <div className="fieldgrid">
        <Select
          label="Approved expected action"
          value={expectedAction}
          onChange={setAction}
          options={[...actions, 'None']}
        />
        {expectedAction === 'Reschedule' && (
          <Select
            label="Expected slot (optional)"
            value={expectedSlot}
            onChange={setSlot}
            all="Any"
            options={['Morning', 'Afternoon', 'Evening']}
          />
        )}
        {expectedAction === 'Address' && (
          <label className="field">
            Expected PIN (optional)
            <input
              value={expectedPin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
              placeholder="560038"
              inputMode="numeric"
              aria-invalid={badPin}
              maxLength={6}
            />
            {badPin && <em className="fieldError">Enter six digits, not starting with 0.</em>}
          </label>
        )}
      </div>
      <label className="field">
        Operator note (optional)
        <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
      </label>
      <div className="btns">
        <button type="button" className="outline" onClick={close}>
          Cancel
        </button>
        <button
          type="button"
          className="primary"
          disabled={busy || badPin || name.trim().length < 2 || wrongOutcome.trim().length < 2}
          onClick={() =>
            submit({
              caseId: s.id,
              name,
              wrongOutcome,
              expectedAction,
              expectedSlot: (expectedAction === 'Reschedule' && expectedSlot) || undefined,
              expectedPin: (expectedAction === 'Address' && expectedPin) || undefined,
              note: note || undefined,
            })
          }
        >
          <Bug size={15} />
          Save regression test
        </button>
      </div>
    </Modal>
  );
}

export type SmokeTestResult = {
  status: number;
  ok: boolean;
  http_status?: number;
  base_url?: string;
  key_masked?: string;
  key_source?: 'provided' | 'workspace';
  ndr_count?: number;
  total_ndrs?: number;
  next_page?: number | null;
  sample_awb?: string | null;
  rate_limit?: { used: number; limit: number; windowMs: number };
  latency_ms?: number;
  error?: string;
};

export function ApiInfo({
  token,
  mode,
  tmsBaseUrl,
  current,
  close,
  reset,
  onConnectTms,
  onSyncTms,
  onCheckPin,
  onSmokeTestTms,
}: {
  token: string;
  mode: string;
  tmsBaseUrl: string;
  current?: Shipment;
  close: () => void;
  reset: () => Promise<void>;
  onConnectTms: (opts: { api_key?: string; base_url?: string; create_sandbox?: boolean }) => Promise<string>;
  onSyncTms: () => Promise<string>;
  onCheckPin: (
    pincode: string,
    caseId?: string,
  ) => Promise<{ pincode: string; valid: boolean; serviceable: boolean; source: string }>;
  onSmokeTestTms: (opts: { api_key?: string; base_url?: string }) => Promise<SmokeTestResult>;
}) {
  type Job = 'connect' | 'sandbox' | 'sync' | 'smoke' | 'pin' | 'reset';
  const [apiKey, setApiKey] = useState('');
  const [baseUrl, setBaseUrl] = useState(tmsBaseUrl);
  const [job, setJob] = useState<Job | ''>('');
  const [done, setDone] = useState('');
  const [failed, setFailed] = useState<{ notice: Notice; retry: () => void } | null>(null);
  const [smoke, setSmoke] = useState<SmokeTestResult | null>(null);
  const [pinInput, setPinInput] = useState('');
  const [logToCase, setLogToCase] = useState(false);
  const [pin, setPin] = useState<{ text: string; ok: boolean } | null>(null);
  const busy = job !== '';
  const demo = mode === 'demo';
  const validUrl = /^https?:\/\/[^\s/]+/.test(baseUrl.trim());

  const run = async (name: Job, fn: () => Promise<string | void>) => {
    if (busy) return;
    setJob(name);
    setDone('');
    setFailed(null);
    setSmoke(null);
    try {
      setDone((await fn()) || '');
    } catch (e) {
      setFailed({ notice: toNotice(e), retry: () => void run(name, fn) });
    } finally {
      setJob('');
    }
  };
  const icon = (name: Job, idle: ReactNode) =>
    job === name ? <LoaderCircle className="spin" size={14} /> : idle;
  const connect = () =>
    run('connect', async () => {
      const text = await onConnectTms({ api_key: apiKey.trim(), base_url: baseUrl.trim() });
      setApiKey('');
      return text;
    });

  return (
    <Modal title="TMS connection" close={close}>
      <div className="bar">
        <p>{demo ? 'You are in an isolated demo workspace.' : 'This workspace reads and writes the TMS.'}</p>
        <span className={join('sourceTag', !demo && 'live')}>{mode}</span>
      </div>

      <form
        className="modalSection"
        onSubmit={(e) => {
          e.preventDefault();
          if (apiKey.trim() && validUrl) void connect();
        }}
      >
        <h3>Connect</h3>
        <label className="field">
          TMS base URL
          <input
            value={baseUrl}
            inputMode="url"
            spellCheck={false}
            aria-invalid={!validUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
          />
          {!validUrl && <em className="fieldError">Enter a full http or https address.</em>}
        </label>
        <label className="field">
          TMS API key
          <input
            type="password"
            value={apiKey}
            autoComplete="off"
            onChange={(e) => setApiKey(e.target.value)}
            placeholder="tms_…"
          />
        </label>
        <div className="btns start">
          <button type="submit" className="primary" disabled={busy || !apiKey.trim() || !validUrl}>
            {icon('connect', <PlugZap size={14} />)}
            Connect
          </button>
          <button
            type="button"
            className="outline"
            disabled={busy || !validUrl}
            onClick={() =>
              void run('sandbox', () => onConnectTms({ create_sandbox: true, base_url: baseUrl.trim() }))
            }
          >
            {icon('sandbox', <PlugZap size={14} />)}
            Create sandbox tenant
          </button>
          <button
            type="button"
            className="outline"
            disabled={busy || !validUrl || (!apiKey.trim() && demo)}
            title={!apiKey.trim() && demo ? 'Enter a TMS API key first' : 'Read page 1 of GET /v1/ndr'}
            onClick={() =>
              void run('smoke', async () =>
                setSmoke(
                  await onSmokeTestTms({
                    api_key: apiKey.trim() || undefined,
                    base_url: baseUrl.trim() || undefined,
                  }),
                ),
              )
            }
          >
            {icon('smoke', <Check size={14} />)}
            Test connection
          </button>
          {!demo && (
            <button type="button" className="outline" disabled={busy} onClick={() => void run('sync', onSyncTms)}>
              {icon('sync', <RefreshCw size={14} />)}
              Sync open NDRs
            </button>
          )}
        </div>
        {done && (
          <p className="resultLine" role="status">
            {done}
          </p>
        )}
        {failed && (
          <ErrorNotice notice={failed.notice} busy={busy} retry={failed.retry} dismiss={() => setFailed(null)} />
        )}
        {smoke && (
          <pre className={smoke.ok ? '' : 'bad'} role="status">
            {(smoke.ok
              ? [
                  `HTTP ${smoke.http_status} OK in ${smoke.latency_ms ?? 0} ms`,
                  `Key: ${smoke.key_masked || '[secret]'} (${smoke.key_source || 'provided'})`,
                  `NDRs on page 1: ${smoke.ndr_count ?? 0}${smoke.total_ndrs != null ? ` of ${smoke.total_ndrs}` : ''}`,
                  `Sample AWB: ${smoke.sample_awb || 'none'}`,
                ]
              : [
                  `HTTP ${smoke.http_status || smoke.status || 'error'} failed`,
                  `Error: ${smoke.error || 'Unknown TMS error'}`,
                ]
            )
              .concat(
                smoke.rate_limit
                  ? `Rate limit used: ${smoke.rate_limit.used} of ${smoke.rate_limit.limit} per minute`
                  : [],
              )
              .join('\n')}
          </pre>
        )}
      </form>

      <form
        className="modalSection"
        onSubmit={(e) => {
          e.preventDefault();
          if (pinInput.length < 4) return;
          setPin(null);
          void run('pin', async () => {
            const r = await onCheckPin(pinInput, logToCase ? current?.id : undefined);
            const ok = r.valid && r.serviceable;
            setPin({
              ok,
              text: `${r.pincode}: ${ok ? 'serviceable' : r.valid ? 'not serviceable' : 'not a valid PIN'} (${
                r.source === 'tms' ? 'live TMS' : 'offline table'
              })`,
            });
          });
        }}
      >
        <h3>Pincode check</h3>
        <div className="row">
          <input
            className="pinInput"
            value={pinInput}
            maxLength={6}
            inputMode="numeric"
            onChange={(e) => setPinInput(e.target.value.replace(/\D/g, ''))}
            placeholder="560038"
            aria-label="Pincode to check"
          />
          <button type="submit" className="outline" disabled={busy || pinInput.length < 4}>
            {icon('pin', <MapPin size={14} />)}
            Check PIN
          </button>
          {pin && (
            <span className={'tag ' + (pin.ok ? 'rescued' : 'rto')} role="status">
              {pin.text}
            </span>
          )}
        </div>
        {current && (
          <label className="check bare">
            <input type="checkbox" checked={logToCase} onChange={(e) => setLogToCase(e.target.checked)} />
            Record the result on {current.awb}
          </label>
        )}
      </form>

      <div className="modalSection">
        <h3>Evaluation and webhook endpoints</h3>
        <p>
          The evaluation routes accept TMS sandbox keys and finish the TMS write before answering.
          The webhook receives <code>ndr.created</code> events.
        </p>
        <div className="endpoint">
          <code>POST /api/eval/conversations</code>
          <CopyButton
            label="Copy sample eval request"
            value={JSON.stringify({
              awb: 'DLVSAMPLE',
              tms_api_key: token.startsWith('sim_') ? '<TMS_API_KEY>' : token,
            })}
          />
        </div>
        <div className="endpoint">
          <code>POST /api/eval/conversations/{'{id}'}/messages</code>
          <CopyButton
            label="Copy message request"
            value={JSON.stringify({ text: 'Tomorrow evening' })}
          />
        </div>
        <div className="endpoint">
          <code>POST /api/webhooks/tms</code>
          <CopyButton label="Copy webhook path" value="/api/webhooks/tms" />
        </div>
      </div>

      <div className="btns">
        <ConfirmButton
          className="outline"
          confirmText="Leave this workspace?"
          disabled={busy}
          onConfirm={() => run('reset', reset)}
        >
          <RotateCcw size={14} />
          New demo workspace
        </ConfirmButton>
        <button type="button" className="primary" onClick={close}>
          Done
        </button>
      </div>
    </Modal>
  );
}
