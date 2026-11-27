import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import { EnvironmentId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const {
  openElevenRealtimeConversationMock,
  getEnvironmentMediaSocketUrlMock,
  runEnvironmentSpeechMock,
  bindVoiceConversationGrantMock,
} = vi.hoisted(() => ({
  openElevenRealtimeConversationMock: vi.fn(),
  getEnvironmentMediaSocketUrlMock: vi.fn((_prepared: unknown, path: string) => ({ path })),
  runEnvironmentSpeechMock: vi.fn(
    async (effect: { path: string }) => `wss://t3.test${effect.path}`,
  ),
  bindVoiceConversationGrantMock: vi.fn(() => () => true),
}));

vi.mock("./pcmWorklet.ts?worker&url", () => ({ default: "blob:pcm-worklet" }));
vi.mock("./elevenRealtimeConversation", () => ({
  openElevenRealtimeConversation: openElevenRealtimeConversationMock,
}));
vi.mock("./runEnvironmentSpeech", () => ({
  runEnvironmentSpeech: runEnvironmentSpeechMock,
}));
vi.mock("./voiceConversationConsent", () => ({
  bindVoiceConversationGrant: bindVoiceConversationGrantMock,
  readVoiceAcknowledgement: () => "off",
}));
vi.mock("@t3tools/client-runtime/voice-input", () => ({
  getEnvironmentMediaSocketUrl: getEnvironmentMediaSocketUrlMock,
}));

import { startVoiceConversation, stopVoiceConversation } from "./voiceConversation";

const ENV_ID = EnvironmentId.make("env:local");
const DRAFT_THREAD_ID = ThreadId.make("thread:draft-new");
const PREPARED = {} as PreparedConnection;

describe("startVoiceConversation realtime thread lifecycle", () => {
  const originalAudioContext = globalThis.AudioContext;
  const originalAudioWorkletNode = globalThis.AudioWorkletNode;
  const originalNavigator = globalThis.navigator;
  const originalLocalStorage = globalThis.localStorage;

  let callOrder: Array<string>;
  let trackStop: ReturnType<typeof vi.fn>;
  let getUserMediaMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    callOrder = [];
    trackStop = vi.fn();
    openElevenRealtimeConversationMock.mockReset();
    getEnvironmentMediaSocketUrlMock.mockClear();
    runEnvironmentSpeechMock.mockClear();
    bindVoiceConversationGrantMock.mockClear();

    getUserMediaMock = vi.fn(async () => {
      callOrder.push("getUserMedia");
      return {
        getTracks: () => [{ stop: trackStop, addEventListener: vi.fn() }],
        getAudioTracks: () => [{ enabled: true, stop: trackStop }],
      };
    });

    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: {
        mediaDevices: {
          getUserMedia: getUserMediaMock,
        },
      },
    });

    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: () => null,
        setItem: () => undefined,
        removeItem: () => undefined,
      },
    });

    class FakeAudioContext {
      state = "running";
      currentTime = 0;
      destination = {};
      audioWorklet = {
        addModule: vi.fn(async () => {
          callOrder.push("addModule");
        }),
      };
      resume = vi.fn(async () => {
        callOrder.push("resume");
      });
      close = vi.fn(async () => undefined);
      createGain = () => ({ gain: { value: 1 }, connect: vi.fn() });
      createMediaStreamSource = () => ({ connect: vi.fn() });
    }

    class FakeAudioWorkletNode {
      port = { onmessage: null, postMessage: vi.fn(), close: vi.fn() };
      connect = vi.fn();
      disconnect = vi.fn();
    }

    globalThis.AudioContext = FakeAudioContext as unknown as typeof AudioContext;
    globalThis.AudioWorkletNode = FakeAudioWorkletNode as unknown as typeof AudioWorkletNode;
  });

  afterEach(() => {
    stopVoiceConversation();
    globalThis.AudioContext = originalAudioContext;
    globalThis.AudioWorkletNode = originalAudioWorkletNode;
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: originalNavigator,
    });
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: originalLocalStorage,
    });
  });

  it("fails immediately when realtimeThreadBlockedReason is set without touching mic or media socket", async () => {
    using log = vi.spyOn(console, "info").mockImplementation(() => {});

    await startVoiceConversation({
      prepared: PREPARED,
      environmentId: ENV_ID,
      grantId: "grant-1",
      microphoneId: "",
      realtimeThreadId: DRAFT_THREAD_ID,
      realtimeThreadBlockedReason: "Select a project before starting voice in a new chat.",
    });

    expect(getUserMediaMock).not.toHaveBeenCalled();
    expect(getEnvironmentMediaSocketUrlMock).not.toHaveBeenCalled();
    expect(openElevenRealtimeConversationMock).not.toHaveBeenCalled();
    const entries = log.mock.calls.map(([, entry]) => entry);
    expect(entries).toContainEqual(
      expect.objectContaining({ stage: "startup-error", operation: "thread" }),
    );
  });

  it("materializes the draft thread before requesting the /ws/voice-realtime ticket and passes attemptId", async () => {
    openElevenRealtimeConversationMock.mockImplementation(
      (options: {
        onState: (state: {
          phase: "ended";
          heard: string;
          heardFinal: boolean;
          speaking: null;
          userSpeaking: boolean;
          error: null;
        }) => void;
      }) => {
        callOrder.push("openElevenRealtimeConversation");
        return {
          feed: vi.fn(),
          stop: vi.fn(() => {
            options.onState({
              phase: "ended",
              heard: "",
              heardFinal: false,
              speaking: null,
              userSpeaking: false,
              error: null,
            });
          }),
          selectThread: vi.fn(),
          setThreadModelSelection: vi.fn(),
          setMicMuted: vi.fn(),
          interrupt: vi.fn(),
        };
      },
    );
    runEnvironmentSpeechMock.mockImplementation(async (effect: { path: string }) => {
      callOrder.push(`ticket:${effect.path}`);
      return `wss://t3.test${effect.path}`;
    });

    const ensureRealtimeThread = vi.fn(async () => {
      callOrder.push("ensureRealtimeThread");
      return { ok: true as const, threadId: DRAFT_THREAD_ID };
    });

    const selectedModel = {
      instanceId: ProviderInstanceId.make("claude-fixture"),
      model: "claude-sonnet-4-6",
      options: [{ id: "effort", value: "high" }],
    };

    await startVoiceConversation({
      prepared: PREPARED,
      environmentId: ENV_ID,
      grantId: "grant-1",
      microphoneId: "",
      realtimeThreadId: DRAFT_THREAD_ID,
      realtimeModelSelection: selectedModel,
      ensureRealtimeThread,
    });

    expect(callOrder).toEqual([
      "resume",
      "getUserMedia",
      "addModule",
      "ensureRealtimeThread",
      "ticket:/ws/voice-realtime",
      "openElevenRealtimeConversation",
    ]);
    expect(openElevenRealtimeConversationMock).toHaveBeenCalledWith(
      expect.objectContaining({
        threadId: DRAFT_THREAD_ID,
        modelSelection: selectedModel,
        attemptId: expect.stringMatching(/^[a-f0-9]{16}$/),
        onDiagnostic: expect.any(Function),
      }),
    );
  });

  it("stops cleanly before opening /ws/voice-realtime if draft thread materialization fails", async () => {
    using log = vi.spyOn(console, "info").mockImplementation(() => {});

    const ensureRealtimeThread = vi.fn(async () => ({
      ok: false as const,
      message: "Could not create this chat on the server before starting voice. Try again.",
    }));

    await startVoiceConversation({
      prepared: PREPARED,
      environmentId: ENV_ID,
      grantId: "grant-1",
      microphoneId: "",
      realtimeThreadId: DRAFT_THREAD_ID,
      ensureRealtimeThread,
    });

    expect(ensureRealtimeThread).toHaveBeenCalledTimes(1);
    expect(getEnvironmentMediaSocketUrlMock).not.toHaveBeenCalled();
    expect(openElevenRealtimeConversationMock).not.toHaveBeenCalled();
    expect(trackStop).toHaveBeenCalledTimes(1);
    const entries = log.mock.calls.map(([, entry]) => entry);
    expect(entries).toContainEqual(
      expect.objectContaining({ stage: "startup-error", operation: "thread" }),
    );
  });
});
