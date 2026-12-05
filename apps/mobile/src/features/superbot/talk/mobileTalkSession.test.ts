import {
  createMemoryRealtimeConversationStorage,
  openRealtimeConversationRecord,
  type RealtimeVoiceSocket,
} from "@t3tools/client-runtime/voice-conversation";
import {
  EnvironmentId,
  type ModelSelection,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  closeMobileTalkView,
  dismissMobileTalkError,
  endMobileTalkAudio,
  ensureMobileTalkSession,
  getMobileTalkPresentation,
  getMobileTalkSnapshot,
  isMobileTalkActive,
  openMobileTalkView,
  registerMobileTalkBeforeStart,
  resetMobileTalkTranscriptsForTest,
  setMobileTalkMicMuted,
  setMobileTalkSpeakerMuted,
  startMobileTalk,
  stopMobileTalk,
} from "./mobileTalkSession";
import type { MobileLiveKitRoomInput } from "./liveKitTalkRoom";
import { queueTalkVoice } from "./mobileTalkVoicePreference";
import type { SuperbotTalkPorts, SuperbotTalkTarget } from "./superbotTalkConversation";

const ENV = EnvironmentId.make("env-mini");
const THREAD = ThreadId.make("thread-a");
const TARGET: SuperbotTalkTarget = {
  environmentId: ENV,
  threadId: THREAD,
  modelSelection: {
    instanceId: ProviderInstanceId.make("codex"),
    model: "gpt-6.2-sol",
  } as ModelSelection,
};

function syntheticPorts(options?: {
  readonly microphoneAllowed?: boolean;
  readonly named?: boolean;
}) {
  const room = {
    input: null as MobileLiveKitRoomInput | null,
    disconnects: 0,
    micMutedCalls: [] as boolean[],
    speakerMutedCalls: [] as boolean[],
  };
  const socket: RealtimeVoiceSocket & { receive: (frame: object) => void } = {
    readyState: 1,
    bufferedAmount: 0,
    onopen: null,
    onmessage: null,
    onerror: null,
    onclose: null,
    send: (data) => {
      const command = JSON.parse(data) as { type: string };
      if (command.type !== "start") return;
      queueMicrotask(() => {
        socket.receive({
          type: "room-ready",
          url: "wss://superbot-fixture.livekit.cloud",
          token: "room-scoped.fixture.jwt",
          threadId: THREAD,
          inputTrack: "t3-voice-input",
          outputTrack: "t3-voice-output",
          attemptId: "mt-id-1",
          effectiveTransport: "livekit",
          ...(options?.named ? { namedAgent: true, namedSpeechMode: "gemini-live" } : {}),
        });
        socket.receive({ type: "provider-event", event: { type: "session.created" } });
      });
    },
    close: () => undefined,
    receive: (frame) => socket.onmessage?.({ data: JSON.stringify(frame) }),
  };
  let ids = 0;
  const ports: SuperbotTalkPorts = {
    environmentId: ENV,
    ...(options?.named ? { requireNamedAgent: true } : {}),
    requestMicrophone: async () => options?.microphoneAllowed ?? true,
    mediaSocketUrl: async () => "wss://env.example/ws/voice-realtime?wsTicket=one-use",
    createSocket: () => {
      queueMicrotask(() => socket.onopen?.());
      return socket;
    },
    connectRoom: async (input) => {
      room.input = input;
      input.onConnected();
      return {
        disconnect: () => void (room.disconnects += 1),
        fenceOutput: () => undefined,
        setMicMuted: (muted) => {
          room.micMutedCalls.push(muted);
        },
        setSpeakerMuted: (muted) => {
          room.speakerMutedCalls.push(muted);
        },
      };
    },
    record: openRealtimeConversationRecord(createMemoryRealtimeConversationStorage(), "t", () => 1),
    newId: () => `id-${++ids}`,
  };
  return { ports, room, socket };
}

afterEach(() => {
  stopMobileTalk();
  queueTalkVoice(ENV, null);
});

