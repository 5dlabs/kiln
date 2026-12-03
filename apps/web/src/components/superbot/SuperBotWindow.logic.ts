import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import type { VoiceConversationSnapshot } from "../../speech/voiceConversation";

export type SuperBotVoiceControl =
  | { readonly kind: "dock" }
  | { readonly kind: "switch"; readonly from: string }
  | { readonly kind: "switch-after-connect"; readonly from: string }
  | { readonly kind: "other-environment"; readonly environmentId: EnvironmentId }
  | { readonly kind: "voice-thread-session" };

/**
 * What the Super Bot voice control offers for the selected chat. Only a same-environment Realtime
 * session can move to another chat: starting a new session ends any other running session.
 */
export function superBotVoiceControl(
  conversation: VoiceConversationSnapshot | null,
  target: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId },
): SuperBotVoiceControl {
  if (!conversation || (conversation.phase !== "live" && conversation.phase !== "connecting"))
    return { kind: "dock" };
  if (conversation.environmentId !== target.environmentId)
    return { kind: "other-environment", environmentId: conversation.environmentId };
  const current = conversation.realtimeTarget;
  if (!current) return { kind: "voice-thread-session" };
  if (current.threadId === target.threadId) return { kind: "dock" };
  // The Realtime connection drops a select sent before it is open.
  return conversation.phase === "live"
    ? { kind: "switch", from: current.title }
    : { kind: "switch-after-connect", from: current.title };
}
