import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  computeFittedViewport,
  createPointerMoveCoalescer,
  isKeyboardReleaseChord,
  mapClientPointToRemote,
  mapContainerPointToRemote,
  translateKeyboardEvent,
  translateMouseButton,
} from "./computerSpaceInput";

describe("computeFittedViewport", () => {
  it("pillarboxes horizontally in a wide container", () => {
    expect(computeFittedViewport(1600, 800, 1280, 800)).toEqual({
      width: 1280,
      height: 800,
      offsetX: 160,
      offsetY: 0,
      scaleX: 1,
      scaleY: 1,
    });

    expect(computeFittedViewport(1000, 400, 1280, 800)).toEqual({
      width: 640,
      height: 400,
      offsetX: 180,
      offsetY: 0,
      scaleX: 2,
      scaleY: 2,
    });
  });

  it("letterboxes vertically in a tall container", () => {
    expect(computeFittedViewport(640, 600, 1280, 800)).toEqual({
      width: 640,
      height: 400,
      offsetX: 0,
      offsetY: 100,
      scaleX: 2,
      scaleY: 2,
    });
  });

  it("fills cleanly on an exact 16:10 match", () => {
    expect(computeFittedViewport(1280, 800, 1280, 800)).toEqual({
      width: 1280,
      height: 800,
      offsetX: 0,
      offsetY: 0,
      scaleX: 1,
      scaleY: 1,
    });

    expect(computeFittedViewport(640, 400, 1280, 800)).toEqual({
      width: 640,
      height: 400,
      offsetX: 0,
      offsetY: 0,
      scaleX: 2,
      scaleY: 2,
    });
  });

  it("returns zeroed viewport for zero, negative, NaN, or infinite dimensions", () => {
    const empty = { width: 0, height: 0, offsetX: 0, offsetY: 0, scaleX: 1, scaleY: 1 };
    expect(computeFittedViewport(0, 800, 1280, 800)).toEqual(empty);
    expect(computeFittedViewport(1280, 0, 1280, 800)).toEqual(empty);
    expect(computeFittedViewport(-100, 800, 1280, 800)).toEqual(empty);
    expect(computeFittedViewport(1280, 800, -1280, 800)).toEqual(empty);
    expect(computeFittedViewport(Number.NaN, 800, 1280, 800)).toEqual(empty);
    expect(computeFittedViewport(1280, Number.POSITIVE_INFINITY, 1280, 800)).toEqual(empty);
  });
});

describe("mapClientPointToRemote & mapContainerPointToRemote", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("maps CSS coordinates accurately across exact, pillarboxed, and letterboxed viewports", () => {
    const surfaceRect = { left: 100, top: 50, width: 640, height: 400 };
    expect(mapClientPointToRemote(100, 50, surfaceRect, 1280, 800)).toEqual({ x: 0, y: 0 });
    expect(mapClientPointToRemote(420, 250, surfaceRect, 1280, 800)).toEqual({ x: 640, y: 400 });
    expect(mapClientPointToRemote(740, 450, surfaceRect, 1280, 800)).toEqual({ x: 1279, y: 799 });

    // Pillarboxed container: 1000x400 with 1280x800 remote -> 640x400 centered at offsetX = 180
    const wideContainer = { left: 20, top: 10, width: 1000, height: 400 };
    expect(mapContainerPointToRemote(200, 10, wideContainer, 1280, 800)).toEqual({
      x: 0,
      y: 0,
      inside: true,
    });
    expect(mapContainerPointToRemote(520, 210, wideContainer, 1280, 800)).toEqual({
      x: 640,
      y: 400,
      inside: true,
    });
    expect(mapContainerPointToRemote(840, 410, wideContainer, 1280, 800)).toEqual({
      x: 1279,
      y: 799,
      inside: true,
    });

    // Letterboxed container: 640x600 with 1280x800 remote -> 640x400 centered at offsetY = 100
    const tallContainer = { left: 50, top: 40, width: 640, height: 600 };
    expect(mapContainerPointToRemote(50, 140, tallContainer, 1280, 800)).toEqual({
      x: 0,
      y: 0,
      inside: true,
    });
    expect(mapContainerPointToRemote(370, 340, tallContainer, 1280, 800)).toEqual({
      x: 640,
      y: 400,
      inside: true,
    });
    expect(mapContainerPointToRemote(690, 540, tallContainer, 1280, 800)).toEqual({
      x: 1279,
      y: 799,
      inside: true,
    });
  });

  it("maps identically regardless of devicePixelRatio", () => {
    const surfaceRect = { left: 40, top: 20, width: 640, height: 400 };
    const containerRect = { left: 40, top: 20, width: 1000, height: 400 };

    vi.stubGlobal("devicePixelRatio", 1);
    const surfaceAt1x = mapClientPointToRemote(200, 120, surfaceRect, 1280, 800);
    const containerAt1x = mapContainerPointToRemote(380, 120, containerRect, 1280, 800);

    vi.stubGlobal("devicePixelRatio", 2);
    const surfaceAt2x = mapClientPointToRemote(200, 120, surfaceRect, 1280, 800);
    const containerAt2x = mapContainerPointToRemote(380, 120, containerRect, 1280, 800);

    vi.stubGlobal("devicePixelRatio", 3);
    const surfaceAt3x = mapClientPointToRemote(200, 120, surfaceRect, 1280, 800);
    const containerAt3x = mapContainerPointToRemote(380, 120, containerRect, 1280, 800);

    expect(surfaceAt2x).toEqual(surfaceAt1x);
    expect(surfaceAt3x).toEqual(surfaceAt1x);
    expect(containerAt2x).toEqual(containerAt1x);
    expect(containerAt3x).toEqual(containerAt1x);
  });

  it("clamps coordinates to [0, width - 1] x [0, height - 1] and reports inside accurately", () => {
    const surfaceRect = { left: 100, top: 100, width: 640, height: 400 };
    expect(mapClientPointToRemote(0, -50, surfaceRect, 1280, 800)).toEqual({ x: 0, y: 0 });
    expect(mapClientPointToRemote(5000, 5000, surfaceRect, 1280, 800)).toEqual({
      x: 1279,
      y: 799,
    });
    expect(
      mapClientPointToRemote(100, 100, { left: 0, top: 0, width: 0, height: 400 }, 1280, 800),
    ).toEqual({
      x: 0,
      y: 0,
    });

    // Pillarboxed margins should clamp to edges and set inside: false
    const wideContainer = { left: 0, top: 0, width: 1000, height: 400 };
    expect(mapContainerPointToRemote(50, 200, wideContainer, 1280, 800)).toEqual({
      x: 0,
      y: 400,
      inside: false,
    });
    expect(mapContainerPointToRemote(950, 200, wideContainer, 1280, 800)).toEqual({
      x: 1279,
      y: 400,
      inside: false,
    });

    // Letterboxed margins should clamp to edges and set inside: false
    const tallContainer = { left: 0, top: 0, width: 640, height: 600 };
    expect(mapContainerPointToRemote(320, 20, tallContainer, 1280, 800)).toEqual({
      x: 640,
      y: 0,
      inside: false,
    });
    expect(mapContainerPointToRemote(320, 580, tallContainer, 1280, 800)).toEqual({
      x: 640,
      y: 799,
      inside: false,
    });

    // Invalid container dimensions
    expect(
      mapContainerPointToRemote(10, 10, { left: 0, top: 0, width: 0, height: 0 }, 1280, 800),
    ).toEqual({
      x: 0,
      y: 0,
      inside: false,
    });
  });
});

