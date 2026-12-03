import type { VoiceConversationState } from "@t3tools/client-runtime/voice-conversation";
import { ProviderInstanceId, ThreadId, type ModelSelection } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { openElevenRealtimeConversation } from "./elevenRealtimeConversation";
import { createRealtimeVoiceTimeline } from "./realtimeVoiceTimeline";
import { openRealtimeConversationRecord } from "./realtimeConversationRecord";

class FakeSocket {
  readyState = 1;
  bufferedAmount = 0;
  onopen?: () => void;
  onmessage?: (event: { data: string }) => void;
  onerror?: () => void;
  onclose?: (event: { code: number; wasClean: boolean; reason: string }) => void;
  sent: unknown[] = [];
  receive(event: object) {
    this.onmessage?.({ data: JSON.stringify(event) });
  }
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close() {
    this.readyState = 3;
  }
}

const makeStorage = () => {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  };
};

const setup = (
  storage = makeStorage(),
  options: {
    threadId?: ThreadId;
    now?: () => number;
    operations?: string;
    connecting?: boolean;
  } = {},
) => {
  const control = new FakeSocket();
  const provider = new FakeSocket();
  const threadId = options.threadId ?? ThreadId.make("thread:voice");
  const playback = {
    enqueue: vi.fn(),
    clear: vi.fn(() => 123),
    reset: vi.fn(),
    isDrained: vi.fn(() => false),
    adjustVolume: vi.fn(() => 1),
  };
  const record = openRealtimeConversationRecord(storage, "test", options.now ?? (() => 0));
  const onState = vi.fn<(state: VoiceConversationState) => void>();
  const onAcknowledged = vi.fn();
  let count = 0;
  const createSocket = vi.fn(
    (url: string) => (url.includes("t3.invalid") ? control : provider) as unknown as WebSocket,
  );
  const conversation = openElevenRealtimeConversation({
    url: "wss://t3.invalid",
    threadId,
    playback,
    canSend: () => true,
    onState,
    onAcknowledged,
    newOperationId: () => `${options.operations ?? "turn"}-${++count}`,
    record,
    createSocket,
  });
  control.onopen?.();
  control.receive({ type: "ready", threadId, value: "fixture" });
  if (!options.connecting) provider.receive({ type: "session.created" });
  const say = (item: string, transcript: string) => {
    provider.receive({ type: "input_audio_buffer.speech_started", item_id: item });
    provider.receive({ type: "input_audio_buffer.speech_stopped", item_id: item });
    provider.receive({ type: "input_audio_buffer.committed", item_id: item });
    provider.receive({
      type: "conversation.item.input_audio_transcription.completed",
      item_id: item,
      transcript,
    });
  };
  const reply = (operationId: string, runId: string, text: string, status = "completed") => ({
    type: "result",
    operationId,
    resultId: `voice-result:${runId}`,
    sourceRunId: runId,
    threadId,
    threadTitle: "Build thread",
    text,
    status,
  });
  const receipt = (operationId: string, runId: string) =>
    control.receive({ type: "receipt", operationId, runId, status: "running", threadId });
  /** The provider speaks one response to the end and its audio finishes playing. */
  const speak = (id: string, resultId?: string) => {
    provider.receive({
      type: "response.created",
      response: { id, metadata: own(resultId) },
    });
    provider.receive({
      type: "response.output_audio.delta",
      response_id: id,
      item_id: `audio-${id}`,
      delta: "AAA=",
    });
    provider.receive({ type: "response.done", response: { id, status: "completed" } });
    playback.isDrained.mockReturnValue(true);
    provider.receive({ type: "response.output_audio_transcript.done", item_id: `audio-${id}` });
  };
  const lastError = () => onState.mock.lastCall?.[0]?.error ?? null;
  return {
    control,
    provider,
    createSocket,
    playback,
    conversation,
    record,
    storage,
    threadId,
    onAcknowledged,
    say,
    reply,
    receipt,
    speak,
    lastError,
    lastState: () => onState.mock.lastCall?.[0],
  };
};

/** What the provider is sent to make it say `words`: a request to read them, then a response. */
const said = (words: string, resultId?: string) => [
  {
    type: "conversation.item.create",
    item: {
      type: "message",
      role: "user",
      content: [
        {
          type: "input_text",
          text: `Read this aloud exactly, and nothing else: ${JSON.stringify(words)}`,
        },
      ],
    },
  },
  {
    type: "response.create",
    response: { metadata: { t3: "say", ...(resultId ? { t3ResultId: resultId } : {}) } },
  },
];
/** The mark the provider echoes on a response this client asked for. */
const own = (resultId?: string) => ({ t3: "say", ...(resultId ? { t3ResultId: resultId } : {}) });

it.each([
  ["provider-close", "provider", 1000, true],
  ["provider-error", "provider", 1006, false],
  ["provider-rejected", "provider", 1008, false],
  ["control-close", "control", 1001, true],
  ["local-stop", "provider", 1000, true],
] as const)(
  "records the %s ending and sanitized socket close separately",
  (cause, role, code, wasClean) => {
    using log = vi.spyOn(console, "info").mockImplementation(() => {});
    const session = setup();
    const first = role === "provider" ? session.provider : session.control;
    const peer = role === "provider" ? session.control : session.provider;
    const opened = cause !== "provider-error";
    if (opened) session.provider.onopen?.();
    if (cause === "provider-error") session.provider.onerror?.();
    if (cause === "provider-rejected") session.provider.receive({ type: "error" });
    if (cause === "local-stop") session.conversation.stop();
    first.onclose?.({ code, wasClean, reason: "private provider detail" });
    peer.onclose?.({ code: 1000, wasClean: true, reason: "private peer detail" });
    const terminal = log.mock.calls
      .map(([, entry]) => entry)
      .filter((entry) =>
        ["ended", "provider-close", "control-close", "provider-rejection"].includes(entry.stage),
      );
    expect(terminal).toMatchObject([
      ...(cause === "provider-rejected"
        ? [{ stage: "provider-rejection", phase: "live", pending: "none", reason: "unknown" }]
        : []),
      { stage: "ended", evidence: "client", cause },
      { stage: `${role}-close`, evidence: "transport", code, wasClean, opened },
      {
        stage: role === "provider" ? "control-close" : "provider-close",
        evidence: "transport",
        code: 1000,
        wasClean: true,
        opened: true,
      },
    ]);
    expect(JSON.stringify(terminal)).not.toContain("private");
    expect(session.lastError()?.message ?? null).toBe(
      {
        "provider-close": "The ElevenLabs realtime connection closed.",
        "provider-error": "ElevenLabs could not open the realtime conversation.",
        "provider-rejected": "ElevenLabs rejected the realtime conversation.",
        "control-close": "T3 closed the realtime conversation.",
        "local-stop": null,
      }[cause],
    );
    expect(session.playback.reset).toHaveBeenCalledTimes(1);
  },
);

it("sends each finished spoken turn to the chat once, acknowledges locally and speaks only the reply", () => {
  vi.useFakeTimers();
  const { control, provider, threadId, onAcknowledged, reply, receipt, speak } = setup();
  expect(control.sent).toEqual([{ type: "start", threadId }]);
  // Transcription can arrive before the commit, and the provider can repeat either.
  provider.receive({ type: "input_audio_buffer.speech_started", item_id: "spoken" });
  const transcribed = {
    type: "conversation.item.input_audio_transcription.completed",
    item_id: "spoken",
    transcript: " Why did the build fail? ",
  };
  provider.receive(transcribed);
  expect(control.sent).toHaveLength(1);
  provider.receive({ type: "input_audio_buffer.committed", item_id: "spoken" });
  provider.receive({ type: "input_audio_buffer.committed", item_id: "spoken" });
  provider.receive(transcribed);
  expect(control.sent.slice(1)).toEqual([
    { type: "submit", operationId: "turn-1", threadId, text: "Why did the build fail?" },
  ]);

  // The local receipt acknowledgement never requests provider speech.
  receipt("turn-1", "run:1");
  receipt("turn-1", "run:1");
  expect(onAcknowledged).toHaveBeenCalledOnce();
  expect(provider.sent).toEqual([]);
  vi.advanceTimersByTime(1500);
  expect(provider.sent).toEqual([]);
  const answer = reply("turn-1", "run:1", "A test timed out.");
  control.receive(answer);
  control.receive(answer);
  expect(provider.sent).toEqual(said("A test timed out.", "voice-result:run:1"));
  speak("reply", "voice-result:run:1");

  // A reply that is already there is said straight away, with nothing before it.
  provider.receive({ type: "input_audio_buffer.speech_started", item_id: "again" });
  provider.receive({ type: "input_audio_buffer.committed", item_id: "again" });
  provider.receive({ ...transcribed, item_id: "again", transcript: "And the fix?" });
  receipt("turn-2", "run:2");
  control.receive(reply("turn-2", "run:2", "Raise the timeout."));
  vi.advanceTimersByTime(5000);
  expect(provider.sent.slice(2)).toEqual(said("Raise the timeout.", "voice-result:run:2"));
  vi.useRealTimers();
});

