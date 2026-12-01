'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Search } from 'lucide-react';
import Input from '@/components/ui/Input';
import ConsultantCard from '@/components/consultant/ConsultantCard';
import SectorFilter from '@/components/consultant/SectorFilter';
import { useDebounced } from '@/components/ui/useDebounced';
import { toConsultant } from '@/lib/mentors';
import type { MentorDTO } from '@/lib/db/queries/dto';
import { SECTORS, type Consultant } from '@/lib/types';

type SortKey = 'experience' | 'rating' | 'booked';

const sortLabels: Record<SortKey, string> = {
  experience: 'Most experienced',
  rating: 'Highest rated',
  booked: 'Most booked',
};

const PAGE_SIZE = 6;
/** How many more each "Show more" loads, at most. */
const MORE_SIZE = 24;

type LoadState = 'loading' | 'ready' | 'error';

export default function ExplorePage() {
  const [query, setQuery] = useState('');
  const [sector, setSector] = useState('All');
  const [sort, setSort] = useState<SortKey>('experience');
  const search = useDebounced(query.trim());
  const [total, setTotal] = useState(0);
  const [more, setMore] = useState<'idle' | 'loading' | 'error'>('idle');
  /** The request whose results are on screen or on their way; a new one cancels it. */
  const current = useRef<AbortController | null>(null);
  /** The sector and sort on screen: only changing those shows the loading outline. */
  const shown = useRef('');
  const [consultants, setConsultants] = useState<Consultant[]>([]);
  const [load, setLoad] = useState<LoadState>('loading');
  const [attempt, setAttempt] = useState(0);

  // Arriving from a sector card on the landing page (/explore?sector=Finance)
  // opens Explore already filtered to that sector.
  useEffect(() => {
    const requested = new URLSearchParams(window.location.search).get('sector');
    if (requested && (SECTORS as string[]).includes(requested)) setSector(requested);
  }, []);

  /** One page from the API, which does the filtering, searching, ordering and counting. */
  const fetchPage = async (skip: number, limit: number, signal: AbortSignal) => {
    const params = new URLSearchParams({ sort, partners: 'first', skip: String(skip), limit: String(limit) });
    if (sector !== 'All') params.set('sector', sector);
    if (search) params.set('q', search);
    const res = await fetch(`/api/mentors?${params}`, { signal });
    if (!res.ok) throw new Error(String(res.status));
    const data: { mentors: MentorDTO[]; total: number } = await res.json();
    return { found: data.mentors.map(toConsultant), total: data.total };
  };

  /**
   * Any change starts again from the first page. The abort stops a slow
   * earlier response from landing after a newer one and showing the wrong
   * results. While someone types, the last results stay until new ones arrive.
   */
  useEffect(() => {
    const controller = new AbortController();
    current.current = controller;
    const view = `${sector}|${sort}|${attempt}`;
    if (shown.current !== view) setLoad('loading');
    shown.current = view;
    setMore('idle');

    fetchPage(0, PAGE_SIZE, controller.signal)
      .then((page) => {
        setConsultants(page.found);
        setTotal(page.total);
        setLoad('ready');
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoad('error');
      });

    return () => controller.abort();
    // fetchPage only reads the values listed here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sector, sort, search, attempt]);

  const remaining = total - consultants.length;
  const next = Math.min(remaining, MORE_SIZE);

  const showMore = async () => {
    const signal = current.current!.signal;
    setMore('loading');
    try {
      const page = await fetchPage(consultants.length, next, signal);
      if (signal.aborted) return;
      setConsultants((have) => [...have, ...page.found.filter((c) => !have.some((h) => h.id === c.id))]);
      // An empty page means there is nothing left, whatever the count said earlier.
      setTotal(page.found.length > 0 ? page.total : consultants.length);
      setMore('idle');
    } catch {
      if (!signal.aborted) setMore('error');
    }
  };

  const resetFilters = () => {
    setQuery('');
    setSector('All');
  };

  return (
    <>
      <main className="mx-auto max-w-[1440px]">
        <header className="px-5 pb-8 pt-10 md:px-10">
          <h1 className="text-[26px] font-bold leading-[1.1] tracking-[-0.03em] text-ink md:text-[30px]">
            Mentors
          </h1>
          <p className="mt-2 max-w-[560px] text-[15px] leading-relaxed text-muted">
            Vetted professionals across Africa, giving free sessions to students. Browse by sector,
            then book a video call.
          </p>
        </header>

        {/* Search, sort, and the sticky sector bar */}
        <div className="sticky top-14 z-30 border-b border-line bg-white px-5 pb-5 pt-4 md:px-10 lg:top-0">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <Input
              icon={<Search size={17} strokeWidth={1.5} />}
              placeholder="Search by name, role, company or skill"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Search mentors"
              className="flex-1"
            />
            <div className="relative shrink-0">
              <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm text-muted">
                Sort
              </span>
              <select
                value={sort}
                onChange={(e) => setSort(e.target.value as SortKey)}
                aria-label="Sort mentors"
                className="h-[46px] w-full appearance-none rounded border border-line bg-white pl-[52px] pr-10 text-sm font-medium text-ink focus:border-navy focus:outline-none"
              >
                {(Object.keys(sortLabels) as SortKey[]).map((key) => (
                  <option key={key} value={key}>
                    {sortLabels[key]}
                  </option>
                ))}
              </select>
              <ChevronDown
                size={15}
                strokeWidth={1.5}
                className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-muted"
              />
            </div>
          </div>

          <div className="mt-[18px] flex flex-wrap items-center justify-between gap-3">
            <SectorFilter active={sector} onChange={setSector} />
            <p className="text-[13.5px] text-muted" aria-live="polite">
              {load === 'ready'
                ? `${total} mentor${total === 1 ? '' : 's'}`
                : load === 'loading'
                  ? 'Loading…'
                  : ''}
            </p>
          </div>
        </div>

        {load === 'loading' ? (
          <div
            className="grid gap-5 px-5 pb-14 pt-6 md:grid-cols-2 md:px-10 lg:grid-cols-3"
            aria-busy="true"
            aria-label="Loading mentors"
          >
            {Array.from({ length: PAGE_SIZE }, (_, i) => (
              <ConsultantCardSkeleton key={i} />
            ))}
          </div>
        ) : load === 'error' ? (
          <div className="mx-auto max-w-sm px-5 py-24 text-center">
            <h2 className="text-xl font-semibold tracking-[-0.02em] text-ink">
              We couldn&apos;t load mentors
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-muted">
              Check your connection and try again.
            </p>
            <button
              onClick={() => setAttempt((n) => n + 1)}
              className="mt-6 rounded bg-navy px-6 py-3 text-sm font-medium text-white transition-colors hover:bg-navy-deep"
            >
              Try again
            </button>
          </div>
        ) : consultants.length > 0 ? (
          <>
            <div
              className={`grid gap-5 px-5 pt-6 md:grid-cols-2 md:px-10 lg:grid-cols-3 ${
                remaining > 0 ? '' : 'pb-14'
              }`}
            >
              {consultants.map((c) => (
                <ConsultantCard key={c.id} consultant={c} />
              ))}
            </div>

            {remaining > 0 && (
              <div className="flex flex-col items-center gap-3 px-5 pb-14 pt-8 md:px-10">
                {more === 'error' && (
                  <p role="alert" className="text-sm text-muted">
                    We couldn&apos;t load more mentors. Try again.
                  </p>
                )}
                <button
                  onClick={showMore}
                  disabled={more === 'loading'}
                  className="rounded border border-line px-[22px] py-[11px] text-sm font-medium text-ink transition-colors hover:bg-surface disabled:opacity-60"
                >
                  {more === 'loading' ? 'Loading…' : `Show ${next} more mentor${next === 1 ? '' : 's'}`}
                </button>
              </div>
            )}
          </>
        ) : (
          <div className="mx-auto max-w-sm px-5 py-24 text-center">
            <h2 className="text-xl font-semibold tracking-[-0.02em] text-ink">
              No mentors match that
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-muted">
              Try a different search, or browse every sector.
            </p>
            <button
              onClick={resetFilters}
              className="mt-6 rounded bg-navy px-6 py-3 text-sm font-medium text-white transition-colors hover:bg-navy-deep"
            >
              Browse all mentors
            </button>
          </div>
        )}

      </main>
    </>
  );
}

/** Same outline as ConsultantCard, so the grid does not jump when data lands. */
function ConsultantCardSkeleton() {
  return (
    <div className="flex animate-pulse flex-col gap-4 rounded-lg border border-line p-[22px]">
      <div className="flex items-center gap-3.5">
        <div className="h-14 w-14 shrink-0 rounded-lg bg-fill" />
        <div className="flex flex-1 flex-col gap-2">
          <div className="h-4 w-2/5 rounded bg-fill" />
          <div className="h-3.5 w-3/5 rounded bg-fill" />
        </div>
      </div>
      <div className="flex gap-[7px]">
        <div className="h-6 w-24 rounded-full bg-fill" />
        <div className="h-6 w-20 rounded-full bg-fill" />
      </div>
      <div className="h-px bg-line" />
      <div className="h-3.5 w-1/3 rounded bg-fill" />
      <div className="h-[42px] rounded bg-fill" />
    </div>
  );
}
