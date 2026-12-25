'use client';
import { useState, useRef, useEffect, useCallback } from 'react';
import {
  Inbox,
  ChartNoAxesCombined,
  FlaskConical,
  SlidersHorizontal,
  ShieldCheck,
  Plus,
  X,
  LoaderCircle,
  RefreshCw,
  AlertCircle,
  PlugZap,
  CheckCircle2,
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
} from '../domain/model';
import { priorityScore } from '../domain/intelligence';
import { join, needsReview, Stats, Queue, Conversation, Details, Modal, Select } from './view';
import { Lab, Settings, Analytics, ApiInfo, RegressionModal } from './tools';
import { WhyRelay } from './why-relay';

const nav: [string, string, string, string, LucideIcon][] = [
  ['Inbox', 'Rescue inbox', 'inbox', 'Priority COD NDR triage with live zero-trust guardrails.', Inbox],
  ['Analytics', 'Analytics', 'analytics', 'Funnel performance, language coverage, and recovery ROI.', ChartNoAxesCombined],
  ['Replay lab', 'Replay & regression lab', 'replay', 'Fault-injection drills and anonymized release-gate tests.', FlaskConical],
  ['Brand rules', 'Brand rules', 'rules', 'Per-brand tone, actions, languages, and live greeting preview.', SlidersHorizontal],
  ['Why Relay', 'Why Relay', 'why-relay', 'What makes Relay different from generic AI chatbots.', ShieldCheck],
];

const sessionKey = 'relay-space-v2';

function hashToTab(hash: string) {
  const cleanHash = hash.replace(/^#/, '');
  const idx = nav.findIndex((item) => item[2] === cleanHash);
  return idx >= 0 ? idx : 0;
}

class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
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
    throw new Error(
      snippet
        ? `HTTP ${res.status}: ${snippet}`
        : `Server returned non-JSON response (HTTP ${res.status}).`,
    );
  }
  const result = (await res.json()) as Workspace & { error?: string; key: string; s: Shipment };
  if (!res.ok) {
    throw new ApiError(res.status, result.error || 'Please try again.');
  }
  return result;
}

function createDemoKey(): Promise<string> {
  if (!pendingDemo) {
    pendingDemo = request('demo')
      .then((r) => r.key)
      .finally(() => {
        pendingDemo = null;
      });
  }
  return pendingDemo;
}

function highestPriorityCase(cases: Shipment[]) {
  const active = cases
    .filter((v) => !finished(v))
    .slice()
    .sort((a, b) => priorityScore(b).score - priorityScore(a).score || b.changed - a.changed);
  return active[0]?.id || cases[0]?.id || '';
}

