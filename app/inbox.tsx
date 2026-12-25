'use client';
import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { ArrowUpDown, Search, SlidersHorizontal, X } from 'lucide-react';
import {
  actions,
  brands,
  dateIST,
  finished,
  languages,
  reasons,
  timeIST,
  type Shipment,
} from '../domain/model';
import { priorityScore } from '../domain/intelligence';
import {
  noFilters,
  statusLabels,
  step,
  triage,
  views,
  type Filters,
  type SortBy,
  type View,
} from './logic';
import { AttemptTag, join, Kbd, Modal, Select, SlaTag, Tag } from './view';

const filterNames: Record<keyof Filters, string> = {
  reason: 'Reason',
  lang: 'Language',
  brand: 'Brand',
  status: 'Status',
  outcome: 'Outcome',
  date: 'NDR date (IST)',
};

export const shortcuts: [string, string][] = [
  ['J  or  ↓', 'Next case'],
  ['K  or  ↑', 'Previous case'],
  ['Enter', 'Focus the reply box'],
  ['Esc', 'Leave the reply or search box'],
  ['T', 'Take over, or resume the bot'],
  ['E', 'Resolve without a carrier write, then open the next case'],
  ['/', 'Search'],
  ['F', 'Show or hide filters'],
  ['?', 'Show this list'],
];
export function ShortcutHelp({ close }: { close: () => void }) {
  return (
    <Modal title="Keyboard shortcuts" close={close}>
      <dl className="shortcutList">
        {shortcuts.map(([key, what]) => (
          <div key={key}>
            <dt>
              <kbd>{key}</kbd>
            </dt>
            <dd>{what}</dd>
          </div>
        ))}
      </dl>
    </Modal>
  );
}

const typing = (el: HTMLElement) =>
  el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName);