it("truncates playback at the heard boundary and does not say a cut-off reply again", () => {
  const first = setup();
  first.conversation.feed(Float32Array.from([0, 1]));
  expect(first.provider.sent[0]).toEqual({ type: "input_audio_buffer.append", audio: "AAD/fw==" });
  first.say("spoken", "Summarise the diff");
  first.receipt("turn-1", "run:1");
  first.control.receive(first.reply("turn-1", "run:1", "Three files changed."));
  first.provider.receive({
    type: "response.created",
    response: { id: "reply", metadata: own("voice-result:run:1") },
  });
  first.provider.receive({
    type: "response.output_audio.delta",
    response_id: "reply",
    item_id: "item-a",
    delta: "AAA=",
    content_index: 1,
  });
  first.provider.receive({ type: "input_audio_buffer.speech_started", item_id: "barge-in" });
  first.provider.receive({
    type: "response.output_audio.delta",
    response_id: "reply",
    item_id: "item-a",
    delta: "AAA=",
  });
  expect(first.playback.enqueue).toHaveBeenCalledTimes(1);
  expect(first.provider.sent.at(-1)).toEqual({
    type: "conversation.item.truncate",
    item_id: "item-a",
    content_index: 1,
    audio_end_ms: 123,
  });
  first.conversation.stop();

  const second = setup(first.storage);
  expect(second.control.sent).toEqual([{ type: "start", threadId: second.threadId }]);
});

it("recovers a reply before any PCM and does not replay it after unconfirmed playback", () => {
  const first = setup();
  first.say("spoken", "Check the build");
  first.receipt("turn-1", "run-1");
  const answer = first.reply("turn-1", "run-1", "Build passed");
  first.control.receive(answer);
  first.conversation.stop();

  // No PCM was enqueued before the first session stopped.
  const second = setup(first.storage, { operations: "second" });
  expect(second.control.sent).toContainEqual({
    type: "recover",
    operationId: "turn-1",
    threadId: first.threadId,
  });
  second.receipt("turn-1", "run-1");
  second.control.receive(answer);
  second.provider.receive({
    type: "response.created",
    response: { id: "reply", metadata: own(answer.resultId) },
  });
  second.provider.receive({
    type: "response.output_audio.delta",
    response_id: "reply",
    item_id: "audio",
    delta: "AAA=",
  });
  second.provider.receive({
    type: "response.done",
    response: { id: "reply", status: "completed" },
  });
  second.conversation.stop();

  const third = setup(first.storage, { operations: "third" });
  expect(third.control.sent).toEqual([{ type: "start", threadId: third.threadId }]);
  third.receipt("turn-1", "run-1");
  third.control.receive(answer);
  expect(third.provider.sent).toEqual([]);
  third.conversation.stop();
});

it("says one reply for two turns that joined the same run, and recovers neither afterwards", () => {
  const first = setup();
  first.say("one", "Fix the build");
  first.receipt("turn-1", "run:1");
  // Said while the chat is still working, so it steers that run and is owed the same reply.
  first.say("two", "And also the lint");
  first.receipt("turn-2", "run:1");
  const answer = first.reply("turn-1", "run:1", "Build and lint are fixed.");
  first.control.receive(answer);
  first.control.receive({ ...answer, operationId: "turn-2" });
  expect(first.provider.sent).toEqual(said("Build and lint are fixed.", answer.resultId));
  first.speak("reply", answer.resultId);
  expect(first.record.pending()).toEqual([]);
  first.conversation.stop();

  const second = setup(first.storage, { operations: "second" });
  expect(second.control.sent).toEqual([{ type: "start", threadId: second.threadId }]);

  // The second turn's copy can also arrive after the reply was heard, or in a later session.
  second.say("three", "Run the tests");
  second.receipt("second-1", "run:2");
  second.say("four", "Verbosely");
  second.receipt("second-2", "run:2");
  const later = second.reply("second-1", "run:2", "All tests pass.");
  second.control.receive(later);
  second.speak("reply", later.resultId);
  expect(second.record.pending()).toEqual(["second-2"]);
  second.conversation.stop();

  vi.useFakeTimers();
  const third = setup(first.storage, { operations: "third" });
  expect(third.control.sent.slice(1)).toEqual([
    { type: "recover", operationId: "second-2", threadId: third.threadId },
  ]);
  third.receipt("second-2", "run:2");
  third.control.receive({ ...later, operationId: "second-2" });
  // Nothing is said for it, not even the word that a reply is coming.
  vi.advanceTimersByTime(5000);
  expect(third.provider.sent).toEqual([]);
  expect(third.record.pending()).toEqual([]);
  vi.useRealTimers();
});

it("follows a turn whose message was moved to another run and says that run's reply", () => {
  const { control, provider, record, say, reply, receipt, speak } = setup();
  say("one", "Fix the build");
  receipt("turn-1", "run:1");
  say("two", "And also the lint");
  receipt("turn-2", "run:1");
  // The follow-up missed the first run's turn, so T3 started a run of its own for it.
  receipt("turn-2", "run:2");
  control.receive(reply("turn-1", "run:1", "The build is fixed."));
  control.receive(reply("turn-2", "run:1", "The build is fixed."));
  speak("first", "voice-result:run:1");
  expect(record.pending()).toEqual(["turn-2"]);
  control.receive(reply("turn-2", "run:2", "The lint is fixed too."));
  expect(provider.sent.slice(2)).toEqual(said("The lint is fixed too.", "voice-result:run:2"));
  speak("second", "voice-result:run:2");
  expect(record.pending()).toEqual([]);
});

it("does not synthesize again after interruption or incomplete audio", () => {
  const { control, provider, record, say, reply, receipt, playback, lastError } = setup();
  say("spoken", "Check the build");
  receipt("turn-1", "run:1");
  const answer = reply("turn-1", "run:1", "Build passed.");
  control.receive(answer);
  provider.receive({
    type: "response.created",
    response: { id: "lost", metadata: own(answer.resultId) },
  });
  provider.receive({ type: "input_audio_buffer.speech_started", item_id: "over" });
  provider.receive({ type: "response.done", response: { id: "lost", status: "cancelled" } });
  // The old reply stays in its chat and is not re-synthesized.
  expect(provider.sent).toHaveLength(2);
  provider.receive({ type: "input_audio_buffer.speech_stopped", item_id: "over" });
  control.receive(answer);
  expect(provider.sent).toHaveLength(2);
  expect(lastError()?.message).toContain("Read the reply");
  expect(record.pending()).toEqual([]);

  // An incomplete response is silenced and is not marked as heard.
  say("next", "And the lint?");
  receipt("turn-2", "run:2");
  const second = reply("turn-2", "run:2", "Lint passed.");
  control.receive(second);
  const before = provider.sent.length;
  provider.receive({
    type: "response.created",
    response: { id: "cut", metadata: own(second.resultId) },
  });
  provider.receive({
    type: "response.output_audio.delta",
    response_id: "cut",
    item_id: "cut-audio",
    delta: "AAA=",
  });
  provider.receive({ type: "response.done", response: { id: "cut", status: "incomplete" } });
  expect(provider.sent).toHaveLength(before);
  expect(playback.clear).toHaveBeenCalledOnce();
  expect(record.settledPhase(second.resultId)).toBe("manual");
  expect(record.pending()).toEqual([]);
});

it("drops a listening sound quietly and reports a turn the chat never received", () => {
  const { control, record, say, lastError } = setup();
  say("hum", "Mm-hmm.");
  expect(record.pending()).toEqual(["turn-1"]);
  control.receive({
    type: "error",
    operationId: "turn-1",
    reason: "not-a-turn",
    message: "That voice action is unavailable in this conversation.",
  });
  expect(record.pending()).toEqual([]);
  expect(lastError()).toBeNull();

  say("real", "Deploy it");
  control.receive({
    type: "error",
    operationId: "turn-2",
    message: "T3 could not send that to the chat.",
  });
  expect(record.pending()).toEqual([]);

  // A turn whose chat is gone is dropped even with its reply half delivered, so it stops
  // being asked for on every start.
  record.remember("gone");
  record.result("gone", "voice-result:gone", "generated");
  control.receive({
    type: "error",
    operationId: "gone",
    reason: "operation-not-found",
    message: "T3 did not receive that turn.",
  });
  expect(record.pending()).toEqual([]);
  expect(lastError()).toEqual({
    reason: "connection",
    message: "T3 could not send that to the chat.",
  });

  // A turn from an earlier connection reached its chat. It is kept when its chat is archived,
  // quietly, and when reading it failed, so its reply can still be recovered later.
  record.remember("earlier");
  control.receive({ type: "error", operationId: "earlier", reason: "chat-archived", message: "x" });
  expect(lastError()).toMatchObject({ message: "T3 could not send that to the chat." });
  control.receive({ type: "error", operationId: "earlier", message: "Could not read that." });
  expect(record.pending()).toEqual(["earlier"]);
  expect(lastError()).toMatchObject({ message: "Could not read that." });
  record.forget("earlier");
});

