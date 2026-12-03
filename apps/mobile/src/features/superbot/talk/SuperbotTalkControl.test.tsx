import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("react-native", () => ({
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Pressable: (props: {
    children: ReactNode;
    accessibilityLabel: string;
    disabled?: boolean;
    onPress: () => void;
  }) => (
    <button aria-label={props.accessibilityLabel} disabled={props.disabled} onClick={props.onPress}>
      {props.children}
    </button>
  ),
}));
vi.mock("../../../components/ui/AppActivityIndicator", () => ({
  AppActivityIndicator: () => null,
}));
vi.mock("../../../components/ui/AppSymbol", () => ({
  SymbolView: ({ name }: { name: string }) => <span data-icon={name} />,
}));
vi.mock("../../../components/ui/Dialog", () => ({ alert: vi.fn() }));
vi.mock("../../../components/ui/useAndroidControlSizing", () => ({
  useAndroidControlSizing: () => ({ scale: 1 }),
}));
vi.mock("../../../state/entities", () => ({
  useServerConfigs: vi.fn(),
  useThreadShells: vi.fn(),
}));
vi.mock("../../../state/session", () => ({
  useEnvironmentScope: vi.fn(),
  usePreparedConnection: vi.fn(),
}));
vi.mock("../../../state/thread-outbox", () => ({
  enqueueThreadOutboxMessage: vi.fn(),
}));
const talkVerification = vi.hoisted(() => ({ verified: false }));
vi.mock("../SuperbotRouteScreen", () => ({
  get LIVE_TALK_VERIFIED() {
    return talkVerification.verified;
  },
}));
vi.mock("./liveKitTalkRoom", () => ({ liveKitTalkAvailable: () => true }));
vi.mock("./superbotTalkPorts", () => ({ createSuperbotTalkPorts: vi.fn() }));
vi.mock("../../../components/ui/AppText", () => ({
  AppText: ({
    children,
    accessibilityLiveRegion,
  }: {
    children: ReactNode;
    accessibilityLiveRegion?: string;
  }) => <p role={accessibilityLiveRegion ? "status" : undefined}>{children}</p>,
}));
vi.mock("../../../components/ui/ListSection", () => ({
  ListSection: ({ children, footer }: { children: ReactNode; footer?: string }) => (
    <section>
      {children}
      <footer>{footer}</footer>
    </section>
  ),
}));
vi.mock("../../../components/ui/IconButton", () => ({
  IconButton: (props: {
    icon: string;
    accessibilityLabel: string;
    disabled?: boolean;
    onPress?: () => void;
  }) => (
    <button
      aria-label={props.accessibilityLabel}
      data-icon={props.icon}
      disabled={props.disabled}
      onClick={props.onPress}
    />
  ),
}));

import {
  createMemoryRealtimeConversationStorage,
  openRealtimeConversationRecord,
  type RealtimeLiveKitRoomInput,
  type RealtimeVoiceSocket,
} from "@t3tools/client-runtime/voice-conversation";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  EnvironmentId,
  type ModelSelection,
  ProviderInstanceId,
  type ServerConfig,
  ThreadId,
} from "@t3tools/contracts";
import * as Option from "effect/Option";

import { appAtomRegistry } from "../../../state/atom-registry";
import { useServerConfigs, useThreadShells } from "../../../state/entities";
import { newTaskDraftKey } from "../../../state/new-task-draft-key";
import { useEnvironmentScope, usePreparedConnection } from "../../../state/session";
import { enqueueThreadOutboxMessage } from "../../../state/thread-outbox";
import { composerDraftsAtom, getComposerDraftSnapshot } from "../../../state/use-composer-drafts";
import { alert } from "../../../components/ui/Dialog";
import { ComposerTalkBanner, ComposerTalkButton } from "./ComposerTalkButton";
import {
  getMobileTalkSnapshot,
  registerMobileTalkBeforeStart,
  startMobileTalk,
  stopMobileTalk,
} from "./mobileTalkSession";
import { SuperbotTalkControl } from "./SuperbotTalkControl";
import type { SuperbotTalkPorts, SuperbotTalkTarget } from "./superbotTalkConversation";
import { createSuperbotTalkPorts } from "./superbotTalkPorts";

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

