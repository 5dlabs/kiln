import type { EnvironmentConnectionPresentation } from "@t3tools/client-runtime/connection";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  CommandId,
  MessageId,
  type ModelSelection,
  type OrchestrationMessageContext,
} from "@t3tools/contracts";

import type { QueuedThreadMessage } from "../../state/thread-outbox-model";

type TargetThread = Pick<EnvironmentThreadShell, "archivedAt" | "updatedAt">;

/** Unarchived chats, most recently updated first. */
export function superbotTargets<T extends TargetThread>(threads: ReadonlyArray<T>): T[] {
  return threads
    .filter((thread) => thread.archivedAt === null)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/** Why text cannot be sent to the target right now, or null when it can. */
export function superbotSendBlock(input: {
  readonly text: string;
  readonly connection: EnvironmentConnectionPresentation;
  readonly canOperate: boolean;
}): string | null {
  if (!input.canOperate) return "This device cannot start turns on that environment.";
  if (input.connection.phase !== "connected") return "The environment is not connected.";
  if (input.text.trim().length === 0) return "Type a message.";
  return null;
}

/**
 * Dispatches a Superbot message with `auto` mode so turns go straight in (steering an active turn
 * when supported rather than sitting behind a manual "Send now" queue).
 */
export function superbotQueuedMessage(input: {
  readonly thread: Pick<EnvironmentThreadShell, "environmentId" | "id">;
  readonly text: string;
  readonly context?: OrchestrationMessageContext | undefined;
  readonly modelSelection?: ModelSelection | undefined;
  readonly messageId: string;
  readonly commandId: string;
  readonly createdAt: string;
}): QueuedThreadMessage {
  return {
    environmentId: input.thread.environmentId,
    threadId: input.thread.id,
    messageId: MessageId.make(input.messageId),
    commandId: CommandId.make(input.commandId),
    text: input.text.trim(),
    ...(input.context ? { context: input.context } : {}),
    ...(input.modelSelection ? { modelSelection: input.modelSelection } : {}),
    attachments: [],
    dispatchMode: "auto",
    createdAt: input.createdAt,
  };
}
