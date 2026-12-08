import { ProviderInstanceId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import {
  FOLLOWUP_MARKER,
  PLAN_MARKER,
  PROGRESS_MARKER,
  PROGRESS_MILESTONE_PHRASES,
  RESULT_MARKER,
  decodeFollowUpSegment,
} from "./geminiAcknowledgment.ts";
import { SuperbotTurnCoordinator, type VoiceRoutingHost } from "./superbotTurnCoordinator.ts";
import type {
  NowMap,
  T3ThreadClient,
  T3TurnResult,
  T3TurnSubmitInput,
} from "./t3ThreadClientTypes.ts";

const modelSelection = { instanceId: ProviderInstanceId.make("fixture"), model: "selected" };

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
  const laterSubmitted = Promise.withResolvers<void>();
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
      laterSubmitted.resolve();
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

  expect(
    coordinator.handleFinalizedUtterance({ turnId: "t1", text: "Please fix the build." }),
  ).toEqual({
    action: "dispatched",
    turnId: "t1",
  });
  // The drain loop submits synchronously, so the first turn is already active.
  expect(firstInput).toBeDefined();
  expect(coordinator.getProjection().activeTurnId).toBe("t1");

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
  await laterSubmitted.promise;
  expect(coordinator.getProjection().activeTurnId).toBe("t2");

  expect(
    coordinator.handleFinalizedUtterance({
      turnId: "t4",
      text: "Ping me when the restart finishes",
    }),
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

/** Accepts every turn, reports one progress step, and replies with `reply`. */
function replyingClient(reply: string) {
  const submitted: T3TurnSubmitInput[] = [];
  const client: T3ThreadClient = {
    submitTurn: async (input) => {
      submitted.push(input);
      const runId = `run-${submitted.length}`;
      input.onAccepted?.();
      input.onRunCreated?.({ runId, messageId: `${runId}-msg`, modelSelection, status: "running" });
      input.onProgress?.({ runId, turnId: input.turnId!, sequence: 1, milestone: "planning" });
      return { ...completedTurn(input.threadId, runId), text: reply };
    },
    verifyThreadAccess: () => Promise.reject(new Error("Unexpected verify call")),
    cancelOwnedRun: () => Promise.reject(new Error("Unexpected cancel call")),
    isOwnedRun: () => false,
    close: async () => {},
  };
  return { client, submitted };
}

const coordinatorFor = (
  client: T3ThreadClient,
  spoken: string[],
  extra: Partial<ConstructorParameters<typeof SuperbotTurnCoordinator>[0]> = {},
) =>
  new SuperbotTurnCoordinator({
    client,
    threadId: "thread-1",
    progressInitialDelayMs: 0,
    progressMinIntervalMs: 0,
    now: () => 1_000_000,
    speak: (segment) => spoken.push(segment),
    ...extra,
  });

it.each([
  ["a conversational check", "Can you hear me?", "light", []],
  ["real work", "Fix the failing test in the server", "heavy", [PLAN_MARKER, PROGRESS_MARKER]],
] as const)(
  "narrates plan and progress only for real work: %s",
  async (_name, text, effort, narration) => {
    const { client, submitted } = replyingClient("Yes.");
    const spoken: string[] = [];
    const coordinator = coordinatorFor(client, spoken);

    coordinator.handleFinalizedUtterance({ turnId: "t1", text });
    await coordinator.waitForIdle();

    expect(submitted.map((input) => input.effort)).toEqual([effort]);
    expect(spoken.map((segment) => segment.slice(0, segment.indexOf("\u001e", 1) + 1))).toEqual([
      ...narration,
      RESULT_MARKER,
    ]);
  },
);

it("drops a finalized transcript of Superbot's own reply instead of submitting it", async () => {
  const reply = "Since you've invited Superbot to answer, I will yield the floor.";
  const { client, submitted } = replyingClient(reply);
  const spoken: string[] = [];
  const coordinator = coordinatorFor(client, spoken);

  coordinator.handleFinalizedUtterance({ turnId: "t1", text: "Superbot, what do you think?" });
  await coordinator.waitForIdle();
  expect(spoken.at(-1)).toBe(`${RESULT_MARKER}${reply}`);

  expect(
    coordinator.handleFinalizedUtterance({
      turnId: "t2",
      text: "since you've invited superbot to answer i will yield the floor",
    }),
  ).toEqual({ action: "ignored", reason: "echo" });
  await coordinator.waitForIdle();
  expect(submitted).toHaveLength(1);
});

it("answers a status question from the map without submitting a turn", async () => {
  const { client, submitted } = replyingClient("unused");
  const spoken: string[] = [];
  const reported: Parameters<VoiceRoutingHost["reportLocalTurn"]>[0][] = [];
  const nowMap: NowMap = {
    version: 1,
    builtAt: 1_000_000,
    text: "## who (as of 10:00:00)\nSuperbot runs gpt-6-luna.",
    sections: [{ name: "who", asOf: 1_000_000 }],
    tasks: [],
    where: null,
    who: null,
  };
  const coordinator = coordinatorFor(client, spoken, {
    routingHost: {
      getNowMap: () => nowMap,
      interruptTask: () => Promise.resolve(false),
      reportLocalTurn: (turn) => reported.push(turn),
    },
    answerModel: {
      complete: async () =>
        JSON.stringify({
          kind: "answer",
          answer: "I'm on gpt-6-luna.",
          cites: ["who"],
          confidence: 0.9,
        }),
    },
  });

  expect(
    coordinator.handleFinalizedUtterance({ turnId: "t1", text: "What model are you using?" }),
  ).toEqual({ action: "routing", turnId: "t1" });
  await coordinator.waitForIdle();

  expect(submitted).toEqual([]);
  expect(spoken).toEqual([`${RESULT_MARKER}I'm on gpt-6-luna.`]);
  expect(reported).toEqual([
    {
      turnId: "t1",
      route: "answer",
      text: "What model are you using?",
      answer: "I'm on gpt-6-luna.",
    },
  ]);
});

it("answers an identity question from the map with no harness turn and no plan line", () => {
  const { client, submitted } = replyingClient("unused");
  const spoken: string[] = [];
  const nowMap: NowMap = {
    version: 1,
    builtAt: 0,
    text: "",
    sections: [],
    tasks: [],
    where: {
      environment: "local",
      project: "acme/app",
      thread: "Superbot",
      branch: "main",
      worktree: null,
    },
    who: { superbot: { provider: "Codex", model: "gpt-6-luna" }, workers: [] },
  };
  const coordinator = coordinatorFor(client, spoken, {
    routingHost: {
      getNowMap: () => nowMap,
      interruptTask: () => Promise.resolve(false),
      reportLocalTurn: () => undefined,
    },
  });

  expect(
    coordinator.handleFinalizedUtterance({
      turnId: "t1",
      text: "Superbot, what project are you in right now?",
    }),
  ).toEqual({ action: "answered", turnId: "t1" });
  expect(submitted).toEqual([]);
  expect(spoken).toEqual([`${RESULT_MARKER}I'm in the acme/app project.`]);
});
