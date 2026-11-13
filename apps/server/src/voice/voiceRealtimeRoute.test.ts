import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import {
  AuthSessionId,
  AuthStandardClientScopes,
  ProjectId,
  RunId,
  ThreadId,
  VOICE_REALTIME_PATH,
  VoiceRealtimeEvent,
} from "@t3tools/contracts";
import { it } from "@effect/vitest";
import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { HttpClient, HttpClientResponse, HttpRouter, HttpServer } from "effect/http";
import type * as NetAddress from "effect/net/NetAddress";
import { expect } from "vite-plus/test";
import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ServerSettings from "../serverSettings.ts";
import { voiceRealtimeRouteLayer } from "./voiceRealtimeRoute.ts";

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
        expect(await live.next()).toEqual({
          type: "ready",
          threadId: primary,
          value: "fixture-ephemeral",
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
