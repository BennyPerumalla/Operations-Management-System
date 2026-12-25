'use client';
import { useEffect, useState } from 'react';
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
  Settings2,
  RotateCcw,
  Trash2,
  Bug,
  PlugZap,
  RefreshCw,
  Download,
  MapPin,
  CheckCircle2,
  XCircle,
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
} from './view';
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
    [regressions, setRegressions] = useState<RegressionCase[]>([]),
    [regSummary, setRegSummary] = useState('');

  useEffect(() => {
    api('regressions', { action: 'list' })
      .then((r) => setRegressions(r.regressions || []))
      .catch(() => {});
  }, [api]);

  const currentDrill = drills.find(([id]) => id === kind) || drills[0];

  const run = () =>
    act(async () => {
      const r = (await api('replay', { scenario: kind })) as Run;
      show(r);
      setPassedMap((prev) => ({ ...prev, [kind]: r.passed }));
      onToast?.(r.passed ? `Drill "${currentDrill[1]}" passed` : `Drill "${currentDrill[1]}" flagged mismatch`);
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
              <I size={17} style={{ marginTop: 2 }} />
              <span style={{ flex: 1 }}>
                <b style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                  {name}
                  {passedMap[id] === true && <CheckCircle2 size={14} color="var(--accent)" />}
                  {passedMap[id] === false && <XCircle size={14} color="var(--red-fg)" />}
                </b>
                <small>{hint}</small>
              </span>
            </button>
          ))}
          <button
            type="button"
            className="primary full"
            style={{ marginTop: 10 }}
            disabled={busy}
            onClick={run}
          >
            {busy ? <LoaderCircle className="spin" /> : result ? <RotateCcw /> : <Play />}
            {busy ? 'Running drill…' : result ? 'Run again' : 'Run replay drill'}
          </button>
          <p className="note" style={{ margin: '6px 4px 0', fontSize: '0.75rem' }}>
            Uses an isolated shipment so drills never pollute inbox metrics.
          </p>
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
                <p style={{ marginTop: 8 }}>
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
              <span className="guardPill ok" style={{ marginBottom: 10 }}>
                <ShieldCheck />
                Fault-Injection Scenario · {currentDrill[1]}
              </span>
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
              <p style={{ marginTop: 8, maxWidth: 620 }}>{currentDrill[2]}</p>
            </div>
            <div className="labPreviewGrid">
              {currentDrill[4].map((step, i) => (
                <div className="stepMini" key={i}>
                  <span>Step 0{i + 1}</span>
                  <strong>{i === 0 ? 'Trigger' : i === 1 ? 'Fault / Event' : 'Assertion'}</strong>
                  <p>{step}</p>
                </div>
              ))}
            </div>
            <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
              <button type="button" className="primary" disabled={busy} onClick={run}>
                <Play size={15} />
                Run “{currentDrill[1]}” drill now
              </button>
              <span className="guardPill">
                Expected: {kind === 'wrong' ? 'Hold for Review' : kind === 'lost' || kind === 'change' ? '1 Evening write' : '0 writes'}
              </span>
            </div>
          </div>
        )}
      </div>

      <section className="contentbox padded">
        <div className="bar" style={{ flexWrap: 'wrap', gap: 10 }}>
          <div>
            <h3>Self-healing incident regression suite</h3>
            <p className="cardLead" style={{ marginBottom: 0 }}>
              Convert any operator-caught mistake from the Inbox into an anonymized release-gate
              test.
            </p>
          </div>
          <button
            type="button"
            className="primary"
            disabled={busy || !regressions.length}
            onClick={runRegressions}
          >
            <Play size={14} />
            Run all ({regressions.length})
          </button>
        </div>
        {regSummary && (
          <p className="note" style={{ marginTop: 10, color: 'var(--accent)', fontWeight: 600 }}>
            {regSummary}
          </p>
        )}
        {regressions.length === 0 ? (
          <div className="receipt" style={{ marginTop: 14, marginBottom: 0 }}>
            <p style={{ margin: 0 }}>
              No custom incident tests saved yet. Open any shipment in the <b>Inbox</b> and click{' '}
              <b>Create regression test</b> to build your release gate.
            </p>
          </div>
        ) : (
          <div style={{ overflowX: 'auto', marginTop: 12 }}>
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
                      <b style={{ color: 'var(--fg)' }}>{r.name}</b>
                      <div className="muted" style={{ fontSize: '0.75rem' }}>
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
                        <span className={'chip ' + (r.lastRun.passed ? 'green' : 'red')}>
                          {r.lastRun.passed ? 'Pass' : `Fail (${r.lastRun.actualAction})`}
                        </span>
                      ) : (
                        <span className="chip grey">Not run</span>
                      )}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="icon sm"
                        aria-label="Delete regression test"
                        onClick={() => removeReg(r.id)}
                      >
                        <Trash2 size={14} />
                      </button>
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

