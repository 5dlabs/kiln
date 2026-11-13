import { VoiceSessionError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

const isVoiceSessionError = Schema.is(VoiceSessionError);

/**
 * Realtime is the ears and the mouth. The chat's own agent is the only one that answers, so
 * Realtime gets no tools and never replies by itself: left to respond to speech, it answers the
 * question from nothing, whatever its instructions say. The client asks for each thing it says.
 */
const INSTRUCTIONS =
  "You are a voice that reads text aloud for an app. Each request gives you the exact words to say. Say those words and nothing else. Never answer a question, add a comment, or call the user by a name.";

export const mintElevenRealtimeSecret = Effect.fn("ElevenRealtimeSecret.mint")(function* (
  key: Redacted.Redacted<string>,
  voice: string,
) {
  const client = yield* HttpClient.HttpClient;
  const request = HttpClientRequest.post(
    "https://api.elevenlabs.io/v1/convai/realtime/client_secrets",
    {
      headers: { "xi-api-key": Redacted.value(key) },
    },
  ).pipe(
    HttpClientRequest.bodyJsonUnsafe({
      expires_after: { anchor: "created_at", seconds: 60 },
      session: {
        type: "realtime",
        model: "eleven_realtime_v1_mini",
        instructions: INSTRUCTIONS,
        output_modalities: ["audio"],
        max_duration_seconds: 300,
        audio: {
          input: {
            format: { type: "audio/pcm", rate: 24000 },
            transcription: {},
            turn_detection: {
              type: "semantic_vad",
              create_response: false,
              interrupt_response: true,
            },
          },
          output: { format: { type: "audio/pcm" }, voice },
        },
      },
    }),
  );
  return yield* client.execute(request).pipe(
    Effect.flatMap(
      Effect.fnUntraced(function* (response) {
        if (response.status === 401 || response.status === 403)
          return yield* new VoiceSessionError({ reason: "rejected-key" });
        if (response.status === 429) return yield* new VoiceSessionError({ reason: "rate-limit" });
        if (response.status === 400 || response.status === 422)
          return yield* new VoiceSessionError({ reason: "realtime-configuration-rejected" });
        return yield* HttpClientResponse.filterStatusOk(response);
      }),
    ),
    Effect.flatMap(
      HttpClientResponse.schemaBodyJson(Schema.Struct({ value: Schema.NonEmptyString })),
    ),
    Effect.map(({ value }) => value),
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
    Effect.provideService(HttpClient.TracerPropagationEnabled, false),
    Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
    Effect.timeout("10 seconds"),
    Effect.mapError((error) =>
      isVoiceSessionError(error) ? error : new VoiceSessionError({ reason: "unavailable" }),
    ),
  );
});