it("makes room for a new turn among turns that cannot be answered, and ages each turn out by itself", () => {
  let now = 0;
  const storage = makeStorage();
  const first = setup(storage, { now: () => now, operations: "old" });
  // Twenty-four turns wait in a chat that was archived and never restored.
  for (let index = 1; index <= 24; index++) {
    first.say(`item-${index}`, `Question ${index}`);
    first.receipt(`old-${index}`, `run:${index}`);
  }
  first.say("over", "One more");
  expect(first.lastError()).toMatchObject({ message: expect.stringContaining("Too many") });
  first.conversation.stop();

  now = 60_000;
  const second = setup(storage, { now: () => now, operations: "new" });
  for (let index = 1; index <= 24; index++)
    second.control.receive({
      type: "error",
      operationId: `old-${index}`,
      reason: "chat-archived",
      message: "That chat is archived.",
    });
  expect(second.lastError()).toBeNull();
  // One of those chats was restored: T3 answers for its turn again, so it keeps its place.
  second.receipt("old-1", "run:1");
  second.say("fresh", "Is the build green?");
  expect(second.control.sent.at(-1)).toMatchObject({ type: "submit", operationId: "new-1" });
  expect(second.record.pending()).toHaveLength(24);
  expect(second.record.pending()).toContain("old-1");
  expect(second.record.pending()).not.toContain("old-2");
  second.conversation.stop();

  // Saving keeps the record alive, but not the turns in it: each is let go a week after it
  // was spoken.
  now = 6 * 24 * 60 * 60 * 1000;
  const third = setup(storage, { now: () => now, operations: "later" });
  third.say("again", "Still there?");
  expect(third.record.pending()).toHaveLength(24);
  third.conversation.stop();
  now = 8 * 24 * 60 * 60 * 1000;
  const fourth = setup(storage, { now: () => now, operations: "last" });
  expect(fourth.record.pending()).toEqual(["later-1"]);

  // A turn stored before turns carried their age starts its week when it is first read.
  const upgraded = makeStorage();
  upgraded.setItem(
    "test",
    JSON.stringify({ expires: now + 1, operations: [{ id: "legacy", phase: "queued" }] }),
  );
  expect(setup(upgraded, { now: () => now }).record.pending()).toEqual(["legacy"]);
});

it("stays silent for a run that was steered away and says that a run failed", () => {
  const { control, provider, record, say, reply, receipt } = setup();
  say("first", "Fix the test");
  receipt("turn-1", "run:1");
  control.receive(reply("turn-1", "run:1", "", "interrupted"));
  expect(provider.sent).toEqual([]);
  expect(record.pending()).toEqual([]);

  // Two turns in one stopped run are both let go, also when they arrive while the user talks.
  say("a", "Fix it");
  receipt("turn-2", "run:x");
  say("b", "Never mind");
  receipt("turn-3", "run:x");
  provider.receive({ type: "input_audio_buffer.speech_started", item_id: "busy" });
  control.receive(reply("turn-2", "run:x", "", "interrupted"));
  control.receive(reply("turn-3", "run:x", "", "interrupted"));
  expect(record.pending()).toEqual(["turn-2", "turn-3"]);
  provider.receive({ type: "input_audio_buffer.speech_stopped", item_id: "busy" });
  provider.receive({ type: "response.done", response: { id: "none" } });
  expect(provider.sent).toEqual([]);
  expect(record.pending()).toEqual([]);

  say("second", "Try again");
  receipt("turn-4", "run:2");
  control.receive(reply("turn-4", "run:2", "", "failed"));
  expect(provider.sent).toEqual(
    said("The chat's run failed before it answered.", "voice-result:run:2"),
  );
});

it("plays only PCM associated with the current response and ignores late completion", () => {
  const { control, provider, playback, say, receipt, reply, record, lastState } = setup();
  say("spoken", "Check the build");
  receipt("turn-1", "run:1");
  const first = reply("turn-1", "run:1", "Build passed.");
  control.receive(first);
  provider.receive({
    type: "response.created",
    response: { id: "old", metadata: own(first.resultId) },
  });
  provider.receive({ type: "input_audio_buffer.speech_started", item_id: "over" });
  provider.receive({ type: "response.done", response: { id: "old", status: "cancelled" } });
  provider.receive({ type: "input_audio_buffer.speech_stopped", item_id: "over" });
  say("next", "Check lint");
  receipt("turn-2", "run:2");
  const second = reply("turn-2", "run:2", "Lint passed.");
  control.receive(second);
  provider.receive({
    type: "response.created",
    response: { id: "new", metadata: own(second.resultId) },
  });
  provider.receive({
    type: "response.created",
    response: { id: "old", metadata: own(first.resultId) },
  });
  provider.receive({ type: "response.done", response: { id: "old", status: "completed" } });
  provider.receive({
    type: "response.audio.delta",
    item_id: "old-output",
    response_id: "old",
    delta: "AQI=",
  });
  provider.receive({ type: "response.audio.delta", item_id: "old-output", delta: "AQI=" });
  expect(playback.enqueue).not.toHaveBeenCalled();
  provider.receive({
    type: "response.output_item.added",
    response_id: "new",
    item: { id: "new-output" },
  });
  provider.receive({ type: "response.audio.delta", item_id: "new-output", delta: "AQI=" });
  expect(playback.enqueue).toHaveBeenCalledOnce();
  expect(lastState()?.speaking?.recovered).toBe(false);
  expect(record.settledPhase(second.resultId)).toBe("manual");
});

it("cancels and never plays an answer the provider starts by itself, then says the chat's reply", () => {
  const { control, provider, playback, say, reply, receipt, lastError } = setup();
  say("spoken", "What is the codeword?");
  receipt("turn-1", "run:1");
  // Told not to answer speech, the provider does anyway, from nothing.
  provider.receive({ type: "response.created", response: { id: "guess", metadata: null } });
  expect(provider.sent).toEqual([{ type: "response.cancel", response_id: "guess" }]);
  provider.receive({
    type: "response.output_audio.delta",
    response_id: "guess",
    item_id: "guess-audio",
    delta: "AAA=",
  });
  expect(playback.enqueue).not.toHaveBeenCalled();
  control.receive(reply("turn-1", "run:1", "Pineapple."));
  expect(provider.sent).toHaveLength(1);
  provider.receive({ type: "response.done", response: { id: "guess", status: "completed" } });
  expect(lastError()).toBeNull();
  expect(provider.sent.slice(1)).toEqual(said("Pineapple.", "voice-result:run:1"));
});

it("keeps a turn in the chat it was spoken to and names that chat when its reply arrives after a switch", () => {
  const { control, provider, conversation, threadId, reply } = setup();
  const other = ThreadId.make("thread:other");
  provider.receive({ type: "input_audio_buffer.speech_started", item_id: "before" });
  conversation.selectThread(other);
  control.receive({ type: "target", threadId: other, title: "Other chat" });
  provider.receive({ type: "input_audio_buffer.committed", item_id: "before" });
  provider.receive({
    type: "conversation.item.input_audio_transcription.completed",
    item_id: "before",
    transcript: "Rename the helper",
  });
  provider.receive({ type: "input_audio_buffer.speech_started", item_id: "after" });
  provider.receive({ type: "input_audio_buffer.committed", item_id: "after" });
  provider.receive({
    type: "conversation.item.input_audio_transcription.completed",
    item_id: "after",
    transcript: "What is this chat about?",
  });
  expect(control.sent.slice(1)).toEqual([
    { type: "select", threadId: other },
    { type: "submit", operationId: "turn-1", threadId, text: "Rename the helper" },
    { type: "submit", operationId: "turn-2", threadId: other, text: "What is this chat about?" },
  ]);

  control.receive({
    type: "receipt",
    operationId: "turn-1",
    runId: "run:1",
    status: "running",
    threadId,
  });
  // A receipt for another chat's run never binds this turn.
  control.receive({
    type: "receipt",
    operationId: "turn-2",
    runId: "run:x",
    status: "running",
    threadId,
  });
  control.receive({ ...reply("turn-2", "run:x", "Wrong chat"), threadId });
  control.receive(reply("turn-1", "run:1", "Renamed it."));
  expect(provider.sent).toEqual(said("From Build thread: Renamed it.", "voice-result:run:1"));
});

it("says a reply that took 370 seconds once, across session expiry and two reconnects", () => {
  let now = 0;
  const storage = makeStorage();
  const first = setup(storage, { now: () => now });
  first.say("spoken", "Run the full suite");
  first.receipt("turn-1", "run:long");
  // The five-minute session ends with the run still going.
  now = 300_000;
  first.control.onclose?.({ code: 1000, wasClean: true, reason: "" });

  const second = setup(storage, { now: () => now, operations: "second" });
  expect(second.control.sent).toContainEqual({
    type: "recover",
    operationId: "turn-1",
    threadId: first.threadId,
  });
  second.receipt("turn-1", "run:long");
  second.control.receive({
    type: "receipt",
    operationId: "turn-1",
    runId: "run:long",
    status: "running",
  });
  expect(second.provider.sent).toEqual([]);
  now = 370_000;
  const answer = second.reply("turn-1", "run:long", "All 412 tests passed.");
  second.control.receive(answer);
  second.control.receive(answer);
  expect(second.provider.sent).toEqual(said("All 412 tests passed.", answer.resultId));
  second.provider.receive({
    type: "response.created",
    response: { id: "reply", metadata: own(answer.resultId) },
  });
  second.provider.receive({
    type: "response.output_audio.delta",
    response_id: "reply",
    item_id: "audio-reply",
    delta: "AAA=",
  });
  expect(second.lastState()?.speaking?.recovered).toBe(true);
  expect(second.onAcknowledged).not.toHaveBeenCalled();
  second.speak("reply", answer.resultId);
  expect(second.record.settledPhase(answer.resultId)).toBe("played");
  second.conversation.stop();

  const third = setup(storage, { now: () => now, operations: "third" });
  expect(third.control.sent).toEqual([{ type: "start", threadId: third.threadId }]);
  third.control.receive(answer);
  expect(third.provider.sent).toEqual([]);
});

