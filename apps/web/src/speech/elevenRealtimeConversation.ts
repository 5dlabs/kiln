import { VoiceRealtimeEvent, ThreadId, type VoiceRealtimeCommand } from "@t3tools/contracts";
import {
  INITIAL_VOICE_CONVERSATION_STATE,
  type VoiceConversationState,
  type VoicePlayback,
} from "@t3tools/client-runtime/voice-conversation";
import * as Base64 from "effect/encoding/Base64";
import * as Schema from "effect/Schema";
import type { RealtimeConversationRecord } from "./realtimeConversationRecord";

const PROVIDER_URL = "wss://api.elevenlabs.io/v1/convai/realtime";
const decode = Schema.decodeUnknownOption(Schema.fromJsonString(VoiceRealtimeEvent));
const ProviderEvent = Schema.Struct({
  type: Schema.String,
  event_id: Schema.optional(Schema.String),
  response_id: Schema.optional(Schema.String),
  response: Schema.optional(
    Schema.Struct({
      id: Schema.optional(Schema.String),
      status: Schema.optional(Schema.String),
      metadata: Schema.optional(
        Schema.NullOr(
          Schema.Struct({
            t3: Schema.optional(Schema.String),
            t3ResultId: Schema.optional(Schema.String),
          }),
        ),
      ),
    }),
  ),
  item_id: Schema.optional(Schema.String),
  content_index: Schema.optional(Schema.Number),
  delta: Schema.optional(Schema.String),
  transcript: Schema.optional(Schema.String),
});
const decodeProvider = Schema.decodeUnknownOption(Schema.fromJsonString(ProviderEvent));
type Reply = Extract<VoiceRealtimeEvent, { type: "result" }>;
/** Most chat replies beat this, and then nothing needs saying first. */
const ACKNOWLEDGE_AFTER_MS = 1500;

/**
 * Realtime hears and speaks; the chat answers. Each finished spoken turn is sent to the chat as
 * the user's message, and the chat's reply comes back here to be said aloud.
 */
