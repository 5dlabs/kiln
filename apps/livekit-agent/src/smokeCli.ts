import * as NodeCrypto from "node:crypto";
import * as NodeURL from "node:url";
import { AgentServer, initializeLogger, ServerOptions } from "@livekit/agents";
import { AudioStream, Room, RoomEvent, TrackKind } from "@livekit/rtc-node";
import { AccessToken, AgentDispatchClient, RoomServiceClient } from "livekit-server-sdk";
import { DEFAULT_AGENT_NAME, loadLiveKitCredentials, loadT3AdapterConfig } from "./config.ts";
import { DiagnosticTrace, redactDiagnosticValue, type DiagnosticEvent } from "./diagnostics.ts";
import { CONTROL_TOPIC, DIAGNOSTICS_TOPIC, type SyntheticControlMessage } from "./worker.ts";

const WORKER_ENTRY_PATH = NodeURL.fileURLToPath(new URL("./worker.ts", import.meta.url));

function parseArgs(argv: ReadonlyArray<string>): Map<string, string> {
  const args = new Map<string, string>();
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token?.startsWith("--")) continue;
    const eqIndex = token.indexOf("=");
    if (eqIndex > 2) {
      args.set(token.slice(2, eqIndex), token.slice(eqIndex + 1));
    } else {
      const next = argv[i + 1];
      if (next && !next.startsWith("--")) {
        args.set(token.slice(2), next);
        i += 1;
      } else {
        args.set(token.slice(2), "1");
      }
    }
  }
  return args;
}

function toHttpUrl(wsUrl: string): string {
  const parsed = new URL(wsUrl);
  if (parsed.protocol === "wss:") parsed.protocol = "https:";
  if (parsed.protocol === "ws:") parsed.protocol = "http:";
  return parsed.origin;
}

