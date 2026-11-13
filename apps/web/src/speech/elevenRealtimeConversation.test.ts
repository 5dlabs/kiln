import { ThreadId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { openElevenRealtimeConversation } from "./elevenRealtimeConversation";
import { openRealtimeConversationRecord } from "./realtimeConversationRecord";

class FakeSocket {
  readyState = 1;
  bufferedAmount = 0;
  onopen?: () => void;
  onmessage?: (event: { data: string }) => void;
  onclose?: () => void;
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
  options: { threadId?: ThreadId; now?: () => number; operations?: string } = {},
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
  const onState = vi.fn();
  const onAcknowledged = vi.fn();
  let count = 0;
  const conversation = openElevenRealtimeConversation({
    url: "wss://t3.invalid",
    threadId,
    playback,
    canSend: () => true,
    onState,
    onAcknowledged,
    newOperationId: () => `${options.operations ?? "turn"}-${++count}`,
    record,
    createSocket: (url) =>
      (url.includes("t3.invalid") ? control : provider) as unknown as WebSocket,
  });
  control.onopen?.();
  control.receive({ type: "ready", threadId, value: "fixture" });
  provider.receive({ type: "session.created" });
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

it("sends each finished spoken turn to the chat once, acknowledges a slow reply, and then says it", () => {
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

  // Realtime says nothing by itself. Only when the chat is slow is it asked for a word.
  receipt("turn-1", "run:1");
  receipt("turn-1", "run:1");
  expect(onAcknowledged).toHaveBeenCalledOnce();
  expect(provider.sent).toEqual([]);
  vi.advanceTimersByTime(1500);
  expect(provider.sent).toEqual(said("One moment."));

  // The reply waits for the acknowledgement to finish, and is said once.
  provider.receive({ type: "response.created", response: { id: "ack", metadata: own() } });
  const answer = reply("turn-1", "run:1", "A test timed out.");
  control.receive(answer);
  expect(provider.sent).toHaveLength(2);
  speak("ack");
  control.receive(answer);
  expect(provider.sent.slice(2)).toEqual(said("A test timed out.", "voice-result:run:1"));

  // A reply that is already there is said straight away, with nothing before it.
  provider.receive({ type: "input_audio_buffer.speech_started", item_id: "again" });
  provider.receive({ type: "input_audio_buffer.committed", item_id: "again" });
  provider.receive({ ...transcribed, item_id: "again", transcript: "And the fix?" });
  receipt("turn-2", "run:2");
  speak("reply", "voice-result:run:1");
  control.receive(reply("turn-2", "run:2", "Raise the timeout."));
  vi.advanceTimersByTime(5000);
  expect(provider.sent.slice(4)).toEqual(said("Raise the timeout.", "voice-result:run:2"));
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

it("recovers an unheard reply after reconnect and retires it only once its audio has drained", () => {
  const first = setup();
  first.say("spoken", "Check the build");
  first.receipt("turn-1", "run-1");
  const answer = first.reply("turn-1", "run-1", "Build passed");
  first.control.receive(answer);
  first.conversation.stop();

  // Generated but not played out: the tab closed while the audio was still buffered.
  const second = setup(first.storage, { operations: "second" });
  expect(second.control.sent).toContainEqual({ type: "recover", operationId: "turn-1" });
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
  expect(third.control.sent).toContainEqual({ type: "recover", operationId: "turn-1" });
  third.receipt("turn-1", "run-1");
  third.control.receive(answer);
  third.speak("reply", answer.resultId);
  expect(third.record.pending()).toEqual([]);
  third.conversation.stop();

  const fourth = setup(first.storage, { operations: "fourth" });
  expect(fourth.control.sent).toEqual([{ type: "start", threadId: fourth.threadId }]);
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
  expect(lastError()).toEqual({
    reason: "connection",
    message: "T3 could not send that to the chat.",
  });
});

it("stays silent for a run that was steered away and says that a run failed", () => {
  const { control, provider, record, say, reply, receipt } = setup();
  say("first", "Fix the test");
  receipt("turn-1", "run:1");
  control.receive(reply("turn-1", "run:1", "", "interrupted"));
  expect(provider.sent).toEqual([]);
  expect(record.pending()).toEqual([]);

  say("second", "Try again");
  receipt("turn-2", "run:2");
  control.receive(reply("turn-2", "run:2", "", "failed"));
  expect(provider.sent).toEqual(
    said("The chat's run failed before it answered.", "voice-result:run:2"),
  );
});

it("accepts compatible PCM output and ignores chunks from an interrupted response", () => {
  const { provider, playback } = setup();
  provider.receive({ type: "response.created", response: { id: "reply", metadata: own() } });
  provider.receive({ type: "input_audio_buffer.speech_started", item_id: "barge-in" });
  provider.receive({
    type: "response.audio.delta",
    item_id: "old-output",
    response_id: "reply",
    delta: "AQI=",
  });
  expect(playback.enqueue).not.toHaveBeenCalled();
  provider.receive({ type: "response.done", response: { id: "reply", status: "cancelled" } });
  provider.receive({ type: "response.created", response: { id: "new-reply", metadata: own() } });
  provider.receive({
    type: "response.audio.delta",
    item_id: "new-output",
    response_id: "new-reply",
    delta: "AQI=",
  });
  expect(playback.enqueue).toHaveBeenCalledOnce();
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
  first.control.onclose?.();

  const second = setup(storage, { now: () => now, operations: "second" });
  expect(second.control.sent).toContainEqual({ type: "recover", operationId: "turn-1" });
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
  second.speak("reply", answer.resultId);
  second.conversation.stop();

  const third = setup(storage, { now: () => now, operations: "third" });
  expect(third.control.sent).toEqual([{ type: "start", threadId: third.threadId }]);
  third.control.receive(answer);
  expect(third.provider.sent).toEqual([]);
});
