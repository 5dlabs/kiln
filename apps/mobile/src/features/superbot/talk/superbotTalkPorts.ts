import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import {
  createMemoryRealtimeConversationStorage,
  openRealtimeConversationRecord,
} from "@t3tools/client-runtime/voice-conversation";
import { getEnvironmentNamedTalkSocketUrl } from "@t3tools/client-runtime/voice-input";
import { type EnvironmentId, type ThreadId, VOICE_REALTIME_PATH } from "@t3tools/contracts";
import { requestRecordingPermissionsAsync } from "expo-audio";

import { scopedThreadKey } from "../../../lib/scopedEntities";
import { uuidv4 } from "../../../lib/uuid";
import { runSpeech } from "../../voice-input/voiceDestination";
import { connectLiveKitTalkRoom } from "./liveKitTalkRoom";
import type { SuperbotTalkPorts } from "./superbotTalkConversation";

// The turn ledger lives for the app session, so a reconnect can recover a turn's reply.
const turnLedger = createMemoryRealtimeConversationStorage();

/**
 * The device's only credentials are the environment session and a one-use voice ticket; the
 * LiveKit token comes from the server per attempt, scoped to one room and microphone audio.
 */
export function createSuperbotTalkPorts(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  prepared: PreparedConnection,
): SuperbotTalkPorts {
  return {
    environmentId,
    requireNamedAgent: true,
    requestMicrophone: async () => (await requestRecordingPermissionsAsync()).granted,
    mediaSocketUrl: () =>
      runSpeech(getEnvironmentNamedTalkSocketUrl(prepared, VOICE_REALTIME_PATH)),
    connectRoom: connectLiveKitTalkRoom,
    record: openRealtimeConversationRecord(
      turnLedger,
      `superbot-talk.${scopedThreadKey(environmentId, threadId)}`,
      Date.now,
    ),
    newId: uuidv4,
  };
}
