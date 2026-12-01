'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Check, Loader2 } from 'lucide-react';
import LocalTime from '@/components/dashboard/LocalTime';
import { useHydrated } from '@/components/ui/useHydrated';
import type { BridgeMentor } from '@/lib/db/queries/discovery';

type State = 'ready' | 'booking' | 'done';

/**
 * Under each recommended mentor: why they were matched, their next open time,
 * and one tap to ask for it. The server checks the time again when it is
 * tapped; if it has gone, the student is told and offered the next one, and
 * nothing is booked until they tap again.
 */
export default function MatchBooking({
  mentor,
  resultId,
}: {
  mentor: BridgeMentor;
  /** The saved result this match is on, or null when it was not saved. */
  resultId: string | null;
}) {
  const router = useRouter();
  const hydrated = useHydrated();
  const [state, setState] = useState<State>('ready');
  const [slot, setSlot] = useState(mentor.nextSlotAt ?? null);
  const [message, setMessage] = useState<string | null>(null);
  const profileHref = `/consultants/${mentor.id}${resultId ? `?bridge=${resultId}` : ''}`;
  const firstName = mentor.displayName.split(' ')[0];

  /** The mentor's next open time now, after the one shown has gone. */
  const loadNextSlot = async () => {
    const res = await fetch(`/api/mentors/${mentor.id}/slots`).catch(() => null);
    const data = res?.ok ? await res.json().catch(() => null) : null;
    if (!data) {
      setSlot(null);
      setMessage(`That time has just gone. See ${firstName}'s other times.`);
      return;
    }
    const next: string | null = data.slots[0]?.startsAt ?? null;
    setSlot(next);
    setMessage(
      next
        ? 'That time has just gone. Their next open time is shown above.'
        : 'That time has just gone, and there are no other open times right now.',
    );
  };

  const book = async () => {
    if (!slot || state !== 'ready') return;
    setState('booking');
    setMessage(null);
    const res = await fetch('/api/bookings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mentorId: mentor.id,
        startsAt: slot,
        topic: 'Career guidance session',
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        ...(resultId ? { discoveryResultId: resultId, viaBridge: true, withoutProfileView: true } : {}),
      }),
    }).catch(() => null);
    const data = await res?.json().catch(() => null);

    if (res?.ok) {
      setState('done');
      // The dashboard's next step and session list now include this one.
      router.refresh();
      return;
    }
    if (data?.code === 'SLOT_TAKEN' || data?.code === 'SLOT_UNAVAILABLE') await loadNextSlot();
    else if (!res) setMessage("We couldn't confirm this booking. Check your Sessions page before trying again.");
    else if (res.status === 401) setMessage('Sign in as a student to book this session.');
    else setMessage(data?.error ?? 'Your session was not booked. Please try again.');
    setState('ready');
  };

  const booked = state === 'done' || mentor.hasSession;

  return (
    <div className="flex flex-col gap-3">
      {mentor.sharedInterests.length > 0 && (
        <div>
          <p className="text-micro font-semibold uppercase text-faint">Why this mentor</p>
          <p className="mt-1.5 text-[13px] leading-relaxed text-ink">
            You share an interest in{' '}
            <span className="font-medium">{mentor.sharedInterests.join(' and ')}</span> work.
          </p>
        </div>
      )}

      {booked ? (
        <div role="status" className="rounded bg-sky-soft px-3.5 py-3 text-[13px] leading-relaxed text-navy">
          <p className="flex items-center gap-1.5 font-medium">
            <Check size={14} />
            {state === 'done' ? 'Session requested' : 'You have a session together'}
          </p>
          {state === 'done' && slot && (
            <p>
              <LocalTime iso={slot} />. {firstName} will confirm it.
            </p>
          )}
          <Link href="/sessions" className="font-medium underline underline-offset-2">
            View your sessions
          </Link>
        </div>
      ) : (
        <>
          <div>
            <p className="text-micro font-semibold uppercase text-faint">Next available slot</p>
            <p className="mt-1.5 text-[13.5px] font-medium text-ink">
              {slot ? <LocalTime iso={slot} /> : 'No open times right now'}
            </p>
            {slot && <p className="text-[12px] text-muted">45 minutes, free, in your local time</p>}
          </div>
          {message && (
            <p role="alert" className="text-[12.5px] leading-relaxed text-ink">
              {message}
            </p>
          )}
          {slot && (
            <button
              type="button"
              onClick={book}
              disabled={!hydrated || state === 'booking'}
              aria-label={`Book this slot with ${mentor.displayName}`}
              className="inline-flex items-center justify-center gap-2 rounded bg-navy py-[11px] text-sm font-medium text-white transition-colors hover:bg-navy-deep disabled:opacity-60"
            >
              {state === 'booking' && <Loader2 size={15} className="animate-spin" />}
              {state === 'booking' ? 'Booking…' : 'Book this slot'}
            </button>
          )}
          <Link
            href={profileHref}
            className="text-center text-[13px] font-medium text-ink underline-offset-2 hover:underline"
          >
            {slot ? 'See profile and other times' : 'See profile'}
          </Link>
        </>
      )}
    </div>
  );
}
