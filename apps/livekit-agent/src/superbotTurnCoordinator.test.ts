import { ProviderInstanceId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import {
  FOLLOWUP_MARKER,
  PROGRESS_MILESTONE_PHRASES,
  decodeFollowUpSegment,
} from "./geminiAcknowledgment.ts";
import { SuperbotTurnCoordinator } from "./superbotTurnCoordinator.ts";
import type { T3ThreadClient, T3TurnResult, T3TurnSubmitInput } from "./t3ThreadClientTypes.ts";

const modelSelection = { instanceId: ProviderInstanceId.make("fixture"), model: "selected" };


async function waitUntil(predicate: () => boolean, timeoutMs = 1000): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) {
      throw new Error("Timed out waiting for coordinator state.");
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

function completedTurn(threadId: string, runId: string): T3TurnResult {
  return {
    threadId,
    messageId: `${runId}-message`,
    runId,
    status: "completed",
    text: "Done.",
    modelSelection,
    deltaCount: 0,
    cancelledByWorker: false,
  };
}

function decodeLatestFollowUp(spoken: string[]): ReturnType<typeof decodeFollowUpSegment> {
  const segment = spoken.at(-1);
  expect(segment).toBeDefined();
  expect(segment?.startsWith(FOLLOWUP_MARKER)).toBe(true);
  return decodeFollowUpSegment(segment!.slice(FOLLOWUP_MARKER.length));
}

it("includes the active turn's current activity on a follow-up receipt and omits it when no step is known", async () => {
  const first = Promise.withResolvers<T3TurnResult>();
  const later = Promise.withResolvers<T3TurnResult>();
  let firstInput: T3TurnSubmitInput | undefined;
  let laterInput: T3TurnSubmitInput | undefined;
  const spoken: string[] = [];

  const client: T3ThreadClient = {
    submitTurn: (input) => {
      if (!firstInput) {
        firstInput = input;
        input.onAccepted?.();
        input.onRunCreated?.({
          runId: "run-1",
          messageId: "msg-1",
          modelSelection,
          status: "running",
        });
        return first.promise;
      }
      laterInput = input;
      input.onAccepted?.();
      input.onRunCreated?.({
        runId: "run-2",
        messageId: "msg-2",
        modelSelection,
        status: "running",
      });
      return later.promise;
    },
    verifyThreadAccess: () => Promise.reject(new Error("Unexpected verify call")),
    cancelOwnedRun: () => Promise.reject(new Error("Unexpected cancel call")),
    isOwnedRun: () => false,
    close: async () => {},
  };

  const coordinator = new SuperbotTurnCoordinator({
    client,
    threadId: "thread-1",
    earlyPlan: false,
    progressInitialDelayMs: 0,
    progressMinIntervalMs: 0,
    speak: (segment) => spoken.push(segment),
  });

  expect(coordinator.handleFinalizedUtterance({ turnId: "t1", text: "Please fix the build." })).toEqual({
    action: "dispatched",
    turnId: "t1",
  });
  await waitUntil(() => firstInput !== undefined && coordinator.getProjection().activeTurnId === "t1");

  expect(
    coordinator.handleFinalizedUtterance({ turnId: "t2", text: "Also check the error logs" }),
  ).toMatchObject({ action: "queued_followup", turnId: "t2" });
  expect(decodeLatestFollowUp(spoken)).toEqual({
    turnId: "t2",
    summary: "Also check the error logs",
    currentActivity: null,
  });

  firstInput!.onProgress?.({
    runId: "run-1",
    turnId: "t1",
    sequence: 1,
    milestone: "editing_files",
  });

  expect(
    coordinator.handleFinalizedUtterance({
      turnId: "t3",
      text: "And restart the service when you are done",
    }),
  ).toMatchObject({ action: "queued_followup", turnId: "t3" });
  expect(decodeLatestFollowUp(spoken)).toEqual({
    turnId: "t3",
    summary: "And restart the service when you are done",
    currentActivity: PROGRESS_MILESTONE_PHRASES.editing_files,
  });

  first.resolve(completedTurn("thread-1", "run-1"));
  await waitUntil(() => laterInput !== undefined && coordinator.getProjection().activeTurnId === "t2");

  expect(
    coordinator.handleFinalizedUtterance({ turnId: "t4", text: "Ping me when the restart finishes" }),
  ).toMatchObject({ action: "queued_followup", turnId: "t4" });
  expect(decodeLatestFollowUp(spoken)).toEqual({
    turnId: "t4",
    summary: "Ping me when the restart finishes",
    currentActivity: null,
  });

  laterInput!.onProgress?.({
    runId: "run-2",
    turnId: "t2",
    sequence: 1,
    milestone: "running_checks",
  });
  expect(
    coordinator.handleFinalizedUtterance({ turnId: "t5", text: "Also send the log excerpt" }),
  ).toMatchObject({ action: "queued_followup", turnId: "t5" });
  expect(decodeLatestFollowUp(spoken)).toEqual({
    turnId: "t5",
    summary: "Also send the log excerpt",
    currentActivity: PROGRESS_MILESTONE_PHRASES.running_checks,
  });

  coordinator.cancelAll();
  later.resolve(completedTurn("thread-1", "run-2"));
  await coordinator.waitForIdle();
});