function waitForEvent(
  events: DiagnosticEvent[],
  predicate: (ev: DiagnosticEvent) => boolean,
  timeoutMs: number,
  label: string,
): Promise<DiagnosticEvent> {
  const existing = events.find(predicate);
  if (existing) return Promise.resolve(existing);

  return new Promise((resolve, reject) => {
    const started = Date.now();
    const timer = setInterval(() => {
      const match = events.find(predicate);
      if (match) {
        clearInterval(timer);
        resolve(match);
        return;
      }
      if (Date.now() - started >= timeoutMs) {
        clearInterval(timer);
        const tail = events.slice(-15).map((ev) => ({
          stage: ev.stage,
          runId: ev.runId,
          details: ev.details,
        }));
        reject(
          new Error(
            `Timed out waiting for diagnostic event: ${label} (${timeoutMs}ms). Recent stages: ${JSON.stringify(tail)}`,
          ),
        );
      }
    }, 25);
  });
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const t3Mode = (args.get("t3-mode") || process.env.T3_CLIENT_MODE || "fixture").trim();
  const threadId =
    args.get("thread") || process.env.T3_DEFAULT_THREAD_ID?.trim() || "fixture-thread-1";
  const turn1Prompt =
    args.get("turn1") ||
    "Reply with a short single sentence confirming you received this synthetic voice check.";
  const turn2Prompt =
    args.get("turn2") ||
    "Write a detailed 12-sentence explanation of WebRTC jitter buffers so we can test intentional mid-reply interruption.";
  const keepWorkerMs = Number.parseInt(args.get("keep-worker-ms") ?? "0", 10);

  process.env.T3_CLIENT_MODE = t3Mode;
  process.env.T3_SPEECH_PROVIDER = "fixture";
  process.env.SUPERBOT_DIAGNOSTICS_STDOUT = "0";
  if (!process.env.T3_AUTHORIZED_THREAD_IDS) {
    process.env.T3_AUTHORIZED_THREAD_IDS = threadId;
  }

  const credentials = loadLiveKitCredentials(process.env);
  const t3Config = loadT3AdapterConfig(process.env);
  const agentName =
    args.get("agent") || process.env.LIVEKIT_AGENT_NAME?.trim() || DEFAULT_AGENT_NAME;
  const correlationId = `smoke-${NodeCrypto.randomUUID().slice(0, 12)}`;
  const roomName = `t3-superbot-smoke-${Date.now()}`;

  process.env.LIVEKIT_URL = credentials.wsUrl;
  process.env.LIVEKIT_API_KEY = credentials.apiKey;
  process.env.LIVEKIT_API_SECRET = credentials.apiSecret;
  process.env.LIVEKIT_AGENT_NAME = agentName;

  initializeLogger({ pretty: false, level: "silent" });

  const localTrace = new DiagnosticTrace({
    correlationId,
    roomName,
    threadId,
    writeToStdout: false,
  });

  const server = new AgentServer(
    new ServerOptions({
      agent: WORKER_ENTRY_PATH,
      agentName,
      wsURL: credentials.wsUrl,
      apiKey: credentials.apiKey,
      apiSecret: credentials.apiSecret,
      numIdleProcesses: 1,
      port: 0,
    }),
  );

  let registeredAtMs: number | null = null;
  const workerRegisteredPromise = new Promise<string>((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error("Timed out waiting for LiveKit worker registration (20000ms)"));
    }, 20_000);
    (server.event as unknown as NodeJS.EventEmitter).once(
      "worker_registered",
      (workerId: string) => {
        clearTimeout(timeout);
        registeredAtMs = Date.now();
        localTrace.setContext({ workerId });
        localTrace.record("worker_registered", {
          workerId,
          details: {
            agentName,
            livekitProject: credentials.projectName,
            livekitUrl: credentials.wsUrl,
            mediaPlaybackActive: false,
          },
        });
        resolve(workerId);
      },
    );
  });

  const serverRunPromise = server.run().catch((err) => {
    localTrace.record("error", {
      details: { stage: "worker_run", error: err instanceof Error ? err.message : String(err) },
    });
  });

  const httpUrl = toHttpUrl(credentials.wsUrl);
  const dispatchClient = new AgentDispatchClient(
    httpUrl,
    credentials.apiKey,
    credentials.apiSecret,
  );
  const roomService = new RoomServiceClient(httpUrl, credentials.apiKey, credentials.apiSecret);
  const participantRoom = new Room();
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  const receivedDiagnostics: DiagnosticEvent[] = [];
  let subscribedAudioTrackSid: string | null = null;
  let totalAudioFramesReceived = 0;
  let nonSilentAudioFramesReceived = 0;
  let audioStreamReader: ReadableStreamDefaultReader<
    import("@livekit/rtc-node").AudioFrame
  > | null = null;
  let firstAudioReceivedAtMs: number | null = null;
  const audioReaderState = { closed: false };

  const stopAudioReader = async () => {
    audioReaderState.closed = true;
    if (audioStreamReader) {
      await audioStreamReader.cancel().catch(() => undefined);
      audioStreamReader = null;
    }
  };

  try {
    const workerId = await workerRegisteredPromise;

    const dispatch = await dispatchClient.createDispatch(roomName, agentName, {
      metadata: JSON.stringify({
        threadId,
        speechProvider: "fixture",
        correlationId,
        fixtureFrameIntervalMs: 20,
        fixtureMinFramesPerSegment: 10,
      }),
    });

    const participantToken = new AccessToken(credentials.apiKey, credentials.apiSecret, {
      identity: `synthetic-user-${NodeCrypto.randomUUID().slice(0, 6)}`,
      name: "Synthetic Verification Participant",
    });
    participantToken.addGrant({
      roomJoin: true,
      room: roomName,
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
    });
    const jwt = await participantToken.toJwt();

    participantRoom.on(RoomEvent.DataReceived, (payload, _participant, _kind, topic) => {
      if (topic !== DIAGNOSTICS_TOPIC) return;
      try {
        const ev = JSON.parse(decoder.decode(payload)) as DiagnosticEvent;
        receivedDiagnostics.push(ev);
      } catch {
        // Ignore malformed diagnostic packet
      }
    });

    participantRoom.on(RoomEvent.TrackSubscribed, (track, publication, participant) => {
      if (track.kind !== TrackKind.KIND_AUDIO) return;
      subscribedAudioTrackSid = publication.sid ?? null;
      const stream = new AudioStream(track, { sampleRate: 24_000, numChannels: 1 });
      const reader = stream.getReader();
      audioStreamReader = reader;

      void (async () => {
        try {
          while (!audioReaderState.closed) {
            const { value, done } = await reader.read();
            if (done || !value) break;
            totalAudioFramesReceived += 1;
            let peak = 0;
            for (let i = 0; i < value.data.length; i += 1) {
              const sample = Math.abs(value.data[i] ?? 0);
              if (sample > peak) peak = sample;
            }
            if (peak > 100) {
              nonSilentAudioFramesReceived += 1;
              if (firstAudioReceivedAtMs === null) {
                firstAudioReceivedAtMs = Date.now();
                localTrace.record("media_audio_received", {
                  details: {
                    fromParticipant: participant.identity,
                    trackSid: publication.sid,
                    sampleRate: value.sampleRate,
                    samplesPerChannel: value.samplesPerChannel,
                    peakAmplitude: peak,
                  },
                });
              }
            }
          }
        } catch {
          // Reader cancelled on shutdown
        }
      })();
    });

    await participantRoom.connect(credentials.wsUrl, jwt);

    await waitForEvent(
      receivedDiagnostics,
      (ev) => ev.stage === "session_started",
      30_000,
      "session_started",
    );

    const sendControl = async (msg: SyntheticControlMessage) => {
      if (!participantRoom.localParticipant) {
        throw new Error("Synthetic participant is not connected.");
      }
      await participantRoom.localParticipant.publishData(encoder.encode(JSON.stringify(msg)), {
        reliable: true,
        topic: CONTROL_TOPIC,
      });
    };

    await sendControl({ type: "utterance", text: turn1Prompt, turnTag: "turn-1" });

    const turn1RunCreated = await waitForEvent(
      receivedDiagnostics,
      (ev) => ev.stage === "t3_run_created",
      45_000,
      "turn1 t3_run_created",
    );
    const turn1RunId = turn1RunCreated.runId!;

    await waitForEvent(
      receivedDiagnostics,
      (ev) => ev.stage === "t3_delta_received" && ev.runId === turn1RunId,
      60_000,
      "turn1 t3_delta_received",
    );

    const turn1Completed = await waitForEvent(
      receivedDiagnostics,
      (ev) => ev.stage === "t3_run_completed" && ev.runId === turn1RunId,
      90_000,
      "turn1 t3_run_completed",
    );

    await waitForEvent(
      receivedDiagnostics,
      (ev) => ev.stage === "tts_synthesis_completed",
      30_000,
      "turn1 tts_synthesis_completed",
    );

    // Give WebRTC audio pipeline a brief beat to deliver trailing frames
    await new Promise((r) => setTimeout(r, 250));
    const framesAfterTurn1 = nonSilentAudioFramesReceived;

    await sendControl({ type: "utterance", text: turn2Prompt, turnTag: "turn-2-interrupt" });

    const turn2RunCreated = await waitForEvent(
      receivedDiagnostics,
      (ev) => ev.stage === "t3_run_created" && ev.runId !== turn1RunId,
      45_000,
      "turn2 t3_run_created",
    );
    const turn2RunId = turn2RunCreated.runId!;

    // Wait for either first delta or TTS frame on turn 2 before interrupting
    await waitForEvent(
      receivedDiagnostics,
      (ev) =>
        (ev.stage === "t3_delta_received" && ev.runId === turn2RunId) ||
        (ev.stage === "tts_first_audio_frame" && ev.tsMs >= turn2RunCreated.tsMs),
      60_000,
      "turn2 first streaming activity",
    );

    await sendControl({ type: "interrupt", reason: "synthetic_barge_in_test" });

    const interruptionCompleted = await waitForEvent(
      receivedDiagnostics,
      (ev) => ev.stage === "interruption_completed",
      20_000,
      "turn2 interruption_completed",
    );

    const turn2CancelDispatched = await waitForEvent(
      receivedDiagnostics,
      (ev) => ev.stage === "t3_run_cancel_dispatched" && ev.runId === turn2RunId,
      20_000,
      "turn2 t3_run_cancel_dispatched",
    );

    const turn2Completed = await waitForEvent(
      receivedDiagnostics,
      (ev) => ev.stage === "t3_run_completed" && ev.runId === turn2RunId,
      30_000,
      "turn2 t3_run_completed",
    );

    // Measure audio quiet after interruption
    await new Promise((r) => setTimeout(r, 200));
    const framesAtInterruptSettle = nonSilentAudioFramesReceived;
    await new Promise((r) => setTimeout(r, 350));
    const framesAfterQuietWindow = nonSilentAudioFramesReceived;

    await sendControl({ type: "close", reason: "smoke_complete" });
    await waitForEvent(
      receivedDiagnostics,
      (ev) => ev.stage === "session_closed",
      15_000,
      "session_closed",
    ).catch(() => undefined);

    await stopAudioReader();
    await participantRoom.disconnect().catch(() => undefined);
    await roomService.deleteRoom(roomName).catch(() => undefined);

    if (keepWorkerMs > 0) {
      await new Promise((r) => setTimeout(r, keepWorkerMs));
    }

    const remainingRooms = await roomService.listRooms([roomName]).catch(() => []);

    const summary = redactDiagnosticValue({
      ok: true,
      correlationId,
      modes: {
        livekitCloud: "live",
        t3Adapter: t3Mode,
        speechProvider: "fixture (unmetered local PCM)",
        meteredSpeechUsed: false,
      },
      workerRegistration: {
        registered: Boolean(workerId),
        workerId,
        agentName,
        livekitProject: credentials.projectName,
        livekitUrl: credentials.wsUrl,
        registeredAtMs,
        separatedFromMediaPlayback:
          registeredAtMs !== null &&
          (firstAudioReceivedAtMs === null || registeredAtMs < firstAudioReceivedAtMs),
      },
      dispatch: {
        dispatchId: dispatch.id,
        roomName,
        threadId,
        t3BaseUrl: t3Config.baseUrl,
      },
      turn1: {
        runId: turn1RunId,
        modelSelection: turn1RunCreated.details,
        status: turn1Completed.details?.status,
        deltaCount: turn1Completed.details?.deltaCount,
        responseChars: turn1Completed.details?.responseChars,
      },
      mediaPlayback: {
        audioTrackSubscribed: subscribedAudioTrackSid !== null,
        audioTrackSid: subscribedAudioTrackSid,
        totalAudioFramesReceived,
        nonSilentAudioFramesReceived,
        nonSilentFramesAfterTurn1: framesAfterTurn1,
        firstAudioReceivedAtMs,
      },
      turn2Interruption: {
        runId: turn2RunId,
        distinctFromTurn1: turn2RunId !== turn1RunId,
        cancelCommand: turn2CancelDispatched.details,
        cancelledRunIdMatchesTurn2Only: turn2CancelDispatched.runId === turn2RunId,
        interruptionCompletedRunId: interruptionCompleted.runId,
        finalStatus: turn2Completed.details?.status,
        nonSilentFramesAfterInterruptWindowDelta: framesAfterQuietWindow - framesAtInterruptSettle,
      },
      cleanup: {
        roomClosedCleanly: remainingRooms.length === 0,
        remainingMatchingRooms: remainingRooms.length,
      },
      diagnosticStageCounts: receivedDiagnostics.reduce<Record<string, number>>((acc, ev) => {
        acc[ev.stage] = (acc[ev.stage] ?? 0) + 1;
        return acc;
      }, {}),
      traceSample: receivedDiagnostics.map((ev) => ({
        stage: ev.stage,
        runId: ev.runId,
        messageId: ev.messageId,
        details: ev.details,
      })),
    });

    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  } finally {
    await stopAudioReader();
    await participantRoom.disconnect().catch(() => undefined);
    await roomService.deleteRoom(roomName).catch(() => undefined);
    await server.close().catch(() => undefined);
    await Promise.race([serverRunPromise, new Promise((r) => setTimeout(r, 2_000))]);
  }
}

void main()
  .then(() => process.exit(0))
  .catch((error) => {
    process.stderr.write(
      `${JSON.stringify({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      })}\n`,
    );
    process.exit(1);
  });
