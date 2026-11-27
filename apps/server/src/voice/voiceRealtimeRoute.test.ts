import * as Stream from "effect/Stream";
import * as FileSystem from "effect/FileSystem";
import { connectNamedTalkWorker } from "../../../livekit-agent/src/namedTalkClient.ts";
import { ServerConfig } from "../config.ts";
import { ServerEnvironment } from "../environment/ServerEnvironment.ts";
import { makeNamedTalkOpener } from "./NamedLiveKitTalk.ts";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSessionId,
  EnvironmentId,
  AuthStandardClientScopes,
  ProjectId,
  ProviderInstanceId,
  RunId,
  SecretProviderId,
  ThreadId,
  VOICE_REALTIME_PATH,
  VoiceRealtimeEvent,
} from "@t3tools/contracts";
import { it } from "@effect/vitest";
import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Schema from "effect/Schema";
import {
  FetchHttpClient,
  HttpClient,
  HttpClientResponse,
  HttpRouter,
  HttpServer,
} from "effect/http";
import type * as NetAddress from "effect/net/NetAddress";
import { expect, vi } from "vite-plus/test";
import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ServerSettings from "../serverSettings.ts";
import type { OpenLiveKitVoiceBridgeInput } from "./LiveKitVoiceBridge.ts";
import {
  LiveKitVoiceBridgeOpener,
  NamedTalkOpener,
  voiceRealtimeRouteLayer,
} from "./voiceRealtimeRoute.ts";

const decode = Schema.decodeUnknownSync(Schema.fromJsonString(VoiceRealtimeEvent));
const primary = ThreadId.make("voice-primary");
const other = ThreadId.make("voice-other");
const archived = ThreadId.make("voice-archived");
const unreadable = ThreadId.make("voice-unreadable");
const projectId = ProjectId.make("voice-project");
const runId = RunId.make("run:thread:primary%3A1");
const laterRunId = RunId.make("run:thread:primary%3A2");
const shell = (id: ThreadId) =>
  ({ id, projectId, title: id, archivedAt: null, deletedAt: null, lineage: {} }) as never;

function connection(url: string) {
  const socket = new WebSocket(url);
  const received: Array<VoiceRealtimeEvent> = [];
  let waiting: ReturnType<typeof Promise.withResolvers<VoiceRealtimeEvent>> | undefined;
  socket.addEventListener("message", ({ data }) => {
    const frame = decode(data);
    if (waiting) {
      waiting.resolve(frame);
      waiting = undefined;
    } else received.push(frame);
  });
  return {
    socket,
    opened: new Promise((resolve) => socket.addEventListener("open", resolve)),
    closed: new Promise((resolve) => socket.addEventListener("close", resolve)),
    send: (command: object) => socket.send(JSON.stringify(command)),
    next: () => {
      const next = received.shift();
      if (next) return Promise.resolve(next);
      waiting = Promise.withResolvers();
      return waiting.promise;
    },
  };
}

it.live(
  "sends a spoken turn to the chat as the user's own message and returns that chat's reply, also after a reconnect",
  () => {
    const finish = Promise.withResolvers<void>();
    const sent: Array<ThreadManagement.ThreadManagementSendInput> = [];
    // The run that holds each turn's message; the orchestrator can move it after the receipt.
    const owner = new Map<string, RunId>();
    const routes = voiceRealtimeRouteLayer.pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.mock(EnvironmentAuth.EnvironmentAuth)({
            authenticateWebSocketUpgrade: () =>
              Effect.succeed({
                sessionId: AuthSessionId.make("voice-session"),
                subject: "fixture",
                method: "browser-session-cookie",
                scopes: AuthStandardClientScopes,
              }),
          }),
          Layer.mock(SecretResolver.SecretResolver)({}),
          ServerSettings.layerTest({
            elevenLabs: { apiKey: "fixture-key", voiceId: "VoiceFixture01" },
          }),
          Layer.succeed(
            HttpClient.HttpClient,
            HttpClient.make((request) =>
              Effect.succeed(
                HttpClientResponse.fromWeb(request, Response.json({ value: "fixture-ephemeral" })),
              ),
            ),
          ),
          Layer.mock(ThreadManagement.ThreadManagementService)({
            getThreadShell: (id) =>
              id === unreadable
                ? Effect.fail(new Error("storage is busy") as never)
                : Effect.succeed(
                    id === primary || id === other
                      ? shell(id)
                      : id === archived
                        ? ({ ...(shell(id) as object), archivedAt: "2026-01-01" } as never)
                        : null,
                  ),
            sendToThread: (input) =>
              Effect.sync(() => {
                // A replayed command starts nothing new, as the orchestrator's receipts ensure.
                if (!sent.some(({ commandId }) => commandId === input.commandId)) {
                  sent.push(input);
                  owner.set(input.messageId, runId);
                }
                return {
                  message: { id: input.messageId },
                  run: { id: runId, status: "running" },
                  delivery: "started",
                } as never;
              }),
            getProjectThreadRecords: (_, fields, filter) =>
              Effect.sync(
                () =>
                  (fields.includes("runs" as never)
                    ? { runs: (filter?.runIds ?? []).map((id) => ({ id, status: "running" })) }
                    : {
                        messages: filter?.messageIds
                          ? sent
                              .filter(({ messageId }) => filter.messageIds?.includes(messageId))
                              .map(({ messageId }) => ({
                                id: messageId,
                                runId: owner.get(messageId),
                              }))
                          : filter?.messageRunIds?.includes(laterRunId)
                            ? [{ streaming: false, text: "The lint is fixed too." }]
                            : [
                                { streaming: false, text: "Looking at the log." },
                                { streaming: false, text: "The **build** passed. See `ci.log`." },
                                { streaming: true, text: "partial" },
                              ],
                      }) as never,
              ),
            // The follow-up missed the run's turn. The orchestrator gives it a run of its own
            // only as its steer settles, which is after the first run was seen to end.
            awaitSteerSettled: (commandId) =>
              Effect.sync(() => {
                const late = sent.find((turn) => turn.commandId === commandId && turn !== sent[0]);
                if (late) owner.set(late.messageId, laterRunId);
              }),
            waitForThread: (input) =>
              Effect.promise(async () => {
                if (input.runId === runId) await finish.promise;
                return { timedOut: false, run: { id: input.runId, status: "completed" } } as never;
              }),
          }),
        ),
      ),
    );
    return Effect.gen(function* () {
      yield* Layer.build(HttpRouter.serve(routes, { disableLogger: true, disableListenLog: true }));
      const { port } = (yield* HttpServer.HttpServer).address as NetAddress.InetAddress;
      const url = `ws://127.0.0.1:${port}${VOICE_REALTIME_PATH}`;
      yield* Effect.promise(async () => {
        const live = connection(url);
        await live.opened;
        live.send({ type: "start", threadId: primary });
        expect(await live.next()).toMatchObject({
          type: "ready",
          threadId: primary,
          value: "fixture-ephemeral",
          selectedTransport: "direct-elevenlabs",
          effectiveTransport: "direct-elevenlabs",
          sdkReady: true,
          bridgeReady: false,
        });
        expect(await live.next()).toMatchObject({ type: "target", threadId: primary });

        // Only a chat the user chose to talk to takes a turn, and only real speech is one.
        for (const [operationId, threadId, text, reason] of [
          ["elsewhere", other, "Check the build", "operation-rejected"],
          ["hum", primary, "Mm-hmm.", "not-a-turn"],
          ["secret", primary, "The password is hunter2.", "operation-rejected"],
        ] as const) {
          live.send({ type: "submit", operationId, threadId, text });
          expect(await live.next()).toMatchObject({ type: "error", operationId, reason });
        }
        expect(sent).toEqual([]);

        const turn = {
          type: "submit",
          operationId: "turn",
          threadId: primary,
          text: " Did the build pass? ",
        };
        live.send(turn);
        expect(await live.next()).toEqual({
          type: "receipt",
          operationId: "turn",
          runId,
          status: "running",
          threadId: primary,
        });
        live.send(turn);
        expect(await live.next()).toMatchObject({ type: "receipt", operationId: "turn", runId });
        expect(sent).toHaveLength(1);
        expect(sent[0]).toMatchObject({
          threadId: primary,
          text: "[voice] Did the build pass?",
          mode: "auto",
          createdBy: "user",
          messageId: expect.stringMatching(/^voice-message:realtime:/),
        });
        expect(sent[0]).not.toHaveProperty("senderThreadId");
        // A follow-up steered into the same run gets that run's receipt.
        live.send({
          type: "submit",
          operationId: "late",
          threadId: primary,
          text: "And the lint?",
        });
        expect(await live.next()).toMatchObject({ type: "receipt", operationId: "late", runId });
        live.socket.close();
        await live.closed;

        // The session expired mid-run. A new connection, even one opened in another chat, hears
        // the reply to the turn spoken in the first.
        const resumed = connection(url);
        await resumed.opened;
        resumed.send({ type: "start", threadId: other });
        expect(await resumed.next()).toMatchObject({ type: "ready" });
        expect(await resumed.next()).toMatchObject({ type: "target", threadId: other });
        resumed.send({ type: "recover", operationId: "never-said", threadId: primary });
        expect(await resumed.next()).toMatchObject({
          type: "error",
          operationId: "never-said",
          reason: "operation-not-found",
        });
        // A chat that no longer exists owes nothing, and says so the same way. An archived
        // chat may come back, and a read that failed says nothing about the turn at all.
        for (const [threadId, reason] of [
          [ThreadId.make("gone"), "operation-not-found"],
          [archived, "chat-archived"],
          [unreadable, undefined],
        ] as const) {
          resumed.send({ type: "recover", operationId: "turn", threadId });
          const answer = await resumed.next();
          expect(answer).toMatchObject({ type: "error", operationId: "turn" });
          expect((answer as { reason?: string }).reason).toBe(reason);
        }
        resumed.send({ type: "recover", operationId: "turn", threadId: primary });
        expect(await resumed.next()).toMatchObject({ type: "receipt", runId, threadId: primary });
        resumed.send({ type: "recover", operationId: "late", threadId: primary });
        expect(await resumed.next()).toMatchObject({ type: "receipt", operationId: "late", runId });
        finish.resolve();
        expect(await resumed.next()).toEqual({
          type: "result",
          operationId: "turn",
          resultId: `voice-result:${runId}`,
          sourceRunId: runId,
          threadId: primary,
          threadTitle: primary,
          status: "completed",
          text: "The build passed. See ci.log.",
        });
        // The moved turn is not given the first run's reply: it is pointed at its own run's.
        expect(await resumed.next()).toEqual({
          type: "receipt",
          operationId: "late",
          runId: laterRunId,
          status: "running",
          threadId: primary,
        });
        expect(await resumed.next()).toMatchObject({
          type: "result",
          operationId: "late",
          sourceRunId: laterRunId,
          text: "The lint is fixed too.",
        });
        expect(sent).toHaveLength(2);
        resumed.send({ type: "stop" });
        await resumed.closed;
      });
    }).pipe(Effect.provide(NodeHttpServer.layerTest));
  },
);