/**
 * Synthetic providers for the entry point: a `/ws/voice-realtime` socket that grants a hosted
 * LiveKit room and a provider session, and a LiveKit room that joins at once.
 */
function syntheticPorts() {
  const room = { input: null as RealtimeLiveKitRoomInput | null, disconnects: 0 };
  const sent: Array<{ readonly type: string }> = [];
  const socket: RealtimeVoiceSocket & { receive: (frame: object) => void } = {
    readyState: 1,
    bufferedAmount: 0,
    onopen: null,
    onmessage: null,
    onerror: null,
    onclose: null,
    send: (data) => {
      const command = JSON.parse(data) as { type: string };
      sent.push(command);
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
    requestMicrophone: async () => true,
    mediaSocketUrl: async () => "wss://env.example/ws/voice-realtime?wsTicket=one-use",
    createSocket: () => {
      queueMicrotask(() => socket.onopen?.());
      return socket;
    },
    connectRoom: async (input) => {
      room.input = input;
      input.onConnected();
      return { disconnect: () => void (room.disconnects += 1), fenceOutput: () => undefined };
    },
    record: openRealtimeConversationRecord(createMemoryRealtimeConversationStorage(), "t", () => 1),
    newId: () => `id-${++ids}`,
  };
  return { ports, room, socket, sent };
}

/** A spoken turn whose reply the chat answered and the room is now playing. */
function replyPlaying(socket: { receive: (frame: object) => void }) {
  const event = (body: object) => socket.receive({ type: "provider-event", event: body });
  event({ type: "input_audio_buffer.committed", item_id: "u-1" });
  event({
    type: "conversation.item.input_audio_transcription.completed",
    item_id: "u-1",
    transcript: "Status?",
  });
  socket.receive({
    type: "receipt",
    operationId: "mo-id-2",
    runId: "run:1",
    status: "running",
    threadId: THREAD,
  });
  socket.receive({
    type: "result",
    operationId: "mo-id-2",
    sourceRunId: "run:1",
    resultId: "voice-result:run:1",
    threadId: THREAD,
    threadTitle: "Chat A",
    status: "completed",
    text: "Green.",
  });
  event({
    type: "response.created",
    response: { id: "r-1", metadata: { t3: "say", t3ResultId: "voice-result:run:1" } },
  });
  event({ type: "t3.audio.accepted", response_id: "r-1", item_id: "a-1" });
  event({
    type: "response.audio_transcript.delta",
    response_id: "r-1",
    item_id: "a-1",
    delta: "Green.",
  });
}

async function mount(element: ReactNode) {
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => root.render(element));
  return {
    container,
    button: () => container.querySelector("button")!,
    status: () => container.querySelector("[role=status]")?.textContent,
    unmount: () => act(() => root.unmount()),
  };
}

