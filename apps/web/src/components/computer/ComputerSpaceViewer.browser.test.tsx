import "~/index.css";

import { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { act, render } from "../../../test/render";
import { ComputerSpaceViewer } from "./ComputerSpaceViewer";
import type {
  ComputerSpaceConnectionPhase,
  ComputerSpaceDecodedFrame,
  ComputerSpaceInputEvent,
  ComputerSpaceMetadata,
  ComputerSpaceTransport,
  ComputerSpaceTransportCallbacks,
} from "./computerSpaceTypes";

interface FakeComputerSpaceTransportController {
  readonly transport: ComputerSpaceTransport;
  readonly connect: ReturnType<typeof vi.fn<(callbacks: ComputerSpaceTransportCallbacks) => void>>;
  readonly disconnect: ReturnType<typeof vi.fn<() => void>>;
  readonly reconnect: ReturnType<typeof vi.fn<() => void>>;
  readonly sendInput: ReturnType<typeof vi.fn<(event: ComputerSpaceInputEvent) => boolean>>;
  readonly sentInputs: ComputerSpaceInputEvent[];
  emitPhase(phase: ComputerSpaceConnectionPhase, detail?: string): void;
  emitMetadata(metadata: ComputerSpaceMetadata): void;
  emitLatency(latencyMs: number): void;
  emitFrame(frame: ComputerSpaceDecodedFrame): void;
}

function createFakeTransport(initialPhase?: {
  readonly phase: ComputerSpaceConnectionPhase;
  readonly detail?: string;
}): FakeComputerSpaceTransportController {
  let activeCallbacks: ComputerSpaceTransportCallbacks | null = null;
  const sentInputs: ComputerSpaceInputEvent[] = [];

  const connect = vi.fn<(callbacks: ComputerSpaceTransportCallbacks) => void>((callbacks) => {
    activeCallbacks = callbacks;
    if (initialPhase) {
      callbacks.onPhaseChange(initialPhase.phase, initialPhase.detail);
    }
  });

  const disconnect = vi.fn<() => void>(() => {
    activeCallbacks = null;
  });

  const reconnect = vi.fn<() => void>();

  const sendInput = vi.fn<(event: ComputerSpaceInputEvent) => boolean>((event) => {
    sentInputs.push(event);
    return true;
  });

  return {
    transport: {
      connect,
      disconnect,
      reconnect,
      sendInput,
    },
    connect,
    disconnect,
    reconnect,
    sendInput,
    sentInputs,
    emitPhase(phase, detail) {
      activeCallbacks?.onPhaseChange(phase, detail);
    },
    emitMetadata(metadata) {
      activeCallbacks?.onMetadata?.(metadata);
    },
    emitLatency(latencyMs) {
      activeCallbacks?.onLatency?.(latencyMs);
    },
    emitFrame(frame) {
      activeCallbacks?.onFrame(frame);
    },
  };
}

function createRawRgbaFrame(
  width: number,
  height: number,
  rgba: readonly [number, number, number, number],
  sentAtMs?: number,
): ComputerSpaceDecodedFrame {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = rgba[0];
    data[i + 1] = rgba[1];
    data[i + 2] = rgba[2];
    data[i + 3] = rgba[3];
  }
  return {
    source: new ImageData(data, width, height),
    width,
    height,
    codec: "raw-rgba",
    ...(sentAtMs !== undefined ? { sentAtMs } : {}),
  };
}

function createCanvasFrame(
  width: number,
  height: number,
  fillStyle: string,
): ComputerSpaceDecodedFrame {
  const offscreen = document.createElement("canvas");
  offscreen.width = width;
  offscreen.height = height;
  const ctx = offscreen.getContext("2d");
  if (!ctx) throw new Error("Failed to acquire 2d context for test frame");
  ctx.fillStyle = fillStyle;
  ctx.fillRect(0, 0, width, height);
  return {
    source: offscreen,
    width,
    height,
    codec: "canvas-2d",
  };
}

function createViewerContainer(): HTMLDivElement {
  const container = document.createElement("div");
  container.style.cssText = "width: 800px; height: 540px; display: flex;";
  return container;
}