it.live(
  "routes Realtime through LiveKit when configured, batches secret resolution, relays events, and stops cleanly",
  () => {
    const providerId = SecretProviderId.make("op-work");
    const secretReads: Array<ReadonlyArray<{ provider: string; reference: string }>> = [];
    const speakCalls: Array<{ resultId: string; text: string }> = [];
    const speakReceived = Promise.withResolvers<void>();
    const bridgeStopped = vi.fn(async () => undefined);
    let capturedBridgeInput: OpenLiveKitVoiceBridgeInput | undefined;

    const routes = voiceRealtimeRouteLayer.pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.mock(EnvironmentAuth.EnvironmentAuth)({
            authenticateWebSocketUpgrade: () =>
              Effect.succeed({
                sessionId: AuthSessionId.make("voice-lk"),
                subject: "fixture",
                method: "browser-session-cookie",
                scopes: AuthStandardClientScopes,
              }),
          }),
          Layer.mock(SecretResolver.SecretResolver)({
            read: (refs) =>
              Effect.sync(() => {
                secretReads.push(
                  refs.map((ref) => ({ provider: ref.provider, reference: ref.reference })),
                );
                return refs.map((ref) => {
                  if (ref.reference.endsWith("/eleven")) return "eleven-secret-key";
                  if (ref.reference.endsWith("/apiKey")) return "LK_API_KEY";
                  if (ref.reference.endsWith("/apiSecret")) return "LK_API_SECRET";
                  return undefined;
                });
              }),
          }),
          ServerSettings.layerTest({
            elevenLabs: {
              apiKey: { provider: providerId, reference: "op://Work/Voice/eleven" },
              voiceId: "VoiceFixture01",
            },
            liveKitVoice: {
              enabled: true,
              projectUrl: "wss://cto-fixture.livekit.cloud",
              apiKey: { provider: providerId, reference: "op://Work/LiveKit/apiKey" },
              apiSecret: { provider: providerId, reference: "op://Work/LiveKit/apiSecret" },
            },
          }),
          Layer.succeed(
            HttpClient.HttpClient,
            HttpClient.make((request) =>
              Effect.succeed(
                HttpClientResponse.fromWeb(request, Response.json({ value: "ek_livekit_fixture" })),
              ),
            ),
          ),
          Layer.mock(ThreadManagement.ThreadManagementService)({
            getThreadShell: (id) => Effect.succeed(id === primary ? shell(id) : null),
          }),
          Layer.succeed(LiveKitVoiceBridgeOpener, async (input) => {
            capturedBridgeInput = input;
            return {
              speak: (resultId, text) => {
                speakCalls.push({ resultId, text });
                speakReceived.resolve();
                return true;
              },
              interrupt: () => undefined,
              stop: bridgeStopped,
            };
          }),
        ),
      ),
    );

    return Effect.gen(function* () {
      yield* Layer.build(HttpRouter.serve(routes, { disableLogger: true, disableListenLog: true }));
      const { port } = (yield* HttpServer.HttpServer).address as NetAddress.InetAddress;
      const url = `ws://127.0.0.1:${port}${VOICE_REALTIME_PATH}`;
      yield* Effect.promise(async () => {
        const live = connection(url);
        try {
          await live.opened;
          live.send({ type: "start", threadId: primary, attemptId: "attempt-livekit-1" });

          const roomReady = await live.next();
          expect(roomReady).toMatchObject({
            type: "room-ready",
            url: "wss://cto-fixture.livekit.cloud",
            threadId: primary,
            inputTrack: "t3-voice-input",
            outputTrack: "t3-voice-output",
            attemptId: "attempt-livekit-1",
            selectedTransport: "livekit",
            effectiveTransport: "livekit",
            sdkReady: true,
            bridgeReady: true,
          });
          expect((roomReady as { token: string }).token.split(".")).toHaveLength(3);
          expect(await live.next()).toEqual({ type: "target", threadId: primary, title: primary });

          // All three secret references resolved in ONE batch call.
          expect(secretReads).toEqual([
            [
              { provider: providerId, reference: "op://Work/Voice/eleven" },
              { provider: providerId, reference: "op://Work/LiveKit/apiKey" },
              { provider: providerId, reference: "op://Work/LiveKit/apiSecret" },
            ],
          ]);
          expect(capturedBridgeInput?.elevenClientSecret).toBe("ek_livekit_fixture");

          // Bridge events relay over control socket.
          capturedBridgeInput!.onEvent({ type: "session.created" });
          expect(await live.next()).toEqual({
            type: "provider-event",
            event: { type: "session.created" },
          });

          // Client speak command reaches bridge.speak.
          live.send({ type: "speak", resultId: "voice-result:r1", text: "Hello from LiveKit." });
          await speakReceived.promise;
          capturedBridgeInput!.onEvent({
            type: "t3.playback.drained",
            response_id: "resp-1",
            confirmed: true,
          });
          expect(await live.next()).toEqual({
            type: "provider-event",
            event: { type: "t3.playback.drained", response_id: "resp-1", confirmed: true },
          });
          expect(speakCalls).toEqual([
            { resultId: "voice-result:r1", text: "Hello from LiveKit." },
          ]);

          // Bridge end relays provider-end with redacted diagnostics and closes socket + stops bridge cleanly.
          capturedBridgeInput!.onEnd(
            "provider-idle-timeout",
            "session-idle-timeout",
            "session_idle_timeout",
          );
          expect(await live.next()).toEqual({
            type: "provider-end",
            cause: "provider-idle-timeout",
            attemptId: "attempt-livekit-1",
            selectedTransport: "livekit",
            effectiveTransport: "livekit",
            stage: "provider-ws",
            category: "session-idle-timeout",
            providerCode: "session_idle_timeout",
          });
          await live.closed;
          expect(bridgeStopped).toHaveBeenCalledTimes(1);
        } finally {
          live.socket.close();
        }
      });
    }).pipe(Effect.provide(NodeHttpServer.layerTest));
  },
);

