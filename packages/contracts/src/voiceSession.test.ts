import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { ExecutionEnvironmentCapabilities } from "./environment.ts";
import { ServerSettings, ServerSettingsPatch } from "./settings.ts";
import {
  decodeVoiceSessionAudioFrame,
  ElevenLabsSettings,
  encodeVoiceSessionAudioFrame,
  isValidGeminiLiveApiKey,
  LiveKitVoiceSettings,
  VoiceConversationGrant,
  VoiceHealthReport,
  VoiceRealtimeCommand,
  VoiceRealtimeEvent,
  VoiceSayInput,
  VoiceWatchInput,
  VoiceSessionCommand,
  VoiceSessionEvent,
} from "./voiceSession.ts";
import { secretSettingsFields } from "./settings.ts";

const ok = (schema: Schema.Top, value: unknown) =>
  Exit.isSuccess(Schema.decodeUnknownExit(schema as never)(value));

const decodeSettings = Schema.decodeUnknownSync(ServerSettings);

it("defaults LiveKit routing to enabled and accepts LiveKit Cloud project origins, opt-out, server-stored credentials, and secret references", () => {
  expect(decodeSettings({}).liveKitVoice).toEqual({
    enabled: true,
    projectUrl: "",
    apiKey: "",
    apiSecret: "",
    geminiApiKey: "",
    geminiVoice: "",
  });
  expect(secretSettingsFields(LiveKitVoiceSettings)).toEqual([
    "apiKey",
    "apiSecret",
    "geminiApiKey",
  ]);
  const reference = { provider: "work", reference: "op://Work/LiveKit/key" };
  expect(
    ok(ServerSettingsPatch, {
      liveKitVoice: {
        enabled: false,
        projectUrl: "wss://cto.livekit.cloud",
        apiKey: reference,
        geminiApiKey: reference,
        geminiVoice: "Aoede",
      },
    }),
  ).toBe(true);
  expect(ok(ServerSettingsPatch, { liveKitVoice: { geminiVoice: "" } })).toBe(true);
  expect(ok(ServerSettingsPatch, { liveKitVoice: { geminiVoice: "NotAVoice" } })).toBe(false);
  for (const field of ["apiKey", "apiSecret", "geminiApiKey"] as const) {
    expect(ok(ServerSettingsPatch, { liveKitVoice: { [field]: "inline-key" } })).toBe(true);
  }
  expect(isValidGeminiLiveApiKey("AIza" + "a".repeat(35))).toBe(true);
  expect(isValidGeminiLiveApiKey("AQ.Ab8RN6" + "b".repeat(44))).toBe(true);
  expect(isValidGeminiLiveApiKey("placeholder")).toBe(false);
  expect(isValidGeminiLiveApiKey("")).toBe(false);
  for (const projectUrl of [
    "https://cto.livekit.cloud",
    "wss://cto.livekit.cloud/path",
    "wss://cto.livekit.cloud.evil.test",
    "wss://user@cto.livekit.cloud",
    "wss://cto.livekit.cloud?secret=value",
    "wss://cto.livekit.cloud:443",
  ]) {
    expect(ok(ServerSettingsPatch, { liveKitVoice: { projectUrl } })).toBe(false);
  }
});

describe("ElevenLabs settings", () => {
  it("defaults to no key, no voice and no voice thread on settings written before voice", () => {
    const settings = decodeSettings({});
    expect(settings.elevenLabs).toEqual({
      apiKey: "",
      voiceId: "",
      speechToTextModel: "scribe_v2_realtime",
      textToSpeechModel: "eleven_flash_v2_5",
      serverLocation: "global",
      zeroRetention: false,
    });
    expect(settings.voiceRouterThreadId).toBeNull();
  });

  it("declares the key, and only the key, as a secret that may name a vault reference", () => {
    expect(secretSettingsFields(ElevenLabsSettings)).toEqual(["apiKey"]);
    const reference = { provider: "work", reference: "op://Work/Voice/key" };
    expect(ok(ServerSettingsPatch, { elevenLabs: { apiKey: reference } })).toBe(true);
  });

  // These values are placed in the URL the key is sent to.
  it.each([
    [{ voiceId: "../v1/voices" }],
    [{ voiceId: "abc?x=1" }],
    [{ textToSpeechModel: "flash&enable_logging=true" }],
    [{ speechToTextModel: "" }],
    [{ serverLocation: "evil.example" }],
  ])("refuses %o", (patch) => {
    expect(ok(ServerSettingsPatch, { elevenLabs: patch })).toBe(false);
    expect(ok(ElevenLabsSettings, patch)).toBe(false);
  });
});