describe("createPointerMoveCoalescer", () => {
  it("coalesces rapid moves into the latest event on rAF tick", () => {
    let nextHandle = 1;
    const scheduled = new Map<number, () => void>();
    const scheduleRaf = vi.fn((cb: () => void) => {
      const handle = nextHandle++;
      scheduled.set(handle, cb);
      return handle;
    });
    const cancelRaf = vi.fn((handle: number) => {
      scheduled.delete(handle);
    });
    const emit = vi.fn<(event: { x: number; y: number }) => void>();

    const coalescer = createPointerMoveCoalescer(emit, scheduleRaf, cancelRaf);
    coalescer.queue({ x: 10, y: 10 });
    coalescer.queue({ x: 20, y: 20 });
    coalescer.queue({ x: 30, y: 40 });

    expect(scheduleRaf).toHaveBeenCalledTimes(1);
    expect(emit).not.toHaveBeenCalled();

    // Run rAF tick
    scheduled.get(1)?.();
    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledWith({ x: 30, y: 40 });

    // Queuing again schedules a fresh rAF
    coalescer.queue({ x: 50, y: 60 });
    expect(scheduleRaf).toHaveBeenCalledTimes(2);
    scheduled.get(2)?.();
    expect(emit).toHaveBeenCalledTimes(2);
    expect(emit).toHaveBeenLastCalledWith({ x: 50, y: 60 });
  });

  it("emits immediately and cancels pending rAF on flush()", () => {
    const scheduled = new Map<number, () => void>();
    let nextHandle = 10;
    const scheduleRaf = vi.fn((cb: () => void) => {
      const handle = nextHandle++;
      scheduled.set(handle, cb);
      return handle;
    });
    const cancelRaf = vi.fn((handle: number) => {
      scheduled.delete(handle);
    });
    const emit = vi.fn<(event: { x: number; y: number }) => void>();

    const coalescer = createPointerMoveCoalescer(emit, scheduleRaf, cancelRaf);
    coalescer.flush();
    expect(emit).not.toHaveBeenCalled();

    coalescer.queue({ x: 1, y: 2 });
    coalescer.queue({ x: 3, y: 4 });
    coalescer.flush();

    expect(cancelRaf).toHaveBeenCalledWith(10);
    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledWith({ x: 3, y: 4 });

    // Second flush is a no-op
    coalescer.flush();
    expect(emit).toHaveBeenCalledTimes(1);
  });

  it("drops pending move and cancels pending rAF on cancel()", () => {
    const scheduledCallbacks: Array<() => void> = [];
    const scheduleRaf = vi.fn((cb: () => void) => {
      scheduledCallbacks.push(cb);
      return 42;
    });
    const cancelRaf = vi.fn();
    const emit = vi.fn<(event: { x: number; y: number }) => void>();

    const coalescer = createPointerMoveCoalescer(emit, scheduleRaf, cancelRaf);
    coalescer.queue({ x: 100, y: 200 });
    coalescer.cancel();

    expect(cancelRaf).toHaveBeenCalledWith(42);
    // Even if the rAF callback were invoked late, nothing should be emitted
    for (const cb of scheduledCallbacks) {
      cb();
    }
    coalescer.flush();
    expect(emit).not.toHaveBeenCalled();
  });
});