it.live(
  "routes configured LiveKit by default, keeps unconfigured or disabled environments on direct ElevenLabs, supports literal credentials, and fails closed",
  () => {
    const providerId = SecretProviderId.make("op-work");
    const interruptCalls: Array<string> = [];
    const baseDeps = (liveKitVoice?: {
      enabled?: boolean;
      projectUrl?: string;
      apiKey?: string | { provider: SecretProviderId; reference: string };
      apiSecret?: string | { provider: SecretProviderId; reference: string };
    }) =>
      Layer.mergeAll(
        Layer.mock(EnvironmentAuth.EnvironmentAuth)({
          authenticateWebSocketUpgrade: () =>
            Effect.succeed({
              sessionId: AuthSessionId.make("voice-flag"),
              subject: "fixture",
              method: "browser-session-cookie",
              scopes: AuthStandardClientScopes,
            }),
        }),
        Layer.mock(SecretResolver.SecretResolver)({}),
        ServerSettings.layerTest({
          elevenLabs: { apiKey: "fixture-key", voiceId: "VoiceFixture01" },
          ...(liveKitVoice ? { liveKitVoice } : {}),
        }),
        Layer.succeed(
          HttpClient.HttpClient,
          HttpClient.make((request) =>
            Effect.succeed(
              HttpClientResponse.fromWeb(request, Response.json({ value: "fixture-direct" })),
            ),
          ),
        ),
        Layer.mock(ThreadManagement.ThreadManagementService)({
          getThreadShell: (id) => Effect.succeed(id === primary ? shell(id) : null),
        }),
        Layer.succeed(LiveKitVoiceBridgeOpener, async () => ({
          speak: () => true,
          interrupt: (reason) => {
            interruptCalls.push(reason);
          },
          stop: async () => undefined,
        })),
      );

    return Effect.gen(function* () {
      // Unconfigured environment (default enabled: true, 0 LiveKit fields) stays on direct ElevenLabs.
      const unconfiguredRoutes = voiceRealtimeRouteLayer.pipe(Layer.provide(baseDeps()));
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* Layer.build(
            HttpRouter.serve(unconfiguredRoutes, { disableLogger: true, disableListenLog: true }),
          );
          const { port } = (yield* HttpServer.HttpServer).address as NetAddress.InetAddress;
          yield* Effect.promise(async () => {
            const live = connection(`ws://127.0.0.1:${port}${VOICE_REALTIME_PATH}`);
            await live.opened;
            live.send({ type: "start", threadId: primary, attemptId: "attempt-unconfigured" });
            expect(await live.next()).toEqual({
              type: "ready",
              value: "fixture-direct",
              threadId: primary,
              attemptId: "attempt-unconfigured",
              selectedTransport: "direct-elevenlabs",
              effectiveTransport: "direct-elevenlabs",
              sdkReady: true,
              bridgeReady: false,
            });
            live.send({ type: "stop" });
            await live.closed;
          });
        }).pipe(Effect.provide(NodeHttpServer.layerTest)),
      );

      // Stored LiveKit credentials with explicit enabled: false route through direct ElevenLabs.
      const optedOutDirectRoutes = voiceRealtimeRouteLayer.pipe(
        Layer.provide(
          baseDeps({
            enabled: false,
            projectUrl: "wss://cto-fixture.livekit.cloud",
            apiKey: { provider: providerId, reference: "op://Work/LiveKit/apiKey" },
            apiSecret: { provider: providerId, reference: "op://Work/LiveKit/apiSecret" },
          }),
        ),
      );
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* Layer.build(
            HttpRouter.serve(optedOutDirectRoutes, { disableLogger: true, disableListenLog: true }),
          );
          const { port } = (yield* HttpServer.HttpServer).address as NetAddress.InetAddress;
          yield* Effect.promise(async () => {
            const live = connection(`ws://127.0.0.1:${port}${VOICE_REALTIME_PATH}`);
            await live.opened;
            live.send({ type: "start", threadId: primary, attemptId: "attempt-direct-1" });
            expect(await live.next()).toEqual({
              type: "ready",
              value: "fixture-direct",
              threadId: primary,
              attemptId: "attempt-direct-1",
              selectedTransport: "direct-elevenlabs",
              effectiveTransport: "direct-elevenlabs",
              sdkReady: true,
              bridgeReady: false,
            });
            live.send({ type: "stop" });
            await live.closed;
          });
        }).pipe(Effect.provide(NodeHttpServer.layerTest)),
      );

      // Literal server-stored LiveKit credentials route through LiveKit by default (enabled omitted) and forward interrupts.
      const literalLiveKitRoutes = voiceRealtimeRouteLayer.pipe(
        Layer.provide(
          baseDeps({
            projectUrl: "wss://cto-fixture.livekit.cloud",
            apiKey: "LK_LITERAL_KEY",
            apiSecret: "LK_LITERAL_SECRET",
          }),
        ),
      );
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* Layer.build(
            HttpRouter.serve(literalLiveKitRoutes, { disableLogger: true, disableListenLog: true }),
          );
          const { port } = (yield* HttpServer.HttpServer).address as NetAddress.InetAddress;
          yield* Effect.promise(async () => {
            const live = connection(`ws://127.0.0.1:${port}${VOICE_REALTIME_PATH}`);
            await live.opened;
            live.send({ type: "start", threadId: primary, attemptId: "attempt-literal-lk" });
            const ready = await live.next();
            expect(ready).toMatchObject({
              type: "room-ready",
              attemptId: "attempt-literal-lk",
              selectedTransport: "livekit",
              effectiveTransport: "livekit",
              sdkReady: true,
              bridgeReady: true,
            });
            await live.next(); // target
            live.send({ type: "interrupt", reason: "speech-barge-in" });
            live.send({ type: "stop" });
            await live.closed;
            expect(interruptCalls).toEqual(["speech-barge-in"]);
          });
        }).pipe(Effect.provide(NodeHttpServer.layerTest)),
      );

      // Partial LiveKit config with default enabled: true fails closed (no silent fallback to direct ElevenLabs).
      const partialRoutes = voiceRealtimeRouteLayer.pipe(
        Layer.provide(
          baseDeps({
            projectUrl: "wss://cto-fixture.livekit.cloud",
          }),
        ),
      );
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* Layer.build(
            HttpRouter.serve(partialRoutes, { disableLogger: true, disableListenLog: true }),
          );
          const { port } = (yield* HttpServer.HttpServer).address as NetAddress.InetAddress;
          yield* Effect.promise(async () => {
            const live = connection(`ws://127.0.0.1:${port}${VOICE_REALTIME_PATH}`);
            await live.opened;
            live.send({ type: "start", threadId: primary, attemptId: "attempt-partial-lk" });
            expect(await live.next()).toEqual({
              type: "error",
              attemptId: "attempt-partial-lk",
              selectedTransport: "livekit",
              effectiveTransport: "livekit",
              stage: "config",
              category: "livekit-not-configured",
              message:
                "LiveKit is selected, but the LiveKit project URL, API key, or API secret is missing in Settings → Voice. Direct fallback is disabled.",
            });
            await live.closed;
          });
        }).pipe(Effect.provide(NodeHttpServer.layerTest)),
      );

      // T3_VOICE_LIVEKIT=0 overrides configured LiveKit and stays on direct ElevenLabs WS.
      const directRoutes = voiceRealtimeRouteLayer.pipe(
        Layer.provide(
          Layer.mergeAll(
            baseDeps({
              enabled: true,
              projectUrl: "wss://cto-fixture.livekit.cloud",
              apiKey: "LK_KEY",
              apiSecret: "LK_SECRET",
            }),
            ConfigProvider.layer(ConfigProvider.fromEnv({ env: { T3_VOICE_LIVEKIT: "0" } })),
          ),
        ),
      );
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* Layer.build(
            HttpRouter.serve(directRoutes, { disableLogger: true, disableListenLog: true }),
          );
          const { port } = (yield* HttpServer.HttpServer).address as NetAddress.InetAddress;
          yield* Effect.promise(async () => {
            const live = connection(`ws://127.0.0.1:${port}${VOICE_REALTIME_PATH}`);
            await live.opened;
            live.send({ type: "start", threadId: primary, attemptId: "attempt-override-0" });
            expect(await live.next()).toEqual({
              type: "ready",
              value: "fixture-direct",
              threadId: primary,
              attemptId: "attempt-override-0",
              selectedTransport: "direct-elevenlabs",
              effectiveTransport: "direct-elevenlabs",
              sdkReady: true,
              bridgeReady: false,
            });
            live.send({ type: "stop" });
            await live.closed;
          });
        }).pipe(Effect.provide(NodeHttpServer.layerTest)),
      );

      // T3_VOICE_LIVEKIT=1 without LiveKit config fails closed with redacted diagnostics.
      const forcedRoutes = voiceRealtimeRouteLayer.pipe(
        Layer.provide(
          Layer.mergeAll(
            baseDeps(),
            ConfigProvider.layer(ConfigProvider.fromEnv({ env: { T3_VOICE_LIVEKIT: "1" } })),
          ),
        ),
      );
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* Layer.build(
            HttpRouter.serve(forcedRoutes, { disableLogger: true, disableListenLog: true }),
          );
          const { port } = (yield* HttpServer.HttpServer).address as NetAddress.InetAddress;
          yield* Effect.promise(async () => {
            const live = connection(`ws://127.0.0.1:${port}${VOICE_REALTIME_PATH}`);
            await live.opened;
            live.send({ type: "start", threadId: primary, attemptId: "attempt-fail-closed" });
            expect(await live.next()).toEqual({
              type: "error",
              attemptId: "attempt-fail-closed",
              selectedTransport: "livekit",
              effectiveTransport: "livekit",
              stage: "config",
              category: "livekit-not-configured",
              message:
                "LiveKit is selected, but the LiveKit project URL, API key, or API secret is missing in Settings → Voice. Direct fallback is disabled.",
            });
            await live.closed;
          });
        }).pipe(Effect.provide(NodeHttpServer.layerTest)),
      );
    });
  },
);