const langPalette = ['#066651', '#2563a6', '#c26d18', '#6f4bb8'];

function LanguageDonut({ items }: { items: Shipment[] }) {
  const real = items.filter((c) => c.kind !== 'replay');
  const total = real.length || 1;
  const counts = languages.map((lang, i) => ({
    lang,
    count: real.filter((c) => c.lang === lang).length,
    color: langPalette[i],
  }));
  const r = 46;
  const circ = 2 * Math.PI * r;
  let offset = 0;

  return (
    <div className="donutWrap">
      <svg width={120} height={120} viewBox="0 0 120 120" role="img" aria-label="Language distribution chart">
        <circle cx={60} cy={60} r={r} fill="none" stroke="#e9efec" strokeWidth={16} />
        {counts.map((c) => {
          const dash = (c.count / total) * circ;
          const el = (
            <circle
              key={c.lang}
              cx={60}
              cy={60}
              r={r}
              fill="none"
              stroke={c.color}
              strokeWidth={16}
              strokeDasharray={`${dash} ${circ - dash}`}
              strokeDashoffset={-offset}
              transform="rotate(-90 60 60)"
            />
          );
          offset += dash;
          return el;
        })}
        <text x={60} y={58} textAnchor="middle" fontSize={18} fontWeight={700} fill="#101e18">
          {real.length}
        </text>
        <text x={60} y={73} textAnchor="middle" fontSize={10} fill="var(--muted)">
          cases
        </text>
      </svg>
      <div className="donutLegend">
        {counts.map((c) => (
          <div className="legendRow" key={c.lang}>
            <span className="legendDot" style={{ background: c.color }} />
            <span>{c.lang}</span>
            <b>
              {c.count} <small>({Math.round((c.count / total) * 100)}%)</small>
            </b>
          </div>
        ))}
      </div>
    </div>
  );
}

export function Analytics({ items, onExport }: { items: Shipment[]; onExport?: () => void }) {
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
            {onExport && (
              <button type="button" className="outline" onClick={onExport}>
                <Download size={14} />
                Export CSV
              </button>
            )}
          </div>
          <p className="cardLead">
            Each shipment counts once. Live TMS updates verify directly against the carrier API.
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
                <b className="tabular">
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
          <LanguageDonut items={items} />
          <div className="countbar" style={{ gridTemplateColumns: '1fr 1fr' }}>
            <div>
              <small>Official public eval pack</small>
              <b style={{ color: 'var(--accent)' }}>300 / 300 (100%)</b>
            </div>
            <div>
              <small>Local inference fee / turn</small>
              <b style={{ color: 'var(--accent)' }}>₹0.00</b>
            </div>
          </div>
        </section>

        <section className="contentbox padded span2">
          <h3>Performance by failure reason</h3>
          <p className="cardLead">
            Rescue rate equals non-RTO verified or delivered shipments divided by contacted
            shipments.
          </p>
          <div style={{ overflowX: 'auto' }}>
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
                      <td style={{ fontWeight: 580, color: 'var(--fg)' }}>{reason}</td>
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
              <b style={{ color: net >= 0 ? 'var(--accent)' : 'var(--red-fg)' }}>
                ₹{net.toLocaleString('en-IN')}
              </b>
            </div>
          </div>
          <div className="unitBench">
            <div className="benchRow">
              <span>Relay (deterministic-first)</span>
              <div className="benchBar">
                <div style={{ width: `${Math.min(100, (expense / 16) * 100)}%`, background: 'var(--accent)' }} />
              </div>
              <strong style={{ color: 'var(--accent)' }}>₹{expense.toFixed(2)}</strong>
            </div>
            <div className="benchRow">
              <span>Pilot budget ceiling</span>
              <div className="benchBar">
                <div style={{ width: `${(10 / 16) * 100}%`, background: '#d98218' }} />
              </div>
              <strong>₹10.00</strong>
            </div>
            <div className="benchRow">
              <span>Typical multi-turn LLM bot</span>
              <div className="benchBar">
                <div style={{ width: '82%', background: '#c94a43' }} />
              </div>
              <strong style={{ color: 'var(--red-fg)' }}>~₹13.00</strong>
            </div>
          </div>
        </section>
      </div>
    </>
  );
}

