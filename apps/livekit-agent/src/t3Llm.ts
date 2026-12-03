import { DEFAULT_API_CONNECT_OPTIONS, llm, type APIConnectOptions } from "@livekit/agents";
import {
  ACK_MARKER,
  RESULT_MARKER,
  encodePlanSegment,
  encodeProgressSegment,
} from "./geminiAcknowledgment.ts";
import type { DiagnosticTrace } from "./diagnostics.ts";
import type { T3ThreadClient } from "./t3Client.ts";
import type { T3TurnProgressMilestone } from "./t3ThreadClientTypes.ts";

export const DEFAULT_PROGRESS_INITIAL_DELAY_MS = 2_500;
export const DEFAULT_PROGRESS_MIN_INTERVAL_MS = 6_000;
export const DEFAULT_MAX_PROGRESS_UPDATES_PER_TURN = 3;
export const DEFAULT_MAX_TURN_WAIT_MS = 185_000;

export interface T3ThreadLLMOptions {
  readonly client: T3ThreadClient;
  readonly threadId: string;
  readonly diagnostics?: DiagnosticTrace | undefined;
  readonly noRetry?: boolean;
  readonly geminiAcknowledgment?: boolean;
  readonly earlyPlan?: boolean;
  readonly progressInitialDelayMs?: number;
  readonly progressMinIntervalMs?: number;
  readonly maxProgressUpdatesPerTurn?: number;
  readonly maxTurnWaitMs?: number;
  readonly onPreemptNarration?: (() => void) | undefined;
  readonly now?: (() => number) | undefined;
}

function extractLatestUserUtterance(chatCtx: llm.ChatContext) {
  for (let idx = chatCtx.items.length - 1; idx >= 0; idx -= 1) {
    const item = chatCtx.items[idx];
    if (!item || item.type !== "message" || item.role !== "user") {
      continue;
    }
    const text = item.textContent?.trim();
    if (text) {
      return { text, id: item.id };
    }
  }
  return undefined;
}

export class T3ThreadLLM extends llm.LLM {
  private readonly client: T3ThreadClient;
  private readonly threadId: string;
  private readonly diagnostics: DiagnosticTrace | undefined;
  private readonly noRetry: boolean;
  readonly geminiAcknowledgment: boolean;
  readonly earlyPlan: boolean;
  readonly progressInitialDelayMs: number;
  readonly progressMinIntervalMs: number;
  readonly maxProgressUpdatesPerTurn: number;
  readonly maxTurnWaitMs: number;
  readonly now: () => number;
  private readonly onPreemptNarration: (() => void) | undefined;
  private readonly heard = new Set<string>();
  private lastModelName = "t3-thread-managed";
  private lastProviderName = "t3-native";
  private activeRunId: string | null = null;
  private activeTurnId: string | null = null;
  private readonly completedRunIds: string[] = [];

  constructor(options: T3ThreadLLMOptions) {
    super();
    this.client = options.client;
    this.threadId = options.threadId;
    this.diagnostics = options.diagnostics;
    this.noRetry = options.noRetry ?? false;
    this.geminiAcknowledgment = options.geminiAcknowledgment ?? false;
    this.earlyPlan = options.earlyPlan ?? false;
    this.progressInitialDelayMs =
      options.progressInitialDelayMs ?? DEFAULT_PROGRESS_INITIAL_DELAY_MS;
    this.progressMinIntervalMs = options.progressMinIntervalMs ?? DEFAULT_PROGRESS_MIN_INTERVAL_MS;
    this.maxProgressUpdatesPerTurn =
      options.maxProgressUpdatesPerTurn ?? DEFAULT_MAX_PROGRESS_UPDATES_PER_TURN;
    this.maxTurnWaitMs = Math.max(1, options.maxTurnWaitMs ?? DEFAULT_MAX_TURN_WAIT_MS);
    this.onPreemptNarration = options.onPreemptNarration;
    this.now = options.now ?? (() => Date.now());
  }

  acceptUtterance(id: string): boolean {
    if (!this.geminiAcknowledgment) return true;
    if (this.heard.has(id) || this.heard.size >= 4096) return false;
    this.heard.add(id);
    return true;
  }

