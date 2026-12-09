import {
  VOICE_UTTERANCE_PREFIX,
  type EnvironmentId,
  type MessageId,
  type OrchestrationV2Actor,
  type OrchestrationV2CreationSource,
  type OrchestrationV2IdleCompaction,
  type OrchestrationV2LinkedSender,
  type OrchestrationV2Notification,
  type RunId,
  type ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

export const SUPERBOT_DELEGATION_RETURN_ID_PREFIX = "message:superbot-delegation-return:";
export const SUPERBOT_VOICE_WATCH_ID_PREFIX = "message:voice-watch:";
const DEFAULT_SUPERBOT_CONVERSATION_MAX_ENTRIES = 40;
const DEFAULT_SUPERBOT_ACTIVITY_MAX_ITEMS = 40;

/**
 * Execution/tool turn-item types whose presence on a run marks that run as tool-bearing.
 * Tool-bearing assistant reports stay in the execution thread unless paired with an
 * explicit purpose-built `superbotConversation` conversational summary.
 */
export const SUPERBOT_EXECUTION_TURN_ITEM_TYPES: ReadonlySet<string> = new Set([
  "command_execution",
  "file_change",
  "file_search",
  "web_search",
  "dynamic_tool",
  "subagent",
  "checkpoint",
  "approval_request",
  "error",
  "reasoning",
  "proposed_plan",
  "todo_list",
  "user_input_request",
  "compaction",
  "handoff",
  "fork",
  "thread_created",
  "secret_request",
  "link_request",
]);

/** Immutable environment/thread/label provenance captured at message time. */
export interface SuperbotCapturedProvenance {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly label: string;
  readonly messageId?: MessageId | undefined;
  readonly runId?: RunId | null | undefined;
  readonly capturedAt: string;
}

/**
 * Optional backend protocol extension for explicit, purpose-built conversational handoffs
 * and readable T3Bot replies. Designed to be attached to `OrchestrationV2ConversationMessage`
 * in a follow-up backend pass without changing the shared desktop/mobile projection boundary.
 */
export interface SuperbotConversationAttributionRecord {
  readonly version: 1;
  readonly kind: "superbot_to_t3bot" | "t3bot_reply";
  /** Purpose-built, human-readable conversational text (never a raw tool/execution dump). */
  readonly text: string;
  readonly source: SuperbotCapturedProvenance;
  readonly target?: SuperbotCapturedProvenance | undefined;
  readonly executionMessageId?: MessageId | undefined;
  readonly executionRunId?: RunId | null | undefined;
}

export type SuperbotConversationSpeaker = "human" | "superbot" | "t3bot";

export type SuperbotConversationEntryKind =
  | "human"
  | "superbot"
  | "superbot_to_t3bot"
  | "t3bot_reply";

export type SuperbotConversationEntryStatus = "streaming" | "final" | "interrupted";

export interface SuperbotConversationEntry {
  readonly id: string;
  readonly speaker: SuperbotConversationSpeaker;
  readonly kind: SuperbotConversationEntryKind;
  readonly speakerLabel: string;
  readonly text: string;
  readonly status: SuperbotConversationEntryStatus;
  readonly source: "durable" | "live_voice";
  readonly createdAt: string;
  readonly provenance: SuperbotCapturedProvenance;
  readonly targetProvenance?: SuperbotCapturedProvenance | undefined;
}

export type SuperbotWithheldReason =
  | "system_or_notification_dump"
  | "workflow_or_compaction"
  | "tool_bearing_run"
  | "commentary_phase"
  | "raw_execution_output"
  | "non_superbot_origin";

export interface SuperbotWithheldEntry {
  readonly id: string;
  readonly reason: SuperbotWithheldReason;
  readonly provenance: SuperbotCapturedProvenance;
}

/** Minimal message shape shared by desktop and mobile thread projections. */
export interface SuperbotProjectionSourceMessage {
  readonly id: MessageId | string;
  readonly role: "user" | "assistant" | "system";
  readonly text: string;
  readonly streaming: boolean;
  readonly runId?: RunId | null | undefined;
  readonly createdBy?: OrchestrationV2Actor | undefined;
  readonly creationSource?: OrchestrationV2CreationSource | undefined;
  readonly senderThreadId?: ThreadId | undefined;
  readonly linkedSender?: OrchestrationV2LinkedSender | undefined;
  readonly notification?: Pick<OrchestrationV2Notification, "summary"> | undefined;
  readonly delegatedCompletion?: unknown;
  readonly idleCompaction?: OrchestrationV2IdleCompaction | undefined;
  readonly workflowScript?: boolean | undefined;
  readonly createdAt?: DateTime.Utc | string | undefined;
  /** Optional explicit flag when caller already determined the message's run executed tools. */
  readonly hasToolActivity?: boolean | undefined;
  /** Optional explicit purpose-built conversational handoff/reply attribution. */
  readonly superbotConversation?: SuperbotConversationAttributionRecord | undefined;
}

/** Minimal turn-item shape from `OrchestrationV2ThreadProjection.visibleTurnItems`. */
export interface SuperbotProjectionTurnItemLike {
  readonly item: {
    readonly type: string;
    readonly runId?: RunId | null | undefined;
    readonly messageId?: MessageId | string | undefined;
    readonly phase?: string | undefined;
  };
}

export interface SuperbotThreadInput {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly label?: string | undefined;
  readonly messages: ReadonlyArray<SuperbotProjectionSourceMessage>;
  readonly visibleTurnItems?: ReadonlyArray<SuperbotProjectionTurnItemLike> | undefined;
}

export interface SuperbotTaskThreadInput {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly label: string;
  readonly messages: ReadonlyArray<SuperbotProjectionSourceMessage>;
  readonly visibleTurnItems?: ReadonlyArray<SuperbotProjectionTurnItemLike> | undefined;
}

export interface SuperbotLiveVoiceTurnInput {
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly text: string;
  readonly final: boolean;
  readonly createdAt?: string | undefined;
}

export interface ProjectSuperbotThreeSpeakerInput {
  readonly superbotThread: SuperbotThreadInput | null;
  readonly taskThreads?: ReadonlyArray<SuperbotTaskThreadInput> | undefined;
  /**
   * Previously projected durable entries from the same Superbot conversation so changing
   * the selected task preserves earlier T3Bot attribution without relabeling or dropping turns.
   */
  readonly priorEntries?: ReadonlyArray<SuperbotConversationEntry> | undefined;
  readonly voiceTargetsSuperbot?: boolean | undefined;
  readonly liveVoiceTurns?: ReadonlyArray<SuperbotLiveVoiceTurnInput> | undefined;
  readonly provisionalHeard?: string | null | undefined;
  readonly heardFinal?: boolean | undefined;
  readonly maxEntries?: number | undefined;
}

export interface SuperbotThreeSpeakerProjection {
  /** Superbot conversation scope (`${environmentId}:${threadId}`) or null when uninitialized. */
  readonly conversationScopeKey: string | null;
  readonly entries: ReadonlyArray<SuperbotConversationEntry>;
  /** Durable entries only (excluding transient live voice turns), suitable for feeding back as `priorEntries`. */
  readonly durableEntries: ReadonlyArray<SuperbotConversationEntry>;
  readonly withheld: ReadonlyArray<SuperbotWithheldEntry>;
}

export type SuperbotTaskActivitySpeakerKind =
  | "user"
  | "superbot_delegated"
  | "delegated"
  | "assistant";

export interface SuperbotTaskActivityItem {
  /** Deterministic key (`activity:${environmentId}:${threadId}:${messageId}`) for in-place streaming updates. */
  readonly id: string;
  readonly messageId: string;
  readonly speakerKind: SuperbotTaskActivitySpeakerKind;
  readonly speakerLabel: string;
  readonly text: string;
  readonly streaming: boolean;
  readonly createdAt: string;
  readonly provenance: SuperbotCapturedProvenance;
}

export interface SuperbotReadOnlyTaskActivityProjection {
  readonly visible: boolean;
  readonly threadId: ThreadId | null;
  readonly environmentId: EnvironmentId | null;
  readonly threadLabel: string | null;
  readonly items: ReadonlyArray<SuperbotTaskActivityItem>;
  readonly totalCount: number;
}

const KIND_ORDER: Record<SuperbotConversationEntryKind, number> = {
  human: 0,
  superbot: 1,
  superbot_to_t3bot: 2,
  t3bot_reply: 3,
};

export function stripSuperbotVoicePrefix(text: string): string {
  const trimmed = text.trim();
  if (trimmed.startsWith(VOICE_UTTERANCE_PREFIX)) {
    return trimmed.slice(VOICE_UTTERANCE_PREFIX.length).trim();
  }
  return trimmed;
}

function toIsoTimestamp(value: DateTime.Utc | string | undefined, fallbackOrder: number): string {
  if (typeof value === "string" && value.trim().length > 0) {
    return value.trim();
  }
  if (value !== undefined && typeof value !== "string") {
    return DateTime.formatIso(value);
  }
  // Deterministic epoch-relative fallback for synthetic messages without createdAt.
  return DateTime.formatIso(DateTime.makeUnsafe(fallbackOrder * 1_000));
}

function parseTimestampMs(iso: string): number {
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : 0;
}

function sanitizeLabel(label: string | undefined, fallback: string): string {
  const trimmed = label?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : fallback;
}

function isInternalWorkflowOrCompaction(message: SuperbotProjectionSourceMessage): boolean {
  if (message.workflowScript === true) return true;
  if (message.idleCompaction !== undefined) return true;
  const trimmed = message.text.trimStart();
  if (trimmed === "/compact" || trimmed.startsWith("/compact ")) return true;
  return false;
}

function isSystemOrNotificationDump(message: SuperbotProjectionSourceMessage): boolean {
  if (message.role === "system") return true;
  if (message.notification !== undefined) return true;
  if (message.delegatedCompletion !== undefined) return true;
  if (message.createdBy === "agent" && message.creationSource === "server") return true;
  if (
    typeof message.id === "string" &&
    (message.id.startsWith(SUPERBOT_DELEGATION_RETURN_ID_PREFIX) ||
      message.id.startsWith(SUPERBOT_VOICE_WATCH_ID_PREFIX))
  ) {
    return true;
  }
  return false;
}

/**
 * Whole-message safety gate for un-summarized T3Bot/handoff messages only (never applied to Human text).
 * Never rewrites text; withholds the entire message if it contains raw execution/diff/log artifacts.
 */
function containsUnsummarizedExecutionArtifact(text: string): boolean {
  if (text.includes("```")) return true;
  if (/^diff --git\s/m.test(text) || /^@@\s-\d+/m.test(text)) return true;
  if (/^\s+at\s+\S+\s+\([^)]+:\d+:\d+\)/m.test(text)) return true;
  if (
    /^(?:Delegated task \[|Source thread:\s|Run:\s*run:|Exit code:\s*-?\d+|Command:\s)/m.test(text)
  ) {
    return true;
  }
  if (/^<\s*(?:t3_context|tool_call|tool_result|system_reminder)\b/im.test(text)) return true;
  // Raw local filesystem paths or shell prompt lines in un-summarized bot execution output.
  if (/(?:^|\s)(?:\/Users\/|\/home\/|\/var\/|\/tmp\/|\/etc\/|[A-Za-z]:\\)\S+/m.test(text)) {
    return true;
  }
  if (/^\$\s+\S+/m.test(text)) return true;
  return false;
}

function inspectTurnItems(items: ReadonlyArray<SuperbotProjectionTurnItemLike> | undefined): {
  readonly toolBearingRunIds: ReadonlySet<string>;
  readonly commentaryMessageIds: ReadonlySet<string>;
} {
  const toolBearingRunIds = new Set<string>();
  const commentaryMessageIds = new Set<string>();
  if (!items || items.length === 0) {
    return { toolBearingRunIds, commentaryMessageIds };
  }
  for (const projected of items) {
    const item = projected.item;
    if (
      item.type === "assistant_message" &&
      item.phase === "commentary" &&
      typeof item.messageId === "string"
    ) {
      commentaryMessageIds.add(item.messageId);
      continue;
    }
    if (
      SUPERBOT_EXECUTION_TURN_ITEM_TYPES.has(item.type) &&
      typeof item.runId === "string" &&
      item.runId.length > 0
    ) {
      toolBearingRunIds.add(item.runId);
    }
  }
  return { toolBearingRunIds, commentaryMessageIds };
}

function formatHandoffSpeakerLabel(targetLabel: string): string {
  return `Kilne → ${targetLabel}`;
}

function formatT3BotSpeakerLabel(sourceLabel: string): string {
  return `T3Bot · ${sourceLabel}`;
}

interface SortableEntry {
  readonly entry: SuperbotConversationEntry;
  readonly createdAtMs: number;
  readonly sourceOrder: number;
}

function projectExplicitAttribution(input: {
  readonly record: SuperbotConversationAttributionRecord;
  readonly message: SuperbotProjectionSourceMessage;
  readonly defaultCreatedAt: string;
}): SuperbotConversationEntry | null {
  const text = input.record.text.trim();
  if (text.length === 0) return null;
  const capturedAt = input.record.source.capturedAt || input.defaultCreatedAt;
  if (input.record.kind === "superbot_to_t3bot") {
    const target = input.record.target ?? input.record.source;
    const targetLabel = sanitizeLabel(target.label, "Task");
    const canonicalMsgId = input.record.executionMessageId ?? input.message.id;
    return {
      id: `handoff:${target.environmentId}:${target.threadId}:${canonicalMsgId}`,
      speaker: "superbot",
      kind: "superbot_to_t3bot",
      speakerLabel: formatHandoffSpeakerLabel(targetLabel),
      text,
      status: input.message.streaming ? "streaming" : "final",
      source: "durable",
      createdAt: capturedAt,
      provenance: {
        ...input.record.source,
        label: sanitizeLabel(input.record.source.label, "Kilne"),
        capturedAt,
      },
      targetProvenance: {
        ...target,
        label: targetLabel,
        capturedAt,
      },
    };
  }

  const sourceLabel = sanitizeLabel(input.record.source.label, "Task");
  const canonicalMsgId = input.record.executionMessageId ?? input.message.id;
  return {
    id: `t3bot:${input.record.source.environmentId}:${input.record.source.threadId}:${canonicalMsgId}`,
    speaker: "t3bot",
    kind: "t3bot_reply",
    speakerLabel: formatT3BotSpeakerLabel(sourceLabel),
    text,
    status: input.message.streaming ? "streaming" : "final",
    source: "durable",
    createdAt: capturedAt,
    provenance: {
      ...input.record.source,
      label: sourceLabel,
      capturedAt,
    },
  };
}

function isSuperbotOriginatedHandoffMessage(
  message: SuperbotProjectionSourceMessage,
  superbotThreadId: ThreadId,
): boolean {
  if (message.role !== "user") return false;
  if (message.senderThreadId !== undefined) {
    return message.senderThreadId === superbotThreadId;
  }
  if (message.linkedSender !== undefined) {
    return message.linkedSender.threadId === superbotThreadId;
  }
  return message.createdBy === "agent" && message.creationSource === "mcp";
}

function dedupeKeyFor(speaker: SuperbotConversationSpeaker, text: string): string {
  return `${speaker}:${stripSuperbotVoicePrefix(text)}`;
}

/**
 * Shared desktop + mobile three-speaker conversation projection (Human, Superbot, T3Bot).
 * Preserves Human text verbatim, filters raw/tool output by origin/turn-item provenance, and retains captured attribution across task switches.
 */
export function projectSuperbotThreeSpeakerConversation(
  input: ProjectSuperbotThreeSpeakerInput,
): SuperbotThreeSpeakerProjection {
  const maxEntries = input.maxEntries ?? DEFAULT_SUPERBOT_CONVERSATION_MAX_ENTRIES;
  const superbotThread = input.superbotThread;
  const conversationScopeKey =
    superbotThread !== null ? `${superbotThread.environmentId}:${superbotThread.threadId}` : null;

  const byId = new Map<string, SortableEntry>();
  const withheld: SuperbotWithheldEntry[] = [];
  let sourceOrderCounter = 0;

  const upsertDurable = (entry: SuperbotConversationEntry, preferExistingProvenance: boolean) => {
    const existing = byId.get(entry.id);
    if (existing && preferExistingProvenance) {
      // Preserve immutable captured attribution label & createdAt from when the message was first observed.
      const merged: SuperbotConversationEntry = {
        ...entry,
        speakerLabel: existing.entry.speakerLabel,
        createdAt: existing.entry.createdAt,
        provenance: existing.entry.provenance,
        ...(existing.entry.targetProvenance !== undefined
          ? { targetProvenance: existing.entry.targetProvenance }
          : {}),
      };
      byId.set(entry.id, {
        entry: merged,
        createdAtMs: existing.createdAtMs,
        sourceOrder: existing.sourceOrder,
      });
      return;
    }
    byId.set(entry.id, {
      entry,
      createdAtMs: parseTimestampMs(entry.createdAt),
      sourceOrder: existing ? existing.sourceOrder : sourceOrderCounter++,
    });
  };

  // Seed prior durable entries for this same Superbot conversation so switching task selection
  // retains earlier T3Bot attribution immutably.
  if (superbotThread !== null && input.priorEntries && input.priorEntries.length > 0) {
    for (const prior of input.priorEntries) {
      if (prior.source !== "durable") continue;
      // Only retain prior entries that belong to the active Superbot conversation's environment.
      if (prior.provenance.environmentId !== superbotThread.environmentId) continue;
      if (
        (prior.kind === "human" || prior.kind === "superbot") &&
        prior.provenance.threadId !== superbotThread.threadId
      ) {
        continue;
      }
      upsertDurable(prior, false);
    }
  }

  // 1. Project durable Superbot thread messages (Human, Superbot, and any explicit backend attribution records).
  if (superbotThread !== null) {
    const { commentaryMessageIds } = inspectTurnItems(superbotThread.visibleTurnItems);
    const superbotLabel = sanitizeLabel(superbotThread.label, "Kilne");

    for (let index = 0; index < superbotThread.messages.length; index++) {
      const message = superbotThread.messages[index]!;
      const createdAt = toIsoTimestamp(message.createdAt, index + 1);
      const baseProvenance: SuperbotCapturedProvenance = {
        environmentId: superbotThread.environmentId,
        threadId: superbotThread.threadId,
        label: message.role === "user" ? "You" : superbotLabel,
        messageId: message.id as MessageId,
        runId: message.runId ?? null,
        capturedAt: createdAt,
      };

      if (isInternalWorkflowOrCompaction(message)) {
        withheld.push({
          id: `withheld:${superbotThread.environmentId}:${superbotThread.threadId}:${message.id}`,
          reason: "workflow_or_compaction",
          provenance: baseProvenance,
        });
        continue;
      }

      if (message.superbotConversation !== undefined) {
        const attributed = projectExplicitAttribution({
          record: message.superbotConversation,
          message,
          defaultCreatedAt: createdAt,
        });
        if (attributed !== null) {
          upsertDurable(attributed, true);
        }
        continue;
      }

      if (isSystemOrNotificationDump(message)) {
        withheld.push({
          id: `withheld:${superbotThread.environmentId}:${superbotThread.threadId}:${message.id}`,
          reason: "system_or_notification_dump",
          provenance: baseProvenance,
        });
        continue;
      }

      if (message.role === "user") {
        // Preserve legitimate user-entered text verbatim; only remove the voice utterance prefix.
        const text = stripSuperbotVoicePrefix(message.text);
        if (text.length === 0) continue;
        upsertDurable(
          {
            id: `durable:${superbotThread.environmentId}:${superbotThread.threadId}:${message.id}`,
            speaker: "human",
            kind: "human",
            speakerLabel: "You",
            text,
            status: message.streaming ? "streaming" : "final",
            source: "durable",
            createdAt,
            provenance: baseProvenance,
          },
          true,
        );
        continue;
      }

      if (message.role === "assistant") {
        if (commentaryMessageIds.has(String(message.id))) {
          withheld.push({
            id: `withheld:${superbotThread.environmentId}:${superbotThread.threadId}:${message.id}`,
            reason: "commentary_phase",
            provenance: baseProvenance,
          });
          continue;
        }
        const text = message.text.trim();
        if (text.length === 0) continue;
        upsertDurable(
          {
            id: `durable:${superbotThread.environmentId}:${superbotThread.threadId}:${message.id}`,
            speaker: "superbot",
            kind: "superbot",
            speakerLabel: superbotLabel,
            text,
            status: message.streaming ? "streaming" : "final",
            source: "durable",
            createdAt,
            provenance: baseProvenance,
          },
          true,
        );
      }
    }
  }

  // 2. Project safe conversational handoffs & replies from observed/selected T3Bot threads.
  if (superbotThread !== null && input.taskThreads && input.taskThreads.length > 0) {
    for (const taskThread of input.taskThreads) {
      if (
        taskThread.environmentId === superbotThread.environmentId &&
        taskThread.threadId === superbotThread.threadId
      ) {
        continue;
      }
      const taskLabel = sanitizeLabel(taskThread.label, "Task");
      const { toolBearingRunIds, commentaryMessageIds } = inspectTurnItems(
        taskThread.visibleTurnItems,
      );
      const superbotOriginatedRunIds = new Set<string>();
      let sawRunlessSuperbotHandoff = false;

      for (let index = 0; index < taskThread.messages.length; index++) {
        const message = taskThread.messages[index]!;
        const createdAt = toIsoTimestamp(message.createdAt, 1_000 + index + 1);
        const taskProvenance: SuperbotCapturedProvenance = {
          environmentId: taskThread.environmentId,
          threadId: taskThread.threadId,
          label: taskLabel,
          messageId: message.id as MessageId,
          runId: message.runId ?? null,
          capturedAt: createdAt,
        };

        if (isInternalWorkflowOrCompaction(message)) {
          withheld.push({
            id: `withheld:${taskThread.environmentId}:${taskThread.threadId}:${message.id}`,
            reason: "workflow_or_compaction",
            provenance: taskProvenance,
          });
          continue;
        }

        if (message.superbotConversation !== undefined) {
          if (
            message.superbotConversation.kind === "superbot_to_t3bot" &&
            typeof message.runId === "string" &&
            message.runId.length > 0
          ) {
            superbotOriginatedRunIds.add(message.runId);
          }
          const attributed = projectExplicitAttribution({
            record: message.superbotConversation,
            message,
            defaultCreatedAt: createdAt,
          });
          if (attributed !== null) {
            upsertDurable(attributed, true);
          }
          continue;
        }

        if (isSystemOrNotificationDump(message)) {
          withheld.push({
            id: `withheld:${taskThread.environmentId}:${taskThread.threadId}:${message.id}`,
            reason: "system_or_notification_dump",
            provenance: taskProvenance,
          });
          continue;
        }

        if (message.role === "user") {
          if (!isSuperbotOriginatedHandoffMessage(message, superbotThread.threadId)) {
            withheld.push({
              id: `withheld:${taskThread.environmentId}:${taskThread.threadId}:${message.id}`,
              reason: "non_superbot_origin",
              provenance: taskProvenance,
            });
            continue;
          }
          if (typeof message.runId === "string" && message.runId.length > 0) {
            superbotOriginatedRunIds.add(message.runId);
          } else {
            sawRunlessSuperbotHandoff = true;
          }
          const text = message.text.trim();
          if (text.length === 0) continue;
          if (containsUnsummarizedExecutionArtifact(text)) {
            withheld.push({
              id: `withheld:${taskThread.environmentId}:${taskThread.threadId}:${message.id}`,
              reason: "raw_execution_output",
              provenance: taskProvenance,
            });
            continue;
          }
          upsertDurable(
            {
              id: `handoff:${taskThread.environmentId}:${taskThread.threadId}:${message.id}`,
              speaker: "superbot",
              kind: "superbot_to_t3bot",
              speakerLabel: formatHandoffSpeakerLabel(taskLabel),
              text,
              status: message.streaming ? "streaming" : "final",
              source: "durable",
              createdAt,
              provenance: {
                environmentId: superbotThread.environmentId,
                threadId: superbotThread.threadId,
                label: sanitizeLabel(superbotThread.label, "Kilne"),
                messageId: message.id as MessageId,
                runId: message.runId ?? null,
                capturedAt: createdAt,
              },
              targetProvenance: taskProvenance,
            },
            true,
          );
          continue;
        }

        if (message.role === "assistant") {
          const belongsToSuperbotRun =
            typeof message.runId === "string" && message.runId.length > 0
              ? superbotOriginatedRunIds.has(message.runId)
              : sawRunlessSuperbotHandoff;
          if (!belongsToSuperbotRun) {
            withheld.push({
              id: `withheld:${taskThread.environmentId}:${taskThread.threadId}:${message.id}`,
              reason: "non_superbot_origin",
              provenance: taskProvenance,
            });
            continue;
          }
          if (commentaryMessageIds.has(String(message.id))) {
            withheld.push({
              id: `withheld:${taskThread.environmentId}:${taskThread.threadId}:${message.id}`,
              reason: "commentary_phase",
              provenance: taskProvenance,
            });
            continue;
          }
          const runIsToolBearing =
            message.hasToolActivity === true ||
            (typeof message.runId === "string" &&
              message.runId.length > 0 &&
              toolBearingRunIds.has(message.runId));
          if (runIsToolBearing) {
            withheld.push({
              id: `withheld:${taskThread.environmentId}:${taskThread.threadId}:${message.id}`,
              reason: "tool_bearing_run",
              provenance: taskProvenance,
            });
            continue;
          }
          const text = message.text.trim();
          if (text.length === 0) continue;
          if (containsUnsummarizedExecutionArtifact(text)) {
            withheld.push({
              id: `withheld:${taskThread.environmentId}:${taskThread.threadId}:${message.id}`,
              reason: "raw_execution_output",
              provenance: taskProvenance,
            });
            continue;
          }
          upsertDurable(
            {
              id: `t3bot:${taskThread.environmentId}:${taskThread.threadId}:${message.id}`,
              speaker: "t3bot",
              kind: "t3bot_reply",
              speakerLabel: formatT3BotSpeakerLabel(taskLabel),
              text,
              status: message.streaming ? "streaming" : "final",
              source: "durable",
              createdAt,
              provenance: taskProvenance,
            },
            true,
          );
        }
      }
    }
  }

  // Sort durable entries chronologically with deterministic tie-breakers.
  const sortedDurable = Array.from(byId.values()).sort((left, right) => {
    if (left.createdAtMs !== right.createdAtMs) return left.createdAtMs - right.createdAtMs;
    const kindDiff = KIND_ORDER[left.entry.kind] - KIND_ORDER[right.entry.kind];
    if (kindDiff !== 0) return kindDiff;
    if (left.sourceOrder !== right.sourceOrder) return left.sourceOrder - right.sourceOrder;
    return left.entry.id < right.entry.id ? -1 : left.entry.id > right.entry.id ? 1 : 0;
  });

  const durableEntries = sortedDurable.map((item) => item.entry);
  const combined: SuperbotConversationEntry[] = [...durableEntries];

  // 3. Merge live voice turns & provisional heard with reconnect deduplication.
  if (input.voiceTargetsSuperbot === true) {
    const seenVoiceKeys = new Set<string>();
    for (const entry of durableEntries) {
      if (entry.kind === "human" || entry.kind === "superbot") {
        seenVoiceKeys.add(dedupeKeyFor(entry.speaker, entry.text));
      }
    }
    const lastDurableMs =
      sortedDurable.length > 0 ? sortedDurable[sortedDurable.length - 1]!.createdAtMs : 0;
    const superbotEnvId = superbotThread?.environmentId ?? ("env:live-voice" as EnvironmentId);
    const superbotId = superbotThread?.threadId ?? ("thread:live-voice" as ThreadId);
    const superbotLabel = sanitizeLabel(superbotThread?.label, "Kilne");

    const liveTurns = input.liveVoiceTurns ?? [];
    for (let index = 0; index < liveTurns.length; index++) {
      const turn = liveTurns[index]!;
      const normalized = stripSuperbotVoicePrefix(turn.text);
      if (normalized.length === 0) continue;
      const speaker: SuperbotConversationSpeaker = turn.role === "user" ? "human" : "superbot";
      const key = dedupeKeyFor(speaker, normalized);
      if (seenVoiceKeys.has(key)) continue;
      seenVoiceKeys.add(key);
      const createdAt =
        turn.createdAt && turn.createdAt.trim().length > 0
          ? turn.createdAt.trim()
          : DateTime.formatIso(DateTime.makeUnsafe(lastDurableMs + (index + 1) * 100));
      combined.push({
        id: `voice:${turn.id}`,
        speaker,
        kind: speaker === "human" ? "human" : "superbot",
        speakerLabel: speaker === "human" ? "You" : superbotLabel,
        text: normalized,
        status: turn.final ? "final" : "streaming",
        source: "live_voice",
        createdAt,
        provenance: {
          environmentId: superbotEnvId,
          threadId: superbotId,
          label: speaker === "human" ? "You" : superbotLabel,
          capturedAt: createdAt,
        },
      });
    }

    const provisional =
      !input.heardFinal && typeof input.provisionalHeard === "string"
        ? stripSuperbotVoicePrefix(input.provisionalHeard)
        : "";
    if (provisional.length > 0 && !seenVoiceKeys.has(dedupeKeyFor("human", provisional))) {
      const createdAt = DateTime.formatIso(
        DateTime.makeUnsafe(lastDurableMs + (liveTurns.length + 1) * 100),
      );
      combined.push({
        id: "voice:provisional-heard",
        speaker: "human",
        kind: "human",
        speakerLabel: "You",
        text: provisional,
        status: "streaming",
        source: "live_voice",
        createdAt,
        provenance: {
          environmentId: superbotEnvId,
          threadId: superbotId,
          label: "You",
          capturedAt: createdAt,
        },
      });
    }
  }

  const trimmedEntries =
    combined.length > maxEntries ? combined.slice(combined.length - maxEntries) : combined;
  const trimmedDurable =
    durableEntries.length > maxEntries
      ? durableEntries.slice(durableEntries.length - maxEntries)
      : durableEntries;

  return {
    conversationScopeKey,
    entries: trimmedEntries,
    durableEntries: trimmedDurable,
    withheld,
  };
}

/**
 * Projects optional, independently hideable read-only task activity for the selected T3Bot thread.
 * Shared across desktop's secondary read-only pane and mobile's hideable notification-style card strip.
 * Keys every item deterministically by `activity:${environmentId}:${threadId}:${messageId}` so
 * streaming items update in place without re-emitting per token.
 */
export function projectSuperbotReadOnlyTaskActivity(input: {
  readonly taskThread: SuperbotTaskThreadInput | null;
  readonly superbotThreadId: ThreadId | null;
  readonly visible: boolean;
  readonly maxItems?: number | undefined;
}): SuperbotReadOnlyTaskActivityProjection {
  const { taskThread, superbotThreadId, visible } = input;
  if (taskThread === null) {
    return {
      visible,
      threadId: null,
      environmentId: null,
      threadLabel: null,
      items: [],
      totalCount: 0,
    };
  }

  const maxItems = input.maxItems ?? DEFAULT_SUPERBOT_ACTIVITY_MAX_ITEMS;
  const threadLabel = sanitizeLabel(taskThread.label, "Task");
  const projected: SuperbotTaskActivityItem[] = [];

  for (let index = 0; index < taskThread.messages.length; index++) {
    const message = taskThread.messages[index]!;
    if (message.role !== "user" && message.role !== "assistant") continue;
    if (isInternalWorkflowOrCompaction(message)) continue;
    const text = message.text.trim();
    if (text.length === 0) continue;

    const createdAt = toIsoTimestamp(message.createdAt, index + 1);
    let speakerKind: SuperbotTaskActivitySpeakerKind;
    let speakerLabel: string;

    if (message.role === "assistant") {
      speakerKind = "assistant";
      speakerLabel = "Assistant";
    } else if (
      superbotThreadId !== null &&
      isSuperbotOriginatedHandoffMessage(message, superbotThreadId)
    ) {
      speakerKind = "superbot_delegated";
      speakerLabel = "Delegated";
    } else if (
      message.createdBy === "agent" &&
      (message.creationSource === "mcp" || message.senderThreadId !== undefined)
    ) {
      speakerKind = "delegated";
      speakerLabel = "Delegated";
    } else {
      speakerKind = "user";
      speakerLabel = "User";
    }

    projected.push({
      id: `activity:${taskThread.environmentId}:${taskThread.threadId}:${message.id}`,
      messageId: String(message.id),
      speakerKind,
      speakerLabel,
      text,
      streaming: message.streaming,
      createdAt,
      provenance: {
        environmentId: taskThread.environmentId,
        threadId: taskThread.threadId,
        label: threadLabel,
        messageId: message.id as MessageId,
        runId: message.runId ?? null,
        capturedAt: createdAt,
      },
    });
  }

  const totalCount = projected.length;
  const items = !visible
    ? []
    : totalCount > maxItems
      ? projected.slice(totalCount - maxItems)
      : projected;

  return {
    visible,
    threadId: taskThread.threadId,
    environmentId: taskThread.environmentId,
    threadLabel,
    items,
    totalCount,
  };
}
