import { INITIAL_VOICE_CONVERSATION_STATE } from "@t3tools/client-runtime/voice-conversation";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import type { VoiceConversationSnapshot } from "../../speech/voiceConversation";
import { superBotVoiceControl } from "./SuperBotWindow.logic";

const mac = EnvironmentId.make("mac");
const remote = EnvironmentId.make("remote");
const chatA = ThreadId.make("a");
const chatB = ThreadId.make("b");

function voice(
  phase: VoiceConversationSnapshot["phase"],
  environmentId: EnvironmentId,
  realtimeThreadId?: ThreadId,
): VoiceConversationSnapshot {
  return {
    ...INITIAL_VOICE_CONVERSATION_STATE,
    phase,
    environmentId,
    acknowledged: false,
    ...(realtimeThreadId ? { realtimeTarget: { threadId: realtimeThreadId, title: "A" } } : {}),
  };
}

describe("superBotVoiceControl", () => {
  const selectB = { environmentId: mac, threadId: chatB };
  it.each([
    ["no conversation", null, { kind: "dock" }],
    ["ended conversation", voice("ended", mac, chatA), { kind: "dock" }],
    ["failed conversation", voice("failed", mac, chatA), { kind: "dock" }],
    ["live on the selected chat", voice("live", mac, chatB), { kind: "dock" }],
    ["connecting on the selected chat", voice("connecting", mac, chatB), { kind: "dock" }],
    ["live on A, B selected", voice("live", mac, chatA), { kind: "switch", from: "A" }],
    [
      "connecting on A, B selected",
      voice("connecting", mac, chatA),
      { kind: "switch-after-connect", from: "A" },
    ],
    [
      "live in another environment",
      voice("live", remote, chatA),
      { kind: "other-environment", environmentId: remote },
    ],
    [
      "connecting in another environment",
      voice("connecting", remote, chatB),
      { kind: "other-environment", environmentId: remote },
    ],
    ["standard voice-thread session", voice("live", mac), { kind: "voice-thread-session" }],
  ] as const)("%s", (_name, conversation, expected) => {
    expect(superBotVoiceControl(conversation, selectB)).toEqual(expected);
  });
});