export function Queue({
  items,
  total,
  selected,
  pick,
  view,
  setView,
  toggle,
  resolve,
  help,
  hint,
  reveal,
  order,
}: {
  items: Shipment[];
  total: number;
  selected?: Shipment;
  pick: (id: string, open?: boolean) => void;
  view: View;
  setView: (v: View) => void;
  toggle: () => void;
  resolve: () => Promise<boolean>;
  help: () => void;
  hint: (text: string) => void;
  reveal: () => void;
  order: RefObject<string[]>;
}) {
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState<Filters>(noFilters);
  const [open, setOpen] = useState(false);
  const [sortBy, setSortBy] = useState<SortBy>('priority');
  const search = useRef<HTMLInputElement>(null);
  const rows = useRef<HTMLDivElement>(null);
  const lastIndex = useRef(0);

  const { shown, counts } = useMemo(
    () => triage(items, { view, filters, query, sortBy }),
    [items, view, filters, query, sortBy],
  );
  const ids = shown.map((s) => s.id);
  const index = selected ? ids.indexOf(selected.id) : -1;
  if (index >= 0) lastIndex.current = index;
  useEffect(() => {
    order.current = shown.map((s) => s.id);
  }, [order, shown]);

  const applied = (Object.keys(filters) as (keyof Filters)[]).filter((k) => filters[k]);
  const allBrands = useMemo(
    () => Array.from(new Set([...brands, ...items.map((v) => v.brand)])),
    [items],
  );
  const fields: [keyof Filters, readonly string[]][] = [
    ['reason', reasons],
    ['status', statusLabels],
    ['brand', allBrands],
    ['lang', languages],
    ['outcome', actions],
  ];
  const clear = () => {
    setQuery('');
    setFilters(noFilters);
    setView('All');
  };

  const move = (by: 1 | -1, focus = true) => {
    const id = step(ids, selected?.id || '', lastIndex.current, by);
    if (!id) return;
    pick(id);
    if (focus)
      requestAnimationFrame(() => {
        const row = rows.current?.querySelector<HTMLElement>(`[data-id="${id}"]`);
        row?.focus({ preventScroll: true });
        row?.scrollIntoView({ block: 'nearest' });
      });
  };

  // Always run the latest handler without re-attaching the listener on every render.
  const onKey = useRef<(e: KeyboardEvent) => void>(() => {});
  onKey.current = (e) => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    if (document.querySelector('dialog[open]')) return;
    const el = e.target as HTMLElement;
    if (typing(el)) {
      if (e.key === 'Escape') el.blur();
      return;
    }
    // Arrows and Enter keep their normal meaning on other controls.
    const neutral = el === document.body || Boolean(rows.current?.contains(el));
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const run = (fn: () => void) => {
      e.preventDefault();
      fn();
    };
    if (key === 'j' || (key === 'ArrowDown' && neutral)) return run(() => move(1));
    if (key === 'k' || (key === 'ArrowUp' && neutral)) return run(() => move(-1));
    if (e.repeat) return;
    if (key === 'Enter' && neutral && selected)
      return run(() => {
        reveal();
        requestAnimationFrame(() => {
          const reply = document.getElementById('reply');
          if (reply) reply.focus();
          else hint('This conversation is closed');
        });
      });
    if (key === '/') return run(() => search.current?.focus());
    if (key === 'f') return run(() => setOpen((v) => !v));
    if (key === '?') return run(help);
    if (!selected) return;
    const locked = finished(selected) || selected.status === 'Verifying';
    if (key === 't') return run(() => (locked ? hint('This conversation is closed') : toggle()));
    if (key === 'e')
      return run(() => {
        if (locked) return hint('This conversation is closed');
        void resolve();
      });
  };
  useEffect(() => {
    const listener = (e: KeyboardEvent) => onKey.current(e);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);

  return (
    <section className="queue" aria-label="Case queue">
      <div className="queueHead">
        <div className="searchBar">
          <label className="search">
            <Search size={14} />
            <input
              ref={search}
              placeholder="Name, AWB, brand, city"
              aria-label="Search shipments"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query ? (
              <button type="button" aria-label="Clear search" className="icon sm" onClick={() => setQuery('')}>
                <X />
              </button>
            ) : (
              <Kbd>/</Kbd>
            )}
          </label>
          <button
            type="button"
            className={join('outline', open && 'on')}
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            <SlidersHorizontal size={14} />
            Filter{applied.length > 0 && ` ${applied.length}`}
          </button>
        </div>
        {open && (
          <div className="filterPanel">
            {fields.map(([k, options]) => (
              <Select
                key={k}
                label={filterNames[k]}
                value={filters[k]}
                all="Any"
                options={options}
                onChange={(v) => setFilters({ ...filters, [k]: v })}
              />
            ))}
            <label className="field">
              {filterNames.date}
              <input
                type="date"
                value={filters.date}
                onChange={(e) => setFilters({ ...filters, date: e.target.value })}
              />
            </label>
          </div>
        )}
        {applied.length > 0 && (
          <div className="appliedRow">
            {applied.map((k) => (
              <button
                type="button"
                key={k}
                aria-label={`Remove filter ${filterNames[k]}: ${filters[k]}`}
                onClick={() => setFilters({ ...filters, [k]: '' })}
              >
                {filters[k]}
                <X size={12} />
              </button>
            ))}
            <button type="button" className="ghost" onClick={() => setFilters(noFilters)}>
              Clear all
            </button>
          </div>
        )}
        <div className="tabs" role="group" aria-label="Queue view">
          {views.map((v) => (
            <button
              type="button"
              key={v}
              aria-pressed={view === v}
              className={view === v ? 'on' : ''}
              onClick={() => setView(v)}
            >
              {v}
              <span>{counts[v]}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="rows" ref={rows}>
        {shown.map((v) => {
          const p = priorityScore(v);
          return (
            <button
              type="button"
              key={v.id}
              data-id={v.id}
              className={join('case', v.id === selected?.id && 'selected')}
              aria-current={v.id === selected?.id ? 'true' : undefined}
              onClick={() => pick(v.id, true)}
            >
              <span className="caseTop">
                <strong>{v.name}</strong>
                <SlaTag s={v} />
              </span>
              <span className="caseMid">
                <span className="clip">
                  {v.brand} · {v.reason}
                </span>
                <span className="amount">₹{v.amount.toLocaleString('en-IN')}</span>
              </span>
              <span className="caseTags">
                <Tag s={v} />
                <AttemptTag s={v} />
                {!finished(v) && p.level !== 'Normal' && (
                  <span
                    className={join('tag plain', p.level === 'Critical' && 'strong')}
                    title={`Priority ${p.score}: ${p.reasons.join(' · ')}`}
                  >
                    {p.level}
                  </span>
                )}
                {v.optedOut && v.status !== 'Stopped' && <span className="tag optout">Opted out</span>}
                <time>
                  {dateIST(v.changed) === dateIST(Date.now()) ? timeIST(v.changed) : dateIST(v.changed)}
                </time>
              </span>
            </button>
          );
        })}
        {!shown.length && (
          <div className="empty">
            <b>{items.length ? 'No cases match' : 'No cases yet'}</b>
            {items.length > 0 && (
              <button type="button" className="outline" onClick={clear}>
                Show all cases
              </button>
            )}
          </div>
        )}
      </div>
      <div className="queueFoot">
        <span>
          {shown.length} shown
          {total > items.length && ` · latest ${items.length} of ${total} loaded`}
        </span>
        <button type="button" onClick={() => setSortBy(sortBy === 'priority' ? 'recent' : 'priority')}>
          <ArrowUpDown size={12} />
          {sortBy === 'priority' ? 'Priority' : 'Recent'}
        </button>
        <button type="button" className="keysBtn" onClick={help}>
          Keys <Kbd>?</Kbd>
        </button>
      </div>
    </section>
  );
}

export function Desk({ mobile, children }: { mobile: string; children: ReactNode }) {
  return <div className={join('desk contentbox', mobile)}>{children}</div>;
}