export default function Home() {
  const [page, go] = useState(0),
    [data, update] = useState<Workspace | null>(null);
  const [selected, pick] = useState(''),
    [filter, setFilter] = useState('Active');
  const [mobile, setMobile] = useState('list'),
    [modal, open] = useState('');
  const [busy, working] = useState(false),
    [error, setError] = useState(''),
    [toast, setToast] = useState(''),
    [generation, renew] = useState(0);
  const [reason, choose] = useState('Unreachable'),
    [lang, language] = useState('English'),
    [brand, company] = useState<string>('Wakefit');
  const serial = useRef(0),
    token = useRef(''),
    lock = useRef(false),
    toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 2800);
  }, []);

  const call = useCallback(
    async (name: string, body: object = {}) => {
      const sentKey = token.current;
      try {
        return await request(name, body, sentKey);
      } catch (e) {
        if (!(e instanceof ApiError) || e.status !== 401) throw e;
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
          if (wasDemo && freshKey !== sentKey) showToast('Workspace refreshed after server restart');
          else if (!wasDemo) {
            open('info');
            showToast('TMS session reset — reconnect key or continue in demo');
          }
          return retried;
        }
        open('info');
        throw new Error(
          'Your TMS workspace session expired after a server restart. Please reconnect your TMS API key.',
        );
      }
    },
    [showToast],
  );
  const refresh = useCallback(async () => {
    const seq = ++serial.current;
    const ws: Workspace = await call('inbox');
    if (serial.current !== seq) return;
    update(ws);
    pick((id) => (ws.cases.some((x) => x.id === id) ? id : highestPriorityCase(ws.cases)));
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
      const saved = localStorage.getItem(sessionKey);
      const key = saved || (await createDemoKey());
      if (!live) return;
      token.current = key;
      localStorage.setItem(sessionKey, key);
      await refresh();
    };
    init().catch((e) => live && setError(e.message));
    const timer = setInterval(() => {
      if (!document.hidden && !lock.current && token.current)
        refresh().catch((e) => setError(e.message));
    }, 20000);
    return () => {
      live = false;
      window.removeEventListener('hashchange', onHash);
      clearInterval(timer);
      if (toastTimer.current) clearTimeout(toastTimer.current);
    };
  }, [generation, refresh]);

  async function act(fn: () => Promise<void>) {
    if (lock.current) return;
    setError('');
    lock.current = true;
    working(true);
    serial.current++;
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Check the current conversation.');
      await refresh().catch(() => {});
    } finally {
      lock.current = false;
      working(false);
    }
  }

  const s = data?.cases.find((v) => v.id === selected);
  const reviewCount = data?.cases.filter(needsReview).length || 0;
  const close = () => {
    open('');
    setError('');
  };
  const focus = (id: string) => {
    pick(id);
    setMobile('chat');
  };

  function patch(fresh: Shipment) {
    update((prev) =>
      prev ? { ...prev, cases: [fresh, ...prev.cases.filter((x) => x.id !== fresh.id)] } : prev,
    );
    if (finished(fresh) || (filter === 'Review' && !needsReview(fresh))) setFilter('All');
  }

  const operator = (action: string) =>
    act(async () => {
      const updated = (await call('operator', { id: selected, action })).s;
      patch(updated);
      if (action === 'voice') showToast(`Voice call ${updated.voiceCall?.status || 'queued'}`);
      else if (action === 'scan') showToast('Delivery scan recorded');
      else if (action === 'toggle')
        showToast(
          updated.status === 'Human'
            ? 'Operator took over chat'
            : updated.status === 'Review'
              ? 'Returned to Review queue'
              : 'Automation resumed',
        );
    });

  const refreshShipment = () =>
    act(async () => {
      patch((await call('tms/refresh', { id: selected })).s);
      showToast('Synced live state from TMS');
    });

  const connectTms = async (opts: { api_key?: string; base_url?: string; create_sandbox?: boolean }) => {
    const res = await request('tms/connect', opts);
    token.current = res.key;
    localStorage.setItem(sessionKey, res.key);
    await refresh();
    showToast(opts.create_sandbox ? 'Sandbox tenant provisioned' : 'Connected to live TMS');
  };

  const syncTms = async () => {
    await call('tms/sync', { per_page: 25, max_pages: 1, limit: 20 });
    await refresh();
    showToast('Synced open NDRs from TMS');
  };

  const checkPin = async (pincode: string) =>
    (await call('tms/check-pincode', { pincode })) as {
      pincode: string;
      valid: boolean;
      serviceable: boolean;
    };

  const smokeTestTms = async (opts: { api_key?: string; base_url?: string }) => {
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
      return {
        status: res.status,
        ok: false,
        http_status: res.status,
        error: text || `Server returned non-JSON response (HTTP ${res.status}).`,
      };
    }
    const payload = await res.json();
    return { status: res.status, ...payload };
  };

  const exportCsv = () =>
    act(async () => {
      const res = (await call('export', {})) as { filename: string; csv: string };
      const blob = new Blob([res.csv], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = res.filename;
      a.click();
      URL.revokeObjectURL(url);
      showToast(`Exported ${res.filename}`);
    });

  const reset = () => {
    window.history.replaceState(null, '', '#inbox');
    localStorage.removeItem(sessionKey);
    serial.current++;
    token.current = '';
    pick('');
    update(null);
    open('');
    setMobile('list');
    go(0);
    setFilter('Active');
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    renew((i) => i + 1);
    showToast('Created fresh demo workspace');
  };

  const submit = async (text: string, human: boolean) => {
    let ok = false;
    await act(async () => {
      const r = await call(human ? 'operator' : 'chat', {
        id: selected,
        text,
        version: s?.version,
        action: 'reply',
      });
      patch(r.s);
      ok = true;
    });
    return ok;
  };

  const save = async (rules: Rules) => {
    let ok = false;
    await act(async () => {
      const r = await call('rules', { rules });
      update((v) => (v ? { ...v, policies: r.policies } : v));
      showToast('Brand rules saved');
      ok = true;
    });
    return ok;
  };

  const start = () =>
    act(async () => {
      const { s: created } = await call('new', { reason, lang, brand });
      patch(created);
      setFilter('All');
      focus(created.id);
      close();
      showToast(`Started case ${created.awb}`);
    });

  const createReg = async (payload: object) => {
    await act(async () => {
      await call('regressions', { action: 'create', ...payload });
      close();
      navigate(2);
      showToast('Anonymized regression test saved');
    });
  };

  const navigate = (i: number) => {
    const nextHash = '#' + nav[i][2];
    if (window.location.hash !== nextHash) window.history.pushState(null, '', nextHash);
    go(i);
    setMobile('list');
    setError('');
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  };

  const alert = error && (
    <div className="alert" role="alert">
      <AlertCircle size={17} />
      <span>{error}</span>
      <button type="button" className="icon sm" onClick={() => setError('')} aria-label="Dismiss">
        <X />
      </button>
    </div>
  );

  const modeLabel = data?.tmsConnected
    ? data.mode === 'sandbox'
      ? 'TMS sandbox'
      : 'TMS live'
    : 'Demo workspace';

  return (
    <>
      <header className="top">
        <div className="wrap topinner">
          <button type="button" className="brand" aria-label="Relay home" onClick={() => navigate(0)}>
            <img src="/favicon.svg" alt="" width={30} height={30} />
            Relay
            <span className="brandTag">NDR Rescue</span>
          </button>
          <nav aria-label="Main">
            {nav.map(([label, , , , Icon], i) => (
              <button
                type="button"
                key={label}
                className={i === page ? 'current' : ''}
                onClick={() => navigate(i)}
              >
                <Icon size={16} />
                {label}
                {i === 0 && reviewCount > 0 && <span className="navBadge">{reviewCount}</span>}
              </button>
            ))}
          </nav>
          <div className="utility">
            <button
              type="button"
              className={join('modePill', data?.tmsConnected && 'live')}
              title="TMS connection & Evaluation API"
              onClick={() => open('info')}
            >
              <span className="dot" />
              {modeLabel}
            </button>
          </div>
        </div>
      </header>

      <main className={join('wrap', mobile !== 'list' && page === 0 && 'focused')}>
        <div className="heading">
          <div>
            <h1>{nav[page][1]}</h1>
            <div className="headingSub">{nav[page][3]}</div>
          </div>
          {page === 0 && (
            <div className="actions">
              {!data?.tmsConnected ? (
                <button type="button" className="outline" onClick={() => open('info')}>
                  <PlugZap size={15} />
                  Connect TMS
                </button>
              ) : (
                <button type="button" className="outline" disabled={busy} onClick={() => act(syncTms)}>
                  <RefreshCw size={15} className={busy ? 'spin' : ''} />
                  Sync NDRs
                </button>
              )}
              <button type="button" className="primary" disabled={!data} onClick={() => open('new')}>
                <Plus size={15} />
                New case
              </button>
            </div>
          )}
          {page === 1 && (
            <div className="actions">
              <button type="button" className="outline" onClick={() => act(refresh)}>
                <RefreshCw size={15} className={busy ? 'spin' : ''} />
                Refresh
              </button>
            </div>
          )}
        </div>

        {!modal && alert}

        {page === 4 ? (
          <WhyRelay onGoInbox={() => navigate(0)} onGoReplay={() => navigate(2)} />
        ) : !data ? (
          <div className="loading">
            {error ? (
              <button
                type="button"
                className="outline"
                onClick={() => {
                  setError('');
                  renew((n) => n + 1);
                }}
              >
                <RefreshCw />
                Retry connection
              </button>
            ) : (
              <>
                <LoaderCircle className="spin" />
                Opening Relay workspace…
              </>
            )}
          </div>
        ) : page === 0 ? (
          <>
            <Stats items={data.cases} />
            <div className={join('desk contentbox', mobile)}>
              <Queue items={data.cases} s={s} pick={focus} filter={filter} setFilter={setFilter} />
              {s ? (
                <>
                  <Conversation
                    key={s.id}
                    s={s}
                    busy={busy}
                    submit={submit}
                    toggle={() => operator('toggle')}
                    back={() => setMobile('list')}
                    more={() => setMobile('detail')}
                  />
                  <Details
                    key={'info' + s.id}
                    s={s}
                    busy={busy}
                    close={() => setMobile('chat')}
                    scan={() => operator('scan')}
                    refreshTms={refreshShipment}
                    triggerVoice={() => operator('voice')}
                    createRegression={() => open('regression')}
                  />
                </>
              ) : (
                <div className="empty">Sync open NDRs from the TMS or create a case to start.</div>
              )}
            </div>
          </>
        ) : page === 1 ? (
          <Analytics items={data.cases} onExport={exportCsv} />
        ) : page === 2 ? (
          <Lab api={call} act={act} busy={busy} onToast={showToast} />
        ) : (
          <Settings
            data={data.policies}
            save={save}
            busy={busy}
            extraBrands={Array.from(new Set(data.cases.map((c) => c.brand)))}
          />
        )}
      </main>

      {modal === 'new' && (
        <Modal
          title={data?.tmsConnected ? 'Create NDR in TMS sandbox' : 'New demo case'}
          close={close}
        >
          {alert}
          <p>
            {data?.tmsConnected
              ? 'Creates a real NDR via POST /v1/sandbox/ndr and starts the rescue conversation.'
              : 'Starts a local case in this demo workspace. Connect a TMS key to write to the live sandbox.'}
          </p>
          <Select label="Failure reason" value={reason} onChange={choose} options={reasons} />
          <div className="fieldgrid">
            <Select label="Language" value={lang} onChange={language} options={languages} />
            <Select label="Brand" value={brand} onChange={company} options={brands} />
          </div>
          <div className="btns">
            <button type="button" className="outline" onClick={close}>
              Cancel
            </button>
            <button type="button" className="primary" onClick={start} disabled={busy}>
              Start conversation
            </button>
          </div>
        </Modal>
      )}
      {modal === 'regression' && s && (
        <RegressionModal s={s} close={close} submit={createReg} busy={busy} errorAlert={alert} />
      )}
      {modal === 'info' && (
        <ApiInfo
          token={token.current}
          mode={data?.mode || 'demo'}
          tmsBaseUrl={data?.tmsBaseUrl || 'https://d2fx6o52qv8n2b.cloudfront.net'}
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
          <CheckCircle2 />
          {toast}
        </div>
      )}
    </>
  );
}