describe("translateMouseButton", () => {
  it("translates standard browser mouse button indices", () => {
    expect(translateMouseButton(0)).toBe("left");
    expect(translateMouseButton(1)).toBe("middle");
    expect(translateMouseButton(2)).toBe("right");
    expect(translateMouseButton(3)).toBe("back");
    expect(translateMouseButton(4)).toBe("forward");
    expect(translateMouseButton(99)).toBe("left");
  });
});

describe("isKeyboardReleaseChord", () => {
  const baseKey = {
    key: "Escape",
    code: "Escape",
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    metaKey: false,
  };

  it("matches Ctrl+Shift+Escape and Alt+Escape", () => {
    expect(isKeyboardReleaseChord({ ...baseKey, ctrlKey: true, shiftKey: true })).toBe(true);
    expect(isKeyboardReleaseChord({ ...baseKey, altKey: true })).toBe(true);
    expect(
      isKeyboardReleaseChord({ ...baseKey, key: "Unidentified", code: "Escape", altKey: true }),
    ).toBe(true);
  });

  it("rejects plain Escape, non-Escape chords, and extra modifiers", () => {
    expect(isKeyboardReleaseChord(baseKey)).toBe(false);
    expect(
      isKeyboardReleaseChord({ ...baseKey, key: "A", code: "KeyA", ctrlKey: true, shiftKey: true }),
    ).toBe(false);
    expect(
      isKeyboardReleaseChord({ ...baseKey, ctrlKey: true, shiftKey: true, altKey: true }),
    ).toBe(false);
    expect(isKeyboardReleaseChord({ ...baseKey, metaKey: true })).toBe(false);
  });
});

describe("translateKeyboardEvent", () => {
  const baseEvent = {
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    metaKey: false,
    repeat: false,
  };

  it("translates printable characters and Shift-modified letters with text", () => {
    expect(translateKeyboardEvent({ ...baseEvent, key: "a", code: "KeyA" }, "down")).toEqual({
      type: "key_down",
      key: "a",
      code: "KeyA",
      modifiers: { ctrl: false, alt: false, shift: false, meta: false },
      repeat: false,
      text: "a",
    });

    expect(
      translateKeyboardEvent({ ...baseEvent, key: "A", code: "KeyA", shiftKey: true }, "down"),
    ).toEqual({
      type: "key_down",
      key: "A",
      code: "KeyA",
      modifiers: { ctrl: false, alt: false, shift: true, meta: false },
      repeat: false,
      text: "A",
    });

    // Control chords omit text
    const ctrlA = translateKeyboardEvent(
      { ...baseEvent, key: "a", code: "KeyA", ctrlKey: true },
      "down",
    );
    expect(ctrlA).toEqual({
      type: "key_down",
      key: "a",
      code: "KeyA",
      modifiers: { ctrl: true, alt: false, shift: false, meta: false },
      repeat: false,
    });
    expect("text" in ctrlA).toBe(false);
  });

  it("omits text for special keys (Enter, Tab, Backspace, ArrowUp, Meta)", () => {
    const specialKeys = [
      { key: "Enter", code: "Enter" },
      { key: "Tab", code: "Tab" },
      { key: "Backspace", code: "Backspace" },
      { key: "ArrowUp", code: "ArrowUp" },
      { key: "Meta", code: "MetaLeft", metaKey: true },
    ];

    for (const spec of specialKeys) {
      const result = translateKeyboardEvent({ ...baseEvent, ...spec }, "down");
      expect(result.type).toBe("key_down");
      expect("text" in result).toBe(false);
    }
  });

  it("preserves repeat on key_down and omits text and repeat on key_up", () => {
    const repeated = translateKeyboardEvent(
      { ...baseEvent, key: "a", code: "KeyA", repeat: true },
      "down",
    );
    expect(repeated).toEqual({
      type: "key_down",
      key: "a",
      code: "KeyA",
      modifiers: { ctrl: false, alt: false, shift: false, meta: false },
      repeat: true,
      text: "a",
    });

    const keyUp = translateKeyboardEvent(
      { ...baseEvent, key: "a", code: "KeyA", repeat: true },
      "up",
    );
    expect(keyUp).toEqual({
      type: "key_up",
      key: "a",
      code: "KeyA",
      modifiers: { ctrl: false, alt: false, shift: false, meta: false },
    });
    expect("text" in keyUp).toBe(false);
    expect("repeat" in keyUp).toBe(false);
  });
});