it.live(
  "routes 3-field LiveKit 1Password references through LiveKit by default in one batch, respects explicit opt-out, and fails closed on locked or invalid references",
  () => {
    const providerId = SecretProviderId.make("personal");
    const secretReads: Array<ReadonlyArray<{ provider: string; reference: string }>> = [];
    let bridgeCalls = 0;
    let elevenMintCalls = 0;

    const makeDeps = (
      liveKitVoice: {
        enabled?: boolean;
        projectUrl: string | { provider: SecretProviderId; reference: string };
        apiKey: { provider: SecretProviderId; reference: string };
        apiSecret: { provider: SecretProviderId; reference: string };
      },
      readResult: ReadonlyArray<string | undefined>,
    ) =>
      Layer.mergeAll(
        Layer.mock(EnvironmentAuth.EnvironmentAuth)({
          authenticateWebSocketUpgrade: () =>
            Effect.succeed({
              sessionId: AuthSessionId.make("voice-opt-in"),
              subject: "fixture",
              method: "browser-session-cookie",
              scopes: AuthStandardClientScopes,
            }),
        }),
        Layer.mock(SecretResolver.SecretResolver)({
          read: (refs) =>
            Effect.sync(() => {
              secretReads.push(
                refs.map((ref) => ({ provider: ref.provider, reference: ref.reference })),
              );
              return readResult;
            }),
        }),
        ServerSettings.layerTest({
          elevenLabs: { apiKey: "fixture-eleven-literal", voiceId: "VoiceFixture01" },
          liveKitVoice,
        }),
        Layer.succeed(
          HttpClient.HttpClient,
          HttpClient.make((request) =>
            Effect.sync(() => {
              elevenMintCalls += 1;
              return HttpClientResponse.fromWeb(
                request,
                Response.json({ value: "fixture-direct-ephemeral" }),
              );
            }),
          ),
        ),
        Layer.mock(ThreadManagement.ThreadManagementService)({
          getThreadShell: (id) => Effect.succeed(id === primary ? shell(id) : null),
        }),
        Layer.succeed(LiveKitVoiceBridgeOpener, async () => {
          bridgeCalls += 1;
          return {
            speak: () => true,
            interrupt: () => undefined,
            stop: async () => undefined,
          };
        }),
      );

    const threeRefs = {
      projectUrl: { provider: providerId, reference: "op://Personal/item1234567890/project_url" },
      apiKey: { provider: providerId, reference: "op://Personal/item1234567890/api_key" },
      apiSecret: { provider: providerId, reference: "op://Personal/item1234567890/api_secret" },
    };

    return Effect.gen(function* () {
      // 1. Explicit enabled: false with all three 1Password refs stays on direct-elevenlabs,
      // never touches 1Password LiveKit refs, and never opens the LiveKit bridge.
      const savedButDisabledRoutes = voiceRealtimeRouteLayer.pipe(
        Layer.provide(
          makeDeps({ enabled: false, ...threeRefs }, [undefined, undefined, undefined]),
        ),
      );
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* Layer.build(
            HttpRouter.serve(savedButDisabledRoutes, {
              disableLogger: true,
              disableListenLog: true,
            }),
          );
          const { port } = (yield* HttpServer.HttpServer).address as NetAddress.InetAddress;
          yield* Effect.promise(async () => {
            const live = connection(`ws://127.0.0.1:${port}${VOICE_REALTIME_PATH}`);
            await live.opened;
            live.send({ type: "start", threadId: primary, attemptId: "attempt-saved-disabled" });
            expect(await live.next()).toEqual({
              type: "ready",
              value: "fixture-direct-ephemeral",
              threadId: primary,
              attemptId: "attempt-saved-disabled",
              selectedTransport: "direct-elevenlabs",
              effectiveTransport: "direct-elevenlabs",
              sdkReady: true,
              bridgeReady: false,
            });
            live.send({ type: "stop" });
            await live.closed;
          });
        }).pipe(Effect.provide(NodeHttpServer.layerTest)),
      );
      expect(secretReads).toHaveLength(0);
      expect(bridgeCalls).toBe(0);
      expect(elevenMintCalls).toBe(1);

      // 2. Default enabled (omitted) with locked/unreadable 1Password references fails closed (no direct fallback).
      const defaultUnreadableRoutes = voiceRealtimeRouteLayer.pipe(
        Layer.provide(makeDeps(threeRefs, [undefined, undefined, undefined])),
      );
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* Layer.build(
            HttpRouter.serve(defaultUnreadableRoutes, {
              disableLogger: true,
              disableListenLog: true,
            }),
          );
          const { port } = (yield* HttpServer.HttpServer).address as NetAddress.InetAddress;
          yield* Effect.promise(async () => {
            const live = connection(`ws://127.0.0.1:${port}${VOICE_REALTIME_PATH}`);
            await live.opened;
            live.send({
              type: "start",
              threadId: primary,
              attemptId: "attempt-default-locked-vault",
            });
            expect(await live.next()).toEqual({
              type: "error",
              attemptId: "attempt-default-locked-vault",
              selectedTransport: "livekit",
              effectiveTransport: "livekit",
              stage: "secret-read",
              category: "livekit-unreadable-key",
              message:
                "Couldn’t read the LiveKit credentials. Unlock the vault on this environment or update the credentials in Settings → Voice.",
            });
            await live.closed;
          });
        }).pipe(Effect.provide(NodeHttpServer.layerTest)),
      );
      expect(secretReads).toHaveLength(1);
      expect(secretReads[0]).toEqual([
        { provider: providerId, reference: "op://Personal/item1234567890/project_url" },
        { provider: providerId, reference: "op://Personal/item1234567890/api_key" },
        { provider: providerId, reference: "op://Personal/item1234567890/api_secret" },
      ]);
      expect(bridgeCalls).toBe(0);
      expect(elevenMintCalls).toBe(1);

      // 3. Default enabled (omitted) with malformed resolved projectUrl fails closed as livekit-not-configured.
      const invalidResolvedUrlRoutes = voiceRealtimeRouteLayer.pipe(
        Layer.provide(
          makeDeps(threeRefs, ["http://insecure.example.com", "LK_API_KEY", "LK_API_SECRET"]),
        ),
      );
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* Layer.build(
            HttpRouter.serve(invalidResolvedUrlRoutes, {
              disableLogger: true,
              disableListenLog: true,
            }),
          );
          const { port } = (yield* HttpServer.HttpServer).address as NetAddress.InetAddress;
          yield* Effect.promise(async () => {
            const live = connection(`ws://127.0.0.1:${port}${VOICE_REALTIME_PATH}`);
            await live.opened;
            live.send({
              type: "start",
              threadId: primary,
              attemptId: "attempt-invalid-resolved-url",
            });
            expect(await live.next()).toEqual({
              type: "error",
              attemptId: "attempt-invalid-resolved-url",
              selectedTransport: "livekit",
              effectiveTransport: "livekit",
              stage: "config",
              category: "livekit-not-configured",
              message:
                "LiveKit is selected, but the LiveKit project URL, API key, or API secret is missing in Settings → Voice. Direct fallback is disabled.",
            });
            await live.closed;
          });
        }).pipe(Effect.provide(NodeHttpServer.layerTest)),
      );
      expect(secretReads).toHaveLength(2);
      expect(bridgeCalls).toBe(0);
      expect(elevenMintCalls).toBe(1);

      // 4. Default enabled (omitted) with valid resolved 3-field references opens LiveKit bridge by default.
      const validResolvedRoutes = voiceRealtimeRouteLayer.pipe(
        Layer.provide(
          makeDeps(threeRefs, [
            "wss://t3-dev-fixture.livekit.cloud",
            "LK_API_KEY",
            "LK_API_SECRET",
          ]),
        ),
      );
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* Layer.build(
            HttpRouter.serve(validResolvedRoutes, {
              disableLogger: true,
              disableListenLog: true,
            }),
          );
          const { port } = (yield* HttpServer.HttpServer).address as NetAddress.InetAddress;
          yield* Effect.promise(async () => {
            const live = connection(`ws://127.0.0.1:${port}${VOICE_REALTIME_PATH}`);
            await live.opened;
            live.send({
              type: "start",
              threadId: primary,
              attemptId: "attempt-default-valid-3refs",
            });
            expect(await live.next()).toMatchObject({
              type: "room-ready",
              url: "wss://t3-dev-fixture.livekit.cloud",
              attemptId: "attempt-default-valid-3refs",
              selectedTransport: "livekit",
              effectiveTransport: "livekit",
              sdkReady: true,
              bridgeReady: true,
            });
            await live.next(); // target
            live.send({ type: "stop" });
            await live.closed;
          });
        }).pipe(Effect.provide(NodeHttpServer.layerTest)),
      );
      expect(secretReads).toHaveLength(3);
      expect(bridgeCalls).toBe(1);
      expect(elevenMintCalls).toBe(2);
    });
  },
);

