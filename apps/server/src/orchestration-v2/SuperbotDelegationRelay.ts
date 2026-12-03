import {
  CommandId,
  MessageId,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2Notification,
  type OrchestrationV2Run,
  type RunId,
  type ThreadId,
} from "@t3tools/contracts";
import { subagentResultForRun } from "@t3tools/provider-core/server/subagentProjection";
import { formatThreadLink } from "@t3tools/shared/threadLinks";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import { looksLikeSecret } from "../memory/secretFilter.ts";
import { forkParked } from "../serverActivation.ts";
import { isConfiguredSuperbotThreadId } from "@t3tools/shared/superbotTaskPicker";
import * as ServerSettings from "../serverSettings.ts";
import * as CommandReceiptStore from "./CommandReceiptStore.ts";
import * as EventSink from "./EventSink.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";

const MAX_RESULT_CHARS = 4_000;
const RELAY_CURSOR = "superbot-delegation-relay";

export const SUPERBOT_DELEGATION_RETURN_MESSAGE_PREFIX = "message:superbot-delegation-return:";
export const SUPERBOT_DELEGATION_RETURN_COMMAND_PREFIX = "server:superbot-delegation-return:";

export const superbotDelegationReturnCommandId = (
  sourceThreadId: ThreadId,
  runId: RunId,
): CommandId =>
  CommandId.make(`${SUPERBOT_DELEGATION_RETURN_COMMAND_PREFIX}${sourceThreadId}:${runId}`);

export const superbotDelegationReturnMessageId = (
  sourceThreadId: ThreadId,
  runId: RunId,
): MessageId =>
  MessageId.make(`${SUPERBOT_DELEGATION_RETURN_MESSAGE_PREFIX}${sourceThreadId}:${runId}`);

const OUTCOMES: Partial<
  Record<OrchestrationV2Run["status"], OrchestrationV2Notification["outcome"]>
> = {
  completed: "completed",
  failed: "failed",
  cancelled: "cancelled",
  interrupted: "cancelled",
};

const REPORT_ONLY =
  "Report this delegated task outcome directly to the user in first person and include the source-thread link. Do not reply to or mutate that task thread again unless the user explicitly asks.";

function sanitizeResultText(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return "";
  if (looksLikeSecret(trimmed)) return "[redacted]";
  const chars = Array.from(trimmed);
  if (chars.length <= MAX_RESULT_CHARS) return trimmed;
  return `${chars.slice(0, MAX_RESULT_CHARS).join("")}\nOpen the source link for the full result.`;
}

export class SuperbotDelegationRelay extends Context.Service<
  SuperbotDelegationRelay,
  {
    readonly start: () => Effect.Effect<void, never, Scope.Scope>;
    /** Handles one domain event and delivers delegated regular-thread completions/failures exactly once. */
    readonly handle: (event: OrchestrationV2DomainEvent) => Effect.Effect<void>;
  }
>()("t3/orchestration-v2/SuperbotDelegationRelay") {}