it.each(["no response", "no PCM", "partial PCM"] as const)(
  "stops unconfirmed delivery with %s and resumes only other work",
  (progress) => {
    vi.useFakeTimers();
    try {
      const first = setup();
      first.say("one", "Check the build");
      first.receipt("turn-1", "run:1");
      first.say("two", "Check lint");
      first.receipt("turn-2", "run:2");
      const answer = first.reply("turn-1", "run:1", "Build passed.");
      first.control.receive(answer);
      if (progress !== "no response")
        first.provider.receive({
          type: "response.created",
          response: { id: "stalled", metadata: own(answer.resultId) },
        });
      if (progress === "partial PCM")
        first.provider.receive({
          type: "response.output_audio.delta",
          response_id: "stalled",
          item_id: "partial",
          delta: "AAA=",
        });
      vi.advanceTimersByTime(19_999);
      expect(first.lastState()?.phase).toBe("live");
      vi.advanceTimersByTime(1);
      expect(first.lastError()?.message).toContain("could not confirm");
      expect(first.record.settledPhase(answer.resultId)).toBe("manual");
      expect(first.playback.reset).toHaveBeenCalledOnce();
      expect(first.provider.sent).toEqual(said("Build passed.", answer.resultId));

      const second = setup(first.storage);
      first.provider.receive({
        type: "response.done",
        response: { id: "stalled", status: "completed" },
      });
      first.say("late", "Do not dispatch");
      expect(
        first.control.sent.filter((event) => (event as { type: string }).type === "submit"),
      ).toHaveLength(2);
      expect(second.control.sent).toEqual([
        { type: "start", threadId: second.threadId },
        { type: "recover", threadId: second.threadId, operationId: "turn-2" },
      ]);
      second.conversation.stop();
    } finally {
      vi.useRealTimers();
    }
  },
);

it.each([false, true])(
  "clears response deadlines on local stop (interrupted: %s)",
  (interrupted) => {
    vi.useFakeTimers();
    try {
      const first = setup();
      first.say("one", "Check the build");
      first.receipt("turn-1", "run:1");
      const answer = first.reply("turn-1", "run:1", "Build passed.");
      first.control.receive(answer);
      if (interrupted)
        first.provider.receive({ type: "input_audio_buffer.speech_started", item_id: "over" });
      first.conversation.stop();
      vi.advanceTimersByTime(90_000);
      expect(first.lastState()?.phase).toBe("ended");
      expect(first.playback.reset).toHaveBeenCalledOnce();
      expect(first.record.pending()).toEqual(interrupted ? [] : ["turn-1"]);
      expect(first.provider.sent).toEqual(said("Build passed.", answer.resultId));
    } finally {
      vi.useRealTimers();
    }
  },
);

it("bounds a response even while correlated PCM keeps arriving", () => {
  vi.useFakeTimers();
  try {
    const first = setup();
    first.say("one", "Check the build");
    first.receipt("turn-1", "run:1");
    const answer = first.reply("turn-1", "run:1", "Build passed.");
    first.control.receive(answer);
    first.provider.receive({
      type: "response.created",
      response: { id: "reply", metadata: own(answer.resultId) },
    });
    for (let frame = 0; frame < 9; frame++) {
      first.provider.receive({
        type: "response.output_audio.delta",
        response_id: "reply",
        item_id: "audio",
        delta: "AAA=",
      });
      vi.advanceTimersByTime(10_000);
    }
    expect(first.lastState()?.phase).toBe("failed");
    expect(first.playback.enqueue).toHaveBeenCalledTimes(9);
    expect(first.record.settledPhase(answer.resultId)).toBe("manual");
    expect(first.provider.sent).toEqual(said("Build passed.", answer.resultId));
  } finally {
    vi.useRealTimers();
  }
});

it.each(["status omitted", "different output item", "audio item omitted"] as const)(
  "drains correlated PCM without replay when %s",
  (shape) => {
    const first = setup();
    first.say("spoken", "Check the build");
    first.receipt("turn-1", "run:1");
    const answer = first.reply("turn-1", "run:1", "Build passed.");
    first.control.receive(answer);
    first.provider.receive({
      type: "response.created",
      response: { id: "reply", metadata: own(answer.resultId) },
    });
    if (shape === "different output item")
      first.provider.receive({
        type: "response.output_item.added",
        response_id: "reply",
        item: { id: "message" },
      });
    first.provider.receive({
      type: "response.audio.delta",
      response_id: "reply",
      ...(shape === "audio item omitted" ? {} : { item_id: "pcm" }),
      delta: "AQI=",
    });
    first.provider.receive({
      type: "response.done",
      response: { id: "reply", ...(shape === "status omitted" ? {} : { status: "completed" }) },
    });
    expect(first.playback.enqueue).toHaveBeenCalledOnce();
    expect(first.playback.clear).not.toHaveBeenCalled();
    expect(first.lastError()).toBeNull();
    expect(first.record.settledPhase(answer.resultId)).toBe("manual");
    first.playback.isDrained.mockReturnValue(true);
    first.provider.receive({ type: "response.output_audio_transcript.done" });
    expect(first.record.settledPhase(answer.resultId)).toBe(
      shape === "status omitted" ? "manual" : "played",
    );
    first.control.receive(answer);
    expect(first.provider.sent).toEqual(said("Build passed.", answer.resultId));
    first.conversation.stop();
    const second = setup(first.storage);
    expect(second.control.sent).toEqual([{ type: "start", threadId: second.threadId }]);
    expect(second.provider.sent).toEqual([]);
    second.conversation.stop();
  },
);

it("logs a startup rejection with only an allowlisted reason", () => {
  using log = vi.spyOn(console, "info").mockImplementation(() => {});
  const session = setup(undefined, { connecting: true });
  session.provider.receive({
    type: "error",
    event_id: "private event ID",
    error: { code: "session_idle_timeout", message: "private provider payload" },
  });
  expect(log.mock.calls.find(([, entry]) => entry.stage === "provider-rejection")).toMatchObject([
    "[T3 Voice]",
    {
      stage: "provider-rejection",
      evidence: "provider",
      phase: "connecting",
      pending: "none",
      responseScoped: false,
      responseBound: false,
      audioAccepted: false,
      reason: "session_idle_timeout",
    },
  ]);
  expect(JSON.stringify(log.mock.calls)).not.toContain("private");
});

it("ignores stale response errors and logs a reply rejection without provider details", () => {
  using log = vi.spyOn(console, "info").mockImplementation(() => {});
  const session = setup();
  session.say("spoken", "Check the build");
  session.receipt("turn-1", "run:1");
  const answer = session.reply("turn-1", "run:1", "Build passed.");
  session.control.receive(answer);
  session.provider.receive({
    type: "response.created",
    response: { id: "fixture-response", metadata: own(answer.resultId) },
  });
  session.provider.receive({
    type: "error",
    response_id: "stale",
    error: { code: "private code" },
  });
  expect(log.mock.calls.some(([, entry]) => entry.stage === "provider-rejection")).toBe(false);
  session.provider.receive({
    type: "error",
    response_id: "fixture-response",
    error: { code: "private code", message: "private message", param: "private parameter" },
  });
  expect(log.mock.calls.slice(-2)).toMatchObject([
    [
      "[T3 Voice]",
      {
        stage: "provider-rejection",
        evidence: "provider",
        phase: "live",
        pending: "reply",
        responseScoped: true,
        responseBound: true,
        audioAccepted: false,
        reason: "unknown",
      },
    ],
    ["[T3 Voice]", { stage: "ended", cause: "provider-rejected" }],
  ]);
  const output = JSON.stringify(log.mock.calls);
  expect(output).not.toMatch(
    /private|fixture-response|Check the build|Build passed|t3\.invalid|run:1|thread:voice/,
  );
  expect(session.provider.sent).toEqual(said("Build passed.", answer.resultId));
});