it.live(
  "distinguishes thread resolution, command validation, and internal failures with redacted correlated logs",
  () => {
    const missingDraft = ThreadId.make("draft-unsaved-thread");
    const deletedThread = ThreadId.make("voice-deleted");
    const sideChatThread = ThreadId.make("voice-side-chat");
    const subagentThread = ThreadId.make("voice-provider-subagent");
    const internalBoom = ThreadId.make("voice-internal-boom");
    const capturedLogs: Array<unknown> = [];
    const testLogger = Logger.make(({ message, logLevel }) => {
      capturedLogs.push({ level: logLevel, message });
    });

    const routes = voiceRealtimeRouteLayer.pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.mock(EnvironmentAuth.EnvironmentAuth)({
            authenticateWebSocketUpgrade: () =>
              Effect.succeed({
                sessionId: AuthSessionId.make("voice-session-diag"),
                subject: "fixture",
                method: "browser-session-cookie",
                scopes: AuthStandardClientScopes,
              }),
          }),
          Layer.mock(SecretResolver.SecretResolver)({}),
          ServerSettings.layerTest({
            elevenLabs: { apiKey: "sk-secret-fixture-value", voiceId: "VoiceFixture01" },
          }),
          Layer.succeed(
            HttpClient.HttpClient,
            HttpClient.make((request) =>
              Effect.succeed(
                HttpClientResponse.fromWeb(request, Response.json({ value: "fixture-ephemeral" })),
              ),
            ),
          ),
          Layer.mock(ThreadManagement.ThreadManagementService)({
            getThreadShell: (id) => {
              if (id === internalBoom) {
                return Effect.fail(new Error("sqlite secret-db-detail failed") as never);
              }
              if (id === archived) {
                return Effect.succeed({
                  ...(shell(id) as object),
                  title: "Private archived title",
                  archivedAt: "2026-01-01T00:00:00.000Z",
                } as never);
              }
              if (id === deletedThread) {
                return Effect.succeed({
                  ...(shell(id) as object),
                  title: "Private deleted title",
                  deletedAt: "2026-01-01T00:00:00.000Z",
                } as never);
              }
              if (id === sideChatThread) {
                return Effect.succeed({
                  ...(shell(id) as object),
                  title: "Private side chat title",
                  lineage: { sideChat: true },
                } as never);
              }
              if (id === subagentThread) {
                return Effect.succeed({
                  ...(shell(id) as object),
                  title: "Private subagent title",
                  creationSource: "provider",
                  lineage: { relationshipToParent: "subagent" },
                } as never);
              }
              return Effect.succeed(null);
            },
          }),
        ),
      ),
    );

    return Effect.gen(function* () {
      yield* Layer.build(HttpRouter.serve(routes, { disableLogger: true, disableListenLog: true }));
      const { port } = (yield* HttpServer.HttpServer).address as NetAddress.InetAddress;
      const url = `ws://127.0.0.1:${port}${VOICE_REALTIME_PATH}`;

      yield* Effect.promise(async () => {
        for (const [threadId, attemptId, expectedStage, expectedCategory] of [
          [missingDraft, "att_missing_draft", "thread-resolution", "thread-not-found"],
          [archived, "att_archived_chat", "thread-resolution", "thread-archived"],
          [deletedThread, "att_deleted_chat", "thread-resolution", "thread-deleted"],
          [sideChatThread, "att_side_chat", "thread-resolution", "thread-ineligible"],
          [subagentThread, "att_subagent_chat", "thread-resolution", "thread-ineligible"],
          [internalBoom, "att_internal_boom", "internal", "internal-error"],
        ] as const) {
          const live = connection(url);
          await live.opened;
          live.send({ type: "start", threadId, attemptId });
          const errorEvent = await live.next();
          expect(errorEvent).toMatchObject({
            type: "error",
            attemptId,
            stage: expectedStage,
            category: expectedCategory,
          });
          expect(JSON.stringify(errorEvent)).not.toMatch(/secret|Private/);
          await live.closed;
        }

        // Invalid JSON frame returns command-validation / invalid-argument instead of dropping silently.
        const badJson = connection(url);
        await badJson.opened;
        badJson.socket.send("{not-json");
        expect(await badJson.next()).toMatchObject({
          type: "error",
          stage: "command-validation",
          category: "invalid-argument",
        });
        await badJson.closed;

        // Non-start first command returns command-validation / invalid-argument.
        const wrongFirst = connection(url);
        await wrongFirst.opened;
        wrongFirst.send({ type: "select", threadId: primary });
        expect(await wrongFirst.next()).toMatchObject({
          type: "error",
          stage: "command-validation",
          category: "invalid-argument",
        });
        await wrongFirst.closed;
      });

      const serializedLogs = JSON.stringify(capturedLogs);
      for (const attemptId of [
        "att_missing_draft",
        "att_archived_chat",
        "att_deleted_chat",
        "att_side_chat",
        "att_subagent_chat",
        "att_internal_boom",
      ]) {
        expect(serializedLogs).toContain(attemptId);
      }
      expect(serializedLogs).toContain("thread-not-found");
      expect(serializedLogs).toContain("thread-archived");
      expect(serializedLogs).toContain("thread-deleted");
      expect(serializedLogs).toContain("thread-ineligible");
      expect(serializedLogs).toContain("invalid-argument");
      expect(serializedLogs).toContain("internal-error");
      expect(serializedLogs).not.toMatch(/sk-secret-fixture-value|secret-db-detail|Private/);
    }).pipe(Effect.provide(Layer.mergeAll(NodeHttpServer.layerTest, Logger.layer([testLogger]))));
  },
);

it.live(
  "dispatches spoken turns with the chat's submitted modelSelection and rejects disabled providers without falling back",
  () => {
    const sent: Array<ThreadManagement.ThreadManagementSendInput> = [];
    const capturedLogs: Array<unknown> = [];
    const testLogger = Logger.make(({ message, logLevel }) => {
      capturedLogs.push({ level: logLevel, message });
    });
    const disabledInstance = ProviderInstanceId.make("synthetic-disabled-provider");
    const routes = voiceRealtimeRouteLayer.pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.mock(EnvironmentAuth.EnvironmentAuth)({
            authenticateWebSocketUpgrade: () =>
              Effect.succeed({
                sessionId: AuthSessionId.make("voice-model-session"),
                subject: "fixture",
                method: "browser-session-cookie",
                scopes: AuthStandardClientScopes,
              }),
          }),
          Layer.mock(SecretResolver.SecretResolver)({}),
          ServerSettings.layerTest({
            elevenLabs: { apiKey: "sk-synthetic-redacted", voiceId: "VoiceFixture01" },
          }),
          Layer.succeed(
            HttpClient.HttpClient,
            HttpClient.make((request) =>
              Effect.succeed(
                HttpClientResponse.fromWeb(request, Response.json({ value: "fixture-ephemeral" })),
              ),
            ),
          ),
          Layer.mock(ThreadManagement.ThreadManagementService)({
            getThreadShell: (id) => Effect.succeed(id === primary ? shell(id) : null),
            sendToThread: (input) => {
              if (input.modelSelection?.instanceId === disabledInstance) {
                return Effect.fail(
                  new ThreadManagement.ThreadManagementProviderInstanceDisabledError({
                    instanceId: disabledInstance,
                    projectId,
                  }),
                );
              }
              return Effect.sync(() => {
                sent.push(input);
                return {
                  message: { id: input.messageId },
                  run: { id: runId, status: "running" },
                  delivery: "started",
                } as never;
              });
            },
            awaitSteerSettled: () => Effect.void,
            getProjectThreadRecords: (_, fields, filter) =>
              Effect.succeed(
                (fields.includes("runs" as never)
                  ? { runs: (filter?.runIds ?? []).map((id) => ({ id, status: "completed" })) }
                  : {
                      messages: filter?.messageRunIds
                        ? [{ streaming: false, text: "Synthetic answer." }]
                        : [],
                    }) as never,
              ),
            waitForThread: (input) =>
              Effect.succeed({
                timedOut: false,
                run: { id: input.runId, status: "completed" },
              } as never),
          }),
        ),
      ),
    );

    return Effect.gen(function* () {
      yield* Layer.build(HttpRouter.serve(routes, { disableLogger: true, disableListenLog: true }));
      const { port } = (yield* HttpServer.HttpServer).address as NetAddress.InetAddress;
      const url = `ws://127.0.0.1:${port}${VOICE_REALTIME_PATH}`;

      yield* Effect.promise(async () => {
        const live = connection(url);
        await live.opened;
        live.send({ type: "start", threadId: primary, attemptId: "att_model_selection" });
        expect(await live.next()).toMatchObject({ type: "ready", threadId: primary });
        expect(await live.next()).toMatchObject({ type: "target", threadId: primary });

        const selectedModel = {
          instanceId: "synthetic-claude-work",
          model: "claude-sonnet-4-6",
          options: [{ id: "reasoningEffort", value: "high" }],
        };
        live.send({
          type: "submit",
          operationId: "op_selected_model",
          threadId: primary,
          text: "Summarize synthetic fixture status.",
          modelSelection: selectedModel,
        });
        expect(await live.next()).toMatchObject({
          type: "receipt",
          operationId: "op_selected_model",
          threadId: primary,
        });
        expect(await live.next()).toMatchObject({
          type: "result",
          operationId: "op_selected_model",
          threadId: primary,
        });
        expect(sent).toHaveLength(1);
        expect(sent[0]?.modelSelection).toEqual(selectedModel);

        // Disabled provider instance must fail closed without falling back to a stale model.
        live.send({
          type: "submit",
          operationId: "op_disabled_provider",
          threadId: primary,
          text: "Do not silently substitute a stale model.",
          modelSelection: {
            instanceId: disabledInstance,
            model: "synthetic-model-v1",
          },
        });
        expect(await live.next()).toMatchObject({
          type: "error",
          operationId: "op_disabled_provider",
          reason: "operation-rejected",
          stage: "turn-routing",
          message:
            "The selected provider for this chat is disabled. Choose an enabled provider and try again.",
        });
        expect(sent).toHaveLength(1);

        live.send({ type: "stop" });
        await live.closed;
      });

      const serializedLogs = JSON.stringify(capturedLogs);
      expect(serializedLogs).toContain("provider-instance-disabled");
      expect(serializedLogs).not.toMatch(/sk-synthetic-redacted|Do not silently substitute/);
    }).pipe(Effect.provide(Layer.mergeAll(NodeHttpServer.layerTest, Logger.layer([testLogger]))));
  },
);

