'use client';
import { useState, useRef, useEffect, useCallback } from 'react';
import {
  Inbox,
  ChartNoAxesCombined,
  FlaskConical,
  SlidersHorizontal,
  ShieldCheck,
  Plus,
  RefreshCw,
  PlugZap,
  CheckCircle2,
  History,
  LoaderCircle,
  type LucideIcon,
} from 'lucide-react';
import {
  type Workspace,
  type Shipment,
  type Rules,
  brands,
  reasons,
  languages,
  finished,
  timeIST,
} from '../domain/model';
import {
  ApiError,
  csvForExcel,
  needsReview,
  previewAction,
  previewMessage,
  toNotice,
  triage,
  noFilters,
  wasDelivered,
  type Notice,
  type OperatorAction,
  type View,
} from './logic';
import { join, Stats, Conversation, Details, ErrorNotice, InboxSkeleton, Modal, Select, Skeleton } from './view';
import { Desk, Queue, ShortcutHelp } from './inbox';
import { Lab, Settings, Analytics, ApiInfo, RegressionModal, type SmokeTestResult } from './tools';
import { WhyRelay } from './why-relay';

const nav: [string, string, string, LucideIcon][] = [
  ['Inbox', 'inbox', 'Rescue inbox', Inbox],
  ['Analytics', 'analytics', 'Analytics', ChartNoAxesCombined],
  ['Replay lab', 'replay', 'Replay and regression lab', FlaskConical],
  ['Brand rules', 'rules', 'Brand rules', SlidersHorizontal],
  ['Why Relay', 'why-relay', 'Why Relay', ShieldCheck],
];
const sessionKey = 'relay-space-v2';
const POLL_MS = 20000;

function hashToTab(hash: string) {
  const index = nav.findIndex((item) => item[1] === hash.replace(/^#/, ''));
  return index >= 0 ? index : 0;
}

let pendingDemo: Promise<string> | null = null;

async function request(url: string, body: object = {}, key = '') {
  const res = await fetch('/api/' + url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(key ? { Authorization: 'Bearer ' + key } : {}),
    },
    body: JSON.stringify(body),
    cache: 'no-store',
  });
  if (!res.headers.get('content-type')?.includes('application/json')) {
    const snippet = (await res.text()).replace(/\s+/g, ' ').trim().slice(0, 140);
    throw new ApiError(res.status, snippet || 'The server returned an unreadable response.');
  }
  const result = await res.json();
  if (!res.ok)
    throw new ApiError(res.status, result.error || 'Please try again.', result.code, result.retry_after);
  return result;
}

function createDemoKey(): Promise<string> {
  pendingDemo ??= request('demo')
    .then((r) => r.key as string)
    .finally(() => {
      pendingDemo = null;
    });
  return pendingDemo;
}

const topCase = (cases: Shipment[]) =>
  triage(cases, { view: 'Active', filters: noFilters, query: '', sortBy: 'priority' }).shown[0]?.id ||
  cases[0]?.id ||
  '';

type Activity = { at: number; text: string };
type Toast = { text: string; undo?: () => void };
type Failure = { notice: Notice; scope: 'page' | 'reply'; caseId: string; retry?: () => void };

