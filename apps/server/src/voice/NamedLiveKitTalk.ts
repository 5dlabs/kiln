import * as NodeNet from "node:net";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Unix socket directory permissions.
import * as NodeFSP from "node:fs/promises";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Unix socket path.
import * as NodePath from "node:path";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Worker proof and room correlation.
import * as NodeCrypto from "node:crypto";
import * as Schema from "effect/Schema";
import { AgentDispatchClient, RoomServiceClient } from "livekit-server-sdk";
import type { ModelSelection, ThreadId } from "@t3tools/contracts";
import { LIVEKIT_VOICE_INPUT_TRACK, mintLiveKitAccessToken } from "./LiveKitToken.ts";

const NAMED_TALK_AGENT = "t3-superbot-local";
const NAMED_TALK_PROTOCOL = "t3-dev-talk-v1";

export class NamedTalkStartupError extends Schema.TaggedError<NamedTalkStartupError>()(
  "NamedTalkStartupError",
  { stage: Schema.Literals(["config", "named-dispatch", "named-worker-auth"]) },
) {}

export interface NamedTalkInput {
  readonly directory: string;
  readonly workerKey: string;
  readonly environmentId: string;
  readonly threadId: ThreadId;
  readonly modelSelection: ModelSelection;
  readonly title: string;
  readonly url: string;
  readonly apiKey: string;
  readonly apiSecret: string;
  readonly signal: AbortSignal;
  readonly nowSeconds: () => Promise<number>;
  readonly onRun: () => void;
  readonly onAcknowledgment: () => void;
  readonly submit: (
    operation: string,
    text: string,
    onRun: (runId: string, messageId: string) => void,
    signal: AbortSignal,
    onText?: (delta: { runId: string; messageId: string; sequence: number; text: string }) => void,
    completedResultOnly?: boolean,
    onAccepted?: () => void,
  ) => Promise<{ text: string; status: string }>;
  readonly ended: () => void;
  readonly audit: (event: string, details: Record<string, string>) => void;
}