describe("SuperbotTalkControl", () => {
  it("walks the entry point through connecting, listening, speaking and stop", async () => {
    const synthetic = syntheticPorts();
    const view = await mount(
      <SuperbotTalkControl
        target={TARGET}
        targetTitle="Chat A"
        block={null}
        createPorts={() => synthetic.ports}
      />,
    );
    expect(view.button().getAttribute("aria-label")).toBe("Talk to Chat A. Stopped");

    await act(async () => view.button().click());
    await vi.waitFor(() => expect(view.status()).toBe("Listening"));
    expect(view.button().getAttribute("aria-label")).toBe("Stop talking to Chat A. Listening");

    await act(async () => replyPlaying(synthetic.socket));
    expect(view.status()).toBe("Speaking");
    expect(synthetic.sent.find((command) => command.type === "submit")).toMatchObject({
      threadId: THREAD,
      modelSelection: TARGET.modelSelection,
    });

    await act(async () => view.button().click());
    expect(view.status()).toBe("Stopped");
    expect(synthetic.sent.map((command) => command.type)).toEqual(
      expect.arrayContaining(["interrupt", "stop"]),
    );
    expect(synthetic.room.disconnects).toBe(1);
    view.unmount();
  });

  it("releases the room when the chat's control unmounts mid-session", async () => {
    const synthetic = syntheticPorts();
    const view = await mount(
      <SuperbotTalkControl
        target={TARGET}
        targetTitle="Chat A"
        block={null}
        createPorts={() => synthetic.ports}
      />,
    );
    await act(async () => view.button().click());
    await vi.waitFor(() => expect(view.status()).toBe("Listening"));
    view.unmount();
    expect(synthetic.room.disconnects).toBe(1);
    expect(synthetic.sent.at(-1)).toEqual({ type: "stop" });
  });

  it("shares composer Talk state and waits for dictation release before opening the socket", async () => {
    const composing = syntheticPorts();
    const dictationReleased = Promise.withResolvers<void>();
    const cancelDictation = vi.fn(() => dictationReleased.promise);
    const unregister = registerMobileTalkBeforeStart(cancelDictation);
    const view = await mount(
      <SuperbotTalkControl target={TARGET} targetTitle="Chat A" block={null} createPorts={null} />,
    );
    try {
      await act(async () => {
        startMobileTalk({ target: TARGET, targetTitle: "Chat A", ports: composing.ports });
      });
      expect(cancelDictation).toHaveBeenCalledOnce();
      expect(composing.sent).toEqual([]);
      expect(view.status()).toBe("Connecting…");

      await act(async () => {
        dictationReleased.resolve();
      });
      expect(view.status()).toBe("Listening");
      expect(composing.sent[0]).toMatchObject({ type: "start", threadId: THREAD });

      await act(async () => view.button().click());
      expect(view.status()).toBe("Stopped");
      expect(composing.room.disconnects).toBe(1);
    } finally {
      unregister();
      view.unmount();
    }
  });

  it("keeps Talk disabled, never building ports, when it is blocked", async () => {
    const createPorts = vi.fn(() => syntheticPorts().ports);
    const view = await mount(
      <SuperbotTalkControl
        target={TARGET}
        targetTitle="Chat A"
        block="Talk stays off until it's verified on a real iPhone build and voice route."
        createPorts={createPorts}
      />,
    );
    expect(view.button().disabled).toBe(true);
    await act(async () => view.button().click());
    expect(createPorts).not.toHaveBeenCalled();
    expect(view.container.querySelector("footer")?.textContent).toContain(
      "verified on a real iPhone",
    );
    view.unmount();
  });
});

function composerFixture({
  canOperate = true,
  canRead = true,
  hasDedicatedThread = true,
  verified = true,
  isDraft = true,
} = {}) {
  // The React test project compiles __DEV__ to false.
  talkVerification.verified = verified;
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const config = {
    environment: { capabilities: { voiceRealtime: true, liveKitVoiceRuntime: true } },
    providers: [{ instanceId: TARGET.modelSelection.instanceId, enabled: true, status: "ready" }],
    settings: { superbotThreadId: THREAD },
  } as unknown as ServerConfig;
  const dedicated = {
    id: THREAD,
    environmentId: ENV,
    title: "Chat A",
    archivedAt: null,
    deletedAt: null,
    lineage: { kind: "root" },
    modelSelection: TARGET.modelSelection,
  } as unknown as ReturnType<typeof useThreadShells>[number];
  const regular = { ...dedicated, id: ThreadId.make("regular-task"), title: "Regular task" };
  const prepared = {} as Option.Option.Value<ReturnType<typeof usePreparedConnection>>;
  const synthetic = syntheticPorts();
  vi.mocked(useEnvironmentScope).mockImplementation(
    (environmentId, scope) =>
      environmentId === ENV &&
      ((scope === AuthOrchestrationReadScope && canRead) ||
        (scope === AuthOrchestrationOperateScope && canOperate)),
  );
  vi.mocked(usePreparedConnection).mockReturnValue(Option.some(prepared));
  vi.mocked(useServerConfigs).mockReturnValue(new Map([[ENV, config]]));
  vi.mocked(useThreadShells).mockReturnValue(hasDedicatedThread ? [regular, dedicated] : [regular]);
  vi.mocked(createSuperbotTalkPorts).mockReset().mockReturnValue(synthetic.ports);
  vi.mocked(enqueueThreadOutboxMessage).mockClear();
  vi.mocked(alert).mockClear();
  return {
    ...synthetic,
    prepared,
    element: (
      <>
        <ComposerTalkButton environmentId={ENV} serverConfig={config} connected isDraft={isDraft} />
        <ComposerTalkBanner environmentId={ENV} />
      </>
    ),
    cleanup: () => {
      act(stopMobileTalk);
      talkVerification.verified = false;
      vi.unstubAllGlobals();
    },
  };
}

