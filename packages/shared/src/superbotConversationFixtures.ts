import {
  VOICE_UTTERANCE_PREFIX,
  type EnvironmentId,
  type MessageId,
  type RunId,
  type ThreadId,
} from "@t3tools/contracts";

import {
  projectSuperbotReadOnlyTaskActivity,
  projectSuperbotThreeSpeakerConversation,
  type SuperbotConversationAttributionRecord,
  type SuperbotLiveVoiceTurnInput,
  type SuperbotProjectionSourceMessage,
  type SuperbotProjectionTurnItemLike,
  type SuperbotTaskThreadInput,
  type SuperbotThreadInput,
} from "./superbotConversationProjection.ts";

export interface SuperbotThreeSpeakerFixtureBundle {
  readonly environmentId: EnvironmentId;
  readonly superbotThreadId: ThreadId;
  readonly taskAThreadId: ThreadId;
  readonly taskBThreadId: ThreadId;
  readonly superbotThread: SuperbotThreadInput;
  readonly taskAThread: SuperbotTaskThreadInput;
  readonly taskAThreadRenamed: SuperbotTaskThreadInput;
  readonly taskBThread: SuperbotTaskThreadInput;
  readonly liveVoiceTurnsBeforePersist: ReadonlyArray<SuperbotLiveVoiceTurnInput>;
  readonly liveVoiceTurnsAfterReconnect: ReadonlyArray<SuperbotLiveVoiceTurnInput>;
  readonly expectedInitialVisibleIds: ReadonlyArray<string>;
  readonly expectedAfterSwitchToTaskBIds: ReadonlyArray<string>;
}

/**
 * Shared deterministic Desktop/Mobile fixture covering verbatim Human text, Superbot handoffs,
 * readable T3Bot replies, immutable provenance across selection switches, withheld raw/tool output, and activity toggles.
 */