describe("voice session frames", () => {
  it.each([
    [VoiceSessionCommand, { type: "start" }, true],
    [VoiceSessionCommand, { type: "cleared", speechId: 1, playedMs: 420.5 }, true],
    [VoiceSessionCommand, { type: "cleared", speechId: 0, playedMs: 1 }, false],
    [VoiceSessionCommand, { type: "cleared", speechId: 1, playedMs: -1 }, false],
    [VoiceSessionCommand, { type: "say", text: "hi" }, false],
    [
      VoiceSessionEvent,
      { type: "speech_end", speechId: 1, outcome: "interrupted", spokenText: "" },
      true,
    ],
    // `held` is an answer to the agent; a client is only ever told a speech ended.
    [
      VoiceSessionEvent,
      { type: "speech_end", speechId: 1, outcome: "held", spokenText: "" },
      false,
    ],
    [
      VoiceSessionEvent,
      { type: "error", reason: "zero-retention-unavailable", message: "x" },
      true,
    ],
    [VoiceSayInput, { text: "Done." }, true],
    [VoiceSayInput, { text: "" }, false],
    [VoiceSayInput, { text: "Done.", priority: "urgent" }, false],
    [
      VoiceConversationGrant,
      { id: "g1", destination: { kind: "elevenlabs", environmentId: "env-1" } },
      true,
    ],
    [
      VoiceConversationGrant,
      { id: "g1", destination: { kind: "environment", environmentId: "env-1" } },
      false,
    ],
    [ExecutionEnvironmentCapabilities, { voiceConversation: true }, true],
    [VoiceWatchInput, { action: "list" }, true],
    [ServerSettingsPatch, { voiceWatchdogThreadId: null }, true],
    [ServerSettingsPatch, { elevenLabs: { textToSpeechModel: "eleven_v4_turbo" } }, true],
    [VoiceHealthReport, { checkedAt: "2026-01-01T00:00:00.000Z", findings: [], ongoing: 0 }, true],
    [
      VoiceHealthReport,
      {
        checkedAt: "2026-01-01T00:00:00.000Z",
        findings: [{ key: "k", kind: "slow", threadId: null, summary: "s", since: "x" }],
        ongoing: 0,
      },
      false,
    ],
    [VoiceWatchInput, { action: "follow", threadId: "t1" }, false],
    [
      ServerSettingsPatch,
      { voiceWatchedThreadIds: Array.from({ length: 20 }, (_, i) => `t${i}`) },
      true,
    ],
    [
      ServerSettingsPatch,
      { voiceWatchedThreadIds: Array.from({ length: 21 }, (_, i) => `t${i}`) },
      false,
    ],
    [
      VoiceRealtimeCommand,
      {
        type: "submit",
        operationId: "op_1",
        threadId: "t1",
        text: "Check the status.",
        modelSelection: {
          instanceId: "claude-work",
          model: "claude-sonnet-4-6",
          options: [{ id: "reasoningEffort", value: "high" }],
        },
      },
      true,
    ],
    [
      VoiceRealtimeCommand,
      {
        type: "submit",
        operationId: "op_2",
        threadId: "t1",
        text: "Check the status.",
        modelSelection: { instanceId: "claude-work", model: "" },
      },
      false,
    ],
    [
      VoiceRealtimeCommand,
      { type: "speak", resultId: "voice-result:run-1", text: "Build passed." },
      true,
    ],
    [VoiceRealtimeCommand, { type: "speak", resultId: "", text: "Build passed." }, false],
    [VoiceRealtimeCommand, { type: "set-voice", voice: "Aoede" }, true],
    [VoiceRealtimeCommand, { type: "set-voice", voice: "" }, true],
    [VoiceRealtimeCommand, { type: "set-voice", voice: "UnknownVoice" }, false],
    [
      VoiceRealtimeEvent,
      {
        type: "room-ready",
        url: "wss://cto.livekit.cloud",
        token: "jwt-token",
        threadId: "t1",
        inputTrack: "t3-voice-input",
        outputTrack: "t3-voice-output",
      },
      true,
    ],
    [
      VoiceRealtimeEvent,
      {
        type: "room-ready",
        url: "wss://evil.example",
        token: "jwt-token",
        threadId: "t1",
        inputTrack: "t3-voice-input",
        outputTrack: "t3-voice-output",
      },
      false,
    ],
    [
      VoiceRealtimeEvent,
      {
        type: "provider-event",
        event: { type: "t3.playback.drained", response_id: "resp-1", confirmed: true },
      },
      true,
    ],
    [VoiceRealtimeEvent, { type: "provider-end", cause: "provider-idle-timeout" }, true],
    [VoiceRealtimeEvent, { type: "provider-end", cause: "unknown-cause" }, false],
  ] as const)("%# decodes as expected", (schema, value, accepted) => {
    expect(ok(schema, value)).toBe(accepted);
  });

  it("tags speech audio with the speech it belongs to", () => {
    const frame = encodeVoiceSessionAudioFrame(300, new Uint8Array([9, 8]));
    expect(decodeVoiceSessionAudioFrame(frame)).toEqual({
      speechId: 300,
      pcm: new Uint8Array([9, 8]),
    });
    expect(decodeVoiceSessionAudioFrame(new Uint8Array(3))).toBeUndefined();
  });
});
