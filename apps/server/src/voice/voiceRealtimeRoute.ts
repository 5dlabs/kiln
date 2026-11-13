import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  VOICE_REALTIME_PATH,
  VOICE_REALTIME_MAX_COMMAND_BYTES,
  VoiceRealtimeCommand,
  type VoiceRealtimeEvent,
  type RunId,
  type ThreadId,
  VoiceSessionError,
} from "@t3tools/contracts";
import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import { HttpClient, HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import { requireSettingsSecret } from "../secrets/settingsSecretValue.ts";
import * as ServerSettings from "../serverSettings.ts";
import { mintElevenRealtimeSecret } from "./ElevenRealtimeSecret.ts";
import { classifyVoiceTurn } from "./turnFilter.ts";
import { bindRealtimeVoiceWork, realtimeVoiceText } from "./VoiceRealtimeWork.ts";
import { bindVoiceThreadWork } from "./VoiceThreadWork.ts";

const decode = Schema.decodeUnknownOption(Schema.fromJsonString(VoiceRealtimeCommand));
const isVoiceSessionError = Schema.is(VoiceSessionError);
const unavailable = new VoiceSessionError({ reason: "unavailable" });
const MAX_OPERATIONS = 24;

export const voiceRealtimeRouteLayer = Layer.unwrap(
  Effect.gen(function* () {
    const auth = yield* EnvironmentAuth.EnvironmentAuth;
    const settings = yield* ServerSettings.ServerSettingsService;
    const resolver = yield* SecretResolver.SecretResolver;
    const threads = yield* ThreadManagement.ThreadManagementService;
    const realtime = bindRealtimeVoiceWork(threads, yield* Scope.Scope);
    const http = yield* HttpClient.HttpClient;
    return HttpRouter.add(
      "GET",
      VOICE_REALTIME_PATH,
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const session = yield* auth
          .authenticateWebSocketUpgrade(request, "media")
          .pipe(Effect.result);
        if (session._tag === "Failure") return HttpServerResponse.empty({ status: 401 });
        if (
          ![AuthOrchestrationOperateScope, AuthOrchestrationReadScope].every((scope) =>
            session.success.scopes.includes(scope),
          )
        )
          return HttpServerResponse.empty({ status: 403 });
        yield* Effect.scoped(
          Effect.gen(function* () {
            const scope = yield* Scope.Scope;
            const socket = yield* request.upgrade;
            const reader = yield* socket.reader;
            const writer = yield* socket.writer;
            const send = (event: VoiceRealtimeEvent) =>
              writer.write(JSON.stringify(event)).pipe(Effect.ignore);
            const read = Effect.fnUntraced(function* (frame: unknown) {
              if (
                typeof frame !== "string" ||
                new TextEncoder().encode(frame).byteLength > VOICE_REALTIME_MAX_COMMAND_BYTES
              )
                return yield* unavailable;
              const command = decode(frame);
              return command._tag === "Some" ? command.value : yield* unavailable;
            });
            const resolve = Effect.fn("VoiceRealtime.resolve")(function* (threadId: ThreadId) {
              const shell = yield* realtime.find(threadId);
              if (shell === null)
                return yield* new VoiceSessionError({ reason: "router-unavailable" });
              return {
                target: { projectId: shell.projectId, threadId },
                title: realtimeVoiceText(shell.title, 120),
              };
            });
            const start = Effect.fn("VoiceRealtime.start")(function* (
              command: VoiceRealtimeCommand,
            ) {
              if (command.type !== "start") return yield* unavailable;
              const selected = yield* resolve(command.threadId);
              const { elevenLabs } = yield* settings.getSettings;
              if (elevenLabs.apiKey === "" || !elevenLabs.voiceId)
                return yield* new VoiceSessionError({ reason: "not-configured" });
              if (elevenLabs.zeroRetention || elevenLabs.serverLocation !== "global")
                return yield* new VoiceSessionError({ reason: "zero-retention-unavailable" });
              const key = yield* requireSettingsSecret(resolver, elevenLabs.apiKey).pipe(
                Effect.mapError(() => new VoiceSessionError({ reason: "unreadable-key" })),
              );
              const value = yield* mintElevenRealtimeSecret(
                Redacted.make(key),
                elevenLabs.voiceId,
              ).pipe(Effect.provideService(HttpClient.HttpClient, http));
              yield* send({ type: "ready", value, threadId: command.threadId });
              yield* send({ type: "target", threadId: command.threadId, title: selected.title });
              return selected;
            });
            let binding: Effect.Success<ReturnType<typeof start>> | undefined;
            // Chats the user chose to talk to in this connection; a spoken turn goes nowhere else.
            const selectedChats = new Set<ThreadId>();
            const operations = new Set<string>();
            const fail = (
              operationId?: string,
              reason?: Extract<VoiceRealtimeEvent, { type: "error" }>["reason"],
              message = "That voice action is unavailable in this conversation.",
            ) =>
              send({
                type: "error",
                ...(operationId === undefined ? {} : { operationId }),
                ...(reason === undefined ? {} : { reason }),
                message,
              });
            while (true) {
              for (const frame of yield* reader.pull) {
                const command = yield* read(frame);
                if (command.type === "stop") return;
                if (binding === undefined) {
                  const started = yield* start(command).pipe(Effect.result);
                  if (started._tag === "Failure") {
                    yield* send({
                      type: "error",
                      message: isVoiceSessionError(started.failure)
                        ? started.failure.message
                        : unavailable.message,
                    });
                    return;
                  }
                  binding = started.success;
                  selectedChats.add(binding.target.threadId);
                  continue;
                }
                if (command.type === "start") return yield* unavailable;
                if (command.type === "select") {
                  const selected = yield* resolve(command.threadId).pipe(Effect.option);
                  if (
                    selected._tag === "None" ||
                    (selectedChats.size >= MAX_OPERATIONS && !selectedChats.has(command.threadId))
                  ) {
                    yield* fail();
                    continue;
                  }
                  binding = selected.value;
                  selectedChats.add(command.threadId);
                  yield* send({ type: "target", threadId: command.threadId, title: binding.title });
                  continue;
                }
                const { operationId } = command;
                const threadId = command.threadId ?? binding.target.threadId;
                const submitting = command.type === "submit";
                if (submitting && !selectedChats.has(threadId)) {
                  yield* fail(operationId, "operation-rejected");
                  continue;
                }
                const selected =
                  threadId === binding.target.threadId
                    ? binding
                    : yield* resolve(threadId).pipe(
                        // Only "no such chat" means the chat is gone. Anything else is a read
                        // that failed, and says nothing about the turn.
                        Effect.catch((error) =>
                          Effect.succeed(
                            isVoiceSessionError(error) ? ("gone" as const) : ("unread" as const),
                          ),
                        ),
                      );
                if (selected === "gone" || selected === "unread") {
                  const archived =
                    selected === "gone" && !submitting
                      ? yield* realtime.isArchived(threadId).pipe(Effect.option)
                      : undefined;
                  // A deleted chat owes no reply, so the client stops asking. An archived chat
                  // may return, and a failed read is retried on the next connection.
                  yield* fail(
                    operationId,
                    submitting
                      ? "operation-rejected"
                      : archived === undefined || archived._tag === "None"
                        ? undefined
                        : archived.value
                          ? "chat-archived"
                          : "operation-not-found",
                  );
                  continue;
                }
                const { target, title } = selected;
                const work = bindVoiceThreadWork(threads, target);
                const operation = `${threadId}:${operationId}`;
                if (operations.size >= MAX_OPERATIONS && !operations.has(operation)) {
                  yield* fail(operationId, submitting ? "operation-rejected" : undefined);
                  continue;
                }
                const text =
                  command.type === "submit" ? realtimeVoiceText(command.text, 4000) : undefined;
                if (text === "[credential removed]") {
                  yield* fail(operationId, "operation-rejected");
                  continue;
                }
                // Listening sounds are not turns: they would cost a model call and an answer.
                if (text !== undefined && classifyVoiceTurn(text, false).kind !== "utterance") {
                  yield* fail(operationId, "not-a-turn");
                  continue;
                }
                // A recovered turn is found by the message its own operation wrote in that chat,
                // so a reconnect can only hear replies to what the user said there.
                const receipt = yield* Effect.gen(function* () {
                  if (text !== undefined) return yield* work.submit(operationId, text);
                  const recovered = yield* work.recover(operationId);
                  if (recovered === null) return "not-found" as const;
                  if (recovered.runId === null) return null;
                  return yield* work.status(recovered.runId);
                }).pipe(Effect.orElseSucceed(() => null));
                if (receipt === "not-found") {
                  yield* fail(operationId, "operation-not-found", "T3 did not receive that turn.");
                  continue;
                }
                if (receipt === null) {
                  yield* fail(operationId, undefined, "T3 could not send that to the chat.");
                  continue;
                }
                yield* send({
                  type: "receipt",
                  operationId,
                  runId: receipt.runId,
                  status: receipt.status,
                  threadId,
                });
                if (operations.has(operation)) continue;
                operations.add(operation);
                // The orchestrator can move a turn's message to another run after the receipt: a
                // steer that missed its turn starts a new one, and a queued turn can be promoted
                // into the running one. The reply owed is the one from the run that has the
                // message when the watched run ends, so the watch follows it there.
                const deliver: (runId: RunId) => Effect.Effect<void> = Effect.fn(
                  "VoiceRealtime.deliver",
                )(function* (runId) {
                  const result = yield* yield* realtime.watch({ target, runId, title });
                  // A steer decided just as its turn finished is re-homed when its effect runs,
                  // which can be after the run is seen to end. A stuck effect must not hold back
                  // a reply that is already here, so the wait is bounded.
                  yield* work.steerSettled(operationId).pipe(Effect.timeoutOption("10 seconds"));
                  const moved = yield* work.recover(operationId).pipe(
                    Effect.map((message) => message?.runId ?? null),
                    Effect.orElseSucceed(() => null),
                  );
                  const next =
                    moved === null || moved === runId
                      ? null
                      : yield* work.status(moved).pipe(Effect.orElseSucceed(() => null));
                  if (next !== null) {
                    yield* send({
                      type: "receipt",
                      operationId,
                      runId: next.runId,
                      status: next.status,
                      threadId,
                    });
                    return yield* deliver(next.runId);
                  }
                  yield* result
                    ? send({ ...result, operationId })
                    : fail(
                        operationId,
                        undefined,
                        "T3 could not deliver that reply. Reconnect to try again.",
                      );
                });
                yield* deliver(receipt.runId).pipe(Effect.forkIn(scope));
              }
            }
          }).pipe(
            Effect.timeout("310 seconds"),
            Effect.catch((error) => {
              // Provider or storage errors may contain request details.
              if (isVoiceSessionError(error))
                return Effect.logDebug("Realtime voice connection ended", { reason: error.reason });
              return Effect.void;
            }),
          ),
        );
        return HttpServerResponse.empty();
      }),
    );
  }),
);