describe("mobileTalkSession", () => {
  it("keeps the Named Talk live transcript in the snapshot and on disk for the thread", async () => {
    resetMobileTalkTranscriptsForTest();
    const storage = createMemoryRealtimeConversationStorage();
    const synthetic = syntheticPorts({ named: true });
    const ports = { ...synthetic.ports, transcriptStorage: storage };
    startMobileTalk({ target: TARGET, targetTitle: "Superbot", ports });
    await vi.waitFor(() => expect(getMobileTalkSnapshot().state.phase).toBe("listening"));
    synthetic.socket.receive({
      type: "provider-event",
      event: {
        type: "t3.named-transcript.user",
        item_id: "turn-1",
        transcript: "Is the deploy green?",
        confirmed: true,
      },
    });
    synthetic.socket.receive({
      type: "provider-event",
      event: {
        type: "t3.named-transcript.assistant",
        item_id: "run-1",
        transcript: "Yes, deploy is green.",
        confirmed: true,
      },
    });
    expect(getMobileTalkSnapshot().transcript.map((entry) => entry.text)).toEqual([
      "Is the deploy green?",
      "Yes, deploy is green.",
    ]);
    stopMobileTalk();
    expect(getMobileTalkSnapshot().transcript).toEqual([]);

    // A new app session reloads the thread's transcript from disk.
    resetMobileTalkTranscriptsForTest();
    startMobileTalk({
      target: TARGET,
      targetTitle: "Superbot",
      ports: { ...syntheticPorts({ named: true }).ports, transcriptStorage: storage },
    });
    await vi.waitFor(() => expect(getMobileTalkSnapshot().state.phase).toBe("listening"));
    expect(getMobileTalkSnapshot().transcript.map((entry) => entry.text)).toEqual([
      "Is the deploy green?",
      "Yes, deploy is green.",
    ]);
  });

  it("runs before-start cleanup hooks, connects to LiveKit, and stops cleanly", async () => {
    const cancelDictation = vi.fn();
    const unregister = registerMobileTalkBeforeStart(cancelDictation);
    const synthetic = syntheticPorts();

    startMobileTalk({
      target: TARGET,
      targetTitle: "Chat A",
      ports: synthetic.ports,
    });

    expect(cancelDictation).toHaveBeenCalledOnce();
    expect(isMobileTalkActive(getMobileTalkSnapshot().state)).toBe(true);

    await vi.waitFor(() => expect(getMobileTalkSnapshot().state.phase).toBe("listening"));
    expect(getMobileTalkSnapshot().targetTitle).toBe("Chat A");

    stopMobileTalk();
    expect(getMobileTalkSnapshot().state.phase).toBe("stopped");
    expect(synthetic.room.disconnects).toBe(1);
    unregister();
  });

  it("applies a queued voice on the next Named Talk start and reflects the existing room's reply", async () => {
    const synthetic = syntheticPorts({ named: true });
    const apply = vi.fn(async () => {});
    const mediaSocketUrl = vi.fn(synthetic.ports.mediaSocketUrl);
    startMobileTalk({ target: TARGET, targetTitle: "Chat A", ports: synthetic.ports });
    await vi.waitFor(() => expect(getMobileTalkSnapshot().state.phase).toBe("listening"));
    const firstRoom = synthetic.room.input;
    firstRoom?.onReplySpeaking?.(true);
    expect(getMobileTalkSnapshot().state.phase).toBe("speaking");
    queueTalkVoice(ENV, { value: "Puck", apply });
    expect(apply).not.toHaveBeenCalled();
    firstRoom?.onReplySpeaking?.(false);
    expect(getMobileTalkSnapshot().state.phase).toBe("listening");

    stopMobileTalk();
    startMobileTalk({
      target: TARGET,
      targetTitle: "Chat A",
      ports: { ...syntheticPorts({ named: true }).ports, mediaSocketUrl },
    });
    await vi.waitFor(() => expect(getMobileTalkSnapshot().state.phase).toBe("listening"));
    expect(apply).toHaveBeenCalledOnce();
    expect(apply).toHaveBeenCalledBefore(mediaSocketUrl);
    firstRoom?.onReplySpeaking?.(true);
    expect(getMobileTalkSnapshot().state.phase).toBe("listening");
  });

  it("holds the media ticket when an explicit queued voice cannot be saved", async () => {
    const synthetic = syntheticPorts({ named: true });
    const mediaSocketUrl = vi.fn(synthetic.ports.mediaSocketUrl);
    queueTalkVoice(ENV, {
      value: "Puck",
      apply: async () => {
        throw Error("server denied write");
      },
    });
    startMobileTalk({
      target: TARGET,
      targetTitle: "Chat A",
      ports: { ...synthetic.ports, mediaSocketUrl },
    });
    await vi.waitFor(() =>
      expect(getMobileTalkSnapshot().state.error).toContain("selected Gemini voice"),
    );
    expect(mediaSocketUrl).not.toHaveBeenCalled();
  });

  it("captures errors and clears them on dismiss", async () => {
    const synthetic = syntheticPorts({ microphoneAllowed: false });

    startMobileTalk({
      target: TARGET,
      targetTitle: "Chat A",
      ports: synthetic.ports,
    });

    await vi.waitFor(() => expect(getMobileTalkSnapshot().state.phase).toBe("error"));
    expect(getMobileTalkSnapshot().state.error).toContain("Microphone access");

    dismissMobileTalkError();
    expect(getMobileTalkSnapshot().state.phase).toBe("stopped");
    expect(getMobileTalkSnapshot().target).toBeNull();
  });

  it("joins an existing active session without creating duplicate sessions on repeated ensureMobileTalkSession calls", async () => {
    const synthetic = syntheticPorts({ named: true });
    const createPorts = vi.fn(() => synthetic.ports);

    const first = ensureMobileTalkSession({
      target: TARGET,
      targetTitle: "Superbot",
      createPorts,
    });
    const second = ensureMobileTalkSession({
      target: TARGET,
      targetTitle: "Superbot",
      createPorts,
    });

    expect(first).toEqual({ started: true });
    expect(second).toEqual({ started: false });
    expect(createPorts).toHaveBeenCalledTimes(1);

    await vi.waitFor(() => expect(getMobileTalkSnapshot().state.phase).toBe("listening"));

    const third = ensureMobileTalkSession({
      target: TARGET,
      targetTitle: "Superbot",
      createPorts,
    });
    expect(third).toEqual({ started: false });
    expect(createPorts).toHaveBeenCalledTimes(1);
    expect(synthetic.room.disconnects).toBe(0);
  });

  it("keeps the one-tap presentation open on error so errors render in-view, and clears on collapse or stop", async () => {
    const synthetic = syntheticPorts({ microphoneAllowed: false });
    const retry = vi.fn();

    ensureMobileTalkSession({
      target: TARGET,
      targetTitle: "Superbot",
      createPorts: () => synthetic.ports,
    });
    openMobileTalkView({ environmentId: ENV, onRetry: retry });

    expect(getMobileTalkPresentation()).toEqual({
      openEnvironmentId: ENV,
      unavailableError: null,
      onRetry: retry,
    });

    await vi.waitFor(() => expect(getMobileTalkSnapshot().state.phase).toBe("error"));
    expect(getMobileTalkPresentation().openEnvironmentId).toBe(ENV);

    closeMobileTalkView();
    expect(getMobileTalkPresentation().openEnvironmentId).toBeNull();

    openMobileTalkView({ environmentId: ENV, unavailableError: "Disconnected" });
    expect(getMobileTalkPresentation().unavailableError).toBe("Disconnected");
    stopMobileTalk();
    expect(getMobileTalkPresentation().openEnvironmentId).toBeNull();
  });

  it("controls mic mute and speaker mute independently, and endMobileTalkAudio stops audio while keeping the Superbot view open", async () => {
    const synthetic = syntheticPorts({ named: true });

    openMobileTalkView({ environmentId: ENV });
    ensureMobileTalkSession({
      target: TARGET,
      targetTitle: "Superbot",
      createPorts: () => synthetic.ports,
    });
    await vi.waitFor(() => expect(getMobileTalkSnapshot().state.phase).toBe("listening"));

    setMobileTalkSpeakerMuted(true);
    expect(getMobileTalkSnapshot().speakerMuted).toBe(true);
    expect(getMobileTalkSnapshot().micMuted).toBe(false);
    expect(synthetic.room.speakerMutedCalls).toEqual([true]);
    expect(synthetic.room.micMutedCalls).toEqual([]);

    setMobileTalkMicMuted(true);
    expect(getMobileTalkSnapshot().micMuted).toBe(true);
    expect(getMobileTalkSnapshot().speakerMuted).toBe(true);
    expect(synthetic.room.micMutedCalls).toEqual([true]);

    setMobileTalkSpeakerMuted(false);
    expect(getMobileTalkSnapshot().speakerMuted).toBe(false);
    expect(getMobileTalkSnapshot().micMuted).toBe(true);
    expect(synthetic.room.speakerMutedCalls).toEqual([true, false]);

    // End Talk stops audio only, leaving the persistent full-screen Superbot view open.
    endMobileTalkAudio();
    expect(synthetic.room.disconnects).toBe(1);
    expect(getMobileTalkSnapshot().state.phase).toBe("stopped");
    expect(getMobileTalkSnapshot().micMuted).toBe(false);
    expect(getMobileTalkSnapshot().speakerMuted).toBe(false);
    expect(getMobileTalkPresentation().openEnvironmentId).toBe(ENV);
  });
});