describe("ComputerSpaceViewer", () => {
  it("walks through unconfigured, connecting, live, reconnecting with retained frame, and error states", async () => {
    const controller = createFakeTransport({
      phase: "unconfigured",
      detail: "No Omarchy Space stream is configured for this environment.",
    });

    await using screen = await render(
      <ComputerSpaceViewer
        environmentId={EnvironmentId.make("env:computer-test")}
        transport={controller.transport}
      />,
      { container: createViewerContainer() },
    );

    const viewer = screen.container.querySelector<HTMLElement>(
      '[data-slot="computer-space-viewer"]',
    )!;
    expect(viewer.dataset.phase).toBe("unconfigured");
    expect(
      screen.container.querySelector('[data-slot="computer-space-unconfigured"]'),
    ).not.toBeNull();
    expect(screen.container.textContent).toContain("Computer Space not configured");
    expect(screen.container.textContent).toContain(
      "No Omarchy Space stream is configured for this environment.",
    );
    expect(screen.container.querySelector('[data-slot="computer-space-canvas"]')).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Check again" }));
    expect(controller.reconnect).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole("button", { name: "Reconnect Computer Space" }));
    expect(controller.reconnect).toHaveBeenCalledTimes(2);

    // Transition to connecting
    await act(() => {
      controller.emitPhase("connecting", "Handshaking with Omarchy Space...");
    });
    expect(viewer.dataset.phase).toBe("connecting");
    expect(
      screen.container.querySelector('[data-slot="computer-space-connecting"]'),
    ).not.toBeNull();
    expect(
      screen.container.querySelector('[data-slot="computer-space-status-pill"]')?.textContent,
    ).toContain("Connecting");
    expect(screen.container.textContent).toContain("Handshaking with Omarchy Space...");
    expect(screen.container.querySelector('[data-slot="computer-space-canvas"]')).toBeNull();

    // Receive metadata, latency, enter live state, and draw real raw-rgba + HTMLCanvasElement frames
    await act(() => {
      controller.emitMetadata({
        name: "Omarchy Space",
        codec: "raw-rgba",
        resolution: { width: 1280, height: 800 },
      });
      controller.emitLatency(18);
      controller.emitPhase("live");
    });

    const canvas = screen.container.querySelector<HTMLCanvasElement>(
      '[data-slot="computer-space-canvas"]',
    )!;
    expect(canvas).not.toBeNull();
    expect(viewer.dataset.phase).toBe("live");
    expect(canvas.dataset.interactive).toBe("true");

    await act(() => {
      controller.emitFrame(createRawRgbaFrame(1280, 800, [32, 160, 96, 255]));
    });

    const telemetry = screen.container.querySelector<HTMLElement>(
      '[data-slot="computer-space-telemetry"]',
    )!;
    expect(telemetry).not.toBeNull();
    expect(telemetry.textContent).toContain("1280×800");
    expect(telemetry.textContent).toContain("1 fps");
    expect(telemetry.textContent).toContain("18ms");
    expect(
      screen.container.querySelector('[data-slot="computer-space-toolbar"]')?.textContent,
    ).toContain("Omarchy Space");

    // Also render an HTMLCanvasElement frame and verify pixels on the canvas
    await act(() => {
      controller.emitFrame(createCanvasFrame(1280, 800, "rgb(20, 140, 220)"));
    });
    const ctx = canvas.getContext("2d")!;
    const centerPixel = ctx.getImageData(
      Math.floor(canvas.width / 2),
      Math.floor(canvas.height / 2),
      1,
      1,
    ).data;
    expect(centerPixel[0]).toBeLessThan(40);
    expect(centerPixel[1]).toBeGreaterThan(120);
    expect(centerPixel[2]).toBeGreaterThan(200);

    // Transition to reconnecting after having rendered a frame: canvas remains mounted with retained frame
    await act(() => {
      controller.emitPhase("reconnecting", "Stream paused; reconnecting...");
    });
    expect(viewer.dataset.phase).toBe("reconnecting");
    const retainedCanvas = screen.container.querySelector<HTMLCanvasElement>(
      '[data-slot="computer-space-canvas"]',
    );
    expect(retainedCanvas).toBe(canvas);
    expect(retainedCanvas?.dataset.interactive).toBe("false");
    const retainedPixel = ctx.getImageData(
      Math.floor(canvas.width / 2),
      Math.floor(canvas.height / 2),
      1,
      1,
    ).data;
    expect(retainedPixel[2]).toBeGreaterThan(200);

    const banner = screen.container.querySelector<HTMLElement>(
      '[data-slot="computer-space-overlay-banner"]',
    );
    expect(banner).not.toBeNull();
    expect(banner?.textContent).toContain("Stream paused; reconnecting...");

    await userEvent.click(screen.getByRole("button", { name: "Reconnect now" }));
    expect(controller.reconnect).toHaveBeenCalledTimes(3);

    // Transition to error
    await act(() => {
      controller.emitPhase("error", "WebSocket closed unexpectedly (code 1006).");
    });
    expect(viewer.dataset.phase).toBe("error");
    const alert = screen.getByRole("alert").element();
    expect(alert.dataset.slot).toBe("computer-space-error");
    expect(alert.textContent).toContain("Computer Space unavailable");
    expect(alert.textContent).toContain("WebSocket closed unexpectedly (code 1006).");

    await userEvent.click(screen.getByRole("button", { name: "Reconnect" }));
    expect(controller.reconnect).toHaveBeenCalledTimes(4);
  });

  it("maps interactive pointer, drag, double-click, and wheel events to remote coordinates", async () => {
    const controller = createFakeTransport();

    await using screen = await render(
      <ComputerSpaceViewer
        environmentId={EnvironmentId.make("env:computer-pointer")}
        transport={controller.transport}
      />,
      { container: createViewerContainer() },
    );

    await act(() => {
      controller.emitMetadata({
        name: "Omarchy Space",
        resolution: { width: 1280, height: 800 },
      });
      controller.emitPhase("live");
    });

    const canvas = screen.container.querySelector<HTMLCanvasElement>(
      '[data-slot="computer-space-canvas"]',
    )!;
    expect(canvas).not.toBeNull();

    await act(() => {
      controller.emitFrame(createCanvasFrame(1280, 800, "#111827"));
    });

    await expect
      .poll(() => {
        const rect = canvas.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      })
      .toBe(true);

    const rect = canvas.getBoundingClientRect();
    const clientAt = (nx: number, ny: number) => ({
      clientX: rect.left + rect.width * nx,
      clientY: rect.top + rect.height * ny,
    });
    const remoteAt = (nx: number, ny: number) => ({
      x: Math.round(nx * 1279),
      y: Math.round(ny * 799),
    });

    // Coalesced pointermove flushed on animation frame
    const movePos = clientAt(0.25, 0.5);
    await act(() => {
      canvas.dispatchEvent(
        new PointerEvent("pointermove", {
          bubbles: true,
          cancelable: true,
          pointerId: 1,
          buttons: 0,
          ...movePos,
        }),
      );
    });
    await expect
      .poll(() => controller.sentInputs.at(-1))
      .toEqual({
        type: "pointer_move",
        ...remoteAt(0.25, 0.5),
        buttons: 0,
      });

    // Left, right, and middle pointerdown buttons
    controller.sentInputs.length = 0;
    const clickPos = clientAt(0.5, 0.25);
    await act(() => {
      canvas.dispatchEvent(
        new PointerEvent("pointerdown", {
          bubbles: true,
          cancelable: true,
          pointerId: 1,
          button: 0,
          detail: 1,
          ...clickPos,
        }),
      );
      canvas.dispatchEvent(
        new PointerEvent("pointerdown", {
          bubbles: true,
          cancelable: true,
          pointerId: 1,
          button: 2,
          detail: 1,
          ...clickPos,
        }),
      );
      canvas.dispatchEvent(
        new PointerEvent("pointerdown", {
          bubbles: true,
          cancelable: true,
          pointerId: 1,
          button: 1,
          detail: 1,
          shiftKey: true,
          ...clickPos,
        }),
      );
    });

    expect(controller.sentInputs).toEqual([
      {
        type: "pointer_down",
        ...remoteAt(0.5, 0.25),
        button: "left",
        clickCount: 1,
        modifiers: { ctrl: false, alt: false, shift: false, meta: false },
      },
      {
        type: "pointer_down",
        ...remoteAt(0.5, 0.25),
        button: "right",
        clickCount: 1,
        modifiers: { ctrl: false, alt: false, shift: false, meta: false },
      },
      {
        type: "pointer_down",
        ...remoteAt(0.5, 0.25),
        button: "middle",
        clickCount: 1,
        modifiers: { ctrl: false, alt: false, shift: true, meta: false },
      },
    ]);

    // Drag gesture: pointerdown -> pointermove (buttons: 1) -> pointerup
    controller.sentInputs.length = 0;
    const dragStart = clientAt(0.1, 0.2);
    const dragMid = clientAt(0.6, 0.7);
    const dragEnd = clientAt(0.75, 0.8);
    await act(() => {
      canvas.dispatchEvent(
        new PointerEvent("pointerdown", {
          bubbles: true,
          cancelable: true,
          pointerId: 2,
          button: 0,
          buttons: 1,
          detail: 1,
          ...dragStart,
        }),
      );
      canvas.dispatchEvent(
        new PointerEvent("pointermove", {
          bubbles: true,
          cancelable: true,
          pointerId: 2,
          buttons: 1,
          ...dragMid,
        }),
      );
      // pointerup flushes any pending coalesced pointermove before emitting pointer_up
      canvas.dispatchEvent(
        new PointerEvent("pointerup", {
          bubbles: true,
          cancelable: true,
          pointerId: 2,
          button: 0,
          buttons: 0,
          ...dragEnd,
        }),
      );
    });

    expect(controller.sentInputs).toEqual([
      {
        type: "pointer_down",
        ...remoteAt(0.1, 0.2),
        button: "left",
        clickCount: 1,
        modifiers: { ctrl: false, alt: false, shift: false, meta: false },
      },
      {
        type: "pointer_move",
        ...remoteAt(0.6, 0.7),
        buttons: 1,
      },
      {
        type: "pointer_up",
        ...remoteAt(0.75, 0.8),
        button: "left",
        modifiers: { ctrl: false, alt: false, shift: false, meta: false },
      },
    ]);

    // Double-click (detail: 2)
    controller.sentInputs.length = 0;
    const dblClickPos = clientAt(0.5, 0.5);
    await act(() => {
      canvas.dispatchEvent(
        new PointerEvent("pointerdown", {
          bubbles: true,
          cancelable: true,
          pointerId: 3,
          button: 0,
          detail: 2,
          ...dblClickPos,
        }),
      );
    });
    expect(controller.sentInputs).toEqual([
      {
        type: "pointer_down",
        ...remoteAt(0.5, 0.5),
        button: "left",
        clickCount: 2,
        modifiers: { ctrl: false, alt: false, shift: false, meta: false },
      },
    ]);

    // Wheel event
    controller.sentInputs.length = 0;
    const wheelPos = clientAt(0.75, 0.25);
    const wheelEvent = new WheelEvent("wheel", {
      bubbles: true,
      cancelable: true,
      deltaX: 12,
      deltaY: -48,
      deltaMode: 0,
      ctrlKey: true,
      ...wheelPos,
    });
    await act(() => {
      canvas.dispatchEvent(wheelEvent);
    });
    expect(wheelEvent.defaultPrevented).toBe(true);
    expect(controller.sentInputs).toEqual([
      {
        type: "wheel",
        ...remoteAt(0.75, 0.25),
        deltaX: 12,
        deltaY: -48,
        deltaMode: "pixel",
        modifiers: { ctrl: true, alt: false, shift: false, meta: false },
      },
    ]);
  });

  it("captures keyboard focus on click, forwards normalized keys, and releases on Ctrl+Shift+Escape", async () => {
    const controller = createFakeTransport();

    await using screen = await render(
      <ComputerSpaceViewer
        environmentId={EnvironmentId.make("env:computer-keyboard")}
        transport={controller.transport}
      />,
      { container: createViewerContainer() },
    );

    await act(() => {
      controller.emitMetadata({
        name: "Omarchy Space",
        resolution: { width: 1280, height: 800 },
      });
      controller.emitPhase("live");
    });

    const canvas = screen.container.querySelector<HTMLCanvasElement>(
      '[data-slot="computer-space-canvas"]',
    )!;
    const keyboardPill = screen.container.querySelector<HTMLButtonElement>(
      '[data-slot="computer-space-keyboard-pill"]',
    )!;

    expect(canvas.dataset.focused).toBe("false");
    expect(keyboardPill.dataset.captured).toBe("false");

    // Clicking the canvas focuses it and marks keyboard input as captured
    await userEvent.click(canvas);
    expect(canvas.dataset.focused).toBe("true");
    expect(document.activeElement).toBe(canvas);
    expect(keyboardPill.dataset.captured).toBe("true");
    expect(keyboardPill.textContent).toContain("Captured");

    // Reset pointer events emitted by the focus click so we inspect only keyboard events
    controller.sentInputs.length = 0;

    const enterDown = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "Enter",
      code: "Enter",
    });
    const enterUp = new KeyboardEvent("keyup", {
      bubbles: true,
      cancelable: true,
      key: "Enter",
      code: "Enter",
    });
    const arrowDown = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "ArrowDown",
      code: "ArrowDown",
    });
    const arrowUp = new KeyboardEvent("keyup", {
      bubbles: true,
      cancelable: true,
      key: "ArrowDown",
      code: "ArrowDown",
    });
    const ctrlKDown = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "k",
      code: "KeyK",
      ctrlKey: true,
    });
    const ctrlKUp = new KeyboardEvent("keyup", {
      bubbles: true,
      cancelable: true,
      key: "k",
      code: "KeyK",
      ctrlKey: true,
    });

    await act(() => {
      canvas.dispatchEvent(enterDown);
      canvas.dispatchEvent(enterUp);
      canvas.dispatchEvent(arrowDown);
      canvas.dispatchEvent(arrowUp);
      canvas.dispatchEvent(ctrlKDown);
      canvas.dispatchEvent(ctrlKUp);
    });

    expect(enterDown.defaultPrevented).toBe(true);
    expect(enterUp.defaultPrevented).toBe(true);
    expect(arrowDown.defaultPrevented).toBe(true);
    expect(arrowUp.defaultPrevented).toBe(true);
    expect(ctrlKDown.defaultPrevented).toBe(true);
    expect(ctrlKUp.defaultPrevented).toBe(true);

    expect(controller.sentInputs).toEqual([
      {
        type: "key_down",
        key: "Enter",
        code: "Enter",
        modifiers: { ctrl: false, alt: false, shift: false, meta: false },
        repeat: false,
      },
      {
        type: "key_up",
        key: "Enter",
        code: "Enter",
        modifiers: { ctrl: false, alt: false, shift: false, meta: false },
      },
      {
        type: "key_down",
        key: "ArrowDown",
        code: "ArrowDown",
        modifiers: { ctrl: false, alt: false, shift: false, meta: false },
        repeat: false,
      },
      {
        type: "key_up",
        key: "ArrowDown",
        code: "ArrowDown",
        modifiers: { ctrl: false, alt: false, shift: false, meta: false },
      },
      {
        type: "key_down",
        key: "k",
        code: "KeyK",
        modifiers: { ctrl: true, alt: false, shift: false, meta: false },
        repeat: false,
      },
      {
        type: "key_up",
        key: "k",
        code: "KeyK",
        modifiers: { ctrl: true, alt: false, shift: false, meta: false },
      },
    ]);

    // Ctrl+Shift+Escape releases focus without forwarding the release chord
    controller.sentInputs.length = 0;
    const releaseChord = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "Escape",
      code: "Escape",
      ctrlKey: true,
      shiftKey: true,
    });
    await act(() => {
      canvas.dispatchEvent(releaseChord);
    });

    expect(releaseChord.defaultPrevented).toBe(true);
    expect(canvas.dataset.focused).toBe("false");
    expect(document.activeElement).not.toBe(canvas);
    expect(keyboardPill.dataset.captured).toBe("false");
    expect(controller.sentInputs).toEqual([]);
  });
});
