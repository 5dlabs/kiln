import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { superbotQueuedMessage, superbotSendBlock, superbotTargets } from "./superbotTarget.logic";

const connected = { phase: "connected", error: null, traceId: null } as const;

describe("superbotTargets", () => {
  it("drops archived chats and puts the most recently updated first", () => {
    const targets = superbotTargets([
      { id: "old", archivedAt: null, updatedAt: "2026-11-01T00:00:00.000Z" },
      {
        id: "archived",
        archivedAt: "2026-11-17T00:00:00.000Z",
        updatedAt: "2026-11-18T00:00:00.000Z",
      },
      { id: "new", archivedAt: null, updatedAt: "2026-11-17T00:00:00.000Z" },
    ]);
    expect(targets.map((thread) => thread.id)).toEqual(["new", "old"]);
  });
});

describe("superbotSendBlock", () => {
  it.each([
    [
      "no operate grant",
      { canOperate: false },
      "This device cannot start turns on that environment.",
    ],
    [
      "reconnecting",
      { connection: { phase: "reconnecting", error: null, traceId: null } as const },
      "The environment is not connected.",
    ],
    ["blank text", { text: "  \n" }, "Type a message."],
    ["ready", {}, null],
  ] as const)("%s", (_name, patch, expected) => {
    expect(
      superbotSendBlock({ text: "hello", connection: connected, canOperate: true, ...patch }),
    ).toBe(expected);
  });
});

describe("superbotQueuedMessage", () => {
  it("dispatches with auto mode so messages go straight in without manual Send now queueing", () => {
    const message = superbotQueuedMessage({
      thread: { environmentId: EnvironmentId.make("env-1"), id: ThreadId.make("thread-1") },
      text: "  status?  ",
      messageId: "m-1",
      commandId: "c-1",
      createdAt: "2026-11-18T10:00:00.000Z",
    });
    expect(message).toMatchObject({
      environmentId: "env-1",
      threadId: "thread-1",
      text: "status?",
      attachments: [],
      dispatchMode: "auto",
    });
  });
});