const make = Effect.gen(function* () {
  const engine = yield* Orchestrator.OrchestratorV2;
  const events = yield* EventSink.EventSinkV2;
  const receipts = yield* CommandReceiptStore.CommandReceiptStoreV2;
  const sql = yield* SqlClient.SqlClient;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const settings = yield* ServerSettings.ServerSettingsService;
  const environmentId = yield* (yield* ServerEnvironment.ServerEnvironmentIdentity)
    .getEnvironmentId;

  const isOriginatingSuperThread = Effect.fnUntraced(function* (senderThreadId: ThreadId) {
    const current = yield* settings.getSettings;
    if (!isConfiguredSuperbotThreadId(current, senderThreadId)) {
      return false;
    }
    const originating = yield* projections
      .getThread(senderThreadId)
      .pipe(Effect.orElseSucceed(() => null));
    return (
      originating !== null && originating.deletedAt === null && originating.archivedAt === null
    );
  });

  const onRunEnded = Effect.fnUntraced(function* (
    event: Extract<OrchestrationV2DomainEvent, { type: "run.updated" }>,
  ) {
    const outcome = OUTCOMES[event.payload.status];
    if (outcome === undefined) return;
    const run = event.payload;
    if (
      run.userMessageId?.startsWith(SUPERBOT_DELEGATION_RETURN_MESSAGE_PREFIX) ||
      run.userMessageId?.startsWith("message:voice-watch:")
    ) {
      return;
    }

    // If a restart continuation is pending, wait for the continuation run to settle.
    if (yield* engine.restartContinuationPending(run)) return;

    const sourceThread = yield* projections
      .getThread(event.threadId)
      .pipe(Effect.orElseSucceed(() => null));
    if (
      sourceThread === null ||
      sourceThread.deletedAt !== null ||
      // Subagent threads already have their own dedicated parent completion delivery path.
      sourceThread.lineage.relationshipToParent === "subagent"
    ) {
      return;
    }

    const records = yield* projections.getThreadRecords(
      event.threadId,
      ["messages", "turnItems", "providerTurns"],
      {
        messageRunIds: [run.id],
        turnItemRunId: run.id,
        turnItemTypes: ["assistant_message", "error"],
        providerTurnAttemptIds: run.activeAttemptId === null ? [] : [run.activeAttemptId],
      },
    );
    const asked =
      records.messages.find((message) => message.id === run.userMessageId) ??
      (yield* projections.getRunMessage(event.threadId, run.id));

    // Only explicit, separately authored MCP inter-thread delegations trigger a return.
    if (
      asked === undefined ||
      asked.createdBy !== "agent" ||
      asked.creationSource !== "mcp" ||
      asked.senderThreadId === undefined ||
      asked.senderThreadId === sourceThread.id ||
      asked.text.trimStart().startsWith("/compact")
    ) {
      return;
    }

    const originatingThreadId = asked.senderThreadId;
    if (!(yield* isOriginatingSuperThread(originatingThreadId))) {
      return;
    }

    const commandId = superbotDelegationReturnCommandId(sourceThread.id, run.id);
    const existingReceipt = yield* receipts
      .getByCommandId(commandId)
      .pipe(Effect.orElseSucceed(() => Option.none()));
    if (Option.isSome(existingReceipt) && existingReceipt.value.status === "accepted") {
      return;
    }

    const title = sourceThread.title.trim() || "Untitled thread";
    const link = formatThreadLink({ environmentId, threadId: sourceThread.id }, title);
    const { text: rawResult } = subagentResultForRun(records, run);
    const shown = sanitizeResultText(rawResult);
    const failureNote =
      run.status === "failed" && shown.length === 0 ? "(run failed without an error message)" : "";
    const body = shown || failureNote || "(no final message)";

    const messageText = [
      `Delegated task [${run.status}]: ${link}`,
      `Source thread: ${sourceThread.id} (${title})`,
      `Run: ${run.id}`,
      body,
      "",
      REPORT_ONLY,
    ].join("\n");

    yield* engine.dispatch({
      type: "message.dispatch",
      commandId,
      threadId: originatingThreadId,
      messageId: superbotDelegationReturnMessageId(sourceThread.id, run.id),
      senderThreadId: sourceThread.id,
      text: messageText,
      notification: {
        source: { kind: "system" },
        outcome,
        summary: `Delegated task "${title}" ${run.status}`,
      },
      attachments: [],
      dispatchMode: { type: "queue_after_active" },
      createdBy: "agent",
      creationSource: "server",
    });
  });

  const handle: SuperbotDelegationRelay["Service"]["handle"] = Effect.fnUntraced(
    function* (event) {
      if (event.type === "run.updated") {
        yield* onRunEnded(event);
      }
    },
    (effect, event) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("superbot delegation return relay failed", {
            threadId: event.threadId,
            cause,
          }),
        ),
      ),
  );

  const saveCursor = Effect.fn("SuperbotDelegationRelay.saveCursor")(function* (sequence: number) {
    const now = yield* DateTime.now;
    yield* sql`
      INSERT INTO orchestration_v2_projection_metadata
        (projection_name, schema_version, last_sequence, updated_at)
      VALUES (${RELAY_CURSOR}, 1, ${sequence}, ${DateTime.formatIso(now)})
      ON CONFLICT (projection_name) DO UPDATE SET
        last_sequence = MAX(last_sequence, excluded.last_sequence),
        updated_at = excluded.updated_at
    `;
  });

  const canRelay = (event: OrchestrationV2DomainEvent): boolean =>
    event.type === "run.updated" &&
    OUTCOMES[event.payload.status] !== undefined &&
    !event.payload.userMessageId?.startsWith(SUPERBOT_DELEGATION_RETURN_MESSAGE_PREFIX) &&
    !event.payload.userMessageId?.startsWith("message:voice-watch:");

  const start: SuperbotDelegationRelay["Service"]["start"] = () =>
    forkParked(
      Effect.gen(function* () {
        const [cursor] = yield* sql<{ readonly last_sequence: number }>`
          SELECT last_sequence FROM orchestration_v2_projection_metadata
          WHERE projection_name = ${RELAY_CURSOR}
        `;
        const afterSequence = cursor?.last_sequence ?? (yield* events.latestSequence());
        if (cursor === undefined) yield* saveCursor(afterSequence);
        yield* events
          .stream({ afterSequence })
          .pipe(
            Stream.runForEachArray((batch) =>
              Effect.forEach(
                batch,
                ({ event }) => (canRelay(event) ? handle(event) : Effect.void),
                { discard: true },
              ).pipe(Effect.andThen(saveCursor(batch[batch.length - 1]!.sequence))),
            ),
          );
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("superbot delegation relay event stream failed", { cause }),
        ),
      ),
    );

  return SuperbotDelegationRelay.of({ start, handle });
});

export const layer = Layer.effect(SuperbotDelegationRelay, make);
