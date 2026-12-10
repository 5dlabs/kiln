import type {
  ComputerKeyModifiers,
  ComputerMouseButton,
  ComputerSpaceInputEvent,
  ComputerSpaceResolution,
} from "./computerSpaceTypes";

export const DEFAULT_COMPUTER_RESOLUTION: ComputerSpaceResolution = {
  width: 1280,
  height: 800,
};

export interface FittedViewport {
  readonly width: number;
  readonly height: number;
  readonly offsetX: number;
  readonly offsetY: number;
  readonly scaleX: number;
  readonly scaleY: number;
}

export interface RectLike {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface RemotePoint {
  readonly x: number;
  readonly y: number;
}

export interface ContainerRemotePoint extends RemotePoint {
  readonly inside: boolean;
}

export interface PointerMoveCoalescer<T> {
  queue(event: T): void;
  flush(): void;
  cancel(): void;
}

function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

/**
 * Computes the largest aspect-ratio-preserving surface rectangle that fits inside
 * a container while maintaining the remote display aspect ratio.
 */
export function computeFittedViewport(
  containerWidth: number,
  containerHeight: number,
  remoteWidth: number,
  remoteHeight: number,
): FittedViewport {
  if (
    !Number.isFinite(containerWidth) ||
    !Number.isFinite(containerHeight) ||
    !Number.isFinite(remoteWidth) ||
    !Number.isFinite(remoteHeight) ||
    containerWidth <= 0 ||
    containerHeight <= 0 ||
    remoteWidth <= 0 ||
    remoteHeight <= 0
  ) {
    return { width: 0, height: 0, offsetX: 0, offsetY: 0, scaleX: 1, scaleY: 1 };
  }

  const scale = Math.min(containerWidth / remoteWidth, containerHeight / remoteHeight);
  const width = remoteWidth * scale;
  const height = remoteHeight * scale;
  const offsetX = (containerWidth - width) / 2;
  const offsetY = (containerHeight - height) / 2;

  return {
    width,
    height,
    offsetX,
    offsetY,
    scaleX: width > 0 ? remoteWidth / width : 1,
    scaleY: height > 0 ? remoteHeight / height : 1,
  };
}

/**
 * Maps CSS client coordinates relative to the fitted canvas surface rect into
 * clamped integer remote logical coordinates in `[0, remoteWidth - 1] x [0, remoteHeight - 1]`.
 */
export function mapClientPointToRemote(
  clientX: number,
  clientY: number,
  surfaceRect: RectLike,
  remoteWidth: number,
  remoteHeight: number,
): RemotePoint {
  const maxX = Math.max(0, Math.round(remoteWidth) - 1);
  const maxY = Math.max(0, Math.round(remoteHeight) - 1);

  if (surfaceRect.width <= 0 || surfaceRect.height <= 0 || remoteWidth <= 0 || remoteHeight <= 0) {
    return { x: 0, y: 0 };
  }

  const normX = clamp((clientX - surfaceRect.left) / surfaceRect.width, 0, 1);
  const normY = clamp((clientY - surfaceRect.top) / surfaceRect.height, 0, 1);

  return {
    x: clamp(Math.round(normX * maxX), 0, maxX),
    y: clamp(Math.round(normY * maxY), 0, maxY),
  };
}

/**
 * Maps CSS client coordinates relative to an outer letterboxed/pillarboxed container rect
 * into clamped integer remote logical coordinates, reporting whether the pointer fell inside
 * the active display viewport.
 */
export function mapContainerPointToRemote(
  clientX: number,
  clientY: number,
  containerRect: RectLike,
  remoteWidth: number,
  remoteHeight: number,
): ContainerRemotePoint {
  const fitted = computeFittedViewport(
    containerRect.width,
    containerRect.height,
    remoteWidth,
    remoteHeight,
  );
  if (fitted.width <= 0 || fitted.height <= 0) {
    return { x: 0, y: 0, inside: false };
  }

  const surfaceRect: RectLike = {
    left: containerRect.left + fitted.offsetX,
    top: containerRect.top + fitted.offsetY,
    width: fitted.width,
    height: fitted.height,
  };

  const relX = clientX - surfaceRect.left;
  const relY = clientY - surfaceRect.top;
  const inside = relX >= 0 && relX <= surfaceRect.width && relY >= 0 && relY <= surfaceRect.height;

  const point = mapClientPointToRemote(clientX, clientY, surfaceRect, remoteWidth, remoteHeight);
  return { x: point.x, y: point.y, inside };
}

/**
 * Coalesces high-frequency pointer_move events so at most one move is emitted per animation frame,
 * while supporting immediate `flush()` before clicks or wheel events.
 */
export function createPointerMoveCoalescer<T>(
  emit: (event: T) => void,
  scheduleRaf: (cb: () => void) => number,
  cancelRaf: (handle: number) => void,
): PointerMoveCoalescer<T> {
  let pending: T | null = null;
  let rafHandle: number | null = null;

  const flush = () => {
    if (rafHandle !== null) {
      cancelRaf(rafHandle);
      rafHandle = null;
    }
    if (pending === null) return;
    const next = pending;
    pending = null;
    emit(next);
  };

  const queue = (event: T) => {
    pending = event;
    if (rafHandle === null) {
      rafHandle = scheduleRaf(() => {
        rafHandle = null;
        if (pending === null) return;
        const next = pending;
        pending = null;
        emit(next);
      });
    }
  };

  const cancel = () => {
    if (rafHandle !== null) {
      cancelRaf(rafHandle);
      rafHandle = null;
    }
    pending = null;
  };

  return { queue, flush, cancel };
}

export function translateMouseButton(button: number): ComputerMouseButton {
  switch (button) {
    case 0:
      return "left";
    case 1:
      return "middle";
    case 2:
      return "right";
    case 3:
      return "back";
    case 4:
      return "forward";
    default:
      return "left";
  }
}

export function extractKeyModifiers(
  event: Pick<
    KeyboardEvent | MouseEvent | PointerEvent | WheelEvent,
    "ctrlKey" | "altKey" | "shiftKey" | "metaKey"
  >,
): ComputerKeyModifiers {
  return {
    ctrl: Boolean(event.ctrlKey),
    alt: Boolean(event.altKey),
    shift: Boolean(event.shiftKey),
    meta: Boolean(event.metaKey),
  };
}

/**
 * Escape chord that releases keyboard capture back to the host app:
 * `Ctrl+Shift+Escape` or `Alt+Escape`.
 */
export function isKeyboardReleaseChord(
  event: Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "shiftKey" | "altKey" | "metaKey">,
): boolean {
  const isEscape = event.key === "Escape" || event.code === "Escape";
  if (!isEscape) return false;
  if (event.ctrlKey && event.shiftKey && !event.altKey && !event.metaKey) return true;
  if (event.altKey && !event.ctrlKey && !event.shiftKey && !event.metaKey) return true;
  return false;
}

export function translateKeyboardEvent(
  event: Pick<
    KeyboardEvent,
    "key" | "code" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey" | "repeat"
  >,
  phase: "down" | "up",
): ComputerSpaceInputEvent {
  const modifiers = extractKeyModifiers(event);
  if (phase === "up") {
    return {
      type: "key_up",
      key: event.key,
      code: event.code,
      modifiers,
    };
  }

  const text =
    event.key.length === 1 && !modifiers.ctrl && !modifiers.alt && !modifiers.meta
      ? event.key
      : undefined;

  return {
    type: "key_down",
    key: event.key,
    code: event.code,
    modifiers,
    repeat: Boolean(event.repeat),
    ...(text !== undefined ? { text } : {}),
  };
}