it.live(
  "enforces media WebSocket auth (401) and orchestration read+operate scopes (403) before provisioning LiveKit or ElevenLabs",
  () => {
    let authMode: "unauthenticated" | "read-only" | "operate-only" = "unauthenticated";
    const channelsSeen: Array<string> = [];
    const httpCalls = vi.fn();
    const bridgeOpened = vi.fn();

    const routes = voiceRealtimeRouteLayer.pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.mock(EnvironmentAuth.EnvironmentAuth)({
            authenticateWebSocketUpgrade: (_request, channel) => {
              channelsSeen.push(channel);
              if (authMode === "unauthenticated") {
                return Effect.fail(new Error("missing-media-ticket") as never);
              }
              return Effect.succeed({
                sessionId: AuthSessionId.make("voice-auth-fixture"),
                subject: "fixture",
                method: "bearer-access-token",
                scopes:
                  authMode === "read-only"
                    ? [AuthOrchestrationReadScope]
                    : [AuthOrchestrationOperateScope],
              });
            },
          }),
          Layer.mock(SecretResolver.SecretResolver)({}),
          ServerSettings.layerTest({
            elevenLabs: { apiKey: "sk-synthetic-unused", voiceId: "VoiceFixture01" },
            liveKitVoice: {
              enabled: true,
              projectUrl: "wss://cto-fixture.livekit.cloud",
              apiKey: "LK_API_KEY",
              apiSecret: "LK_API_SECRET",
            },
          }),
          Layer.succeed(
            HttpClient.HttpClient,
            HttpClient.make((request) => {
              httpCalls(request.url);
              return Effect.succeed(
                HttpClientResponse.fromWeb(request, Response.json({ value: "unused" })),
              );
            }),
          ),
          Layer.mock(ThreadManagement.ThreadManagementService)({
            getThreadShell: (id) => Effect.succeed(id === primary ? shell(id) : null),
          }),
          Layer.succeed(LiveKitVoiceBridgeOpener, async () => {
            bridgeOpened();
            return {
              speak: () => true,
              interrupt: () => undefined,
              stop: async () => undefined,
            };
          }),
        ),
      ),
    );

    return Effect.gen(function* () {
      yield* Layer.build(HttpRouter.serve(routes, { disableLogger: true, disableListenLog: true }));
      const { port } = (yield* HttpServer.HttpServer).address as NetAddress.InetAddress;
      const httpUrl = `http://127.0.0.1:${port}${VOICE_REALTIME_PATH}`;
      const client = yield* HttpClient.HttpClient;

      authMode = "unauthenticated";
      expect((yield* client.get(httpUrl)).status).toBe(401);

      authMode = "read-only";
      expect((yield* client.get(httpUrl)).status).toBe(403);

      authMode = "operate-only";
      expect((yield* client.get(httpUrl)).status).toBe(403);

      expect(channelsSeen).toEqual(["media", "media", "media"]);
      expect(httpCalls).not.toHaveBeenCalled();
      expect(bridgeOpened).not.toHaveBeenCalled();
    }).pipe(Effect.provide(Layer.mergeAll(NodeHttpServer.layerTest, FetchHttpClient.layer)));
  },
);