describe("ComposerTalkButton on a new task draft", () => {
  it.each([
    { text: "", stopFromBanner: false },
    { text: "Keep this unsent", stopFromBanner: true },
  ])(
    "preserves draft text '$text' and stops the dedicated session",
    async ({ text, stopFromBanner }) => {
      const fixture = composerFixture();
      using _fixture = { [Symbol.dispose]: fixture.cleanup };
      const draftKey = newTaskDraftKey("composer-talk-test");
      const previousDrafts = appAtomRegistry.get(composerDraftsAtom);
      using _drafts = {
        [Symbol.dispose]: () => appAtomRegistry.set(composerDraftsAtom, previousDrafts),
      };
      const draft = { ...getComposerDraftSnapshot(draftKey), text };
      appAtomRegistry.set(composerDraftsAtom, { ...previousDrafts, [draftKey]: draft });
      const view = await mount(fixture.element);
      using _view = { [Symbol.dispose]: view.unmount };

      expect(view.button()?.querySelector("[data-icon=waveform]")).toBeTruthy();
      expect(view.button().disabled).toBe(false);
      await act(async () => view.button().click());
      expect(getMobileTalkSnapshot().target).toEqual(TARGET);
      expect(createSuperbotTalkPorts).toHaveBeenCalledExactlyOnceWith(
        ENV,
        THREAD,
        fixture.prepared,
      );
      expect(view.button().querySelector('[data-icon="stop.fill"]')).toBeTruthy();
      expect(fixture.sent.filter((frame) => frame.type === "start")).toEqual([
        expect.objectContaining({ threadId: THREAD }),
      ]);
      await act(async () => replyPlaying(fixture.socket));
      expect(fixture.sent.filter((frame) => frame.type === "submit")).toEqual([
        expect.objectContaining({ threadId: THREAD, modelSelection: TARGET.modelSelection }),
      ]);
      expect(getComposerDraftSnapshot(draftKey)).toStrictEqual(draft);

      const stop = stopFromBanner ? view.container.querySelectorAll("button")[1] : view.button();
      expect(stop?.getAttribute("aria-label")).toBe("Stop talking to Chat A. Speaking");
      await act(async () => stop?.click());
      expect(fixture.sent.filter((frame) => frame.type === "stop")).toEqual([{ type: "stop" }]);
      expect(fixture.room.disconnects).toBe(1);
      expect(view.button().querySelector("[data-icon=waveform]")).toBeTruthy();
      expect(view.container.querySelectorAll("button")).toHaveLength(1);
      expect(getComposerDraftSnapshot(draftKey)).toStrictEqual(draft);
      expect(enqueueThreadOutboxMessage).not.toHaveBeenCalled();
    },
  );

  it.each([
    { isDraft: true, canOperate: false },
    { isDraft: true, canRead: false },
    { isDraft: false, canOperate: false },
    { isDraft: false, canRead: false },
  ])("explains missing access without starting Talk (%j)", async (options) => {
    const fixture = composerFixture(options);
    using _fixture = { [Symbol.dispose]: fixture.cleanup };
    const view = await mount(fixture.element);
    using _view = { [Symbol.dispose]: view.unmount };

    expect(view.button().getAttribute("aria-label")).toBe("Why Talk is unavailable");
    await act(async () => view.button().click());
    expect(alert).toHaveBeenCalledWith(
      "Talk unavailable",
      "This device can't start voice turns on that environment.",
    );
    expect(createSuperbotTalkPorts).not.toHaveBeenCalled();
    expect(getMobileTalkSnapshot().state.phase).toBe("stopped");
  });

  it.each([
    { reason: "missing dedicated Superbot thread", hasDedicatedThread: false },
    { reason: "unverified production build", verified: false },
  ])("hides Talk for $reason", async ({ reason: _reason, ...options }) => {
    const fixture = composerFixture(options);
    using _fixture = { [Symbol.dispose]: fixture.cleanup };
    const view = await mount(fixture.element);
    using _view = { [Symbol.dispose]: view.unmount };

    expect(view.container.querySelector("button")).toBeNull();
    expect(createSuperbotTalkPorts).not.toHaveBeenCalled();
    expect(getMobileTalkSnapshot().state.phase).toBe("stopped");
  });
});
