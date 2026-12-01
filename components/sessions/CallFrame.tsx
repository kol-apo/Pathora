'use client';

import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { DailyCall } from '@daily-co/daily-js';
import { callProblem, cameraProblem, type MediaProblem } from '@/lib/video/messages';

export interface CallDetails {
  roomUrl: string;
  token: string;
  /** Join with the camera and microphone off, when they cannot be used. */
  mediaOff: boolean;
}

/**
 * Daily's call screen. Uses Daily's own library rather than a plain frame, so
 * a problem inside the call is reported to Pathora and shown, not lost.
 */
export default function CallFrame({
  call,
  onLeft,
  onFailed,
}: {
  call: CallDetails;
  /** The person pressed Leave inside the call. */
  onLeft: () => void;
  /** The call ended or never started, with the reason in plain words. */
  onFailed: (message: string) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [camera, setCamera] = useState<MediaProblem | null>(null);
  // Kept in a ref: a new callback from the parent must not restart the call.
  const handlers = useRef({ onLeft, onFailed });
  handlers.current = { onLeft, onFailed };

  useEffect(() => {
    let finished = false;
    let frame: DailyCall | null = null;
    const finish = (tell: () => void) => {
      if (finished) return;
      finished = true;
      tell();
    };

    (async () => {
      try {
        const { default: Daily } = await import('@daily-co/daily-js');
        // Only one call can exist at a time: let the last one finish closing.
        await Daily.getCallInstance()?.destroy();
        if (finished || !container.current) return;

        frame = Daily.createFrame(container.current, {
          showLeaveButton: true,
          iframeStyle: { width: '100%', height: '100%', border: '0' },
        });
        // "error" comes before "left-meeting", so a failure is never mistaken for leaving.
        frame.on('error', (event) => {
          console.error('[video] call ended:', event.error?.type ?? 'unknown');
          finish(() => handlers.current.onFailed(callProblem(event.error?.type)));
        });
        frame.on('left-meeting', () => finish(() => handlers.current.onLeft()));
        frame.on('camera-error', (event) => setCamera(cameraProblem(event.error?.type)));

        await frame.join({
          url: call.roomUrl,
          token: call.token,
          ...(call.mediaOff ? { startVideoOff: true, startAudioOff: true } : {}),
        });
      } catch {
        // The library could not load, or joining failed without an "error" event.
        finish(() => handlers.current.onFailed(callProblem('connection-error')));
      }
    })();

    return () => {
      finished = true;
      frame?.destroy().catch(() => {});
    };
  }, [call]);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {camera && (
        <div role="alert" className="flex items-start gap-3 bg-white px-5 py-3 text-[13.5px] text-ink md:px-8">
          <p className="flex-1">
            <span className="font-semibold">{camera.title}.</span> {camera.help}
          </p>
          <button onClick={() => setCamera(null)} aria-label="Close this message" className="rounded p-1 hover:bg-surface">
            <X size={16} />
          </button>
        </div>
      )}
      <div ref={container} className="min-h-0 w-full flex-1" />
    </div>
  );
}
