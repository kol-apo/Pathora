'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import Input from '@/components/ui/Input';
import { useDebounced } from '@/components/ui/useDebounced';
import type { OpportunityDTO } from '@/lib/db/queries/dto';
import { OPPORTUNITY_PAGE } from '@/lib/opportunities/format';
import type { Sector } from '@/lib/types';
import OpportunityRow from './OpportunityRow';

interface Page {
  opportunities: OpportunityDTO[];
  total: number;
}

/**
 * Filter by type, by the student's own sector, and by words; closing soonest
 * first. The server sends the first page with the screen; every change after
 * that asks the database for just the listings to show.
 */
export default function OpportunityBrowser({
  firstPage,
  types,
  mySector,
  nowIso,
}: {
  firstPage: Page;
  /** Only the types that have listings, most common first. */
  types: string[];
  mySector: Sector | null;
  /** The server's clock, so "11 days left" reads the same before and after the page loads. */
  nowIso: string;
}) {
  const now = useMemo(() => new Date(nowIso), [nowIso]);
  const [type, setType] = useState<string>('All');
  const [mine, setMine] = useState(false);
  const [query, setQuery] = useState('');
  const search = useDebounced(query.trim());
  const [page, setPage] = useState<Page>(firstPage);
  const [state, setState] = useState<'idle' | 'loading' | 'error'>('idle');
  const [attempt, setAttempt] = useState(0);
  /** The latest request; a newer one cancels it, so old results never replace new ones. */
  const current = useRef<AbortController | null>(null);
  const loadedOnServer = useRef(true);

  const fetchPage = async (skip: number, signal: AbortSignal): Promise<Page> => {
    const params = new URLSearchParams({ skip: String(skip), limit: String(OPPORTUNITY_PAGE) });
    if (type !== 'All') params.set('type', type);
    if (mine && mySector) params.set('sector', mySector);
    if (search) params.set('q', search);
    const res = await fetch(`/api/opportunities?${params}`, { signal });
    if (!res.ok) throw new Error(String(res.status));
    return res.json();
  };

  useEffect(() => {
    const controller = new AbortController();
    current.current = controller;
    // The server already sent the unfiltered first page.
    const unfiltered = type === 'All' && !mine && search === '';
    if (loadedOnServer.current && unfiltered) return () => controller.abort();
    loadedOnServer.current = false;

    setState('loading');
    fetchPage(0, controller.signal)
      .then((found) => {
        setPage(found);
        setState('idle');
      })
      .catch(() => {
        if (!controller.signal.aborted) setState('error');
      });
    return () => controller.abort();
    // fetchPage only reads the values listed here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type, mine, mySector, search, attempt]);

  const showMore = async () => {
    const signal = current.current!.signal;
    setState('loading');
    try {
      const found = await fetchPage(page.opportunities.length, signal);
      if (signal.aborted) return;
      setPage((have) => {
        const ids = new Set(have.opportunities.map((o) => o.id));
        const opportunities = [...have.opportunities, ...found.opportunities.filter((o) => !ids.has(o.id))];
        // An empty page means there is nothing left, whatever the count said earlier.
        return { opportunities, total: found.opportunities.length > 0 ? found.total : opportunities.length };
      });
      setState('idle');
    } catch {
      if (!signal.aborted) setState('error');
    }
  };

  const chip = (active: boolean) =>
    `shrink-0 rounded-full border px-3.5 py-1.5 text-[13px] font-medium transition-colors ${
      active ? 'border-navy bg-navy text-white' : 'border-line text-ink hover:bg-surface'
    }`;

  if (firstPage.total === 0) {
    return (
      <div className="rounded-lg border border-dashed border-line bg-surface px-6 py-12 text-center">
        <p className="text-[15px] font-medium text-ink">No open opportunities yet</p>
        <p className="mx-auto mt-1.5 max-w-md text-sm leading-relaxed text-muted">
          New listings arrive every day. Check back soon.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-3">
        <Input
          icon={<Search size={17} strokeWidth={1.5} />}
          placeholder="Search opportunities"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Search opportunities"
        />
        <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1" role="group" aria-label="Filter by type">
          {['All', ...types].map((t) => (
            <button
              key={t}
              type="button"
              aria-pressed={type === t}
              onClick={() => setType(t)}
              className={chip(type === t)}
            >
              {t}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          {mySector ? (
            <label className="inline-flex cursor-pointer items-center gap-2 text-[13.5px] text-ink">
              <input
                type="checkbox"
                checked={mine}
                onChange={(e) => setMine(e.target.checked)}
                className="h-4 w-4 accent-navy"
              />
              Only {mySector}, and ones open to every field
            </label>
          ) : (
            <span />
          )}
          <span className="text-[13px] text-muted" aria-live="polite">
            {page.total} open opportunit{page.total === 1 ? 'y' : 'ies'}
          </span>
        </div>
      </div>

      {state === 'error' && (
        <p role="alert" className="text-sm text-ink">
          We couldn&apos;t load those opportunities.{' '}
          <button
            type="button"
            onClick={() => {
              loadedOnServer.current = false;
              setAttempt((n) => n + 1);
            }}
            className="font-medium underline underline-offset-2"
          >
            Try again
          </button>
        </p>
      )}

      {page.opportunities.length > 0 ? (
        <section className="overflow-hidden rounded-lg border border-line" aria-busy={state === 'loading'}>
          <div className="flex flex-col divide-y divide-line">
            {page.opportunities.map((o) => (
              <OpportunityRow key={o.id} opportunity={o} showSummary now={now} />
            ))}
          </div>
        </section>
      ) : (
        <p className="rounded-lg border border-dashed border-line bg-surface px-6 py-10 text-center text-sm text-muted">
          Nothing matches those filters.
        </p>
      )}

      {page.total > page.opportunities.length && (
        <button
          type="button"
          onClick={showMore}
          disabled={state === 'loading'}
          className="self-center rounded border border-line px-[22px] py-[11px] text-sm font-medium text-ink transition-colors hover:bg-surface disabled:opacity-60"
        >
          {state === 'loading' ? 'Loading…' : 'Show more'}
        </button>
      )}
    </div>
  );
}
