import { DEFAULT_API_CONNECT_OPTIONS, llm, type APIConnectOptions } from "@livekit/agents";
import { ACK_MARKER } from "./geminiAcknowledgment.ts";
import type { DiagnosticTrace } from "./diagnostics.ts";
import type { T3ThreadClient } from "./t3Client.ts";

export interface T3ThreadLLMOptions {
  readonly client: T3ThreadClient;
  readonly threadId: string;
  readonly diagnostics?: DiagnosticTrace | undefined;
  readonly noRetry?: boolean;
  readonly geminiAcknowledgment?: boolean;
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
  private readonly heard = new Set<string>();
  private lastModelName = "t3-thread-managed";
  private lastProviderName = "t3-native";
  private activeRunId: string | null = null;
  private readonly completedRunIds: string[] = [];

  constructor(options: T3ThreadLLMOptions) {
    super();
    this.client = options.client;
    this.threadId = options.threadId;
    this.diagnostics = options.diagnostics;
    this.noRetry = options.noRetry ?? false;
    this.geminiAcknowledgment = options.geminiAcknowledgment ?? false;
  }

  acceptUtterance(id: string): boolean {
    if (!this.geminiAcknowledgment) return true;
    if (this.heard.has(id) || this.heard.size >= 4096) return false;
    this.heard.add(id);
    return true;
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

    let ownedRunId: string | null = null;
    let acknowledged = false;

    try {
      const result = await this.client.submitTurn({
        threadId: this.threadId,
        text: utterance.text,
        ...(this.ownerLlm.geminiAcknowledgment
          ? {
              turnId: utterance.id,
              onAccepted: () => {
                if (!acknowledged && !this.abortController.signal.aborted && !this.closed) {
                  acknowledged = true;
                  this.queue.put({
                    id: utterance.id,
                    delta: { role: "assistant", content: ACK_MARKER },
                  });
                }
              },
            }
          : {}),
        correlationId: this.diagnostics?.correlationId,
        signal: this.abortController.signal,
        onRunCreated: (info) => {
          ownedRunId = info.runId;
          this.ownerLlm.setActiveRunId(info.runId);
          this.ownerLlm.setObservedModel(info.modelSelection.instanceId, info.modelSelection.model);
        },
        onDelta: (delta) => {
          if (
            this.ownerLlm.geminiAcknowledgment ||
            this.abortController.signal.aborted ||
            this.closed
          ) {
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

      if (
        this.ownerLlm.geminiAcknowledgment &&
        acknowledged &&
        ownedRunId &&
        result.runId === ownedRunId &&
        result.status === "completed" &&
        result.text &&
        !this.abortController.signal.aborted &&
        !this.closed
      ) {
        this.queue.put({ id: ownedRunId, delta: { role: "assistant", content: result.text } });
      }
      this.ownerLlm.setObservedModel(result.modelSelection.instanceId, result.modelSelection.model);
      if (result.runId) {
        ownedRunId = result.runId;
      }
    } finally {
      if (ownedRunId && this.ownerLlm.currentActiveRunId === ownedRunId) {
        this.ownerLlm.setActiveRunId(null);
      }
    }
  }
}
