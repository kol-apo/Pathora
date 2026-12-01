/**
 * What a person sees when the camera, the microphone or the call itself goes
 * wrong. Pure functions, so every message can be tested without a browser.
 */

export const ROOM_FAILED = "Couldn't start the room. Please retry.";

export interface MediaProblem {
  title: string;
  help: string;
}

/** From the name of the error a browser gives when asked for the camera and microphone. */
export function mediaProblem(errorName: string | undefined): MediaProblem {
  switch (errorName) {
    case 'NotAllowedError':
    case 'SecurityError':
      return {
        title: 'Allow camera and microphone',
        help: "Your browser is blocking them. Use the camera or lock icon beside the address bar to allow both, then try again. On a phone, also check the browser's permissions in your phone settings.",
      };
    case 'NotFoundError':
    case 'OverconstrainedError':
      return {
        title: 'No camera or microphone found',
        help: 'Connect one and try again. You can also join without them to listen and use the chat.',
      };
    case 'NotReadableError':
    case 'AbortError':
      return {
        title: 'Your camera or microphone is in use',
        help: 'Close other apps or tabs that may be using them (Zoom, Teams, Meet), then try again.',
      };
    case 'Unsupported':
      return {
        title: "This browser can't use your camera or microphone",
        help: 'Open Pathora at its https:// address in an up-to-date Chrome, Edge, Firefox or Safari, not inside another app.',
      };
    default:
      return {
        title: "We couldn't check your camera and microphone",
        help: 'Try again, or join without them and turn them on in the call.',
      };
  }
}

/** From the type of error Daily gives when it ends a call. */
export function callProblem(type: string | undefined): string {
  switch (type) {
    case 'nbf-room':
    case 'nbf-token':
      return "The room isn't open yet. Wait a moment, then retry.";
    case 'exp-room':
    case 'exp-token':
      return 'This session has finished, so the room has closed.';
    case 'meeting-full':
      return 'The room is full. Close Pathora in any other tab or device, then retry.';
    case 'ejected':
      return 'You were disconnected. This can happen when you join from another tab or device. Retry to join here instead.';
    case 'connection-error':
      return 'The connection was lost. Check your internet (some office and school networks block video calls), then retry.';
    default:
      return ROOM_FAILED;
  }
}

const CAMERA_ERRORS: Record<string, string> = {
  permissions: 'NotAllowedError',
  'not-found': 'NotFoundError',
  constraints: 'OverconstrainedError',
  'cam-in-use': 'NotReadableError',
  'mic-in-use': 'NotReadableError',
  'cam-mic-in-use': 'NotReadableError',
  'undefined-mediadevices': 'Unsupported',
};

/** Daily's camera errors, in the same words as the browser's. */
export function cameraProblem(type: string | undefined): MediaProblem {
  return mediaProblem(type ? CAMERA_ERRORS[type] : undefined);
}
