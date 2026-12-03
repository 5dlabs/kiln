import { MessageId, ThreadId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  deriveSuperbotDialogueEntries,
  formatDialogueMessageText,
  type SuperbotDialogueSourceMessage,
} from "./superbotDialogue.logic";

const SUPERBOT_THREAD_ID = ThreadId.make("thread-superbot");
const OTHER_AGENT_THREAD_ID = ThreadId.make("thread-other-agent");
const NOW_MS = Date.parse("2026-11-27T17:10:00.000Z");

function msgFixture(input: {
  readonly id: string;
  readonly role: "user" | "assistant" | "system";
  readonly text: string;
  readonly streaming?: boolean;
  readonly createdAt?: string;
  readonly createdBy?: SuperbotDialogueSourceMessage["createdBy"];
  readonly creationSource?: SuperbotDialogueSourceMessage["creationSource"];
  readonly senderThreadId?: ThreadId;
  readonly linkedSender?: SuperbotDialogueSourceMessage["linkedSender"];
  readonly workflowScript?: boolean;
  readonly idleCompaction?: SuperbotDialogueSourceMessage["idleCompaction"];
}): SuperbotDialogueSourceMessage {
  return {
    id: MessageId.make(input.id),
    role: input.role,
    text: input.text,
    streaming: input.streaming ?? false,
    createdAt: DateTime.makeUnsafe(input.createdAt ?? "2026-11-27T17:08:00.000Z"),
    createdBy: input.createdBy ?? (input.role === "assistant" ? "agent" : "user"),
    creationSource: input.creationSource ?? (input.role === "assistant" ? "provider" : "web"),
    ...(input.senderThreadId ? { senderThreadId: input.senderThreadId } : {}),
    ...(input.linkedSender ? { linkedSender: input.linkedSender } : {}),
    ...(input.workflowScript !== undefined ? { workflowScript: input.workflowScript } : {}),
    ...(input.idleCompaction !== undefined ? { idleCompaction: input.idleCompaction } : {}),
  };
}

describe("formatDialogueMessageText", () => {
  it("formats t3-context chips into readable inline labels", () => {
    expect(
      formatDialogueMessageText({
        text: "Check status\n\n[Fix mobile tests](t3-context://thread/ctx-1)",
        streaming: false,
      }),
    ).toBe("Check status\n\n[Fix mobile tests]");
  });

  it("shows Thinking… for empty streaming replies", () => {
    expect(formatDialogueMessageText({ text: "   ", streaming: true })).toBe("Thinking…");
  });
});

describe("deriveSuperbotDialogueEntries", () => {
  it("distinguishes user messages, Superbot delegated messages, other delegated messages, and task replies in task mode", () => {
    const messages = [
      msgFixture({ id: "m-1", role: "user", text: "Kick off the Expo Go smoke checks." }),
      msgFixture({
        id: "m-2",
        role: "user",
        text: "Please verify the iOS bundle and report any native module errors.",
        createdBy: "agent",
        creationSource: "mcp",
        senderThreadId: SUPERBOT_THREAD_ID,
      }),
      msgFixture({
        id: "m-3",
        role: "assistant",
        text: "Verified: bundle loads cleanly without ExpoAppMetrics errors.",
        streaming: false,
      }),
      msgFixture({
        id: "m-4",
        role: "user",
        text: "Follow up on lint.",
        createdBy: "agent",
        creationSource: "mcp",
        senderThreadId: OTHER_AGENT_THREAD_ID,
      }),
      msgFixture({
        id: "m-skip-script",
        role: "user",
        text: "internal workflow script",
        workflowScript: true,
      }),
      msgFixture({
        id: "m-skip-compact",
        role: "user",
        text: "/compact",
        idleCompaction: "beforeCacheExpires",
      }),
    ];

    const view = deriveSuperbotDialogueEntries({
      messages,
      mode: "task",
      superbotThreadId: SUPERBOT_THREAD_ID,
      nowMs: NOW_MS,
    });

    expect(view.totalCount).toBe(4);
    expect(view.omittedCount).toBe(0);
    expect(view.entries.map((entry) => [entry.id, entry.authorKind, entry.authorLabel])).toEqual([
      ["m-1", "user", "You"],
      ["m-2", "superbot_delegated", "Superbot · delegated"],
      ["m-3", "assistant", "Task reply"],
      ["m-4", "delegated", "Delegated"],
    ]);
  });

  it("labels Superbot's own conversation messages as You and Superbot in superbot mode", () => {
    const messages = [
      msgFixture({ id: "s-1", role: "user", text: "How is mobile doing?" }),
      msgFixture({
        id: "s-2",
        role: "assistant",
        text: "Tests are green and Expo Go guards are verified.",
        streaming: true,
      }),
    ];

    const view = deriveSuperbotDialogueEntries({
      messages,
      mode: "superbot",
      superbotThreadId: SUPERBOT_THREAD_ID,
      nowMs: NOW_MS,
    });

    expect(view.entries).toMatchObject([
      { id: "s-1", authorKind: "user", authorLabel: "You", streaming: false },
      { id: "s-2", authorKind: "assistant", authorLabel: "Superbot", streaming: true },
    ]);
  });

  it("bounds long dialogues to the most recent entries and reports omittedCount", () => {
    const messages = Array.from({ length: 6 }, (_, index) =>
      msgFixture({
        id: `m-${index + 1}`,
        role: index % 2 === 0 ? "user" : "assistant",
        text: `Turn ${index + 1}`,
      }),
    );

    const view = deriveSuperbotDialogueEntries({
      messages,
      mode: "task",
      superbotThreadId: SUPERBOT_THREAD_ID,
      nowMs: NOW_MS,
      maxMessages: 3,
    });

    expect(view.totalCount).toBe(6);
    expect(view.omittedCount).toBe(3);
    expect(view.entries.map((entry) => entry.id)).toEqual(["m-4", "m-5", "m-6"]);
  });
});