  beginTurn(turnId: string): void {
    this.activeTurnId = turnId;
    this.preemptNonFinal();
  }

  isCurrentTurn(turnId: string): boolean {
    return this.activeTurnId === turnId;
  }

  endTurn(turnId: string): void {
    if (this.activeTurnId === turnId) {
      this.activeTurnId = null;
    }
  }

  preemptNonFinal(): void {
    this.onPreemptNarration?.();
  }

  label(): string {
    return `t3.thread.${this.threadId}`;
  }

  override get model(): string {
    return this.lastModelName;
  }

  override get provider(): string {
    return this.lastProviderName;
  }

  get currentActiveRunId(): string | null {
    return this.activeRunId;
  }

  get seenRunIds(): ReadonlyArray<string> {
    return this.completedRunIds;
  }

  setObservedModel(provider: string, model: string): void {
    this.lastProviderName = `t3:${provider}`;
    this.lastModelName = model;
  }

  setActiveRunId(runId: string | null): void {
    this.activeRunId = runId;
    if (runId && !this.completedRunIds.includes(runId)) {
      this.completedRunIds.push(runId);
    }
  }

  override chat({
    chatCtx,
    toolCtx,
    connOptions = DEFAULT_API_CONNECT_OPTIONS,
  }: {
    chatCtx: llm.ChatContext;
    toolCtx?: llm.ToolContextLike;
    connOptions?: APIConnectOptions;
    parallelToolCalls?: boolean;
    toolChoice?: llm.ToolChoice;
    extraKwargs?: Record<string, unknown>;
  }): T3ThreadLLMStream {
    return new T3ThreadLLMStream(this, {
      client: this.client,
      threadId: this.threadId,
      diagnostics: this.diagnostics,
      chatCtx,
      toolCtx,
      connOptions: this.noRetry ? { ...connOptions, maxRetry: 0 } : connOptions,
    });
  }

  override async aclose(): Promise<void> {
    this.preemptNonFinal();
    await super.aclose();
  }
}

export class T3ThreadLLMStream extends llm.LLMStream {
  private readonly ownerLlm: T3ThreadLLM;
  private readonly client: T3ThreadClient;
  private readonly threadId: string;
  private readonly diagnostics: DiagnosticTrace | undefined;

  constructor(
    ownerLlm: T3ThreadLLM,
    options: {
      readonly client: T3ThreadClient;
      readonly threadId: string;
      readonly diagnostics?: DiagnosticTrace | undefined;
      readonly chatCtx: llm.ChatContext;
      readonly toolCtx?: llm.ToolContextLike | undefined;
      readonly connOptions: APIConnectOptions;
    },
  ) {
    super(ownerLlm, {
      chatCtx: options.chatCtx,
      ...(options.toolCtx !== undefined ? { toolCtx: options.toolCtx } : {}),
      connOptions: options.connOptions,
    });
    this.ownerLlm = ownerLlm;
    this.client = options.client;
    this.threadId = options.threadId;
    this.diagnostics = options.diagnostics;
  }

