'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Loader2, PhoneOff, RotateCw, ShieldCheck, Video } from 'lucide-react';
import Avatar from '@/components/ui/Avatar';
import type { SessionRoomInfo } from '@/lib/db/queries/video';
import { mediaProblem, ROOM_FAILED, type MediaProblem } from '@/lib/video/messages';
import CallFrame, { type CallDetails } from './CallFrame';

const timeFormat = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});

const clockFormat = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });

/** How often the waiting page checks for changes, such as the mentor confirming. */
const REFRESH_MS = 20_000;

/**
 * Ask for the camera and microphone before joining, so a blocked permission
 * is explained here. Returns what is wrong, or null. The camera is switched
 * off again straight away: the call turns it on itself. No camera is fine as
 * long as there is a microphone.
 */
async function checkMedia(): Promise<MediaProblem | null> {
  if (!navigator.mediaDevices?.getUserMedia) return mediaProblem('Unsupported');
  const tryMedia = async (wanted: MediaStreamConstraints) => {
    const stream = await navigator.mediaDevices.getUserMedia(wanted);
    stream.getTracks().forEach((track) => track.stop());
  };
  try {
    await tryMedia({ audio: true, video: true });
    return null;
  } catch (err) {
    const name = (err as DOMException).name;
    if (name !== 'NotFoundError') return mediaProblem(name);
    return tryMedia({ audio: true }).then(
      () => null,
      (e: DOMException) => mediaProblem(e.name),
    );
  }
}

