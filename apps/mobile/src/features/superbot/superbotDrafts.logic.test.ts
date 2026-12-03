import {
  EnvironmentId,
  ProviderInstanceId,
  ThreadId,
  TrimmedNonEmptyString,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { QueuedThreadMessage } from "../../state/thread-outbox-model";
import {
  createSuperbotDraftStore,
  sendSuperbotDraft,
  superbotDraftKey,
  type SuperbotDraftStore,
} from "./superbotDrafts.logic";

const target = (environmentId: string, threadId: string) => ({
  environmentId: EnvironmentId.make(environmentId),
  id: ThreadId.make(threadId),
});
const A = target("env-1", "thread-a");
const B = target("env-1", "thread-b");
const A_ON_OTHER_ENV = target("env-2", "thread-a");

function send(
  store: SuperbotDraftStore,
  thread: typeof A,
  enqueue: (message: QueuedThreadMessage) => Promise<void>,
) {
  let id = 0;
  return sendSuperbotDraft({
    store,
    thread,
    enqueue,
    newId: () => `id-${++id}`,
    now: () => "2026-11-18T10:00:00.000Z",
  });
}

describe("superbot drafts", () => {
  it("keeps A's unsent draft through A → B → A without carrying it into B", () => {
    const store = createSuperbotDraftStore();
    store.setDraft(superbotDraftKey(A), "for A");
    expect(store.draft(superbotDraftKey(B))).toBe("");
    store.setDraft(superbotDraftKey(B), "for B");
    expect(store.draft(superbotDraftKey(A))).toBe("for A");
    expect(store.draft(superbotDraftKey(B))).toBe("for B");
  });

  it("separates the same thread id on different environments", () => {
    const store = createSuperbotDraftStore();
    store.setDraft(superbotDraftKey(A), "env 1");
    expect(store.draft(superbotDraftKey(A_ON_OTHER_ENV))).toBe("");
    store.setDraft(superbotDraftKey(A_ON_OTHER_ENV), "env 2");
    expect(store.draft(superbotDraftKey(A))).toBe("env 1");
  });

  it("keeps a failed send's draft after switching away and back", async () => {
    const store = createSuperbotDraftStore();
    store.setDraft(superbotDraftKey(A), "retry me");
    const result = await send(store, A, () => Promise.reject(new Error("outbox full")));
    expect(result).toEqual({ ok: false, error: "outbox full" });
    store.setDraft(superbotDraftKey(B), "other");
    expect(store.draft(superbotDraftKey(A))).toBe("retry me");
    expect(store.isSending(superbotDraftKey(A))).toBe(false);
  });

  it("a successful enqueue clears only the submitted target's unchanged draft", async () => {
    const store = createSuperbotDraftStore();
    store.setDraft(superbotDraftKey(A), "hello A");
    store.setDraft(superbotDraftKey(B), "hello B");
    const sent: QueuedThreadMessage[] = [];
    expect(await send(store, A, async (message) => void sent.push(message))).toEqual({ ok: true });
    expect(sent).toMatchObject([{ threadId: "thread-a", text: "hello A", dispatchMode: "auto" }]);
    expect(store.draft(superbotDraftKey(A))).toBe("");
    expect(store.draft(superbotDraftKey(B))).toBe("hello B");
  });

  it("keeps the old supervised composer context bound to a different selected T3 thread", async () => {
    const store = createSuperbotDraftStore();
    store.setDraft(superbotDraftKey(A), "pause that");
    const sent: QueuedThreadMessage[] = [];
    let id = 0;
    const result = await sendSuperbotDraft({
      store,
      thread: A,
      watched: { environmentId: B.environmentId, threadId: B.id, title: "Deploy API" },
      enqueue: async (message) => void sent.push(message),
      newId: () => `id-${++id}`,
      now: () => "2026-11-18T10:00:00.000Z",
    });
    expect(result).toEqual({ ok: true });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.dispatchMode).toBe("auto");
    expect(sent[0]?.context?.records[0]).toMatchObject({
      kind: "thread",
      scopeMode: "superbot-task",
      threadId: "thread-b",
      title: "Deploy API",
    });
  });

  it("carries Superbot's independent modelSelection onto Superbot's own thread", async () => {
    const store = createSuperbotDraftStore();
    store.setDraft(superbotDraftKey(A), "check status");
    const sent: QueuedThreadMessage[] = [];
    let id = 0;
    const superbotModel = {
      instanceId: ProviderInstanceId.make("claude-main"),
      model: TrimmedNonEmptyString.make("claude-opus-4-6"),
    };
    const result = await sendSuperbotDraft({
      store,
      thread: A,
      watched: { environmentId: B.environmentId, threadId: B.id, title: "Deploy API" },
      modelSelection: superbotModel,
      enqueue: async (message) => void sent.push(message),
      newId: () => `id-${++id}`,
      now: () => "2026-11-18T10:00:00.000Z",
    });
    expect(result).toEqual({ ok: true });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.threadId).toBe(A.id);
    expect(sent[0]?.modelSelection).toEqual(superbotModel);
  });

  it("keeps text typed into the target while its send was in flight", async () => {
    const store = createSuperbotDraftStore();
    store.setDraft(superbotDraftKey(A), "first");
    const pending = send(store, A, async () => {
      store.setDraft(superbotDraftKey(A), "first, then more");
    });
    expect(await pending).toEqual({ ok: true });
    expect(store.draft(superbotDraftKey(A))).toBe("first, then more");
  });

  it("does not send the same target twice while a send is in flight", async () => {
    const store = createSuperbotDraftStore();
    store.setDraft(superbotDraftKey(A), "once");
    let release = () => {};
    let calls = 0;
    const first = send(store, A, () => {
      calls += 1;
      return new Promise<void>((resolve) => (release = resolve));
    });
    expect(await send(store, A, async () => void (calls += 1))).toBeNull();
    release();
    await first;
    expect(calls).toBe(1);
  });
});