export function createSuperbotThreeSpeakerFixture(): SuperbotThreeSpeakerFixtureBundle {
  const environmentId = "env-local" as EnvironmentId;
  const superbotThreadId = "thread-superbot" as ThreadId;
  const taskAThreadId = "thread-task-deploy" as ThreadId;
  const taskBThreadId = "thread-task-migration" as ThreadId;

  const superbotMessages: ReadonlyArray<SuperbotProjectionSourceMessage> = [
    {
      id: "msg-human-1" as MessageId,
      role: "user",
      text: "Check /Users/edge/app/src/deploy.ts and `const retries = 3` before shipping.",
      streaming: false,
      createdBy: "user",
      creationSource: "web",
      createdAt: "2026-11-29T18:00:00.000Z",
    },
    {
      id: "msg-superbot-commentary-1" as MessageId,
      role: "assistant",
      text: "Thinking about calling t3_thread_send on thread-task-deploy.",
      streaming: false,
      runId: "run-sb-1" as RunId,
      createdBy: "agent",
      creationSource: "web",
      createdAt: "2026-11-29T18:00:01.000Z",
    },
    {
      id: "msg-superbot-1" as MessageId,
      role: "assistant",
      text: "I will check with the Deploy API bot and report back.",
      streaming: false,
      runId: "run-sb-1" as RunId,
      createdBy: "agent",
      creationSource: "web",
      createdAt: "2026-11-29T18:00:02.000Z",
    },
    {
      id: "message:superbot-delegation-return:thread-task-deploy:run-deploy-tools" as MessageId,
      role: "user",
      text: [
        "Delegated task [Deploy API] completed.",
        "Source thread: thread-task-deploy",
        "Run: run-deploy-tools",
        "REPORT_ONLY: raw subagent relay dump",
      ].join("\n"),
      streaming: false,
      createdBy: "agent",
      creationSource: "server",
      notification: { summary: "Deploy API completed" },
      createdAt: "2026-11-29T18:00:08.000Z",
    },
    {
      id: "msg-human-voice-2" as MessageId,
      role: "user",
      text: `${VOICE_UTTERANCE_PREFIX} Now check the migration task too.`,
      streaming: false,
      createdBy: "user",
      creationSource: "web",
      createdAt: "2026-11-29T18:00:10.000Z",
    },
  ];

  const superbotVisibleTurnItems: ReadonlyArray<SuperbotProjectionTurnItemLike> = [
    {
      item: {
        type: "assistant_message",
        runId: "run-sb-1" as RunId,
        messageId: "msg-superbot-commentary-1" as MessageId,
        phase: "commentary",
      },
    },
    {
      item: {
        type: "assistant_message",
        runId: "run-sb-1" as RunId,
        messageId: "msg-superbot-1" as MessageId,
        phase: "final_answer",
      },
    },
  ];

  const taskAMessages: ReadonlyArray<SuperbotProjectionSourceMessage> = [
    {
      id: "msg-deploy-direct-user" as MessageId,
      role: "user",
      text: "Direct human task note unrelated to Superbot.",
      streaming: false,
      runId: "run-deploy-direct" as RunId,
      createdBy: "user",
      creationSource: "web",
      createdAt: "2026-11-29T17:59:00.000Z",
    },
    {
      id: "msg-deploy-direct-reply" as MessageId,
      role: "assistant",
      text: "Direct assistant reply unrelated to Superbot.",
      streaming: false,
      runId: "run-deploy-direct" as RunId,
      createdBy: "agent",
      creationSource: "web",
      createdAt: "2026-11-29T17:59:05.000Z",
    },
    {
      id: "msg-deploy-handoff-1" as MessageId,
      role: "user",
      text: "Can you confirm the deploy retry configuration is ready for staging?",
      streaming: false,
      runId: "run-deploy-conv" as RunId,
      createdBy: "agent",
      creationSource: "mcp",
      senderThreadId: superbotThreadId,
      createdAt: "2026-11-29T18:00:03.000Z",
    },
    {
      id: "msg-deploy-reply-1" as MessageId,
      role: "assistant",
      text: "Staging retries are already set to 3 and the health check is green.",
      streaming: false,
      runId: "run-deploy-conv" as RunId,
      createdBy: "agent",
      creationSource: "web",
      createdAt: "2026-11-29T18:00:04.000Z",
    },
    {
      id: "msg-deploy-handoff-tools" as MessageId,
      role: "user",
      text: "Run the staging smoke test and share the raw logs.",
      streaming: false,
      runId: "run-deploy-tools" as RunId,
      createdBy: "agent",
      creationSource: "mcp",
      senderThreadId: superbotThreadId,
      createdAt: "2026-11-29T18:00:05.000Z",
    },
    {
      id: "msg-deploy-raw-tool-report" as MessageId,
      role: "assistant",
      text: "Smoke test passed after running pnpm test.",
      streaming: false,
      runId: "run-deploy-tools" as RunId,
      createdBy: "agent",
      creationSource: "web",
      createdAt: "2026-11-29T18:00:06.000Z",
    },
    {
      id: "msg-deploy-raw-diff" as MessageId,
      role: "assistant",
      text: "```diff\ndiff --git a/deploy.ts b/deploy.ts\n@@ -1,2 +1,2 @@\n```",
      streaming: false,
      runId: "run-deploy-conv" as RunId,
      createdBy: "agent",
      creationSource: "web",
      createdAt: "2026-11-29T18:00:07.000Z",
    },
  ];

  const taskAVisibleTurnItems: ReadonlyArray<SuperbotProjectionTurnItemLike> = [
    {
      item: {
        type: "command_execution",
        runId: "run-deploy-tools" as RunId,
      },
    },
  ];

  const explicitMigrationSummary: SuperbotConversationAttributionRecord = {
    version: 1,
    kind: "t3bot_reply",
    text: "Migration dry run finished cleanly with zero pending lock conflicts.",
    source: {
      environmentId,
      threadId: taskBThreadId,
      label: "Fix migration",
      messageId: "msg-migration-summary-1" as MessageId,
      runId: "run-migration-tools" as RunId,
      capturedAt: "2026-11-29T18:00:12.000Z",
    },
    executionMessageId: "msg-migration-summary-1" as MessageId,
    executionRunId: "run-migration-tools" as RunId,
  };

  const taskBMessages: ReadonlyArray<SuperbotProjectionSourceMessage> = [
    {
      id: "msg-migration-handoff-1" as MessageId,
      role: "user",
      text: "Please check whether the schema migration dry run is clean.",
      streaming: false,
      runId: "run-migration-tools" as RunId,
      createdBy: "agent",
      creationSource: "mcp",
      senderThreadId: superbotThreadId,
      createdAt: "2026-11-29T18:00:11.000Z",
    },
    {
      id: "msg-migration-summary-1" as MessageId,
      role: "assistant",
      text: "$ pnpm db:migrate --dry-run\nExit code: 0\n/Users/edge/t3code/migrations/0042.sql",
      streaming: false,
      runId: "run-migration-tools" as RunId,
      createdBy: "agent",
      creationSource: "web",
      createdAt: "2026-11-29T18:00:12.000Z",
      superbotConversation: explicitMigrationSummary,
    },
  ];

  const taskBVisibleTurnItems: ReadonlyArray<SuperbotProjectionTurnItemLike> = [
    {
      item: {
        type: "command_execution",
        runId: "run-migration-tools" as RunId,
      },
    },
  ];

  const superbotThread: SuperbotThreadInput = {
    environmentId,
    threadId: superbotThreadId,
    label: "Superbot",
    messages: superbotMessages,
    visibleTurnItems: superbotVisibleTurnItems,
  };

  const taskAThread: SuperbotTaskThreadInput = {
    environmentId,
    threadId: taskAThreadId,
    label: "Deploy API",
    messages: taskAMessages,
    visibleTurnItems: taskAVisibleTurnItems,
  };

  const taskAThreadRenamed: SuperbotTaskThreadInput = {
    ...taskAThread,
    label: "Deploy API (Renamed Later)",
  };

  const taskBThread: SuperbotTaskThreadInput = {
    environmentId,
    threadId: taskBThreadId,
    label: "Fix migration",
    messages: taskBMessages,
    visibleTurnItems: taskBVisibleTurnItems,
  };

  const liveVoiceTurnsBeforePersist: ReadonlyArray<SuperbotLiveVoiceTurnInput> = [
    {
      id: "voice-turn-1",
      role: "user",
      text: "Now check the migration task too.",
      final: true,
      createdAt: "2026-11-29T18:00:10.000Z",
    },
    {
      id: "voice-turn-2",
      role: "assistant",
      text: "Checking the migration task now.",
      final: false,
      createdAt: "2026-11-29T18:00:13.000Z",
    },
  ];

  const liveVoiceTurnsAfterReconnect: ReadonlyArray<SuperbotLiveVoiceTurnInput> = [
    {
      id: "voice-turn-reconnected-1",
      role: "user",
      text: `${VOICE_UTTERANCE_PREFIX} Now check the migration task too.`,
      final: true,
      createdAt: "2026-11-29T18:00:10.000Z",
    },
    {
      id: "voice-turn-reconnected-2",
      role: "assistant",
      text: "Checking the migration task now.",
      final: true,
      createdAt: "2026-11-29T18:00:13.000Z",
    },
  ];

  const expectedInitialVisibleIds = [
    `durable:${environmentId}:${superbotThreadId}:msg-human-1`,
    `durable:${environmentId}:${superbotThreadId}:msg-superbot-1`,
    `handoff:${environmentId}:${taskAThreadId}:msg-deploy-handoff-1`,
    `t3bot:${environmentId}:${taskAThreadId}:msg-deploy-reply-1`,
    `handoff:${environmentId}:${taskAThreadId}:msg-deploy-handoff-tools`,
    `durable:${environmentId}:${superbotThreadId}:msg-human-voice-2`,
  ];

  const expectedAfterSwitchToTaskBIds = [
    ...expectedInitialVisibleIds,
    `handoff:${environmentId}:${taskBThreadId}:msg-migration-handoff-1`,
    `t3bot:${environmentId}:${taskBThreadId}:msg-migration-summary-1`,
  ];

  return {
    environmentId,
    superbotThreadId,
    taskAThreadId,
    taskBThreadId,
    superbotThread,
    taskAThread,
    taskAThreadRenamed,
    taskBThread,
    liveVoiceTurnsBeforePersist,
    liveVoiceTurnsAfterReconnect,
    expectedInitialVisibleIds,
    expectedAfterSwitchToTaskBIds,
  };
}