it("listens through quiet and resumes the same pending run only after an explicit start", () => {
  using log = vi.spyOn(console, "info").mockImplementation(() => {});
  vi.useFakeTimers();
  try {
    const first = setup(makeStorage(), { now: Date.now });
    first.say("one", "Check the build");
    first.receipt("turn-1", "run:long");
    vi.advanceTimersByTime(179_000);
    expect(first.lastState()?.phase).toBe("live");
    expect(first.provider.sent).toEqual([]);
    expect(first.createSocket).toHaveBeenCalledTimes(2);
    first.provider.receive({ type: "error", error: { code: "session_idle_timeout" } });
    expect(first.lastState()?.phase).toBe("failed");
    expect(first.lastError()?.message).toBe(
      "ElevenLabs ended the idle voice session. Start Realtime again in this chat.",
    );
    vi.advanceTimersByTime(311_000);
    expect(first.createSocket).toHaveBeenCalledTimes(2);

    const resumed = setup(first.storage, { now: Date.now, threadId: first.threadId });
    expect(resumed.control.sent).toEqual([
      { type: "start", threadId: first.threadId },
      { type: "recover", operationId: "turn-1", threadId: first.threadId },
    ]);
    resumed.receipt("turn-1", "run:long");
    expect(resumed.provider.sent).toEqual([]);
    const answer = resumed.reply("turn-1", "run:long", "Build passed.");
    resumed.control.receive(answer);
    resumed.control.receive(answer);
    expect(resumed.provider.sent).toEqual(said("Build passed.", answer.resultId));
    resumed.speak("reply", answer.resultId);
    resumed.conversation.stop();
    resumed.conversation.feed(Float32Array.of(0));
    vi.advanceTimersByTime(311_000);
    expect(resumed.lastState()?.phase).toBe("ended");
    expect(resumed.createSocket).toHaveBeenCalledTimes(2);
    expect(resumed.record.pending()).toEqual([]);
    const entries = log.mock.calls.map(([, entry]) => entry);
    const expiry = entries.find((entry) => entry.stage === "provider-rejection");
    const recovery = entries.find((entry) => entry.stage === "recovery-requested");
    expect(expiry).toMatchObject({ evidence: "provider", reason: "session_idle_timeout" });
    expect(recovery).toMatchObject({ evidence: "client", sameThread: true });
    expect(recovery.attempt).not.toBe(expiry.attempt);
    expect(entries).toContainEqual(
      expect.objectContaining({
        stage: "recovery-receipt",
        evidence: "t3",
        sameThread: true,
        attempt: recovery.attempt,
      }),
    );
    expect(resumed.provider.sent).toEqual(said("Build passed.", answer.resultId));
  } finally {
    vi.useRealTimers();
  }
});

it("correlates bounded stages without reusing attempt tags", () => {
  using log = vi.spyOn(console, "info").mockImplementation(() => {});
  let clock = 100;
  const timeline = createRealtimeVoiceTimeline(() => clock);
  timeline("ticket-requested", "client");
  clock += 12;
  timeline("startup-error", "client", { operation: "ticket" });
  timeline("startup-error", "client", { operation: "control" });
  const session = setup();
  session.say("one", "Private transcript");
  session.receipt("turn-1", "run:one");
  const answer = session.reply("turn-1", "run:one", "Private result");
  session.control.receive(answer);
  session.speak("response-one", answer.resultId);
  session.conversation.stop();

  const entries = log.mock.calls.map(([, entry]) => entry);
  expect(entries.slice(0, 2)).toMatchObject([
    { attempt: expect.stringMatching(/^[a-f0-9]{16}$/), stage: "ticket-requested", elapsedMs: 0 },
    { attempt: entries[0].attempt, stage: "startup-error", elapsedMs: 12, operation: "ticket" },
  ]);
  const response = entries.slice(2);
  expect(response[0].attempt).not.toBe(entries[0].attempt);
  expect(response.every((entry) => entry.attempt === response[0].attempt)).toBe(true);
  expect(response.map(({ stage }) => stage)).toEqual([
    "control-connecting",
    "control-open",
    "control-ready",
    "provider-connecting",
    "provider-session-created",
    "reply-received",
    "response-requested",
    "response-bound",
    "first-pcm-accepted",
    "response-done",
    "playback-drained",
    "ended",
  ]);
  expect(JSON.stringify(entries)).not.toMatch(/Private|run:one|response-one|thread:voice|AAA=/);
});

it("runs LiveKit Realtime after both room connect and session.created, drains via server event, and never replays partial audio", () => {
  const storage = makeStorage();
  const threadId = ThreadId.make("thread:livekit");
  const control = new FakeSocket();
  const playback = {
    enqueue: vi.fn(),
    clear: vi.fn(() => 0),
    reset: vi.fn(),
    isDrained: vi.fn(() => true),
    adjustVolume: vi.fn(() => 1),
  };
  const onState = vi.fn<(state: VoiceConversationState) => void>();
  const onTransport = vi.fn();
  let roomCallbacks:
    | {
        onConnected: () => void;
        onDisconnected: () => void;
        onError: (message: string) => void;
      }
    | undefined;
  const disconnect = vi.fn();
  const record = openRealtimeConversationRecord(storage, "livekit-test", () => 0);
  // Pre-seed a pending turn to verify recovery waits for BOTH room-connected and session.created.
  record.remember("turn-prior", threadId);

  const conversation = openElevenRealtimeConversation({
    url: "wss://t3.invalid",
    threadId,
    playback,
    canSend: () => true,
    onState,
    onTransport,
    onAcknowledged: vi.fn(),
    newOperationId: () => "turn-1",
    record,
    createSocket: () => control as unknown as WebSocket,
    connectRoom: (input) => {
      expect(input.url).toBe("wss://fixture.livekit.cloud");
      expect(input.token).toBe("lk-browser-token");
      roomCallbacks = {
        onConnected: input.onConnected,
        onDisconnected: input.onDisconnected,
        onError: input.onError,
      };
      return { disconnect };
    },
  });

  control.onopen?.();
  control.receive({
    type: "room-ready",
    url: "wss://fixture.livekit.cloud",
    token: "lk-browser-token",
    threadId,
    inputTrack: "t3-voice-input",
    outputTrack: "t3-voice-output",
  });
  expect(onTransport).toHaveBeenCalledWith("livekit");

  // session.created alone is not live yet until WebRTC room connects.
  control.receive({ type: "provider-event", event: { type: "session.created" } });
  expect(onState.mock.lastCall?.[0]?.phase ?? "connecting").toBe("connecting");
  expect(control.sent.some((cmd) => (cmd as { type?: string }).type === "recover")).toBe(false);

  roomCallbacks!.onConnected();
  expect(onState.mock.lastCall?.[0]?.phase).toBe("live");
  expect(control.sent).toContainEqual({
    type: "recover",
    operationId: "turn-prior",
    threadId,
  });

  // Deliver two queued replies; first speaks via control `{ type: "speak" }`.
  control.receive({
    type: "receipt",
    operationId: "turn-prior",
    runId: "run:1",
    status: "running",
    threadId,
  });
  control.receive({
    type: "result",
    operationId: "turn-prior",
    resultId: "voice-result:run:1",
    sourceRunId: "run:1",
    threadId,
    threadTitle: "Build",
    status: "completed",
    text: "First answer.",
  });
  expect(control.sent.at(-1)).toEqual({
    type: "speak",
    resultId: "voice-result:run:1",
    text: "First answer.",
  });

  control.receive({
    type: "provider-event",
    event: {
      type: "response.created",
      response: { id: "resp-1", metadata: { t3: "say", t3ResultId: "voice-result:run:1" } },
    },
  });
  control.receive({
    type: "provider-event",
    event: {
      type: "t3.audio.accepted",
      response_id: "resp-1",
      item_id: "item-1",
      content_index: 0,
    },
  });
  // First accepted audio marks ledger manual immediately and enters speaking state.
  expect(record.settledPhase("voice-result:run:1")).toBe("manual");
  expect(onState.mock.lastCall?.[0]?.speaking?.text).toBe("");

  control.receive({
    type: "provider-event",
    event: {
      type: "response.output_audio_transcript.delta",
      response_id: "resp-1",
      item_id: "item-1",
      delta: "First answer.",
    },
  });
  expect(onState.mock.lastCall?.[0]?.speaking?.text).toBe("First answer.");

  // response.done alone must NOT mark played in LiveKit mode even though WebAudio playback.isDrained() is true.
  control.receive({
    type: "provider-event",
    event: { type: "response.done", response: { id: "resp-1", status: "completed" } },
  });
  expect(record.settledPhase("voice-result:run:1")).toBe("manual");
  expect(onState.mock.lastCall?.[0]?.speaking?.text).toBe("First answer.");

  // Server source drain clears speaking state for the next reply, but MUST NOT infer browser
  // playback or mark the ledger `played` without response-scoped receiver measurement.
  control.receive({
    type: "provider-event",
    event: { type: "t3.playback.drained", response_id: "resp-1", confirmed: true },
  });
  expect(record.settledPhase("voice-result:run:1")).toBe("manual");
  expect(onState.mock.lastCall?.[0]?.speaking).toBeNull();
  expect(playback.enqueue).not.toHaveBeenCalled();

  conversation.stop();
  expect(disconnect).toHaveBeenCalledTimes(1);
});