it.live(
  "drives full LiveKit turn-routing lifecycle with short-lived mic-only token, server-derived thread binding, speak, interrupt, and reconnect recovery",
  () => {
    const finishFirst = Promise.withResolvers<void>();
    const sent: Array<ThreadManagement.ThreadManagementSendInput> = [];
    const speakCalls: Array<{ resultId: string; text: string }> = [];
    const interruptCalls: Array<string> = [];
    const speakReceived = Promise.withResolvers<void>();
    const interruptReceived = Promise.withResolvers<void>();
    const bridgeStopped = vi.fn(async () => undefined);
    let capturedBridgeInput: OpenLiveKitVoiceBridgeInput | undefined;

    const routes = voiceRealtimeRouteLayer.pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.mock(EnvironmentAuth.EnvironmentAuth)({
            authenticateWebSocketUpgrade: () =>
              Effect.succeed({
                sessionId: AuthSessionId.make("voice-lk-mobile-fixture"),
                subject: "mobile-fixture",
                method: "bearer-access-token",
                scopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
              }),
          }),
          Layer.mock(SecretResolver.SecretResolver)({}),
          ServerSettings.layerTest({
            elevenLabs: { apiKey: "sk-synthetic-lk", voiceId: "VoiceFixture01" },
            liveKitVoice: {
              enabled: true,
              projectUrl: "wss://cto-fixture.livekit.cloud",
              apiKey: "LK_MOBILE_KEY",
              apiSecret: "LK_MOBILE_SECRET",
            },
          }),
          Layer.succeed(
            HttpClient.HttpClient,
            HttpClient.make((request) =>
              Effect.succeed(
                HttpClientResponse.fromWeb(
                  request,
                  Response.json({ value: "ek_lk_mobile_fixture" }),
                ),
              ),
            ),
          ),
          Layer.mock(ThreadManagement.ThreadManagementService)({
            getThreadShell: (id) =>
              Effect.succeed(id === primary || id === other ? shell(id) : null),
            sendToThread: (input) =>
              Effect.sync(() => {
                if (!sent.some(({ commandId }) => commandId === input.commandId)) {
                  sent.push(input);
                }
                return {
                  message: { id: input.messageId },
                  run: { id: runId, status: "running" },
                  delivery: "started",
                } as never;
              }),
            awaitSteerSettled: () => Effect.void,
            getProjectThreadRecords: (_, fields, filter) =>
              Effect.sync(
                () =>
                  (fields.includes("runs" as never)
                    ? { runs: (filter?.runIds ?? []).map((id) => ({ id, status: "completed" })) }
                    : {
                        messages: filter?.messageIds
                          ? sent
                              .filter(({ messageId }) => filter.messageIds?.includes(messageId))
                              .map(({ messageId }) => ({ id: messageId, runId }))
                          : [{ streaming: false, text: "LiveKit fixture reply." }],
                      }) as never,
              ),
            waitForThread: (input) =>
              Effect.promise(async () => {
                if (input.runId === runId) await finishFirst.promise;
                return { timedOut: false, run: { id: input.runId, status: "completed" } } as never;
              }),
          }),
          Layer.succeed(LiveKitVoiceBridgeOpener, async (input) => {
            capturedBridgeInput = input;
            return {
              speak: (resultId, text) => {
                speakCalls.push({ resultId, text });
                speakReceived.resolve();
                return true;
              },
              interrupt: (reason) => {
                interruptCalls.push(reason);
                interruptReceived.resolve();
              },
              stop: bridgeStopped,
            };
          }),
        ),
      ),
    );

    return Effect.gen(function* () {
      yield* Layer.build(HttpRouter.serve(routes, { disableLogger: true, disableListenLog: true }));
      const { port } = (yield* HttpServer.HttpServer).address as NetAddress.InetAddress;
      const url = `ws://127.0.0.1:${port}${VOICE_REALTIME_PATH}`;

      yield* Effect.promise(async () => {
        const first = connection(url);
        try {
          await first.opened;
          first.send({ type: "start", threadId: primary, attemptId: "att-lk-mobile-1" });
          const roomReady = await first.next();
          expect(roomReady).toMatchObject({
            type: "room-ready",
            url: "wss://cto-fixture.livekit.cloud",
            threadId: primary,
            attemptId: "att-lk-mobile-1",
            selectedTransport: "livekit",
            effectiveTransport: "livekit",
            sdkReady: true,
            bridgeReady: true,
          });
          // Verify short-lived room-scoped mic-only JWT grants.
          const tokenParts = (roomReady as { token: string }).token.split(".");
          expect(tokenParts).toHaveLength(3);
          const claims = JSON.parse(Buffer.from(tokenParts[1]!, "base64url").toString("utf8")) as {
            iss: string;
            exp: number;
            nbf: number;
            video: {
              roomJoin: boolean;
              room: string;
              roomCreate: boolean;
              roomAdmin: boolean;
              canPublish: boolean;
              canSubscribe: boolean;
              canPublishData: boolean;
              canPublishSources: ReadonlyArray<string>;
            };
          };
          expect(claims.iss).toBe("LK_MOBILE_KEY");
          expect(claims.exp - claims.nbf).toBeLessThanOrEqual(130);
          expect(claims.video).toMatchObject({
            roomJoin: true,
            roomCreate: false,
            roomAdmin: false,
            canPublish: true,
            canSubscribe: true,
            canPublishData: false,
            canPublishSources: ["microphone"],
          });
          expect(await first.next()).toEqual({ type: "target", threadId: primary, title: primary });

          // Cross-thread submit to an unselected chat is rejected by server-derived thread binding.
          first.send({
            type: "submit",
            operationId: "op-cross-thread",
            threadId: other,
            text: "Should be rejected.",
          });
          expect(await first.next()).toMatchObject({
            type: "error",
            operationId: "op-cross-thread",
            reason: "operation-rejected",
          });
          expect(sent).toEqual([]);

          // Valid submit to bound thread emits receipt, then disconnect before result finishes.
          first.send({
            type: "submit",
            operationId: "op-lk-1",
            threadId: primary,
            text: "Check mobile Talk routing.",
          });
          expect(await first.next()).toEqual({
            type: "receipt",
            operationId: "op-lk-1",
            runId,
            status: "running",
            threadId: primary,
          });

          first.send({ type: "stop" });
          await first.closed;
        } finally {
          first.socket.close();
        }

        // Complete the run while disconnected, then reconnect and recover + speak + interrupt.
        finishFirst.resolve();
        const second = connection(url);
        try {
          await second.opened;
          second.send({ type: "start", threadId: primary, attemptId: "att-lk-mobile-2" });
          expect(await second.next()).toMatchObject({
            type: "room-ready",
            threadId: primary,
            attemptId: "att-lk-mobile-2",
            effectiveTransport: "livekit",
          });
          expect(await second.next()).toEqual({
            type: "target",
            threadId: primary,
            title: primary,
          });

          capturedBridgeInput!.onEvent({ type: "session.created" });
          expect(await second.next()).toEqual({
            type: "provider-event",
            event: { type: "session.created" },
          });

          second.send({ type: "recover", operationId: "op-lk-1", threadId: primary });
          expect(await second.next()).toEqual({
            type: "receipt",
            operationId: "op-lk-1",
            runId,
            status: "completed",
            threadId: primary,
          });
          const recovered = await second.next();
          expect(recovered).toMatchObject({
            type: "result",
            operationId: "op-lk-1",
            sourceRunId: runId,
            threadId: primary,
            status: "completed",
            text: "LiveKit fixture reply.",
          });

          second.send({
            type: "speak",
            resultId: (recovered as { resultId: string }).resultId,
            text: "LiveKit fixture reply.",
          });
          await speakReceived.promise;
          expect(speakCalls).toEqual([
            {
              resultId: (recovered as { resultId: string }).resultId,
              text: "LiveKit fixture reply.",
            },
          ]);

          second.send({ type: "interrupt", reason: "manual-stop", responseId: "resp-lk-1" });
          await interruptReceived.promise;
          expect(interruptCalls).toEqual(["manual-stop"]);

          second.send({ type: "stop" });
          await second.closed;
          expect(bridgeStopped).toHaveBeenCalledTimes(2);
        } finally {
          second.socket.close();
        }
      });
    }).pipe(Effect.provide(NodeHttpServer.layerTest));
  },
);