/**
 * Convenience helper for consumers (such as Mobile tests) to verify the exact sequence:
 * Task A selected -> Task B selected -> None selected -> Task A renamed, plus activity visibility toggle.
 */
export function runSuperbotThreeSpeakerFixtureSequence() {
  const fixture = createSuperbotThreeSpeakerFixture();
  const step1TaskA = projectSuperbotThreeSpeakerConversation({
    superbotThread: fixture.superbotThread,
    taskThreads: [fixture.taskAThread],
  });
  const step2TaskB = projectSuperbotThreeSpeakerConversation({
    superbotThread: fixture.superbotThread,
    taskThreads: [fixture.taskBThread],
    priorEntries: step1TaskA.durableEntries,
  });
  const step3None = projectSuperbotThreeSpeakerConversation({
    superbotThread: fixture.superbotThread,
    taskThreads: [],
    priorEntries: step2TaskB.durableEntries,
  });
  const step4TaskARenamed = projectSuperbotThreeSpeakerConversation({
    superbotThread: fixture.superbotThread,
    taskThreads: [fixture.taskAThreadRenamed],
    priorEntries: step3None.durableEntries,
  });
  const activityVisible = projectSuperbotReadOnlyTaskActivity({
    taskThread: fixture.taskAThread,
    superbotThreadId: fixture.superbotThreadId,
    visible: true,
  });
  const activityHidden = projectSuperbotReadOnlyTaskActivity({
    taskThread: fixture.taskAThread,
    superbotThreadId: fixture.superbotThreadId,
    visible: false,
  });
  return {
    fixture,
    step1TaskA,
    step2TaskB,
    step3None,
    step4TaskARenamed,
    activityVisible,
    activityHidden,
  };
}