  protected override async run(): Promise<void> {
    const utterance = extractLatestUserUtterance(this.chatCtx);
    if (!utterance || !this.ownerLlm.acceptUtterance(utterance.id)) {
      return;
    }

    this.ownerLlm.beginTurn(utterance.id);
    const onAbort = () => this.ownerLlm.preemptNonFinal();
    this.abortController.signal.addEventListener("abort", onAbort, { once: true });

    const turnWaitController = new AbortController();
    const turnTimedOut = Promise.withResolvers<null>();
    const turnWaitTimer = setTimeout(() => {
      if (!turnWaitController.signal.aborted) {
        this.ownerLlm.preemptNonFinal();
        turnWaitController.abort(new Error("T3 turn wait timed out."));
      }
      turnTimedOut.resolve(null);
    }, this.ownerLlm.maxTurnWaitMs);
    const turnSignal = AbortSignal.any([this.abortController.signal, turnWaitController.signal]);

    let ownedRunId: string | null = null;
    let acknowledged = false;
    let acceptedAt = 0;
    let finalArrived = false;
    let lastProgressAt = 0;
    let lastProgressMilestone: T3TurnProgressMilestone | null = null;
    let progressCount = 0;

    try {
      const submitPromise = this.client.submitTurn({
        threadId: this.threadId,
        text: utterance.text,
        ...(this.ownerLlm.geminiAcknowledgment
          ? {
              turnId: utterance.id,
              onAccepted: () => {
                if (
                  !acknowledged &&
                  !finalArrived &&
                  this.ownerLlm.isCurrentTurn(utterance.id) &&
                  !turnSignal.aborted &&
                  !this.closed
                ) {
                  acknowledged = true;
                  acceptedAt = this.ownerLlm.now();
                  this.queue.put({
                    id: utterance.id,
                    delta: {
                      role: "assistant",
                      content: this.ownerLlm.earlyPlan
                        ? encodePlanSegment(utterance.id, utterance.text)
                        : ACK_MARKER,
                    },
                  });
                }
              },
              onProgress: (event) => {
                if (
                  !acknowledged ||
                  finalArrived ||
                  !ownedRunId ||
                  event.runId !== ownedRunId ||
                  event.turnId !== utterance.id ||
                  !this.ownerLlm.isCurrentTurn(utterance.id) ||
                  turnSignal.aborted ||
                  this.closed
                ) {
                  return;
                }
                if (event.milestone === lastProgressMilestone) {
                  return;
                }
                if (progressCount >= this.ownerLlm.maxProgressUpdatesPerTurn) {
                  return;
                }
                const nowMs = this.ownerLlm.now();
                if (progressCount === 0) {
                  if (nowMs - acceptedAt < this.ownerLlm.progressInitialDelayMs) {
                    return;
                  }
                } else if (nowMs - lastProgressAt < this.ownerLlm.progressMinIntervalMs) {
                  return;
                }
                lastProgressMilestone = event.milestone;
                lastProgressAt = nowMs;
                progressCount += 1;
                this.queue.put({
                  id: `${ownedRunId}:progress:${event.sequence}`,
                  delta: {
                    role: "assistant",
                    content: encodeProgressSegment({
                      turnId: utterance.id,
                      runId: ownedRunId,
                      milestone: event.milestone,
                    }),
                  },
                });
              },
            }
          : {}),
        correlationId: this.diagnostics?.correlationId,
        signal: turnSignal,
        onRunCreated: (info) => {
          ownedRunId = info.runId;
          this.ownerLlm.setActiveRunId(info.runId);
          this.ownerLlm.setObservedModel(info.modelSelection.instanceId, info.modelSelection.model);
        },
        onDelta: (delta) => {
          if (this.ownerLlm.geminiAcknowledgment || turnSignal.aborted || this.closed) {
            return;
          }
          if (!delta.text) return;
          this.queue.put({
            id: delta.runId || delta.assistantMessageId,
            delta: {
              role: "assistant",
              content: delta.text,
            },
          });
        },
      });
      void submitPromise.catch(() => undefined);
      const result = await Promise.race([submitPromise, turnTimedOut.promise]);
      if (result === null || turnWaitController.signal.aborted) {
        return;
      }

      finalArrived = true;
      if (
        this.ownerLlm.geminiAcknowledgment &&
        acknowledged &&
        ownedRunId &&
        result.runId === ownedRunId &&
        result.status === "completed" &&
        result.text &&
        this.ownerLlm.isCurrentTurn(utterance.id) &&
        !turnSignal.aborted &&
        !this.closed
      ) {
        this.ownerLlm.preemptNonFinal();
        this.queue.put({
          id: ownedRunId,
          delta: { role: "assistant", content: `${RESULT_MARKER}${result.text}` },
        });
      }
      this.ownerLlm.setObservedModel(result.modelSelection.instanceId, result.modelSelection.model);
      if (result.runId) {
        ownedRunId = result.runId;
      }
    } catch (error) {
      if (turnWaitController.signal.aborted && !this.abortController.signal.aborted) {
        return;
      }
      throw error;
    } finally {
      clearTimeout(turnWaitTimer);
      this.abortController.signal.removeEventListener("abort", onAbort);
      this.ownerLlm.endTurn(utterance.id);
      if (ownedRunId && this.ownerLlm.currentActiveRunId === ownedRunId) {
        this.ownerLlm.setActiveRunId(null);
      }
    }
  }
}
