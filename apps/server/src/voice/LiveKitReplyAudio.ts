import type { VoiceRealtimeProviderEvent } from "@t3tools/contracts";

export type LiveKitReplyEventOutcome =
  | { readonly kind: "none" }
  | { readonly kind: "unsolicited"; readonly responseId: string }
  | {
      readonly kind: "interrupted";
      readonly responseId?: string;
      readonly itemId?: string;
      readonly contentIndex: number;
      readonly playedMs: number;
    }
  | {
      readonly kind: "drain";
      readonly responseId: string;
      readonly generation: number;
      readonly confirmed: boolean;
    }
  | { readonly kind: "cleared"; readonly responseId: string };

export type LiveKitReplyAudioOutcome =
  | { readonly accepted: false }
  | {
      readonly accepted: true;
      readonly first: boolean;
      readonly responseId: string;
      readonly itemId?: string;
      readonly contentIndex: number;
    };

/**
 * Correlates ElevenLabs response/item lifecycle events with the active T3 reply so only
 * requested speech reaches LiveKit output, barge-in cuts both generating and draining audio
 * immediately, and playout drain can be verified per media generation.
 *
 * The caller must reserve the reply in the client ledger before asking the bridge to speak.
 */
export function bindLiveKitReplyAudio(output: {
  readonly publish: (samples: Int16Array) => number | null;
  readonly clear: () => number;
  readonly shouldInterruptOnSpeechStarted?: () => boolean;
}) {
  let reply:
    | {
        resultId: string;
        responseId?: string;
        itemId?: string;
        contentIndex: number;
        generation?: number;
        acceptedAudio: boolean;
      }
    | undefined;
  let draining:
    | {
        responseId: string;
        itemId?: string;
        contentIndex: number;
        generation: number;
      }
    | undefined;

  const interrupt = (): LiveKitReplyEventOutcome => {
    const active = reply ?? draining;
    reply = undefined;
    draining = undefined;
    const playedMs = output.clear();
    if (!active) return { kind: "none" };
    return {
      kind: "interrupted",
      ...(active.responseId === undefined ? {} : { responseId: active.responseId }),
      ...(active.itemId === undefined ? {} : { itemId: active.itemId }),
      contentIndex: active.contentIndex,
      playedMs,
    };
  };

  return {
    begin(resultId: string) {
      if (reply || draining) return false;
      reply = { resultId, contentIndex: 0, acceptedAudio: false };
      return true;
    },
    isSpeaking() {
      return Boolean(reply || draining);
    },
    interrupt,
    finishDraining(generation: number) {
      if (draining?.generation === generation) draining = undefined;
    },
    event(event: VoiceRealtimeProviderEvent): LiveKitReplyEventOutcome {
      if (event.type === "input_audio_buffer.speech_started") {
        if (output.shouldInterruptOnSpeechStarted && !output.shouldInterruptOnSpeechStarted()) {
          return { kind: "none" };
        }
        return interrupt();
      }

      if (event.type === "response.created") {
        const id = event.response?.id;
        if (typeof id !== "string" || id.length === 0) return { kind: "none" };
        const metadata = event.response?.metadata;
        if (metadata?.t3 !== "say") {
          return { kind: "unsolicited", responseId: id };
        }
        if (reply && !reply.responseId && metadata.t3ResultId === reply.resultId) {
          reply.responseId = id;
        }
        return { kind: "none" };
      }

      if (!reply?.responseId) return { kind: "none" };

      if (event.type === "response.output_item.added" && event.response_id === reply.responseId) {
        if (typeof event.item?.id === "string") reply.itemId ??= event.item.id;
        return { kind: "none" };
      }

      if (event.type === "response.done" && event.response?.id === reply.responseId) {
        const status = event.response.status;
        const canDrain =
          (status === "completed" || status === undefined) &&
          reply.acceptedAudio &&
          reply.generation !== undefined;
        const done = reply;
        reply = undefined;
        if (canDrain && done.generation !== undefined) {
          draining = {
            responseId: done.responseId!,
            ...(done.itemId === undefined ? {} : { itemId: done.itemId }),
            contentIndex: done.contentIndex,
            generation: done.generation,
          };
          return {
            kind: "drain",
            responseId: done.responseId!,
            generation: done.generation,
            confirmed: status === "completed",
          };
        }
        output.clear();
        return { kind: "cleared", responseId: done.responseId! };
      }

      return { kind: "none" };
    },
    audio(samples: Int16Array, event: VoiceRealtimeProviderEvent): LiveKitReplyAudioOutcome {
      if (!reply?.responseId) return { accepted: false };
      if (
        event.response_id !== undefined
          ? event.response_id !== reply.responseId
          : !reply.itemId || event.item_id !== reply.itemId
      )
        return { accepted: false };
      if (typeof event.item_id === "string") {
        if (reply.itemId && event.item_id !== reply.itemId) return { accepted: false };
        reply.itemId = event.item_id;
      }
      if (typeof event.content_index === "number" && Number.isFinite(event.content_index)) {
        reply.contentIndex = event.content_index;
      }
      const generation = output.publish(samples);
      if (generation === null) return { accepted: false };
      const first = !reply.acceptedAudio;
      reply.acceptedAudio = true;
      reply.generation = generation;
      return {
        accepted: true,
        first,
        responseId: reply.responseId,
        ...(reply.itemId === undefined ? {} : { itemId: reply.itemId }),
        contentIndex: reply.contentIndex,
      };
    },
  };
}