export function makeNamedTalkOpener(
  clients = (url: string, key: string, secret: string) =>
    ({
      dispatch: new AgentDispatchClient(url, key, secret, { requestTimeout: 5 }),
      rooms: new RoomServiceClient(url, key, secret, { requestTimeout: 5 }),
    }) as {
      dispatch: Pick<AgentDispatchClient, "createDispatch">;
      rooms: Pick<RoomServiceClient, "deleteRoom">;
    },
) {
  let leased = false;
  return async function openNamedTalk(input: NamedTalkInput) {
    if (
      leased ||
      !/^[a-f0-9]{64}$/.test(input.workerKey) ||
      !NodePath.isAbsolute(input.directory)
    ) {
      throw new NamedTalkStartupError({ stage: "config" });
    }
    leased = true;
    const correlationId = NodeCrypto.randomUUID();
    const room = `t3-talk-${correlationId}`;
    const socketPath = NodePath.join(input.directory, correlationId);
    const browserIdentity = `talk-${correlationId}`;
    let connection: NodeNet.Socket | undefined;
    let network: ReturnType<typeof clients> | undefined;
    let dispatched = false;
    let stage: NamedTalkStartupError["stage"] = "config";
    let ready = false;
    let speechMode: "fixture" | "google-split" | "gemini-live" = "fixture";
    let stopped = false;
    let closing: Promise<void> | undefined;
    let turn: AbortController | undefined;
    let ordinal = 0;
    const heard = new Set<string>();
    const candidates = new Set<NodeNet.Socket>();
    const workerReady = Promise.withResolvers<void>();
    void workerReady.promise.catch(() => undefined);
    const send = (event: object) => connection?.write(JSON.stringify(event) + "\n");
    const audit = (event: string, details: Record<string, string> = {}) =>
      input.audit(event, {
        ...details,
        correlationId,
        room,
        environmentId: input.environmentId,
        threadId: input.threadId,
      });
    const interrupt = () => {
      turn?.abort();
      send({ type: "interrupt" });
    };
    const server = NodeNet.createServer((socket) => {
      if (stopped || connection || candidates.size >= 4) return void socket.destroy();
      candidates.add(socket);
      socket.on("error", () => socket.destroy());
      socket.on("close", () => {
        candidates.delete(socket);
        if (connection !== socket) return;
        turn?.abort();
        workerReady.reject(new Error("Named Talk worker disconnected."));
        if (ready && !stopped) input.ended();
      });
      let buffer = "";
      socket.setEncoding("utf8").on("data", (chunk: string) => {
        buffer += chunk;
        if (buffer.length > 16384) return void socket.destroy();
        let boundary: number;
        while ((boundary = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 1);
          try {
            const frame = JSON.parse(line);
            if (!connection) {
              if (
                frame.type !== "claim" ||
                frame.room !== room ||
                frame.protocol !== NAMED_TALK_PROTOCOL ||
                frame.environmentId !== input.environmentId ||
                frame.threadId !== input.threadId ||
                typeof frame.key !== "string" ||
                !/^[a-f0-9]{64}$/.test(frame.key) ||
                !NodeCrypto.timingSafeEqual(Buffer.from(frame.key), Buffer.from(input.workerKey))
              ) {
                audit("worker-auth-rejected");
                return void socket.destroy();
              }
              connection = socket;
              audit("worker-authenticated");
              send({
                type: "grant",
                browserIdentity,
                modelSelection: input.modelSelection,
                title: input.title,
              });
              continue;
            }
            if (socket !== connection) return void socket.destroy();
            if (!ready && frame.type === "ready") {
              if (
                frame.speechMode !== undefined &&
                frame.speechMode !== "fixture" &&
                frame.speechMode !== "google-split" &&
                frame.speechMode !== "gemini-live"
              ) {
                return void socket.destroy();
              }
              speechMode = frame.speechMode ?? "fixture";
              ready = true;
              workerReady.resolve();
              continue;
            }
            if (frame.type === "interrupt") {
              turn?.abort();
              continue;
            }
            if (
              frame.type !== "turn" ||
              !ready ||
              turn ||
              typeof frame.text !== "string" ||
              frame.text.length > 4000
            ) {
              return void socket.destroy();
            }
            const turnId = frame.turnId;
            if (speechMode === "gemini-live") {
              if (
                typeof turnId !== "string" ||
                !/^[a-zA-Z0-9:_-]{1,128}$/.test(turnId) ||
                heard.has(turnId) ||
                heard.size >= 4096
              )
                return void socket.destroy();
              heard.add(turnId);
            }
            let boundRunId: string | undefined;
            const operation = `${correlationId}-${++ordinal}`;
            const active = new AbortController();
            turn = active;
            let announced = false;
            void input
              .submit(
                operation,
                frame.text,
                (runId, messageId) => {
                  boundRunId = runId;
                  audit("run", { runId, messageId, operation });
                  if (!active.signal.aborted && speechMode === "fixture") input.onRun();
                  if (!stopped) send({ type: "run", runId, messageId, turnId });
                },
                active.signal,
                speechMode === "google-split"
                  ? (delta) => {
                      if (stopped || active.signal.aborted) return;
                      if (!announced) {
                        announced = true;
                        input.onRun();
                      }
                      send({ type: "delta", ...delta });
                    }
                  : undefined,
                speechMode === "gemini-live",
                speechMode === "gemini-live"
                  ? () => {
                      if (stopped || active.signal.aborted) return;
                      input.onAcknowledgment();
                      send({ type: "accepted", turnId });
                      audit("utterance-accepted", { operation });
                    }
                  : undefined,
              )
              .then(
                (result) => {
                  if (stopped) return;
                  if (
                    speechMode === "gemini-live" &&
                    !active.signal.aborted &&
                    result.status === "completed" &&
                    result.text
                  )
                    input.onRun();
                  send({
                    type: "result",
                    ...result,
                    runId: boundRunId,
                    turnId,
                    text: active.signal.aborted ? "" : result.text,
                  });
                },
                () => {
                  if (!stopped) send({ type: "rejected" });
                },
              )
              .finally(() => {
                turn = undefined;
              });
          } catch {
            socket.destroy();
            return;
          }
        }
      });
    });
    const stop = () =>
      (closing ??= (async () => {
        stopped = true;
        turn?.abort();
        for (const socket of candidates) socket.destroy();
        if (server.listening) await new Promise<void>((resolve) => server.close(() => resolve()));
        if (dispatched) {
          try {
            await network?.rooms.deleteRoom(room);
            audit("closed");
          } catch {
            audit("cleanup-failed");
          }
        }
        leased = false;
      })());
    const deadline = AbortSignal.any([input.signal, AbortSignal.timeout(10000)]);
    const onAbort = () => workerReady.reject(new Error("Named Talk worker unavailable."));
    deadline.addEventListener("abort", onAbort, { once: true });
    try {
      await NodeFSP.mkdir(input.directory, { mode: 0o700 }).catch(
        (error: NodeJS.ErrnoException) => {
          if (error.code !== "EEXIST") throw error;
        },
      );
      const directory = await NodeFSP.lstat(input.directory);
      if (
        !directory.isDirectory() ||
        directory.uid !== process.getuid?.() ||
        (directory.mode & 0o777) !== 0o700 ||
        socketPath.length >= 104
      ) {
        throw new Error("Named Talk requires a short private worker directory.");
      }
      deadline.throwIfAborted();
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(socketPath, resolve);
      });
      const endpoint = new URL(input.url);
      endpoint.protocol = endpoint.protocol === "wss:" ? "https:" : "http:";
      network = clients(endpoint.origin, input.apiKey, input.apiSecret);
      stage = "named-dispatch";
      dispatched = true;
      const dispatch = await network.dispatch.createDispatch(room, NAMED_TALK_AGENT, {
        metadata: JSON.stringify({
          protocol: NAMED_TALK_PROTOCOL,
          correlationId,
          environmentId: input.environmentId,
          threadId: input.threadId,
        }),
      });
      audit("dispatched", { agent: NAMED_TALK_AGENT, dispatchId: dispatch.id });
      stage = "named-worker-auth";
      deadline.throwIfAborted();
      await workerReady.promise;
      if (connection?.destroyed) throw new Error("Named Talk worker unavailable.");
      audit("ready", { speechMode });
      return {
        stop,
        interrupt,
        speechMode,
        inputTrack: LIVEKIT_VOICE_INPUT_TRACK,
        outputTrack: "roomio_audio",
        token: mintLiveKitAccessToken({
          apiKey: input.apiKey,
          apiSecret: input.apiSecret,
          room,
          identity: browserIdentity,
          nowSeconds: await input.nowSeconds(),
          ttlSeconds: 60,
        }),
      };
    } catch {
      audit("startup-failed", { stage });
      await stop();
      throw new NamedTalkStartupError({ stage });
    } finally {
      deadline.removeEventListener("abort", onAbort);
    }
  };
}