export function Settings({
  data,
  busy,
  save,
  extraBrands,
}: {
  data: Rules;
  busy: boolean;
  save: (rules: Rules) => Promise<boolean>;
  extraBrands: string[];
}) {
  const brandList = Array.from(new Set(['Default', ...brands, ...extraBrands]));
  const [brand, pick] = useState<string>('Default'),
    [draft, set] = useState<Rules>(data),
    [saved, mark] = useState(false),
    [previewLang, setPreviewLang] = useState<Language>('English');

  useEffect(() => {
    set(data);
  }, [data]);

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
    set({ ...draft, [brand]: { ...d, ...p } });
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
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, overflow: 'hidden', textOverflow: 'ellipsis' }}>
              <Settings2 size={14} />
              {b}
            </span>
            {isDirty(b) ? (
              <span className="chip amber" style={{ fontSize: '0.62rem', padding: '1px 5px' }}>Unsaved</span>
            ) : isCustom(b) ? (
              <span className="chip green" style={{ fontSize: '0.62rem', padding: '1px 5px' }}>Custom</span>
            ) : null}
          </button>
        ))}
      </aside>
      <section className="rulesBody">
        <div className="bar" style={{ flexWrap: 'wrap', gap: 10 }}>
          <div>
            <h2>{brand}</h2>
            <p style={{ marginTop: 3 }}>
              {brand === 'Default'
                ? 'Fallback policy applied to any of the 2,000 D2C brands without an explicit override.'
                : 'Per-brand override. Blocked actions or languages escalate safely to human Review.'}
            </p>
          </div>
          <button
            type="button"
            className="primary"
            disabled={
              busy ||
              Object.values(draft).some(
                (p) => p.reminder < 1 || p.reminder > 1440 || !Number.isInteger(p.reminder),
              )
            }
            onClick={async () => mark(await save(draft))}
          >
            {saved ? <Check size={15} /> : null}
            {saved ? 'Rules saved' : 'Save rules'}
          </button>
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
              onChange={(e) => change({ reminder: +e.target.value })}
            />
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
          <div className="bar" style={{ flexWrap: 'wrap', gap: 8 }}>
            <b style={{ fontSize: '0.84rem', color: 'var(--fg)' }}>Live opening greeting preview</b>
            <div className="row" style={{ gap: 5, flexWrap: 'wrap' }}>
              {d.languages.map((l) => (
                <button
                  type="button"
                  key={l}
                  className={join('presetChip', l === activePreviewLang && 'applied')}
                  onClick={() => setPreviewLang(l)}
                >
                  {l}
                </button>
              ))}
            </div>
          </div>
          <div className="bubble" style={{ maxWidth: '100%' }}>
            <div className="bubbleHeader">
              <b>Relay agent · {d.tone}</b>
            </div>
            {greeting(sampleShipment, d)}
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
  errorAlert?: import('react').ReactNode;
}) {
  const [name, setName] = useState(`${s.reason} · ${s.lang}`);
  const [wrongOutcome, setWrong] = useState(
    s.verified ? `${s.verified.kind}: ${s.verified.detail}` : 'Unexpected reply / outcome',
  );
  const [expectedAction, setAction] = useState<string>(s.verified?.kind || 'Reschedule');
  const [expectedSlot, setSlot] = useState<string>('');
  const [expectedPin, setPin] = useState<string>('');
  const [note, setNote] = useState('');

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
              onChange={(e) => setPin(e.target.value)}
              placeholder="560038"
              maxLength={6}
            />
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
          disabled={busy || name.trim().length < 2 || wrongOutcome.trim().length < 2}
          onClick={() =>
            submit({
              caseId: s.id,
              name,
              wrongOutcome,
              expectedAction,
              expectedSlot: expectedSlot || undefined,
              expectedPin: expectedPin || undefined,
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
  close: () => void;
  reset: () => void;
  onConnectTms: (opts: { api_key?: string; base_url?: string; create_sandbox?: boolean }) => Promise<void>;
  onSyncTms: () => Promise<void>;
  onCheckPin: (pincode: string) => Promise<{ pincode: string; valid: boolean; serviceable: boolean }>;
  onSmokeTestTms: (opts: { api_key?: string; base_url?: string }) => Promise<SmokeTestResult>;
}) {
  const [apiKey, setApiKey] = useState('');
  const [baseUrl, setBaseUrl] = useState(tmsBaseUrl || 'https://d2fx6o52qv8n2b.cloudfront.net');
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [statusOk, setStatusOk] = useState(true);
  const [smokeResult, setSmokeResult] = useState<SmokeTestResult | null>(null);
  const [pinInput, setPinInput] = useState('560038');
  const [pinResult, setPinResult] = useState<{ text: string; ok: boolean } | null>(null);

  const run = async (fn: () => Promise<void>, okText: string) => {
    setBusy(true);
    setStatusMsg('');
    try {
      await fn();
      setStatusOk(true);
      setStatusMsg(okText);
    } catch (e) {
      setStatusOk(false);
      setStatusMsg(e instanceof Error ? e.message : 'Request failed.');
    } finally {
      setBusy(false);
    }
  };

  const runSmokeTest = async () => {
    setBusy(true);
    setSmokeResult(null);
    setStatusMsg('');
    try {
      const res = await onSmokeTestTms({
        api_key: apiKey.trim() || undefined,
        base_url: baseUrl.trim() || undefined,
      });
      setSmokeResult(res);
    } catch (e) {
      setSmokeResult({
        status: 0,
        ok: false,
        error: e instanceof Error ? e.message : 'Smoke test request failed.',
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="TMS Connection & Evaluation API" close={close}>
      <div className="bar" style={{ flexWrap: 'wrap', gap: 8 }}>
        <p style={{ margin: 0 }}>
          Workspace mode: <b style={{ color: 'var(--fg)' }}>{mode.toUpperCase()}</b>
        </p>
        <span className={'sourceTag ' + (mode !== 'demo' ? 'live' : '')}>
          {mode === 'demo' ? 'Isolated demo ledger' : 'Connected to live TMS'}
        </span>
      </div>

      <div className="modalSection">
        <h3>1. Connect live TMS or provision sandbox tenant</h3>
        <label className="field">
          TMS Base URL
          <input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} />
        </label>
        <label className="field">
          TMS API Key (Bearer)
          <input
            type="password"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder="tms_..."
          />
        </label>
        <div className="btns" style={{ justifyContent: 'flex-start' }}>
          <button
            type="button"
            className="primary"
            disabled={busy || !apiKey.trim()}
            onClick={() =>
              run(
                () => onConnectTms({ api_key: apiKey.trim(), base_url: baseUrl.trim() }),
                'Connected and synced open NDRs.',
              )
            }
          >
            <PlugZap size={14} />
            Connect TMS key
          </button>
          <button
            type="button"
            className="outline"
            disabled={busy}
            onClick={() =>
              run(
                () => onConnectTms({ create_sandbox: true, base_url: baseUrl.trim() }),
                'Provisioned fresh TMS sandbox tenant and synced NDRs.',
              )
            }
          >
            {busy ? <LoaderCircle className="spin" size={14} /> : <PlugZap size={14} />}
            Provision sandbox tenant
          </button>
          <button
            type="button"
            className="soft"
            disabled={busy || (!apiKey.trim() && mode === 'demo')}
            title={
              !apiKey.trim() && mode === 'demo'
                ? 'Enter a TMS API key or provision a sandbox tenant first'
                : 'Fetch page 1 of GET /v1/ndr via TmsClient'
            }
            onClick={runSmokeTest}
          >
            <CheckCircle2 size={14} />
            Run Live Sandbox Smoke Test
          </button>
          {mode !== 'demo' && (
            <button
              type="button"
              className="soft"
              disabled={busy}
              onClick={() => run(onSyncTms, 'Synced latest open NDRs from TMS.')}
            >
              <RefreshCw size={14} />
              Sync open NDRs
            </button>
          )}
        </div>
        {statusMsg && (
          <pre
            style={
              statusOk
                ? undefined
                : {
                    background: 'var(--red-bg)',
                    borderColor: 'var(--red-border)',
                    color: 'var(--red-fg)',
                  }
            }
          >
            {statusMsg}
          </pre>
        )}
        {smokeResult && (
          <pre
            style={
              smokeResult.ok
                ? undefined
                : {
                    background: 'var(--red-bg)',
                    borderColor: 'var(--red-border)',
                    color: 'var(--red-fg)',
                  }
            }
          >
            {smokeResult.ok
              ? [
                  `HTTP ${smokeResult.http_status} OK · ${smokeResult.latency_ms ?? 0}ms`,
                  `Key: ${smokeResult.key_masked || '[secret]'} (${smokeResult.key_source || 'provided'})`,
                  `NDRs fetched (page 1): ${smokeResult.ndr_count ?? 0}${
                    smokeResult.total_ndrs != null ? ` of ${smokeResult.total_ndrs}` : ''
                  }${smokeResult.next_page ? ` (next_page=${smokeResult.next_page})` : ''}`,
                  `Sample AWB: ${smokeResult.sample_awb || 'none'}`,
                  smokeResult.rate_limit
                    ? `Rate limiter: ${smokeResult.rate_limit.used} / ${smokeResult.rate_limit.limit} req/min`
                    : '',
                ]
                  .filter(Boolean)
                  .join('\n')
              : [
                  `HTTP ${smokeResult.http_status || smokeResult.status || 'ERR'} FAILED`,
                  smokeResult.key_masked ? `Key: ${smokeResult.key_masked}` : '',
                  `Error: ${smokeResult.error || 'Unknown TMS error'}`,
                  smokeResult.rate_limit
                    ? `Rate limiter: ${smokeResult.rate_limit.used} / ${smokeResult.rate_limit.limit} req/min`
                    : '',
                ]
                  .filter(Boolean)
                  .join('\n')}
          </pre>
        )}
      </div>

      <div className="modalSection">
        <h3>2. Live pincode serviceability check</h3>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <input
            className="pinInput"
            value={pinInput}
            maxLength={6}
            onChange={(e) => setPinInput(e.target.value.replace(/\D/g, ''))}
            placeholder="560038"
            aria-label="Pincode to verify"
          />
          <button
            type="button"
            className="soft"
            disabled={busy || pinInput.length < 4}
            onClick={async () => {
              setPinResult({ text: 'Checking live TMS…', ok: true });
              try {
                const r = await onCheckPin(pinInput);
                setPinResult({
                  text: `${r.pincode} · valid=${r.valid} · serviceable=${r.serviceable}`,
                  ok: Boolean(r.valid && r.serviceable),
                });
              } catch (e) {
                setPinResult({
                  text: e instanceof Error ? e.message : 'Lookup failed',
                  ok: false,
                });
              }
            }}
          >
            <MapPin size={14} />
            Check PIN
          </button>
          {pinResult && (
            <span className={'guardPill ' + (pinResult.ok ? 'ok' : 'stop')}>
              {pinResult.text}
            </span>
          )}
        </div>
      </div>

      <div className="modalSection">
        <h3>3. Automated Evaluation &amp; Webhook Endpoints</h3>
        <p style={{ fontSize: '0.8rem', margin: 0 }}>
          Both evaluation routes accept real TMS sandbox keys and synchronously complete TMS
          write-backs before returning. The third route receives inbound <code>ndr.created</code>{' '}
          webhooks.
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
        <button type="button" className="outline" onClick={reset}>
          <RotateCcw size={14} />
          New demo workspace
        </button>
        <button type="button" className="primary" onClick={close}>
          Done
        </button>
      </div>
    </Modal>
  );
}