export function openElevenRealtimeConversation(input: {
  readonly url: string;
  readonly threadId: ThreadId;
  readonly onTarget?: (threadId: ThreadId, title: string) => void;
  readonly playback: VoicePlayback;
  readonly canSend: () => boolean;
  readonly onState: (state: VoiceConversationState) => void;
  readonly onAcknowledged: () => void;
  readonly newOperationId: () => string;
  readonly record: RealtimeConversationRecord;
  readonly createSocket?: (url: string, protocols?: string[]) => WebSocket;
}) {
  const connect = input.createSocket ?? ((url, protocols) => new WebSocket(url, protocols));
  const control = connect(input.url);
  let provider: WebSocket | undefined;
  let state = INITIAL_VOICE_CONVERSATION_STATE;
  let closed = false;
  let responding = false;
  let targetThreadId = input.threadId;
  const utteranceTargets = new Map<string, ThreadId>();
  const interruptedResponses = new Set<string>();
  const responseAudio = new Set<string>();
  let speakingItem: string | undefined;
  let activeResponseId: string | undefined;
  const committed = new Set<string>();
  const submitted = new Set<string>();
  const spokenHere = new Set<string>();
  const attempts = new Map<string, number>();
  const transcripts = new Map<string, string>();
  const seenEvents = new Set<string>();
  const completed = new Set<string>();
  const responseResults = new Map<string, Reply>();
  let nextSpeech = 0;
  let speech:
    | { id: number; item: string; index: number; responseId?: string | undefined }
    | undefined;
  const interrupted = new Set<string>();
  const receiptRuns = new Map<string, { runId: string; threadId: ThreadId }>();
  let acknowledgement: ReturnType<typeof setTimeout> | undefined;
  const generated = new Map<string, Reply>();
  const results = new Map<string, Reply>();
  const announced = new Set<string>();
  const update = (patch: Partial<VoiceConversationState>) => {
    state = { ...state, ...patch };
    input.onState(state);
  };
  const sendControl = (command: VoiceRealtimeCommand) => {
    if (control.readyState === 1 && input.canSend()) control.send(JSON.stringify(command));
  };
  const recover = (operationId: string) => {
    // Named every time: left out, the server would look in whichever chat is selected by then.
    sendControl({
      type: "recover",
      operationId,
      threadId: input.record.target(operationId) ?? input.threadId,
    });
  };
  const send = (event: object) => provider?.send(JSON.stringify(event));
  const markGenerated = (responseId: string) => {
    if (speech?.responseId !== responseId || !completed.has(responseId)) return;
    const result = responseResults.get(responseId);
    if (result) {
      input.record.advance(result.resultId, "generated");
      generated.set(responseId, result);
    }
  };
  const settlePlayback = () => {
    if (
      !speech?.responseId ||
      !completed.has(speech.responseId) ||
      !input.playback.isDrained(speech.id)
    )
      return;
    const result = generated.get(speech.responseId);
    if (result) {
      input.record.advance(result.resultId, "played");
      generated.delete(speech.responseId);
    }
    speech = undefined;
    update({ speaking: null });
  };
  const finish = (message?: string) => {
    if (closed) return;
    closed = true;
    clearTimeout(connectDeadline);
    clearTimeout(acknowledgement);
    settlePlayback();
    input.playback.reset();
    provider?.close();
    control.close();
    update({
      phase: message ? "failed" : "ended",
      error: message ? { reason: "connection", message } : null,
      speaking: null,
      userSpeaking: false,
    });
  };
  const connectDeadline = setTimeout(
    () => finish("Realtime voice did not connect. Try again."),
    20_000,
  );
  /**
   * Realtime says only what it is asked to. It answers the newest text in its conversation and
   * ignores instructions or input given on a response, so the words go in as a request to read.
   */
  const say = (words: string, resultId?: string) => {
    responding = true;
    send({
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
    });
    // The mark tells this response from one the provider starts by itself.
    send({
      type: "response.create",
      response: { metadata: { t3: "say", ...(resultId ? { t3ResultId: resultId } : {}) } },
    });
  };
  const idle = () =>
    !responding &&
    (speech === undefined || input.playback.isDrained(speech.id)) &&
    !state.userSpeaking;
  const flushResults = () => {
    if (!idle()) return;
    const event = [...results.values()].find(({ resultId }) => !announced.has(resultId));
    if (!event) return;
    announced.add(event.resultId);
    attempts.set(event.resultId, (attempts.get(event.resultId) ?? 0) + 1);
    // A run that was stopped or steered away has nothing to say; only a failure is worth hearing.
    const reply =
      event.text || (event.status === "failed" ? "The chat's run failed before it answered." : "");
    if (reply === "") {
      input.record.advance(event.resultId, "played");
      return flushResults();
    }
    say(
      event.threadId === targetThreadId ? reply : `From ${event.threadTitle}: ${reply}`,
      event.resultId,
    );
  };
  /** A reply that is not ready soon is preceded by a word that the turn was heard. */
  const acknowledgeLater = (operationId: string) => {
    clearTimeout(acknowledgement);
    acknowledgement = setTimeout(() => {
      const runId = receiptRuns.get(operationId)?.runId;
      const answered = [...results.values()].some(({ sourceRunId }) => sourceRunId === runId);
      if (!closed && !answered && idle()) say("One moment.");
    }, ACKNOWLEDGE_AFTER_MS);
  };
  /** A turn is sent once it is both committed and transcribed, whichever the provider says last. */
  const submitUtterance = (item: string) => {
    const text = transcripts.get(item)?.trim();
    if (!committed.has(item) || !text || submitted.has(item)) return;
    submitted.add(item);
    const operationId = input.newOperationId();
    const threadId = utteranceTargets.get(item) ?? targetThreadId;
    if (!input.record.remember(operationId, threadId)) {
      update({
        error: {
          reason: "connection",
          message: "Too many spoken turns are still waiting for an answer.",
        },
      });
      return;
    }
    spokenHere.add(operationId);
    sendControl({ type: "submit", operationId, threadId, text: text.slice(0, 4000) });
  };
  const handleProvider = (event: typeof ProviderEvent.Type) => {
    if (event.event_id) {
      if (seenEvents.has(event.event_id)) return;
      seenEvents.add(event.event_id);
    }
    settlePlayback();
    switch (event.type) {
      case "session.created":
        if (state.phase === "live") return;
        clearTimeout(connectDeadline);
        update({ phase: "live" });
        for (const operationId of input.record.pending()) recover(operationId);
        return;
      case "input_audio_buffer.speech_started":
        speakingItem = event.item_id;
        if (event.item_id && !utteranceTargets.has(event.item_id))
          utteranceTargets.set(event.item_id, targetThreadId);
        if (activeResponseId) interruptedResponses.add(activeResponseId);
        update({ userSpeaking: true, speaking: null });
        if (speech) {
          interrupted.add(speech.item);
          // Cutting a reply off is the user's choice, so a reconnect does not say it again.
          const cut = speech.responseId ? responseResults.get(speech.responseId) : undefined;
          if (cut) input.record.advance(cut.resultId, "played");
          const audioEnd = Math.floor(input.playback.clear(speech.id));
          send({
            type: "conversation.item.truncate",
            item_id: speech.item,
            content_index: speech.index,
            audio_end_ms: audioEnd,
          });
          speech = undefined;
        }
        return;
      case "input_audio_buffer.speech_stopped":
        if (speakingItem && event.item_id !== speakingItem) return;
        update({ userSpeaking: false });
        return;
      case "input_audio_buffer.committed":
        if (!event.item_id || committed.has(event.item_id)) return;
        committed.add(event.item_id);
        if (!utteranceTargets.has(event.item_id))
          utteranceTargets.set(event.item_id, targetThreadId);
        submitUtterance(event.item_id);
        if (speakingItem && event.item_id !== speakingItem) return;
        speakingItem = undefined;
        update({ userSpeaking: false });
        return;
      case "conversation.item.input_audio_transcription.failed":
        update({
          error: {
            reason: "connection",
            message: "ElevenLabs could not transcribe that utterance.",
          },
        });
        return;
      case "conversation.item.input_audio_transcription.completed":
        if (event.item_id && event.transcript) {
          transcripts.set(event.item_id, event.transcript);
          submitUtterance(event.item_id);
        }
        update({ heard: event.transcript ?? "", heardFinal: true });
        return;
      case "response.audio_transcript.done":
      case "response.output_audio_transcript.done":
        return;
      case "response.created": {
        const id = event.response?.id;
        activeResponseId = id;
        responding = true;
        // The provider answers speech by itself even when told not to, and without the chat's
        // context that answer is wrong. Only what this client asked for is allowed to be heard.
        if (event.response?.metadata?.t3 === undefined) {
          if (id) interruptedResponses.add(id);
          send({ type: "response.cancel", ...(id ? { response_id: id } : {}) });
          return;
        }
        const result = results.get(event.response.metadata.t3ResultId ?? "");
        if (id && result && announced.has(result.resultId)) responseResults.set(id, result);
        return;
      }
      case "response.done": {
        const responseId = event.response?.id;
        if (responseId && activeResponseId && responseId !== activeResponseId) return;
        if (responseId && event.response?.status === "completed") {
          completed.add(responseId);
          markGenerated(responseId);
          settlePlayback();
          if (!responseAudio.has(responseId) && !interruptedResponses.has(responseId))
            update({
              error: {
                reason: "connection",
                message: "ElevenLabs completed a response without sending playable audio.",
              },
            });
        }
        // A reply talked over before any of it was heard, or one the provider failed to voice,
        // is said again once the user has finished, instead of resurfacing in a later session.
        const unsaid = responseId ? responseResults.get(responseId) : undefined;
        if (
          responseId &&
          unsaid &&
          event.response?.status !== "completed" &&
          !input.record.wasPlayed(unsaid.resultId)
        ) {
          // Audio already queued plays out unless the user cuts it off, which retires the reply
          // by their choice. So only a reply that produced no audio is owed another go.
          if (responseAudio.has(responseId)) input.record.advance(unsaid.resultId, "played");
          else if ((attempts.get(unsaid.resultId) ?? 0) < 2) announced.delete(unsaid.resultId);
        }
        responding = false;
        activeResponseId = undefined;
        if (!speech) update({ speaking: null });
        if (responseId && event.response?.status === "failed")
          update({
            error: { reason: "connection", message: "ElevenLabs could not generate a reply." },
          });
        flushResults();
        return;
      }
      case "response.audio_transcript.delta":
      case "response.output_audio_transcript.delta":
        if (
          !event.item_id ||
          interrupted.has(event.item_id) ||
          (event.response_id && interruptedResponses.has(event.response_id))
        )
          return;
        if (!event.response_id || !responseAudio.has(event.response_id)) return;
        update({
          speaking: { text: (state.speaking?.text ?? "") + (event.delta ?? ""), priority: "reply" },
        });
        return;
      case "response.audio.delta":
      case "response.output_audio.delta":
        if (
          !event.item_id ||
          !event.delta ||
          interrupted.has(event.item_id) ||
          (event.response_id && interruptedResponses.has(event.response_id))
        )
          return;
        const pcm = Base64.decode(event.delta);
        if (pcm._tag !== "Success" || pcm.success.byteLength < 2) return;
        if (speech?.item !== event.item_id)
          speech = {
            id: ++nextSpeech,
            item: event.item_id,
            index: event.content_index ?? 0,
            responseId: event.response_id,
          };
        input.playback.enqueue(speech.id, pcm.success);
        if (event.response_id) {
          if (!responseAudio.has(event.response_id)) {
            responseAudio.add(event.response_id);
            update({ speaking: { text: "", priority: "reply" }, error: null });
          }
          markGenerated(event.response_id);
        }
        return;
      case "error":
        finish("ElevenLabs rejected the realtime conversation.");
    }
  };

  control.onopen = () => {
    if (!input.canSend()) return finish("Voice conversation consent was turned off.");
    sendControl({ type: "start", threadId: input.threadId });
  };
  control.onmessage = ({ data }) => {
    if (closed || !input.canSend()) return finish();
    const decoded = decode(data);
    if (decoded._tag !== "Some") return;
    const event = decoded.value;
    if (event.type === "ready") {
      if (provider || event.threadId !== input.threadId) return finish("The voice thread changed.");
      try {
        provider = connect(PROVIDER_URL, ["realtime", `openai-insecure-api-key.${event.value}`]);
      } catch {
        finish("The browser could not connect to ElevenLabs Realtime.");
        return;
      }
      provider.onmessage = ({ data: message }) => {
        if (closed || !input.canSend()) return finish();
        const decoded = decodeProvider(message);
        if (decoded._tag !== "Some") return;
        try {
          handleProvider(decoded.value);
        } catch {
          finish("Invalid realtime audio or event.");
        }
      };
      provider.onerror = () => finish("ElevenLabs could not open the realtime conversation.");
      provider.onclose = () => finish("The ElevenLabs realtime connection closed.");
      return;
    }
    if (event.type === "target") {
      targetThreadId = event.threadId;
      input.onTarget?.(event.threadId, event.title);
      return;
    }
    if (event.type === "error" && event.operationId === undefined) {
      if (!provider) return finish(event.message);
      update({ error: { reason: "connection", message: event.message } });
      return;
    }
    if (event.type === "receipt") {
      const existing = receiptRuns.get(event.operationId);
      const threadId = input.record.target(event.operationId) ?? input.threadId;
      // A second receipt names the run the turn's message was moved to; its reply comes from there.
      if (event.threadId && event.threadId !== threadId) return;
      receiptRuns.set(event.operationId, { runId: event.runId, threadId });
      input.record.reachable(event.operationId);
      if (existing === undefined) input.onAcknowledged();
      // A recovered turn was acknowledged when it was spoken, in an earlier connection.
      if (existing === undefined && spokenHere.has(event.operationId))
        acknowledgeLater(event.operationId);
      return;
    }
    if (event.type === "result") {
      if (
        receiptRuns.get(event.operationId)?.threadId !== event.threadId ||
        receiptRuns.get(event.operationId)?.runId !== event.sourceRunId
      )
        return;
      // Turns steered into one run share its reply. Each is tied to it, so the reply is said
      // once and none of them is left waiting to be recovered and said again.
      const heard = input.record.wasPlayed(event.resultId);
      input.record.result(event.operationId, event.resultId, heard ? "played" : "queued");
      if (heard || announced.has(event.resultId)) return;
      results.set(event.resultId, event);
      flushResults();
      return;
    }
    if (event.type !== "error" || event.operationId === undefined) return;
    if (event.reason === "operation-not-found") input.record.forget(event.operationId);
    // Only a turn refused as it was spoken never reached the chat. A recovered one did, so a
    // failed read of it must not lose its reply.
    else if (spokenHere.has(event.operationId) && !receiptRuns.has(event.operationId))
      input.record.forgetUnsubmitted(event.operationId);
    else if (!spokenHere.has(event.operationId)) input.record.park(event.operationId);
    // A listening sound is dropped quietly, and a turn in an archived chat waits for the chat
    // to return; anything else means the chat never got the turn.
    if (
      event.reason !== "not-a-turn" &&
      event.reason !== "operation-not-found" &&
      event.reason !== "chat-archived"
    )
      update({ error: { reason: "connection", message: event.message } });
  };
  control.onclose = () => finish("T3 closed the realtime conversation.");
  control.onerror = () => finish("T3 could not open the realtime conversation.");
  return {
    selectThread(threadId: ThreadId) {
      sendControl({ type: "select", threadId });
    },
    feed(samples: Float32Array) {
      settlePlayback();
      if (!input.canSend()) return finish("Voice conversation consent was turned off.");
      if (provider?.readyState !== 1 || provider.bufferedAmount > 96_000) return;
      flushResults();
      const pcm = new Uint8Array(samples.length * 2);
      const view = new DataView(pcm.buffer);
      for (let index = 0; index < samples.length; index++) {
        const sample = Math.max(-1, Math.min(1, samples[index]!));
        view.setInt16(index * 2, Math.round(sample * (sample < 0 ? 32768 : 32767)), true);
      }
      send({ type: "input_audio_buffer.append", audio: Base64.encode(pcm) });
    },
    stop: () => finish(),
  };
}
