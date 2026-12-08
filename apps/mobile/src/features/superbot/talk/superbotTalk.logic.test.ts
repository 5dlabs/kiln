import {
  INITIAL_VOICE_CONVERSATION_STATE,
  type VoiceConversationState,
} from "@t3tools/client-runtime/voice-conversation";
import { describe, expect, it } from "vite-plus/test";

import {
  SUPERBOT_TALK_STOPPED,
  superbotTalkBlock,
  superbotTalkPresentation,
  superbotTalkState,
} from "./superbotTalk.logic";

const engine = (patch: Partial<VoiceConversationState>): VoiceConversationState => ({
  ...INITIAL_VOICE_CONVERSATION_STATE,
  ...patch,
});
const speaking = { text: "Deploy is green.", priority: "reply" } as const;

describe("superbotTalkState", () => {
  it.each([
    ["connecting", engine({ phase: "connecting" }), "connecting"],
    ["live and quiet", engine({ phase: "live" }), "listening"],
    ["live with a reply playing", engine({ phase: "live", speaking }), "speaking"],
    [
      "live while the room reconnects",
      engine({ phase: "live", speaking, reconnecting: true }),
      "reconnecting",
    ],
    ["ended", engine({ phase: "ended" }), "stopped"],
  ] as const)("%s → %s", (_name, state, phase) => {
    expect(superbotTalkState(state).phase).toBe(phase);
  });

  it("keeps the engine's failure message", () => {
    expect(
      superbotTalkState(
        engine({
          phase: "failed",
          error: { reason: "connection", message: "The LiveKit voice room closed." },
        }),
      ),
    ).toEqual({ phase: "error", error: "The LiveKit voice room closed." });
  });
});

describe("superbotTalkPresentation", () => {
  it.each([
    [SUPERBOT_TALK_STOPPED, "Talk", "Talk to Chat A. Stopped"],
    [{ phase: "connecting", error: null }, "Stop", "Stop talking to Chat A. Connecting…"],
    [{ phase: "listening", error: null }, "Stop", "Stop talking to Chat A. Listening"],
    [{ phase: "speaking", error: null }, "Stop", "Stop talking to Chat A. Speaking"],
    [{ phase: "reconnecting", error: null }, "Stop", "Stop talking to Chat A. Reconnecting…"],
    [
      { phase: "error", error: "Microphone access is off." },
      "Talk",
      "Talk to Chat A. Error: Microphone access is off.",
    ],
  ] as const)("%o", (state, actionLabel, accessibilityLabel) => {
    expect(superbotTalkPresentation(state, "Chat A")).toEqual(
      expect.objectContaining({ actionLabel, accessibilityLabel }),
    );
  });
});

describe("superbotTalkBlock", () => {
  const ready = {
    connected: true,
    canOperate: true,
    canRead: true,
    serverRealtime: true,
    serverLiveKit: true,
    modelAvailable: true,
    nativeLiveKit: true,
    liveVerified: true,
  };

  it.each([
    ["no operate grant", { canOperate: false }, "This device can't start voice turns"],
    ["no read grant", { canRead: false }, "This device can't start voice turns"],
    ["auth before connection", { canRead: false, connected: false }, "can't start voice turns"],
    ["offline", { connected: false }, "not connected"],
    ["no realtime route", { serverRealtime: false }, "hosted LiveKit voice"],
    ["no LiveKit runtime", { serverLiveKit: false }, "hosted LiveKit voice"],
    [
      "no dedicated conversation",
      { hasDedicatedThread: false },
      "No dedicated Lens-Rig conversation",
    ],
    ["model unavailable", { modelAvailable: false }, "model isn't available"],
    ["old native build", { nativeLiveKit: false }, "newer Lens-Rig build"],
    [
      "dev preview without auth",
      { liveVerified: false, devLiveTalkOverride: true, canOperate: false },
      "can't start voice turns",
    ],
    ["not verified live", { liveVerified: false }, "verified on a real iPhone build"],
  ] as const)("%s", (_name, patch, message) => {
    expect(superbotTalkBlock({ ...ready, ...patch })).toContain(message);
  });

  it("allows the local dev preview before live verification", () => {
    expect(
      superbotTalkBlock({ ...ready, liveVerified: false, devLiveTalkOverride: true }),
    ).toBeNull();
  });

  it("allows Talk only when every requirement holds", () => {
    expect(superbotTalkBlock(ready)).toBeNull();
  });
});