export default function Home() {
  const [page, go] = useState(0);
  const [data, update] = useState<Workspace | null>(null);
  const [selected, pick] = useState('');
  const [view, setView] = useState<View>('Active');
  const [mobile, setMobile] = useState('list');
  const [modal, open] = useState('');
  const [busy, working] = useState(false);
  const [slow, setSlow] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [activity, setActivity] = useState<Activity[]>([]);
  const [generation, renew] = useState(0);
  const [link, setLink] = useState<{ ok: boolean; at: number }>({ ok: true, at: 0 });
  // What the operator should see while a request is in flight. Dropping it is the rollback.
  const [preview, setPreview] = useState<{ s: Shipment; sending: boolean } | null>(null);
  // Unsaved rule edits live here so neither polling nor switching tabs can discard them.
  const [rulesDraft, setRulesDraft] = useState<Rules | null>(null);
  const [reason, choose] = useState('Unreachable');
  const [lang, language] = useState('English');
  const [brand, company] = useState<string>('Wakefit');
  const serial = useRef(0);
  const token = useRef('');
  const lock = useRef(false);
  const drafts = useRef<Record<string, string>>({});
  // Case ids in the order the queue shows them, so "resolve" can open the next one.
  const order = useRef<string[]>([]);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flash = useCallback((text: string, undo?: () => void) => {
    setToast({ text, undo });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), undo ? 8000 : 3200);
  }, []);
  const announce = useCallback(
    (text: string, undo?: () => void) => {
      flash(text, undo);
      setActivity((list) => [{ at: Date.now(), text }, ...list].slice(0, 50));
    },
    [flash],
  );

  const call = useCallback(
    async (name: string, body: object = {}) => {
      const sentKey = token.current;
      try {
        return await request(name, body, sentKey);
      } catch (e) {
        // Only Relay's own session errors may reset the workspace. A TMS that rejects its
        // key also answers 401, and must never throw the operator into a demo.
        if (!(e instanceof ApiError) || e.code !== 'session_expired') throw e;
        const wasDemo = sentKey.startsWith('sim_');
        let freshKey = token.current;
        if (!freshKey || freshKey === sentKey) {
          localStorage.removeItem(sessionKey);
          token.current = '';
          freshKey = await createDemoKey();
          token.current = freshKey;
          localStorage.setItem(sessionKey, freshKey);
        }
        if (wasDemo || name === 'inbox') {
          const retried = await request(name, body, freshKey);
          if (!wasDemo) {
            open('info');
            announce('TMS session expired. Reconnect your key to continue.');
          }
          return retried;
        }
        open('info');
        throw new ApiError(401, 'Your TMS session expired. Reconnect your TMS API key.', 'session_expired');
      }
    },
    [announce],
  );
  const refresh = useCallback(async (): Promise<Workspace | null> => {
    const seq = ++serial.current;
    let ws: Workspace;
    try {
      ws = await call('inbox');
    } catch (e) {
      if (serial.current === seq) setLink((v) => ({ ...v, ok: false }));
      throw e;
    }
    if (serial.current !== seq) return ws;
    update(ws);
    setLink({ ok: true, at: Date.now() });
    pick((id) => (ws.cases.some((x) => x.id === id) ? id : topCase(ws.cases)));
    return ws;
  }, [call]);

  useEffect(() => {
    let live = true;
    go(hashToTab(window.location.hash));
    const onHash = () => {
      go(hashToTab(window.location.hash));
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    };
    window.addEventListener('hashchange', onHash);
    const init = async () => {
      const key = localStorage.getItem(sessionKey) || (await createDemoKey());
      if (!live) return;
      token.current = key;
      localStorage.setItem(sessionKey, key);
      await refresh();
    };
    init().catch((e) => live && setFailure({ notice: toNotice(e), scope: 'page', caseId: '' }));
    // A failed poll shows in the header link status and heals itself on the next one.
    const timer = setInterval(() => {
      if (!document.hidden && !lock.current && token.current) refresh().catch(() => {});
    }, POLL_MS);
    return () => {
      live = false;
      window.removeEventListener('hashchange', onHash);
      clearInterval(timer);
      if (toastTimer.current) clearTimeout(toastTimer.current);
    };
  }, [generation, refresh]);

  // One request at a time. Resolves true on success, false when refused or already busy.
  async function act(
    fn: () => Promise<void>,
    opts: { preview?: Shipment; sending?: boolean; scope?: 'page' | 'reply'; caseId?: string } = {},
  ): Promise<boolean> {
    if (lock.current) return false;
    lock.current = true;
    serial.current++;
    setFailure(null);
    working(true);
    if (opts.preview) setPreview({ s: opts.preview, sending: Boolean(opts.sending) });
    const slowTimer = setTimeout(() => setSlow(true), 6000);
    try {
      await fn();
      return true;
    } catch (e) {
      setPreview(null);
      setFailure({
        notice: toNotice(e),
        scope: opts.scope || 'page',
        caseId: opts.caseId || '',
        retry: opts.scope === 'reply' ? undefined : () => void act(fn, opts),
      });
      await refresh().catch(() => {});
      return false;
    } finally {
      clearTimeout(slowTimer);
      setSlow(false);
      setPreview(null);
      lock.current = false;
      working(false);
    }
  }

  const stored = data?.cases.find((v) => v.id === selected);
  const s = preview && preview.s.id === selected ? preview.s : stored;
  const cases = data
    ? preview
      ? data.cases.map((v) => (v.id === preview.s.id ? preview.s : v))
      : data.cases
    : [];
  const reviewCount = cases.filter(needsReview).length;
  const close = () => {
    open('');
    setFailure(null);
  };
  const choosePick = (id: string, reveal = false) => {
    pick(id);
    if (id !== selected) setFailure((f) => (f?.scope === 'reply' ? null : f));
    if (reveal) setMobile('chat');
  };

  function patch(fresh: Shipment) {
    update((prev) =>
      prev
        ? {
            ...prev,
            total: (prev.total ?? prev.cases.length) + (prev.cases.some((x) => x.id === fresh.id) ? 0 : 1),
            cases: [fresh, ...prev.cases.filter((x) => x.id !== fresh.id)],
          }
        : prev,
    );
  }

  const operator = (action: OperatorAction, target = stored) => {
    if (!target) return Promise.resolve(false);
    const { id, awb } = target;
    return act(
      async () => {
        const body =
          action === 'toggle'
            ? { id, action, control: target.status === 'Human' ? 'agent' : 'operator' }
            : { id, action };
        const { s: updated } = (await call('operator', body)) as { s: Shipment };
        patch(updated);
        if (action === 'voice') announce(`Voice call ${updated.voiceCall?.status || 'queued'} for ${awb}`);
        else if (action === 'scan') announce(`Delivery scan recorded for ${awb}`);
        else if (action === 'reopen') announce(`Reopened ${awb}. You have control.`);
        else if (action === 'resolve')
          announce(`Resolved ${awb}. No carrier write.`, () => {
            setToast(null);
            pick(id);
            void operator('reopen', updated);
          });
        else
          announce(
            updated.status === 'Human'
              ? `You have control of ${awb}. Bot paused.`
              : updated.status === 'Review'
                ? `${awb} returned to Review`
                : `Bot resumed on ${awb}`,
          );
      },
      { preview: previewAction(target, action, Date.now()), caseId: id },
    );
  };

  const resolve = async () => {
    const at = order.current.indexOf(selected);
    const next = order.current[at + 1] || order.current[at - 1];
    const ok = await operator('resolve');
    if (ok && next && mobile === 'list') pick(next);
    return ok;
  };

  const refreshShipment = () =>
    act(async () => {
      const { s: fresh } = (await call('tms/refresh', { id: selected })) as { s: Shipment };
      patch(fresh);
      announce(`Synced ${fresh.awb} from TMS`);
    });

  const connectTms = async (opts: { api_key?: string; base_url?: string; create_sandbox?: boolean }) => {
    const res = await request('tms/connect', opts);
    token.current = res.key;
    localStorage.setItem(sessionKey, res.key);
    drafts.current = {};
    setRulesDraft(null);
    await refresh();
    const text = `${opts.create_sandbox ? 'Sandbox tenant created' : 'Connected to TMS'}. ${res.synced} open NDRs imported.`;
    announce(text);
    return text;
  };

  const syncTms = async () => {
    const r = await call('tms/sync', { per_page: 25, max_pages: 1, limit: 20 });
    await refresh();
    const text = `TMS sync done. ${r.synced} new, ${r.skipped} already here.`;
    announce(text);
    return text;
  };

  const checkPin = async (pincode: string, caseId?: string) => {
    const r = await call('tms/check-pincode', { pincode, caseId });
    if (r.s) patch(r.s);
    announce(`PIN ${r.pincode} ${r.valid && r.serviceable ? 'serviceable' : 'not serviceable'}`);
    return r as { pincode: string; valid: boolean; serviceable: boolean; source: string };
  };

  const smokeTestTms = async (opts: { api_key?: string; base_url?: string }): Promise<SmokeTestResult> => {
    const res = await fetch('/api/tms/smoke-test', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token.current ? { Authorization: 'Bearer ' + token.current } : {}),
      },
      body: JSON.stringify(opts),
      cache: 'no-store',
    });
    if (!res.headers.get('content-type')?.includes('application/json')) {
      const text = (await res.text()).slice(0, 200).trim();
      return { status: res.status, ok: false, http_status: res.status, error: text || 'Unreadable response' };
    }
    return { status: res.status, ...(await res.json()) };
  };

  const exportCsv = () =>
    act(async () => {
      const res = (await call('export', {})) as { filename: string; csv: string; rows: number };
      const url = URL.createObjectURL(new Blob([csvForExcel(res.csv)], { type: 'text/csv;charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = res.filename;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      announce(`Exported ${res.rows} cases to ${res.filename}`);
    });

  const reset = async () => {
    // Make the new workspace before letting go of the current one.
    const { key } = await request('demo');
    localStorage.setItem(sessionKey, key);
    serial.current++;
    token.current = key;
    drafts.current = {};
    setRulesDraft(null);
    pick('');
    update(null);
    open('');
    setMobile('list');
    window.history.replaceState(null, '', '#inbox');
    go(0);
    setView('Active');
    renew((i) => i + 1);
    announce('New demo workspace ready');
  };

  const submit = (text: string, human: boolean) => {
    const before = stored;
    if (!before) return Promise.resolve(false);
    const body = human
      ? { id: before.id, text, action: 'reply' }
      : { id: before.id, text, version: before.version };
    return act(
      async () => {
        try {
          patch((await call(human ? 'operator' : 'chat', body)).s);
        } catch (e) {
          // The reply may have been lost after the server stored the message. Read first, and
          // never ask the operator to send it twice.
          if (e instanceof ApiError && e.status > 0 && e.status < 500) throw e;
          const ws = await refresh().catch(() => null);
          const after = ws?.cases.find((v) => v.id === before.id);
          if (!wasDelivered(before, after, text, human)) throw e;
          announce('Response was lost, but the message was delivered');
        }
      },
      { preview: previewMessage(before, text, human, Date.now()), sending: true, scope: 'reply', caseId: before.id },
    );
  };

  const save = (rules: Rules) =>
    act(async () => {
      const r = await call('rules', { rules });
      update((v) => (v ? { ...v, policies: r.policies } : v));
      setRulesDraft(null);
      announce('Brand rules saved');
    });

  const start = () =>
    act(async () => {
      const { s: created } = await call('new', { reason, lang, brand });
      patch(created);
      if (view !== 'All') setView(finished(created) ? 'All' : 'Active');
      choosePick(created.id, true);
      open('');
      announce(`Started case ${created.awb}`);
    });

  const createReg = async (payload: object) => {
    await act(async () => {
      await call('regressions', { action: 'create', ...payload });
      open('');
      navigate(2);
      announce('Anonymized regression test saved');
    });
  };

  const navigate = (i: number) => {
    const nextHash = '#' + nav[i][1];
    if (window.location.hash !== nextHash) window.history.pushState(null, '', nextHash);
    go(i);
    setMobile('list');
    setFailure(null);
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  };

  const inReply = Boolean(
    !modal && page === 0 && s && failure?.scope === 'reply' && failure.caseId === s.id,
  );
  const alert = failure && !inReply && (
    <ErrorNotice
      notice={failure.notice}
      busy={busy}
      dismiss={() => setFailure(null)}
      retry={data ? failure.retry : undefined}
    />
  );
  const modeLabel = !data ? 'Connecting' : data.tmsConnected ? (data.mode === 'sandbox' ? 'TMS sandbox' : 'TMS live') : 'Demo';

  return (
    <>
      <header className="top">
        <button type="button" className="brand" aria-label="Relay home" onClick={() => navigate(0)}>
          <svg viewBox="0 0 24 24" fill="none" aria-hidden>
            <rect width="24" height="24" rx="6" fill="#4F46E5" />
            <path
              d="M7.5 17.5v-11H13l3.2 3.2-3.8 3.6 4.3 4.2"
              stroke="#fff"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          Relay
        </button>
        <nav aria-label="Main">
          {nav.map(([label, , , Icon], i) => (
            <button
              type="button"
              key={label}
              className={i === page ? 'current' : ''}
              aria-current={i === page ? 'page' : undefined}
              onClick={() => navigate(i)}
            >
              <Icon size={15} />
              {label}
              {i === 0 && reviewCount > 0 && <span className="navBadge">{reviewCount}</span>}
              {i === 3 && rulesDraft && <span className="navBadge">Unsaved</span>}
            </button>
          ))}
        </nav>
        <div className="utility">
          <span className={join('linkState', !link.ok && 'down')} role="status">
            {busy ? (
              <>
                <LoaderCircle size={12} className="spin" /> Working
              </>
            ) : !link.ok ? (
              'Offline, retrying'
            ) : link.at ? (
              `Updated ${timeIST(link.at)}`
            ) : (
              ''
            )}
          </span>
          <button type="button" className="icon" aria-label="Session activity" title="Session activity" onClick={() => open('activity')}>
            <History size={16} />
          </button>
          <button
            type="button"
            className={join('modePill', data?.tmsConnected && 'live')}
            title="TMS connection"
            onClick={() => open('info')}
          >
            <PlugZap size={14} />
            {modeLabel}
          </button>
        </div>
      </header>

      <main className={join('wrap', page === 0 && 'inboxPage', mobile !== 'list' && page === 0 && 'focused')}>
        <div className="heading">
          <h1>{nav[page][2]}</h1>
          {page === 0 && (
            <div className="actions">
              {!data?.tmsConnected ? (
                <button type="button" className="outline" onClick={() => open('info')}>
                  <PlugZap size={14} />
                  Connect TMS
                </button>
              ) : (
                <button
                  type="button"
                  className="outline"
                  disabled={busy}
                  onClick={() => void act(async () => void (await syncTms()))}
                >
                  <RefreshCw size={14} />
                  Sync NDRs
                </button>
              )}
              <button type="button" className="primary" disabled={!data || busy} onClick={() => open('new')}>
                <Plus size={14} />
                New case
              </button>
            </div>
          )}
          {page === 1 && (
            <button
              type="button"
              className="outline"
              disabled={busy}
              onClick={() => void act(async () => void (await refresh()))}
            >
              <RefreshCw size={14} />
              Refresh
            </button>
          )}
        </div>

        {!modal && alert}

        {page === 4 ? (
          <WhyRelay onGoInbox={() => navigate(0)} onGoReplay={() => navigate(2)} />
        ) : !data ? (
          failure ? (
            <div className="empty contentbox">
              <b>Relay could not open your workspace</b>
              <button
                type="button"
                className="primary"
                onClick={() => {
                  setFailure(null);
                  renew((n) => n + 1);
                }}
              >
                <RefreshCw size={14} />
                Retry connection
              </button>
            </div>
          ) : page === 0 ? (
            <InboxSkeleton />
          ) : (
            <div className="contentbox padded">
              <Skeleton rows={8} />
            </div>
          )
        ) : page === 0 ? (
          <>
            <Stats items={cases} />
            <Desk mobile={mobile}>
              <Queue
                items={cases}
                total={data.total ?? cases.length}
                selected={s}
                pick={choosePick}
                view={view}
                setView={setView}
                toggle={() => void operator('toggle')}
                resolve={resolve}
                help={() => open('keys')}
                hint={flash}
                reveal={() => setMobile('chat')}
                order={order}
              />
              {s ? (
                <>
                  <Conversation
                    key={s.id}
                    s={s}
                    busy={busy}
                    sending={Boolean(preview?.sending && preview.s.id === s.id)}
                    slow={slow}
                    submit={submit}
                    toggle={() => void operator('toggle')}
                    resolve={() => void resolve()}
                    reopen={() => void operator('reopen')}
                    back={() => setMobile('list')}
                    more={() => setMobile('detail')}
                    draft={drafts.current[s.id] || ''}
                    saveDraft={(t) => {
                      drafts.current[s.id] = t;
                    }}
                    error={
                      inReply && failure
                        ? (retry) => (
                            <ErrorNotice
                              notice={failure.notice}
                              busy={busy}
                              dismiss={() => setFailure(null)}
                              retry={retry}
                            />
                          )
                        : undefined
                    }
                  />
                  <Details
                    key={'info' + s.id}
                    s={s}
                    busy={busy}
                    close={() => setMobile('chat')}
                    scan={() => void operator('scan')}
                    refreshTms={() => void refreshShipment()}
                    triggerVoice={() => void operator('voice')}
                    createRegression={() => open('regression')}
                  />
                </>
              ) : (
                <div className="empty">
                  <b>Nothing to triage</b>
                  Sync open NDRs from the TMS or start a new case.
                </div>
              )}
            </Desk>
          </>
        ) : page === 1 ? (
          <Analytics items={cases} total={data.total ?? cases.length} busy={busy} onExport={() => void exportCsv()} />
        ) : page === 2 ? (
          <Lab api={call} act={act} busy={busy} onToast={announce} />
        ) : (
          <Settings
            data={data.policies}
            draft={rulesDraft}
            setDraft={setRulesDraft}
            save={save}
            busy={busy}
            extraBrands={Array.from(new Set(cases.map((c) => c.brand)))}
          />
        )}
      </main>

      {modal === 'new' && (
        <Modal title={data?.tmsConnected ? 'New NDR in the TMS sandbox' : 'New demo case'} close={close}>
          {alert}
          <p>
            {data?.tmsConnected
              ? 'Creates an NDR through POST /v1/sandbox/ndr and opens its conversation.'
              : 'Starts a case in this demo workspace. Connect a TMS key to write to the live sandbox.'}
          </p>
          <Select label="Failure reason" value={reason} onChange={choose} options={reasons} />
          <div className="fieldgrid">
            <Select label="Language" value={lang} onChange={language} options={languages} />
            {!data?.tmsConnected && <Select label="Brand" value={brand} onChange={company} options={brands} />}
          </div>
          <div className="btns">
            <button type="button" className="outline" onClick={close}>
              Cancel
            </button>
            <button type="button" className="primary" onClick={() => void start()} disabled={busy}>
              {busy && <LoaderCircle className="spin" size={14} />}
              Start conversation
            </button>
          </div>
        </Modal>
      )}
      {modal === 'regression' && s && (
        <RegressionModal s={s} close={close} submit={createReg} busy={busy} errorAlert={alert} />
      )}
      {modal === 'keys' && <ShortcutHelp close={close} />}
      {modal === 'activity' && (
        <Modal title="Session activity" close={close}>
          {activity.length ? (
            <ol className="activity">
              {activity.map((a, i) => (
                <li key={activity.length - i}>
                  <time>{timeIST(a.at)}</time>
                  <span>{a.text}</span>
                </li>
              ))}
            </ol>
          ) : (
            <p>Actions you take in this tab are listed here. Each case also keeps its own audit timeline.</p>
          )}
        </Modal>
      )}
      {modal === 'info' && (
        <ApiInfo
          token={token.current}
          mode={data?.mode || 'demo'}
          tmsBaseUrl={data?.tmsBaseUrl || 'https://d2fx6o52qv8n2b.cloudfront.net'}
          current={stored}
          close={close}
          reset={reset}
          onConnectTms={connectTms}
          onSyncTms={syncTms}
          onCheckPin={checkPin}
          onSmokeTestTms={smokeTestTms}
        />
      )}
      {toast && (
        <div className="toast" role="status" aria-live="polite">
          <CheckCircle2 size={15} />
          {toast.text}
          {toast.undo && (
            <button type="button" onClick={toast.undo}>
              Undo
            </button>
          )}
        </div>
      )}
    </>
  );
}