it.live.each(["fixture", "google-split", "gemini-live"] as const)(
  "binds desktop Talk in %s mode to the exact interruptible T3 run",
  (speechMode) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const directory = yield* fs.makeTempDirectoryScoped({
        directory: "/tmp",
        prefix: "t3-talk-",
      });
      const environmentId = EnvironmentId.make("named-dev-fixture");
      const model = {
        instanceId: ProviderInstanceId.make("named-provider"),
        model: "selected-model",
      };
      const key = "a".repeat(64);
      const cancelled = Promise.withResolvers<void>();
      const signalled = Promise.withResolvers<void>();
      const sent = vi.fn((input: ThreadManagement.ThreadManagementSendInput) =>
        Effect.succeed({
          message: { id: input.messageId },
          run: { id: completeGemini ? laterRunId : runId, status: "running" },
          delivery: "started",
        } as never),
      );
      const interrupt = vi.fn(() =>
        Effect.sync(() => {
          cancelled.resolve();
          return { type: "interrupt_requested" } as never;
        }),
      );
      const bridge = vi.fn(() => Promise.reject(new Error("Unexpected bridge fallback")));
      const mint = vi.fn(() => Effect.die("Unexpected provider token request"));
      const deleted = vi.fn(async (_room: string) => {});
      let job: Awaited<ReturnType<typeof connectNamedTalkWorker>> | undefined;
      let workerUnavailable = false;
      let completeGemini = false;
      const releaseResult = Promise.withResolvers<void>();
      const replay = vi.fn();
      const dispatch = vi.fn(
        async (room: string, name: string, options?: { metadata?: string }) => {
          expect(name).toBe("t3-superbot-local");
          const metadata = JSON.parse(options?.metadata ?? "{}");
          expect(metadata).toEqual({
            protocol: "t3-dev-talk-v1",
            correlationId: expect.any(String),
            environmentId,
            threadId: primary,
          });
          if (workerUnavailable) throw new Error("Fixture dispatch unavailable");
          const env = {
            T3_DEV_NAMED_TALK_SOCKET_DIR: directory,
            T3_DEV_NAMED_TALK_WORKER_KEY: key,
            T3_DEV_NAMED_TALK_ENVIRONMENT_ID: environmentId,
            T3_AUTHORIZED_THREAD_IDS: primary,
          };
          await expect(
            connectNamedTalkWorker(metadata, room, {
              ...env,
              T3_DEV_NAMED_TALK_ENVIRONMENT_ID: "other",
            }),
          ).rejects.toThrow("binding");
          await expect(
            connectNamedTalkWorker(metadata, room, { ...env, T3_AUTHORIZED_THREAD_IDS: other }),
          ).rejects.toThrow("binding");
          await expect(
            connectNamedTalkWorker(metadata, room, {
              ...env,
              T3_DEV_NAMED_TALK_WORKER_KEY: "b".repeat(64),
            }),
          ).rejects.toThrow("channel closed");
          job = await connectNamedTalkWorker(metadata, room, env);
          job.ready(
            () => signalled.resolve(),
            () => {},
            speechMode,
          );
          return { id: "named-dispatch-fixture" } as never;
        },
      );
      const routes = voiceRealtimeRouteLayer.pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.effect(
              ServerConfig,
              Effect.map(ServerConfig, (config) => ({
                ...config,
                mode: "desktop",
                host: "127.0.0.1",
                devUrl: new URL("http://127.0.0.1:5173"),
                tailscaleServeEnabled: false,
              })),
            ).pipe(Layer.provide(ServerConfig.layerTest(directory, directory))),
            Layer.mock(ServerEnvironment)({ getEnvironmentId: Effect.succeed(environmentId) }),
            Layer.mock(EnvironmentAuth.EnvironmentAuth)({
              authenticateWebSocketUpgrade: () =>
                Effect.succeed({
                  sessionId: AuthSessionId.make("named-desktop-fixture"),
                  subject: "fixture",
                  method: "browser-session-cookie",
                  scopes: AuthStandardClientScopes,
                }),
            }),
            Layer.mock(SecretResolver.SecretResolver)({}),
            ServerSettings.layerTest({
              liveKitVoice: {
                enabled: true,
                projectUrl: "wss://cto-fixture.livekit.cloud",
                apiKey: "fixture-livekit-key",
                apiSecret: "fixture-livekit-secret",
              },
            }),
            Layer.succeed(HttpClient.HttpClient, HttpClient.make(mint)),
            Layer.mock(ThreadManagement.ThreadManagementService)({
              getThreadShell: (id) =>
                Effect.succeed({ ...(shell(id) as object), modelSelection: model } as never),
              sendToThread: sent,
              getThreadEventSequence: () => Effect.succeed(42),
              streamStoredEventsFrom: ({ afterSequence }: { afterSequence?: number } = {}) => {
                expect(afterSequence).toBe(42);
                replay();
                const message = (id: string, text: string, streaming = false, owner = runId) =>
                  ({
                    event: {
                      type: "message.updated",
                      payload: { id, role: "assistant", runId: owner, streaming, text },
                    },
                  }) as never;
                return Stream.fromIterable([
                  message("draft", "Unstable text", true),
                  message("other", "Another run", false, laterRunId),
                  message("first", "The build "),
                  message("first", "The build "),
                  message("second", "passed."),
                ]).pipe(Stream.concat(Stream.never));
              },
              interruptThread: interrupt,
              waitForThread: () =>
                Effect.promise(async () => {
                  if (completeGemini) {
                    await releaseResult.promise;
                    return {
                      run: { id: laterRunId, status: "completed", modelSelection: model },
                      timedOut: false,
                    } as never;
                  }
                  await cancelled.promise;
                  return { run: { id: runId, status: "interrupted" }, timedOut: false } as never;
                }),
              getProjectThreadRecords: () =>
                Effect.succeed({
                  messages: completeGemini
                    ? [
                        { runId, role: "assistant", streaming: false, text: "Other run" },
                        {
                          runId: laterRunId,
                          role: "assistant",
                          streaming: false,
                          text: "The exact answer.",
                        },
                      ]
                    : [],
                } as never),
            }),
            Layer.succeed(LiveKitVoiceBridgeOpener, bridge),
            Layer.succeed(
              NamedTalkOpener,
              makeNamedTalkOpener(() => ({
                dispatch: { createDispatch: dispatch },
                rooms: { deleteRoom: deleted },
              })),
            ),
            ConfigProvider.layer(
              ConfigProvider.fromEnv({
                env: {
                  T3_DEV_NAMED_TALK_SOCKET_DIR: directory,
                  T3_DEV_NAMED_TALK_THREAD_ID: primary,
                  T3_DEV_NAMED_TALK_WORKER_KEY: key,
                },
              }),
            ),
          ),
        ),
      );
      yield* Layer.build(HttpRouter.serve(routes, { disableLogger: true, disableListenLog: true }));
      const { port } = (yield* HttpServer.HttpServer).address as NetAddress.InetAddress;
      const url = `ws://127.0.0.1:${port}${VOICE_REALTIME_PATH}`;
      yield* Effect.promise(async () => {
        const talk = connection(url);
        await talk.opened;
        talk.send({
          type: "start",
          threadId: primary,
          modelSelection: model,
          attemptId: "named-fixture",
        });
        const ready = await talk.next();
        expect(ready).toMatchObject({
          type: "room-ready",
          threadId: primary,
          namedAgent: true,
          namedSpeechMode: speechMode,
          attemptId: "named-fixture",
        });
        if (ready.type !== "room-ready" || !job) throw new Error("Named worker did not start");
        const claims = JSON.parse(Buffer.from(ready.token.split(".")[1]!, "base64url").toString());
        expect(claims.video).toMatchObject({
          room: dispatch.mock.calls[0]?.[0],
          roomJoin: true,
          roomAdmin: false,
          canPublishSources: ["microphone"],
          canPublishData: false,
        });
        expect(claims.exp - claims.nbf).toBeLessThanOrEqual(65);
        expect(await talk.next()).toMatchObject({ type: "target", threadId: primary });
        expect(await talk.next()).toMatchObject({
          type: "provider-event",
          event: { type: "session.created" },
        });
        talk.send({
          type: "submit",
          operationId: "browser-duplicate",
          threadId: primary,
          text: "Do not submit this.",
        });
        const created = Promise.withResolvers<string>();
        const textReady = Promise.withResolvers<void>();
        const orderedText: string[] = [];
        const turn = job.client.submitTurn({
          threadId: primary,
          text: "Check the fixture build.",
          turnId: "fixture-first",
          onRunCreated: (run) => created.resolve(run.runId),
          onDelta: (delta) => {
            expect(delta.runId).toBe(runId);
            orderedText.push(delta.text);
            if (orderedText.length === 2) textReady.resolve();
          },
        });
        expect(await created.promise).toBe(runId);
        expect(await talk.next()).toMatchObject({
          type: "provider-event",
          event: { type: speechMode === "gemini-live" ? "t3.named-ack" : "t3.named-run" },
        });
        if (speechMode === "google-split") await textReady.promise;
        expect(orderedText).toEqual(speechMode === "google-split" ? ["The build ", "passed."] : []);
        talk.send({ type: "interrupt", reason: "manual-stop" });
        await signalled.promise;
        expect(await turn).toMatchObject({
          runId,
          modelSelection: model,
          status: "interrupted",
          text: "",
        });
        expect(sent).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({ threadId: primary, modelSelection: model, mode: "immediate" }),
        );
        expect(interrupt).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({ threadId: primary, runId }),
        );
        talk.send({ type: "stop" });
        await talk.closed;
        for (const target of [
          { threadId: other },
          { threadId: primary, modelSelection: { ...model, model: "wrong" } },
        ]) {
          const rejected = connection(url);
          await rejected.opened;
          rejected.send({ type: "start", ...target });
          expect(await rejected.next()).toMatchObject({
            type: "error",
            stage: "thread-resolution",
          });
          await rejected.closed;
        }
        expect(dispatch).toHaveBeenCalledTimes(1);
        const reconnected = connection(url);
        await reconnected.opened;
        reconnected.send({ type: "start", threadId: primary });
        expect(await reconnected.next()).toMatchObject({
          type: "room-ready",
          namedSpeechMode: speechMode,
        });
        await reconnected.next();
        await reconnected.next();
        reconnected.send({ type: "recover", operationId: "browser-duplicate", threadId: primary });
        if (speechMode === "gemini-live") {
          if (!job) throw new Error("Missing new named worker");
          const accepted = vi.fn();
          await job.client.submitTurn({
            threadId: primary,
            text: "Hello!",
            turnId: "courtesy",
            onAccepted: accepted,
          });
          expect(accepted).toHaveBeenCalledOnce();
          expect(sent).toHaveBeenCalledOnce();
          expect(await reconnected.next()).toMatchObject({ event: { type: "t3.named-ack" } });
          completeGemini = true;
          const answer = vi.fn();
          const second = job.client.submitTurn({
            threadId: primary,
            text: "Check the exact result.",
            turnId: "fixture-second",
            onDelta: answer,
          });
          expect(await reconnected.next()).toMatchObject({ event: { type: "t3.named-ack" } });
          expect(answer).not.toHaveBeenCalled();
          releaseResult.resolve();
          expect(await reconnected.next()).toMatchObject({ event: { type: "t3.named-run" } });
          expect(await second).toMatchObject({ runId: laterRunId, status: "completed" });
          expect(answer).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({
              runId: laterRunId,
              text: "The exact answer.",
            }),
          );
          expect(interrupt).toHaveBeenCalledOnce();
        }
        reconnected.send({ type: "stop" });
        await reconnected.closed;
        expect(sent).toHaveBeenCalledTimes(speechMode === "gemini-live" ? 2 : 1);
        expect(replay).toHaveBeenCalledTimes(speechMode === "google-split" ? 1 : 0);
        workerUnavailable = true;
        const unavailable = connection(url);
        await unavailable.opened;
        unavailable.send({ type: "start", threadId: primary });
        expect(await unavailable.next()).toMatchObject({
          type: "error",
          stage: "named-dispatch",
          category: "livekit-unavailable",
        });
        await unavailable.closed;
        expect(dispatch).toHaveBeenCalledTimes(3);
        expect(deleted).toHaveBeenCalledTimes(3);
        expect(bridge).not.toHaveBeenCalled();
        expect(mint).not.toHaveBeenCalled();
      });
    }).pipe(Effect.provide(NodeHttpServer.layerTest)),
);