function until(target: number, now: number): string {
  const s = Math.max(0, Math.round((target - now) / 1000));
  const d = Math.floor(s / 86_400);
  const h = Math.floor((s % 86_400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d} day${d === 1 ? '' : 's'} ${h} h`;
  if (h > 0) return `${h} h ${m} min`;
  return m > 0 ? `${m} min` : 'less than a minute';
}

/**
 * The session room: a waiting card until the call opens, a camera and
 * microphone check, then Daily's call screen, joined with this person's own
 * meeting token. Anything that goes wrong is said on screen, with a way to
 * try again. Whether the call is open follows the server's clock; times are
 * shown in the viewer's own timezone.
 */
export default function SessionRoom({ info, backHref }: { info: SessionRoomInfo; backHref: string }) {
  const [now, setNow] = useState<number | null>(null);
  const [call, setCall] = useState<CallDetails | null>(null);
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [media, setMedia] = useState<MediaProblem | null>(null);
  const router = useRouter();

  const opens = Date.parse(info.opensAt);
  const closes = Date.parse(info.closesAt);
  const leaveUrl = `/api/sessions/${info.bookingId}/leave`;

  // Follow the server's clock: its time when the page was sent, plus the time since.
  useEffect(() => {
    const offset = Date.parse(info.serverNow) - Date.now();
    const tick = () => setNow(Date.now() + offset);
    tick();
    const t = setInterval(tick, 1_000);
    return () => clearInterval(t);
  }, [info.serverNow]);

  // While waiting, pick up changes (the mentor confirms, or someone cancels) without a reload.
  const over = now !== null && now > closes;
  const waiting = !call && !over && (info.status === 'pending' || info.status === 'confirmed');
  useEffect(() => {
    if (!waiting) return;
    router.refresh();
    const t = setInterval(() => router.refresh(), REFRESH_MS);
    return () => clearInterval(t);
  }, [waiting, router]);

  // Leaving the page (closing the tab, navigating away) records the call's timing too.
  useEffect(() => {
    if (!call) return;
    const onHide = () => navigator.sendBeacon(leaveUrl);
    window.addEventListener('pagehide', onHide);
    return () => window.removeEventListener('pagehide', onHide);
  }, [call, leaveUrl]);

  const join = useCallback(
    async (mediaOff = false) => {
      setJoining(true);
      setError(null);
      setMedia(null);
      const problem = mediaOff ? null : await checkMedia();
      if (problem) {
        setMedia(problem);
        setJoining(false);
        return;
      }
      const res = await fetch(`/api/sessions/${info.bookingId}/join`, { method: 'POST' }).catch(() => null);
      const data = await res?.json().catch(() => null);
      setJoining(false);
      if (!res) {
        setError("We couldn't reach Pathora. Check your connection, then retry.");
      } else if (!res.ok || !data?.roomUrl || !data?.token) {
        setError(data?.error ?? ROOM_FAILED);
      } else {
        setCall({ roomUrl: data.roomUrl, token: data.token, mediaOff });
      }
    },
    [info.bookingId],
  );

  /** The call stopped by itself: record its timing, then offer to rejoin. */
  const callFailed = useCallback(
    (message: string) => {
      fetch(leaveUrl, { method: 'POST' }).catch(() => null);
      setError(message);
      setCall(null);
    },
    [leaveUrl],
  );

  const leave = async () => {
    await fetch(leaveUrl, { method: 'POST' }).catch(() => null);
    window.location.href = backHref;
  };

  const header = (
    <header className="flex h-16 shrink-0 items-center justify-between gap-4 border-b border-white/10 px-5 md:px-8">
      <div className="flex min-w-0 items-center gap-3">
        {!call && (
          <Link href={backHref} aria-label="Back" className="rounded p-1.5 text-white/60 transition-colors hover:bg-white/10 hover:text-white">
            <ArrowLeft size={18} />
          </Link>
        )}
        <div className="min-w-0">
          <p className="truncate text-[15px] font-semibold text-white">Session with {info.otherName}</p>
          <p className="truncate text-[12.5px] text-white/55">{info.topic} · 45 min</p>
        </div>
      </div>
      {call && (
        <button
          onClick={leave}
          className="inline-flex shrink-0 items-center gap-2 rounded bg-white px-4 py-2 text-[13.5px] font-medium text-ink transition-colors hover:bg-white/90"
        >
          <PhoneOff size={15} />
          Leave session
        </button>
      )}
    </header>
  );

  if (call) {
    return (
      <div className="flex h-[100dvh] flex-col bg-[#111]">
        {header}
        <CallFrame call={call} onLeft={leave} onFailed={callFailed} />
      </div>
    );
  }

  let body: React.ReactNode;
  if (info.status !== 'confirmed') {
    const reason =
      info.status === 'pending'
        ? `${info.otherName} has not confirmed this session yet. The call opens once it is confirmed.`
        : info.status === 'cancelled'
          ? 'This session was cancelled.'
          : 'This session has already taken place.';
    body = <p className="text-[15px] leading-relaxed text-white/70">{reason}</p>;
  } else if (now === null) {
    body = <Loader2 size={22} className="animate-spin text-white/50" />;
  } else if (now > closes) {
    body = <p className="text-[15px] leading-relaxed text-white/70">This session has finished.</p>;
  } else {
    const open = now >= opens;
    const opensToday = new Date(opens).toDateString() === new Date(now).toDateString();
    const retrying = open && !joining && (error !== null || media !== null);
    body = (
      <>
        <p className="text-[15px] text-white/70">
          {timeFormat.format(new Date(info.startsAt))} · 45 minutes
        </p>
        <p className="mt-1 text-[13.5px] text-white/50">
          {open
            ? 'The call is open.'
            : `Session opens at ${opensToday ? clockFormat.format(opens) : timeFormat.format(opens)}, in ${until(opens, now)}.`}
        </p>
        <p className="mt-1 text-[12.5px] text-white/50">
          Times are in your timezone ({Intl.DateTimeFormat().resolvedOptions().timeZone})
        </p>
        <button
          onClick={() => join()}
          disabled={!open || joining}
          className="mt-7 inline-flex items-center gap-2 rounded bg-white px-6 py-3 text-[15px] font-medium text-ink transition-colors hover:bg-white/90 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {joining ? (
            <Loader2 size={17} className="animate-spin" />
          ) : retrying ? (
            <RotateCw size={17} />
          ) : (
            <Video size={17} />
          )}
          {!open ? 'Not open yet' : joining ? 'Joining…' : error ? 'Retry' : media ? 'Try again' : 'Join the call'}
        </button>
        {joining && (
          <p className="mt-4 text-[13.5px] text-white/70">
            If your browser asks, allow the camera and microphone. This can take a few seconds.
          </p>
        )}
        {error && (
          <p role="alert" className="mt-4 max-w-sm text-[13.5px] text-white">
            {error}
          </p>
        )}
        {media && (
          <div role="alert" className="mt-5 max-w-sm rounded-lg border border-white/20 p-4 text-left">
            <p className="text-[14px] font-semibold text-white">{media.title}</p>
            <p className="mt-1 text-[13px] leading-relaxed text-white/70">{media.help}</p>
            <button
              onClick={() => join(true)}
              className="mt-3 text-[13px] font-medium text-white underline underline-offset-2"
            >
              Join without camera and microphone
            </button>
          </div>
        )}
        <p className="mt-8 flex max-w-sm items-start gap-2 text-left text-[12.5px] leading-relaxed text-white/50">
          <ShieldCheck size={15} className="mt-0.5 shrink-0" />
          Private room: only you and {info.otherName} can join. Sessions are never recorded. Your browser will ask
          to use your camera and microphone.
        </p>
      </>
    );
  }

  return (
    <div className="flex min-h-[100dvh] flex-col bg-[#111]">
      {header}
      <main className="flex flex-1 flex-col items-center justify-center px-5 py-12 text-center">
        <Avatar initials={info.otherInitials} photo={info.otherPhoto} size="xl" tone="dark" />
        <h1 className="mt-6 text-[22px] font-semibold tracking-[-0.01em] text-white">{info.otherName}</h1>
        <div className="mt-2 flex flex-col items-center">{body}</div>
      </main>
    </div>
  );
}