it("keeps partial LiveKit reply manual on barge-in or provider-end and maps idle timeout cleanly", () => {
  const storage = makeStorage();
  const threadId = ThreadId.make("thread:livekit-end");
  const control = new FakeSocket();
  const disconnect = vi.fn();
  const onState = vi.fn<(state: VoiceConversationState) => void>();
  const record = openRealtimeConversationRecord(storage, "livekit-end", () => 0);

  openElevenRealtimeConversation({
    url: "wss://t3.invalid",
    threadId,
    playback: {
      enqueue: vi.fn(),
      clear: vi.fn(() => 0),
      reset: vi.fn(),
      isDrained: vi.fn(() => true),
      adjustVolume: vi.fn(() => 1),
    },
    canSend: () => true,
    onState,
    onAcknowledged: vi.fn(),
    newOperationId: () => "turn-1",
    record,
    createSocket: () => control as unknown as WebSocket,
    connectRoom: (input) => {
      // Room connects before session.created (reverse order).
      input.onConnected();
      return { disconnect };
    },
  });

  control.onopen?.();
  control.receive({
    type: "room-ready",
    url: "wss://fixture.livekit.cloud",
    token: "lk-browser-token",
    threadId,
    inputTrack: "t3-voice-input",
    outputTrack: "t3-voice-output",
  });
  control.receive({ type: "provider-event", event: { type: "session.created" } });
  expect(onState.mock.lastCall?.[0]?.phase).toBe("live");

  // Spoken turn -> receipt -> result -> audio accepted -> idle timeout before drain.
  control.receive({
    type: "provider-event",
    event: { type: "input_audio_buffer.committed", item_id: "u1" },
  });
  control.receive({
    type: "provider-event",
    event: {
      type: "conversation.item.input_audio_transcription.completed",
      item_id: "u1",
      transcript: "How is the build?",
    },
  });
  control.receive({
    type: "receipt",
    operationId: "turn-1",
    runId: "run:2",
    status: "running",
    threadId,
  });
  control.receive({
    type: "result",
    operationId: "turn-1",
    resultId: "voice-result:run:2",
    sourceRunId: "run:2",
    threadId,
    threadTitle: "Build",
    status: "completed",
    text: "All tests pass.",
  });
  control.receive({
    type: "provider-event",
    event: {
      type: "response.created",
      response: { id: "resp-2", metadata: { t3: "say", t3ResultId: "voice-result:run:2" } },
    },
  });
  control.receive({
    type: "provider-event",
    event: { type: "t3.audio.accepted", response_id: "resp-2", item_id: "item-2" },
  });
  control.receive({ type: "provider-end", cause: "provider-idle-timeout" });

  expect(record.settledPhase("voice-result:run:2")).toBe("manual");
  expect(disconnect).toHaveBeenCalledTimes(1);
  expect(onState.mock.lastCall?.[0]).toMatchObject({
    phase: "failed",
    error: {
      reason: "connection",
      message: "ElevenLabs ended the idle voice session. Start Realtime again in this chat.",
    },
  });
});

it("fences delayed marker B across Stop and reconnect with zero late submit, zero duplicate, and one fresh turn", () => {
  const storage = makeStorage();
  const threadId = ThreadId.make("thread:fence-ab");

  // Attempt 1: marker A reaches renderer output; marker B is held back before Stop.
  const first = setup(storage, { threadId, operations: "attempt1" });
  first.say("u-a", "Status check");
  first.receipt("attempt1-1", "run:a");
  const replyA = first.reply("attempt1-1", "run:a", "Marker A reached output.");
  first.control.receive(replyA);
  first.provider.receive({
    type: "response.created",
    response: { id: "resp-a", metadata: own(replyA.resultId) },
  });
  first.provider.receive({
    type: "response.output_audio.delta",
    response_id: "resp-a",
    item_id: "item-a",
    delta: "AQID", // Marker A bytes
  });
  expect(first.playback.enqueue).toHaveBeenCalledTimes(1);
  expect(first.record.settledPhase(replyA.resultId)).toBe("manual");

  // Stop interrupts playback immediately and sends stop to control socket.
  first.conversation.stop();
  expect(first.playback.clear).toHaveBeenCalledTimes(1);
  expect(first.playback.reset).toHaveBeenCalledTimes(1);
  expect(first.control.sent.at(-1)).toEqual({ type: "stop" });

  // Attempt 2: reconnect on same storage.
  const second = setup(storage, { threadId, operations: "attempt2" });
  // Release delayed marker B + late transcription from attempt 1 AFTER Stop & reconnect.
  const enqueueBeforeB = first.playback.enqueue.mock.calls.length;
  const controlSentBeforeB = first.control.sent.length;
  first.provider.receive({
    type: "response.output_audio.delta",
    response_id: "resp-a",
    item_id: "item-a",
    delta: "BAUG", // Held marker B bytes
  });
  first.provider.receive({ type: "input_audio_buffer.committed", item_id: "late-u" });
  first.provider.receive({
    type: "conversation.item.input_audio_transcription.completed",
    item_id: "late-u",
    transcript: "Late turn after stop",
  });
  // Renderer stays completely silent for marker B and sends zero late submits.
  expect(first.playback.enqueue).toHaveBeenCalledTimes(enqueueBeforeB);
  expect(first.control.sent).toHaveLength(controlSentBeforeB);

  // Reconnected session must NOT auto-replay replyA (already reserved `manual`), even if re-delivered.
  second.control.receive(replyA);
  expect(second.provider.sent).toEqual([]);

  // Fresh turn on attempt 2 succeeds cleanly once.
  second.say("u-fresh", "Run the next check");
  const freshSubmits = second.control.sent.filter(
    (entry) => (entry as { type?: string }).type === "submit",
  );
  expect(freshSubmits).toEqual([
    { type: "submit", operationId: "attempt2-1", threadId, text: "Run the next check" },
  ]);
  second.receipt("attempt2-1", "run:fresh");
  second.control.receive(second.reply("attempt2-1", "run:fresh", "Fresh check passed."));
  expect(second.provider.sent).toEqual(said("Fresh check passed.", "voice-result:run:fresh"));
  second.conversation.stop();
});

it("surfaces blocked autoplay on LiveKit without falsely confirming playback", () => {
  const storage = makeStorage();
  const threadId = ThreadId.make("thread:autoplay");
  const control = new FakeSocket();
  const onState = vi.fn<(state: VoiceConversationState) => void>();
  const fenceOutput = vi.fn();
  const unfenceOutput = vi.fn();
  const record = openRealtimeConversationRecord(storage, "autoplay", () => 0);
  let triggerAutoplayBlocked: (() => void) | undefined;

  const conversation = openElevenRealtimeConversation({
    url: "wss://t3.invalid",
    threadId,
    playback: {
      enqueue: vi.fn(),
      clear: vi.fn(() => 0),
      reset: vi.fn(),
      isDrained: vi.fn(() => false),
      adjustVolume: vi.fn(() => 1),
    },
    canSend: () => true,
    onState,
    onAcknowledged: vi.fn(),
    newOperationId: () => "turn-1",
    record,
    createSocket: () => control as unknown as WebSocket,
    connectRoom: (input) => {
      triggerAutoplayBlocked = input.onAutoplayBlocked;
      input.onConnected();
      return { disconnect: vi.fn(), fenceOutput, unfenceOutput };
    },
  });

  control.onopen?.();
  control.receive({
    type: "room-ready",
    url: "wss://fixture.livekit.cloud",
    token: "lk-token",
    threadId,
    inputTrack: "t3-voice-input",
    outputTrack: "t3-voice-output",
  });
  control.receive({ type: "provider-event", event: { type: "session.created" } });

  triggerAutoplayBlocked?.();
  expect(onState.mock.lastCall?.[0]?.error?.message).toContain(
    "Browser blocked voice audio playback",
  );

  conversation.interrupt("manual-stop");
  expect(fenceOutput).toHaveBeenCalledTimes(1);
  expect(control.sent).toContainEqual({ type: "interrupt", reason: "manual-stop" });
  conversation.stop();
});

it("sends attemptId in start and emits redacted correlated diagnostics on server control rejection", () => {
  using log = vi.spyOn(console, "info").mockImplementation(() => {});
  const storage = makeStorage();
  const threadId = ThreadId.make("thread:draft-secret-id");
  const control = new FakeSocket();
  const onState = vi.fn<(state: VoiceConversationState) => void>();
  const onDiagnostic = vi.fn();
  const timeline = createRealtimeVoiceTimeline(() => 100);
  const record = openRealtimeConversationRecord(storage, "diag-test", () => 100);

  openElevenRealtimeConversation({
    url: "wss://t3.invalid",
    threadId,
    attemptId: timeline.attemptId,
    timeline,
    playback: {
      enqueue: vi.fn(),
      clear: vi.fn(() => 0),
      reset: vi.fn(),
      isDrained: vi.fn(() => true),
      adjustVolume: vi.fn(() => 1),
    },
    canSend: () => true,
    onState,
    onDiagnostic,
    onAcknowledged: vi.fn(),
    newOperationId: () => "turn-1",
    record,
    createSocket: () => control as unknown as WebSocket,
  });

  control.onopen?.();
  expect(control.sent).toEqual([
    {
      type: "start",
      threadId,
      attemptId: timeline.attemptId,
    },
  ]);

  control.receive({
    type: "error",
    stage: "thread-resolution",
    category: "thread-not-found",
    attemptId: timeline.attemptId,
    selectedTransport: "livekit",
    effectiveTransport: "livekit",
    message: "Sensitive detail: secret-token-xyz should never appear in telemetry logs.",
  });

  expect(onDiagnostic).toHaveBeenCalledWith({
    attemptId: timeline.attemptId,
    stage: "thread-resolution",
    category: "thread-not-found",
    selectedTransport: "livekit",
    effectiveTransport: "livekit",
  });
  expect(onState.mock.lastCall?.[0]).toMatchObject({
    phase: "failed",
    error: {
      reason: "connection",
      message: "Sensitive detail: secret-token-xyz should never appear in telemetry logs.",
    },
  });

  const entries = log.mock.calls.map(([, entry]) => entry);
  expect(entries).toContainEqual(
    expect.objectContaining({
      attempt: timeline.attemptId,
      stage: "control-rejection",
      evidence: "t3",
      failureStage: "thread-resolution",
      category: "thread-not-found",
      selectedTransport: "livekit",
      effectiveTransport: "livekit",
    }),
  );
  expect(JSON.stringify(entries)).not.toMatch(/secret-token-xyz|draft-secret-id|Sensitive detail/);
});

