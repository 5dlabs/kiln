import * as NodeCrypto from "node:crypto";
import {
  AutoSubscribe,
  defineAgent,
  voice,
  type JobContext,
  type JobProcess,
} from "@livekit/agents";
import { RoomEvent } from "@livekit/rtc-node";
import {
  assertAuthorizedThreadId,
  loadT3AdapterConfig,
  resolveSpeechProviderConfig,
  type SpeechProviderKind,
} from "./config.ts";
import { DiagnosticTrace, type DiagnosticEvent } from "./diagnostics.ts";
import { createSpeechProviders } from "./speechProviders.ts";
import { FixtureT3ThreadClient, NativeT3ThreadClient, type T3ThreadClient } from "./t3Client.ts";
import { connectNamedTalkWorker, NAMED_TALK_PROTOCOL } from "./namedTalkClient.ts";
import { T3ThreadLLM } from "./t3Llm.ts";

export const CONTROL_TOPIC = "superbot.control";
export const DIAGNOSTICS_TOPIC = "superbot.diagnostics";

export interface DispatchMetadata {
  readonly threadId?: string | undefined;
  readonly speechProvider?: SpeechProviderKind | undefined;
  readonly correlationId?: string | undefined;
  readonly fixtureFrameIntervalMs?: number | undefined;
  readonly fixtureMinFramesPerSegment?: number | undefined;
  readonly scriptedUtterances?: ReadonlyArray<string> | undefined;
}

export type SyntheticControlMessage =
  | { readonly type: "utterance"; readonly text: string; readonly turnTag?: string | undefined }
  | { readonly type: "interrupt"; readonly reason?: string | undefined }
  | { readonly type: "close"; readonly reason?: string | undefined };

export function parseDispatchMetadata(rawMetadata: string | undefined): DispatchMetadata {
  const trimmed = rawMetadata?.trim();
  if (!trimmed) {
    return {};
  }
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    const threadId = typeof parsed.threadId === "string" ? parsed.threadId.trim() : undefined;
    const rawSpeech =
      typeof parsed.speechProvider === "string"
        ? parsed.speechProvider.trim().toLowerCase()
        : undefined;
    const speechProvider: SpeechProviderKind | undefined =
      rawSpeech === "fixture" || rawSpeech === "elevenlabs" ? rawSpeech : undefined;
    const correlationId =
      typeof parsed.correlationId === "string" && parsed.correlationId.trim()
        ? parsed.correlationId.trim()
        : undefined;
    const fixtureFrameIntervalMs =
      typeof parsed.fixtureFrameIntervalMs === "number" &&
      Number.isFinite(parsed.fixtureFrameIntervalMs)
        ? parsed.fixtureFrameIntervalMs
        : undefined;
    const fixtureMinFramesPerSegment =
      typeof parsed.fixtureMinFramesPerSegment === "number" &&
      Number.isFinite(parsed.fixtureMinFramesPerSegment)
        ? parsed.fixtureMinFramesPerSegment
        : undefined;
    const scriptedUtterances = Array.isArray(parsed.scriptedUtterances)
      ? parsed.scriptedUtterances.filter((v): v is string => typeof v === "string")
      : undefined;
    return {
      threadId,
      speechProvider,
      correlationId,
      fixtureFrameIntervalMs,
      fixtureMinFramesPerSegment,
      scriptedUtterances,
    };
  } catch {
    return {};
  }
}

export function createT3ClientForWorker(
  t3Config: ReturnType<typeof loadT3AdapterConfig>,
  diagnostics: DiagnosticTrace,
): T3ThreadClient {
  if (t3Config.clientMode === "fixture") {
    return new FixtureT3ThreadClient({
      authorizedThreadIds: t3Config.authorizedThreadIds,
      diagnostics,
      replyBuilder: (text, turnIndex) => {
        if (turnIndex >= 2) {
          // Longer multi-chunk streaming reply on turn 2+ so interruption tests have a clean window
          return {
            chunks: [
              `Starting long synthetic T3 response for: ${text.slice(0, 60)}. `,
              "Segment two continues streaming from T3 orchestration. ",
              "Segment three provides additional speech frames for interruption verification. ",
              "Segment four confirms run-specific cancellation behavior. ",
              "Segment five should never complete if interrupted.",
            ],
            chunkDelayMs: 80,
          };
        }
        return {
          chunks: [
            "T3 thread reply streaming incrementally. ",
            `Received utterance: ${text.slice(0, 80)}. `,
            "Turn complete.",
          ],
          chunkDelayMs: 35,
        };
      },
    });
  }

  return new NativeT3ThreadClient({
    baseUrl: t3Config.baseUrl,
    authToken: t3Config.authToken,
    authorizedThreadIds: t3Config.authorizedThreadIds,
    diagnostics,
  });
}

