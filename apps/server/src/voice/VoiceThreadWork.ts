import {
  CommandId,
  MessageId,
  type ModelSelection,
  type OrchestrationMessageContext,
  type ProjectId,
  type RunId,
  type ThreadId,
  VOICE_MESSAGE_ID_PREFIX,
  VOICE_REALTIME_MESSAGE_ID_PREFIX,
  VOICE_UTTERANCE_PREFIX,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import type { ThreadManagementService } from "../orchestration-v2/ThreadManagementService.ts";

type Threads = Pick<
  ThreadManagementService["Service"],
  "dispatch" | "sendToThread" | "getProjectThreadRecords" | "awaitSteerSettled"
>;

/** Bind only after the T3 caller has been authorized for this local target. */
export function bindVoiceThreadWork(
  threads: Threads,
  target: { readonly projectId: ProjectId; readonly threadId: ThreadId },
) {
  const { projectId, threadId } = target;
  const operationKey = (operationId: string) =>
    `voice-work:${encodeURIComponent(threadId)}:${encodeURIComponent(operationId)}`;
  const operationMessageId = (operationId: string) =>
    MessageId.make(`${VOICE_REALTIME_MESSAGE_ID_PREFIX}${operationKey(operationId)}`);
  return {
    dispatchUtterance: Effect.fn("VoiceThreadWork.dispatchUtterance")(function* (
      operationId: string,
      text: string,
    ) {
      return yield* threads.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(`voice:${operationId}`),
        threadId,
        messageId: MessageId.make(`${VOICE_MESSAGE_ID_PREFIX}${operationId}`),
        text: `${VOICE_UTTERANCE_PREFIX}${text}`,
        attachments: [],
        createdBy: "user",
        creationSource: "web",
        deliveryIntent: "auto",
        dispatchMode: { type: "start_immediately" },
      });
    }),
    /**
     * A Realtime spoken turn: the user's own message in this chat, delivered as typing it would
     * be, so the chat's model answers with its whole context. Replays return the first receipt.
     */
    submit: Effect.fn("VoiceThreadWork.submit")(function* (
      operationId: string,
      text: string,
      modelSelection?: ModelSelection,
      mode: "auto" | "immediate" = "auto",
      context?: OrchestrationMessageContext,
    ) {
      const receipt = yield* threads.sendToThread({
        projectId,
        threadId,
        commandId: CommandId.make(operationKey(operationId)),
        messageId: operationMessageId(operationId),
        text: `${VOICE_UTTERANCE_PREFIX}${text}`,
        ...(context === undefined ? {} : { context }),
        attachments: [],
        ...(modelSelection === undefined ? {} : { modelSelection }),
        createdBy: "user",
        creationSource: "web",
        mode,
      });
      return {
        threadId,
        messageId: receipt.message.id,
        runId: receipt.run.id,
        status: receipt.run.status,
        delivery: receipt.delivery,
      };
    }),
    /** Until this resolves, the run that holds the turn's message is not final. */
    steerSettled: (operationId: string) =>
      threads.awaitSteerSettled(CommandId.make(operationKey(operationId))),
    recover: Effect.fn("VoiceThreadWork.recover")(function* (operationId: string) {
      const { messages } = yield* threads.getProjectThreadRecords(
        { projectId, threadId },
        ["messages"],
        { messageIds: [operationMessageId(operationId)] },
      );
      const message = messages[0];
      return message === undefined ? null : { runId: message.runId };
    }),
    status: Effect.fn("VoiceThreadWork.status")(function* (runId: RunId) {
      const { runs } = yield* threads.getProjectThreadRecords({ projectId, threadId }, ["runs"], {
        runIds: [runId],
      });
      const run = runs.find((candidate) => candidate.id === runId);
      return run === undefined ? null : { threadId, runId, status: run.status };
    }),
  };
}