it("submits spoken turns with the active chat's exact modelSelection, tracks live updates and switches, and refuses blocked gates", () => {
  const control = new FakeSocket();
  const provider = new FakeSocket();
  const primaryThread = ThreadId.make("thread:synthetic-primary");
  const secondaryThread = ThreadId.make("thread:synthetic-secondary");
  const initialSelection: ModelSelection = {
    instanceId: ProviderInstanceId.make("synthetic-claude-work"),
    model: "claude-sonnet-4-6",
    options: [{ id: "reasoningEffort", value: "high" }],
  };
  const updatedSelection: ModelSelection = {
    instanceId: ProviderInstanceId.make("synthetic-codex-alt"),
    model: "gpt-5.4",
    options: [{ id: "reasoningEffort", value: "medium" }],
  };
  const secondarySelection: ModelSelection = {
    instanceId: ProviderInstanceId.make("synthetic-gemini-pro"),
    model: "gemini-2.5-pro",
  };
  const playback = {
    enqueue: vi.fn(),
    clear: vi.fn(() => 0),
    reset: vi.fn(),
    isDrained: vi.fn(() => true),
    adjustVolume: vi.fn(() => 1),
  };
  const onState = vi.fn<(state: VoiceConversationState) => void>();
  let opCount = 0;
  const conversation = openElevenRealtimeConversation({
    url: "wss://t3.invalid",
    threadId: primaryThread,
    modelSelection: initialSelection,
    playback,
    canSend: () => true,
    onState,
    onAcknowledged: vi.fn(),
    newOperationId: () => `op-${++opCount}`,
    record: openRealtimeConversationRecord(makeStorage(), "test-model", () => 0),
    createSocket: (url) =>
      (url.includes("t3.invalid") ? control : provider) as unknown as WebSocket,
  });

  control.onopen?.();
  control.receive({ type: "ready", threadId: primaryThread, value: "synthetic-ephemeral" });
  provider.receive({ type: "session.created" });

  const speakTurn = (itemId: string, transcript: string) => {
    provider.receive({ type: "input_audio_buffer.speech_started", item_id: itemId });
    provider.receive({ type: "input_audio_buffer.speech_stopped", item_id: itemId });
    provider.receive({ type: "input_audio_buffer.committed", item_id: itemId });
    provider.receive({
      type: "conversation.item.input_audio_transcription.completed",
      item_id: itemId,
      transcript,
    });
  };

  // Turn 1 uses the initial composer selection.
  speakTurn("item-1", "First synthetic utterance.");
  expect(control.sent.at(-1)).toEqual({
    type: "submit",
    operationId: "op-1",
    threadId: primaryThread,
    text: "First synthetic utterance.",
    modelSelection: initialSelection,
  });

  // Live composer cross-provider/model change updates subsequent turns without reconnecting.
  conversation.setThreadModelSelection(primaryThread, { modelSelection: updatedSelection });
  speakTurn("item-2", "Second synthetic utterance.");
  expect(control.sent.at(-1)).toEqual({
    type: "submit",
    operationId: "op-2",
    threadId: primaryThread,
    text: "Second synthetic utterance.",
    modelSelection: updatedSelection,
  });

  // Switching to a blocked composer state (e.g. multi-model mode) refuses dispatch instead of substituting a stale model.
  const sentBeforeBlocked = control.sent.length;
  conversation.setThreadModelSelection(primaryThread, {
    blockedReason: "Voice turns support a single model at a time.",
  });
  speakTurn("item-3", "Blocked synthetic utterance.");
  expect(control.sent.length).toBe(sentBeforeBlocked);
  expect(onState.mock.lastCall?.[0]?.error).toEqual({
    reason: "connection",
    message: "Voice turns support a single model at a time.",
  });

  // Clearing the block restores exact selection dispatch.
  conversation.setThreadModelSelection(primaryThread, { modelSelection: updatedSelection });
  conversation.selectThread(secondaryThread, secondarySelection);
  control.receive({ type: "target", threadId: secondaryThread, title: "Secondary chat" });
  speakTurn("item-4", "Secondary thread utterance.");
  expect(control.sent.at(-1)).toEqual({
    type: "submit",
    operationId: "op-3",
    threadId: secondaryThread,
    text: "Secondary thread utterance.",
    modelSelection: secondarySelection,
  });
});

it("emits server-confirmed effectiveTransport diagnostics on ready and room-ready", () => {
  const threadId = ThreadId.make("thread:transport-confirm");
  const playback = {
    enqueue: vi.fn(),
    clear: vi.fn(() => 0),
    reset: vi.fn(),
    isDrained: vi.fn(() => true),
    adjustVolume: vi.fn(() => 1),
  };

  // Direct route confirmation from server `ready` frame.
  const directControl = new FakeSocket();
  const directProvider = new FakeSocket();
  const directDiag = vi.fn();
  const directTimeline = createRealtimeVoiceTimeline(() => 100);
  const directConv = openElevenRealtimeConversation({
    url: "wss://t3.invalid",
    threadId,
    attemptId: directTimeline.attemptId,
    timeline: directTimeline,
    playback,
    canSend: () => true,
    onState: vi.fn(),
    onDiagnostic: directDiag,
    onAcknowledged: vi.fn(),
    newOperationId: () => "op-d",
    record: openRealtimeConversationRecord(makeStorage(), "route-direct", () => 100),
    createSocket: (url) =>
      (url.includes("t3.invalid") ? directControl : directProvider) as unknown as WebSocket,
  });
  directControl.onopen?.();
  directControl.receive({
    type: "ready",
    threadId,
    value: "ek_direct",
    attemptId: directTimeline.attemptId,
    selectedTransport: "livekit",
    effectiveTransport: "direct-elevenlabs",
  });
  expect(directDiag).toHaveBeenCalledWith({
    attemptId: directTimeline.attemptId,
    selectedTransport: "livekit",
    effectiveTransport: "direct-elevenlabs",
    routeConfirmed: true,
  });
  directConv.stop();

  // LiveKit route confirmation from server `room-ready` frame + redacted provider-end providerCode.
  const lkControl = new FakeSocket();
  const lkDiag = vi.fn();
  const lkTimeline = createRealtimeVoiceTimeline(() => 200);
  const lkConv = openElevenRealtimeConversation({
    url: "wss://t3.invalid",
    threadId,
    attemptId: lkTimeline.attemptId,
    timeline: lkTimeline,
    playback,
    canSend: () => true,
    onState: vi.fn(),
    onDiagnostic: lkDiag,
    onAcknowledged: vi.fn(),
    newOperationId: () => "op-lk",
    record: openRealtimeConversationRecord(makeStorage(), "route-lk", () => 200),
    createSocket: () => lkControl as unknown as WebSocket,
    connectRoom: (input) => {
      input.onConnected();
      return { disconnect: vi.fn(), fenceOutput: vi.fn(), unfenceOutput: vi.fn() };
    },
  });
  lkControl.onopen?.();
  lkControl.receive({
    type: "room-ready",
    url: "wss://fixture.livekit.cloud",
    token: "lk-token",
    threadId,
    inputTrack: "t3-voice-input",
    outputTrack: "t3-voice-output",
    attemptId: lkTimeline.attemptId,
    selectedTransport: "livekit",
    effectiveTransport: "livekit",
  });
  expect(lkDiag).toHaveBeenCalledWith({
    attemptId: lkTimeline.attemptId,
    selectedTransport: "livekit",
    effectiveTransport: "livekit",
    routeConfirmed: true,
  });
  lkControl.receive({
    type: "provider-end",
    cause: "provider-error",
    stage: "provider-ws",
    category: "provider-rejected",
    providerCode: "invalid_request_error",
  });
  expect(lkDiag).toHaveBeenLastCalledWith({
    attemptId: lkTimeline.attemptId,
    stage: "provider-ws",
    category: "provider-rejected",
    providerCode: "invalid_request_error",
    selectedTransport: "livekit",
    effectiveTransport: "livekit",
    routeConfirmed: true,
  });
  lkConv.stop();
});