class SuperbotThreadAgent extends voice.Agent {
  constructor(threadId: string) {
    super({
      instructions: `T3 thread voice bridge for authorized thread ${threadId}. All reasoning, tools, memory, and model selection are owned by T3.`,
    });
  }
}

export default defineAgent({
  prewarm: (_proc: JobProcess) => {
    // Keep prewarm side-effect free and avoid downloading or initializing remote inference models.
  },

  entry: async (ctx: JobContext) => {
    const t3Config = loadT3AdapterConfig(process.env);
    const metadata = parseDispatchMetadata(ctx.job.metadata);
    let envelope: Record<string, unknown> = {};
    try {
      envelope = JSON.parse(ctx.job.metadata || "{}") ?? {};
    } catch {
      // The existing manual dispatch parser handles legacy fixture jobs.
    }
    const named = envelope.protocol === NAMED_TALK_PROTOCOL;
    if (named !== Boolean(process.env.T3_DEV_NAMED_TALK_SOCKET_DIR)) {
      throw new Error("Worker mode does not accept this dispatch.");
    }
    const correlationId = metadata.correlationId ?? `corr-${NodeCrypto.randomUUID().slice(0, 12)}`;
    const roomName = ctx.job.room?.name || ctx.room.name || "unknown-room";
    const candidateThreadId = metadata.threadId || process.env.T3_DEFAULT_THREAD_ID?.trim();

    const encoder = new TextEncoder();
    const decoder = new TextDecoder();
    let roomConnected = false;

    const publishDiagnostic = (event: DiagnosticEvent) => {
      if (!roomConnected || !ctx.room.localParticipant) return;
      const bytes = encoder.encode(JSON.stringify(event));
      void ctx.room.localParticipant
        .publishData(bytes, { reliable: true, topic: DIAGNOSTICS_TOPIC })
        .catch(() => undefined);
    };

    const diagnostics = new DiagnosticTrace({
      correlationId,
      workerId: ctx.workerId,
      roomName,
      threadId: candidateThreadId,
      writeToStdout: process.env.SUPERBOT_DIAGNOSTICS_STDOUT !== "0",
      sink: publishDiagnostic,
    });

    diagnostics.record("job_received", {
      details: {
        jobId: ctx.job.id,
        agentName: ctx.job.agentName,
        t3ClientMode: t3Config.clientMode,
        requestedSpeechProvider:
          metadata.speechProvider ?? process.env.T3_SPEECH_PROVIDER ?? "fixture",
      },
    });

    const threadId = assertAuthorizedThreadId(candidateThreadId, t3Config.authorizedThreadIds);
    diagnostics.setContext({ threadId });

    const speechConfig = resolveSpeechProviderConfig(
      process.env,
      named ? undefined : metadata.speechProvider,
      named ? undefined : metadata.fixtureFrameIntervalMs,
    );
    const namedJob = named ? await connectNamedTalkWorker(envelope, roomName) : undefined;
    const t3Client = namedJob?.client ?? createT3ClientForWorker(t3Config, diagnostics);
    ctx.addShutdownCallback(() => t3Client.close());
    const threadSummary = await t3Client.verifyThreadAccess(threadId);
    const speechBundle = createSpeechProviders(speechConfig, diagnostics, {
      scriptedUtterances: named ? undefined : metadata.scriptedUtterances,
      minFramesPerSegment: named ? undefined : metadata.fixtureMinFramesPerSegment,
    });
    const t3Llm = new T3ThreadLLM({
      noRetry: named,
      geminiAcknowledgment: speechBundle.provider === "gemini-live",
      client: t3Client,
      threadId,
      diagnostics,
    });
    t3Llm.setObservedModel(
      threadSummary.modelSelection.instanceId,
      threadSummary.modelSelection.model,
    );

    ctx.room.on(RoomEvent.LocalTrackPublished, (publication) => {
      diagnostics.record("media_audio_published", {
        details: {
          trackSid: publication.sid,
          trackName: publication.name,
          kind: publication.kind,
          speechProvider: speechBundle.provider,
          metered: speechBundle.metered,
        },
      });
    });

    await ctx.connect(undefined, AutoSubscribe.AUDIO_ONLY);
    roomConnected = true;
    diagnostics.record("room_connected", {
      roomName: ctx.room.name || roomName,
      details: {
        agentIdentity: ctx.room.localParticipant?.identity,
        t3Model: threadSummary.modelSelection.model,
        t3InstanceId: threadSummary.modelSelection.instanceId,
        speechProvider: speechBundle.provider,
        speechMetered: speechBundle.metered,
      },
    });

    const session = new voice.AgentSession({
      stt: speechBundle.stt,
      llm: t3Llm,
      tts: speechBundle.tts,
      // Explicitly disable auto-provisioned Silero/Inference VAD to avoid any external/metered inference calls
      vad: null,
      turnHandling: {
        turnDetection: "stt",
        interruption: {
          enabled: true,
        },
      },
      aecWarmupDuration: null,
      userAwayTimeout: null,
    });

    session.on(voice.AgentSessionEventTypes.Error, (ev) => {
      diagnostics.record("error", {
        details: {
          source: ev.source?.constructor?.name ?? "session",
          error: ev.error instanceof Error ? ev.error.message : String(ev.error),
        },
      });
    });

    session.on(voice.AgentSessionEventTypes.Close, (ev) => {
      diagnostics.record("session_closed", {
        details: {
          reason: ev.reason,
        },
      });
    });

    let closing = false;
    const shutdownCleanly = async (reason: string) => {
      if (closing) return;
      closing = true;
      diagnostics.record("session_closing", { details: { reason } });
      await session.close().catch(() => undefined);
      await t3Client.close().catch(() => undefined);
      ctx.shutdown(reason);
    };

    ctx.addShutdownCallback(async () => {
      await t3Client.close().catch(() => undefined);
      diagnostics.record("room_closed", { details: { reason: "job_shutdown" } });
    });

    ctx.room.on(RoomEvent.DataReceived, (payload, _participant, _kind, topic) => {
      if (namedJob || topic !== CONTROL_TOPIC) return;
      let control: SyntheticControlMessage;
      try {
        control = JSON.parse(decoder.decode(payload)) as SyntheticControlMessage;
      } catch {
        return;
      }

      if (control.type === "utterance" && typeof control.text === "string" && control.text.trim()) {
        diagnostics.record("stt_transcript_final", {
          details: {
            source: "synthetic_control",
            turnTag: control.turnTag,
            textChars: control.text.trim().length,
          },
        });
        session.generateReply({
          userInput: control.text.trim(),
          allowInterruptions: true,
          inputModality: "audio",
        });
        return;
      }

      if (control.type === "interrupt") {
        const activeRunId = t3Llm.currentActiveRunId ?? undefined;
        diagnostics.record("interruption_requested", {
          runId: activeRunId,
          details: {
            reason: control.reason ?? "synthetic_interrupt",
          },
        });
        void (async () => {
          try {
            await session.interrupt({ force: true });
          } catch {
            // Session may already be idle if playback finished just before interrupt
          }
          if (activeRunId && t3Client.isOwnedRun(activeRunId)) {
            await t3Client
              .cancelOwnedRun({
                threadId,
                runId: activeRunId,
                reason: control.reason ?? "synthetic_interrupt",
              })
              .catch(() => undefined);
          }
          diagnostics.record("interruption_completed", {
            runId: activeRunId,
            details: {
              reason: control.reason ?? "synthetic_interrupt",
            },
          });
        })();
        return;
      }

      if (control.type === "close") {
        void shutdownCleanly(control.reason ?? "synthetic_close");
      }
    });

    await session.start({
      agent: new SuperbotThreadAgent(threadId),
      room: ctx.room,
      // Disable cloud recording/upload so no unintended cloud billing or unredacted audio export occurs
      record: false,
      inputOptions: {
        audioEnabled: true,
        textEnabled: !namedJob,
        ...(namedJob ? { participantIdentity: namedJob.browserIdentity } : {}),
        closeOnDisconnect: true,
      },
      outputOptions: {
        audioEnabled: true,
        transcriptionEnabled: !namedJob,
      },
    });

    if (namedJob)
      ctx.room.on(RoomEvent.Reconnecting, () => {
        void shutdownCleanly("named_talk_reconnect_requires_new_job");
      });
    namedJob?.ready(
      () => {
        void (async () => {
          try {
            await session.interrupt({ force: true }).await;
          } catch {
            /* Session may have closed. */
          }
        })();
      },
      () => {
        void shutdownCleanly("named_talk_channel_closed");
      },
      speechBundle.provider === "google-split" || speechBundle.provider === "gemini-live"
        ? speechBundle.provider
        : "fixture",
    );
    if (namedJob)
      session.on(voice.AgentSessionEventTypes.Close, () => {
        void shutdownCleanly("named_talk_session_closed");
      });

    diagnostics.record("session_started", {
      details: {
        t3Model: threadSummary.modelSelection.model,
        t3InstanceId: threadSummary.modelSelection.instanceId,
        speechProvider: speechBundle.provider,
        speechMetered: speechBundle.metered,
        configuredInputModel: speechBundle.stt.model,
        configuredOutputModel: speechBundle.tts.model,
        t3ClientMode: t3Config.clientMode,
      },
    });
  },
});