it("keeps Direct session alive on benign mid-session cancel/truncate races and avoids invalid-session-config misclassification", () => {
  using log = vi.spyOn(console, "info").mockImplementation(() => {});
  const threadId = ThreadId.make("thread:direct-errors");
  const control = new FakeSocket();
  const provider = new FakeSocket();
  const onState = vi.fn<(state: VoiceConversationState) => void>();
  const onDiagnostic = vi.fn();
  const timeline = createRealtimeVoiceTimeline(() => 300);
  const conv = openElevenRealtimeConversation({
    url: "wss://t3.invalid",
    threadId,
    attemptId: timeline.attemptId,
    timeline,
    playback: {
      enqueue: vi.fn(),
      clear: vi.fn(() => 0),
      reset: vi.fn(),
      isDrained: vi.fn(() => true),
      adjustVolume: vi.fn(() => 1),
    },
    canSend: () => true,
    onState,
    onDiagnostic,
    onAcknowledged: vi.fn(),
    newOperationId: () => "op-e",
    record: openRealtimeConversationRecord(makeStorage(), "direct-err", () => 300),
    createSocket: (url) =>
      (url.includes("t3.invalid") ? control : provider) as unknown as WebSocket,
  });

  control.onopen?.();
  control.receive({
    type: "ready",
    threadId,
    value: "ek_direct",
    attemptId: timeline.attemptId,
    selectedTransport: "direct-elevenlabs",
    effectiveTransport: "direct-elevenlabs",
  });
  provider.receive({ type: "session.created" });

  // Benign mid-session cancel race is non-fatal and keeps the session live.
  provider.receive({
    type: "error",
    error: { type: "invalid_request_error", code: "response_cancel_not_active" },
  });
  expect(onState.mock.lastCall?.[0]?.phase).toBe("live");
  expect(provider.readyState).toBe(1);
  expect(log.mock.calls.map(([, entry]) => entry)).toContainEqual(
    expect.objectContaining({
      attempt: timeline.attemptId,
      stage: "provider-warning",
      evidence: "provider",
      category: "provider-rejected",
      providerCode: "response_cancel_not_active",
      failureStage: "provider-ws",
    }),
  );

  // Unrecoverable mid-session invalid_request_error is classified as provider-rejected, NOT invalid-session-config.
  provider.receive({
    type: "error",
    error: { type: "invalid_request_error", code: "unexpected_mid_session_error" },
  });
  expect(onState.mock.lastCall?.[0]).toMatchObject({
    phase: "failed",
    error: {
      reason: "connection",
      message: "ElevenLabs rejected a realtime voice request. Start Realtime again.",
    },
  });
  expect(onDiagnostic).toHaveBeenLastCalledWith({
    attemptId: timeline.attemptId,
    stage: "provider-ws",
    category: "provider-rejected",
    providerCode: "unexpected_mid_session_error",
    selectedTransport: "direct-elevenlabs",
    effectiveTransport: "direct-elevenlabs",
    routeConfirmed: true,
  });
  conv.stop();
});

it("opens the named Talk room from the desktop adapter and leaves turn submission to the worker", () => {
  const control = new FakeSocket();
  const threadId = ThreadId.make("named-desktop");
  const modelSelection = {
    instanceId: ProviderInstanceId.make("fixture"),
    model: "selected-model",
  };
  const createSocket = vi.fn(() => control as unknown as WebSocket);
  const fenceOutput = vi.fn();
  const unfenceOutput = vi.fn();
  const disconnect = vi.fn();
  const diagnostic = vi.fn();
  const onState = vi.fn<(state: VoiceConversationState) => void>();
  const connectRoom = vi.fn<
    NonNullable<Parameters<typeof openElevenRealtimeConversation>[0]["connectRoom"]>
  >(() => ({ disconnect, fenceOutput, unfenceOutput }));
  const onAcknowledged = vi.fn();
  const onNamedTurnSettled = vi.fn();
  const onReplySpeaking = vi.fn();
  const conversation = openElevenRealtimeConversation({
    url: "wss://t3.invalid/ws/voice-realtime",
    threadId,
    modelSelection,
    canSend: () => true,
    onState,
    onDiagnostic: diagnostic,
    onAcknowledged,
    onNamedTurnSettled,
    onReplySpeaking,
    playback: {
      enqueue: vi.fn(),
      clear: vi.fn(() => 0),
      reset: vi.fn(),
      isDrained: vi.fn(() => true),
      adjustVolume: vi.fn(() => 1),
    },
    microphoneStream: {} as MediaStream,
    newOperationId: () => "desktop-operation",
    record: openRealtimeConversationRecord(makeStorage(), "named-desktop", () => 0),
    createSocket,
    connectRoom,
  });
  try {
    control.onopen?.();
    expect(control.sent).toEqual([{ type: "start", threadId, modelSelection }]);
    control.receive({
      type: "room-ready",
      url: "wss://fixture.livekit.cloud",
      token: "fixture-room-token",
      threadId,
      inputTrack: "t3-voice-input",
      outputTrack: "roomio_audio",
      namedAgent: true,
      namedSpeechMode: "gemini-live",
      selectedTransport: "livekit",
      effectiveTransport: "livekit",
    });
    control.receive({ type: "provider-event", event: { type: "session.created" } });
    connectRoom.mock.calls[0]![0].onConnected();
    expect(onState.mock.lastCall?.[0].phase).toBe("live");
    expect(diagnostic.mock.lastCall?.[0]).toMatchObject({ namedSpeechMode: "gemini-live" });
    expect(diagnostic.mock.lastCall?.[0].browserAudioPlaying).toBeUndefined();
    connectRoom.mock.calls[0]![0].onAudioPlaying?.();
    expect(diagnostic.mock.lastCall?.[0].browserAudioPlaying).toBe(true);
    for (const type of [
      "input_audio_buffer.committed",
      "conversation.item.input_audio_transcription.completed",
    ]) {
      control.receive({
        type: "provider-event",
        event: { type, item_id: "fixture", transcript: "Duplicate turn." },
      });
    }
    expect(control.sent).toHaveLength(1);
    conversation.interrupt("manual-stop");
    expect(control.sent.at(-1)).toMatchObject({ type: "interrupt", reason: "manual-stop" });
    expect(fenceOutput).toHaveBeenCalledOnce();
    control.receive({ type: "provider-event", event: { type: "t3.named-run" } });
    expect(unfenceOutput).not.toHaveBeenCalled();
    expect(onAcknowledged).not.toHaveBeenCalled();
    expect(onNamedTurnSettled).not.toHaveBeenCalled();
    control.receive({ type: "provider-event", event: { type: "t3.named-interrupted" } });
    expect(onNamedTurnSettled).toHaveBeenCalledTimes(1);
    control.receive({ type: "provider-event", event: { type: "t3.named-ack" } });
    expect(unfenceOutput).toHaveBeenCalledOnce();
    expect(onAcknowledged).toHaveBeenCalledOnce();
    expect(onNamedTurnSettled).toHaveBeenCalledTimes(1);
    control.receive({ type: "provider-event", event: { type: "t3.named-run" } });
    expect(unfenceOutput).toHaveBeenCalledTimes(2);
    expect(onNamedTurnSettled).toHaveBeenCalledTimes(2);
    connectRoom.mock.calls[0]![0].onReplySpeaking?.(true);
    expect(onReplySpeaking).toHaveBeenCalledWith(true);
    connectRoom.mock.calls[0]![0].onReconnecting?.();
    expect(control.readyState).toBe(3);
    expect(createSocket).toHaveBeenCalledOnce();
  } finally {
    conversation.stop();
  }
  expect(disconnect).toHaveBeenCalledOnce();
});

it("fails closed against direct ElevenLabs, LiveKit bridge, Chirp, and fixture fallbacks when requireNamedAgent is enabled", () => {
  const threadId = ThreadId.make("named-only-thread");
  for (const fallbackFrame of [
    {
      type: "ready" as const,
      value: "ek_should_never_connect",
      threadId,
      selectedTransport: "direct-elevenlabs" as const,
      effectiveTransport: "direct-elevenlabs" as const,
    },
    {
      type: "room-ready" as const,
      url: "wss://fixture.livekit.cloud",
      token: "fixture-bridge-token",
      threadId,
      inputTrack: "t3-voice-input",
      outputTrack: "t3-voice-output",
      selectedTransport: "livekit" as const,
      effectiveTransport: "livekit" as const,
    },
    {
      type: "room-ready" as const,
      url: "wss://fixture.livekit.cloud",
      token: "fixture-chirp-token",
      threadId,
      inputTrack: "t3-voice-input",
      outputTrack: "roomio_audio",
      namedAgent: true,
      namedSpeechMode: "google-split" as const,
      selectedTransport: "livekit" as const,
      effectiveTransport: "livekit" as const,
    },
    {
      type: "room-ready" as const,
      url: "wss://fixture.livekit.cloud",
      token: "fixture-local-token",
      threadId,
      inputTrack: "t3-voice-input",
      outputTrack: "roomio_audio",
      namedAgent: true,
      namedSpeechMode: "fixture" as const,
      selectedTransport: "livekit" as const,
      effectiveTransport: "livekit" as const,
    },
  ]) {
    const control = new FakeSocket();
    const createSocket = vi.fn(() => control as unknown as WebSocket);
    const connectRoom = vi.fn();
    const onState = vi.fn();
    const conversation = openElevenRealtimeConversation({
      url: "ws://127.0.0.1/ws/voice-realtime",
      threadId,
      requireNamedAgent: true,
      canSend: () => true,
      onState,
      onAcknowledged: vi.fn(),
      playback: {
        enqueue: vi.fn(),
        clear: vi.fn(() => 0),
        reset: vi.fn(),
        isDrained: vi.fn(() => true),
        adjustVolume: vi.fn(() => 1),
      },
      microphoneStream: {} as MediaStream,
      newOperationId: () => "named-only-op",
      record: openRealtimeConversationRecord(makeStorage(), "named-only", () => 0),
      createSocket,
      connectRoom,
    });
    try {
      control.onopen?.();
      control.receive(fallbackFrame);
      expect(onState.mock.lastCall?.[0]).toMatchObject({
        phase: "failed",
        error: {
          message: expect.stringContaining(
            "fallback to ElevenLabs, Chirp, or fixtures is disabled",
          ),
        },
      });
      expect(createSocket).toHaveBeenCalledOnce();
      expect(connectRoom).not.toHaveBeenCalled();
    } finally {
      conversation.stop();
    }
  }
});
