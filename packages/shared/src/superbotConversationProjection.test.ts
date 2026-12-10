import { describe, expect, it } from "vite-plus/test";
import type { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts";

import {
  createSuperbotThreeSpeakerFixture,
  runSuperbotThreeSpeakerFixtureSequence,
} from "./superbotConversationFixtures.ts";
import {
  projectSuperbotReadOnlyTaskActivity,
  projectSuperbotThreeSpeakerConversation,
} from "./superbotConversationProjection.ts";

describe("superbotConversationProjection", () => {
  it("projects three distinct speakers while preserving human text verbatim and withholding raw/tool-bearing output", () => {
    const fixture = createSuperbotThreeSpeakerFixture();
    const result = projectSuperbotThreeSpeakerConversation({
      superbotThread: fixture.superbotThread,
      taskThreads: [fixture.taskAThread],
    });

    expect(result.conversationScopeKey).toBe(
      `${fixture.environmentId}:${fixture.superbotThreadId}`,
    );
    expect(result.entries.map((entry) => entry.id)).toEqual(fixture.expectedInitialVisibleIds);

    // 1. Human-authored text with filesystem path and inline code is preserved verbatim.
    const human1 = result.entries[0]!;
    expect(human1.speaker).toBe("human");
    expect(human1.kind).toBe("human");
    expect(human1.speakerLabel).toBe("You");
    expect(human1.text).toBe(
      "Check /Users/edge/app/src/deploy.ts and `const retries = 3` before shipping.",
    );

    // 2. Superbot -> Human reply
    const superbot1 = result.entries[1]!;
    expect(superbot1.speaker).toBe("superbot");
    expect(superbot1.kind).toBe("superbot");
    expect(superbot1.speakerLabel).toBe("Superbot");

    // 3. Superbot -> selected T3Bot handoff with captured target provenance
    const handoff1 = result.entries[2]!;
    expect(handoff1.speaker).toBe("superbot");
    expect(handoff1.kind).toBe("superbot_to_t3bot");
    expect(handoff1.speakerLabel).toBe("Kilne → Deploy API");
    expect(handoff1.provenance.threadId).toBe(fixture.superbotThreadId);
    expect(handoff1.targetProvenance).toEqual(
      expect.objectContaining({
        environmentId: fixture.environmentId,
        threadId: fixture.taskAThreadId,
        label: "Deploy API",
      }),
    );

    // 4. Selected T3Bot readable reply with captured source provenance
    const reply1 = result.entries[3]!;
    expect(reply1.speaker).toBe("t3bot");
    expect(reply1.kind).toBe("t3bot_reply");
    expect(reply1.speakerLabel).toBe("T3Bot · Deploy API");
    expect(reply1.text).toBe("Staging retries are already set to 3 and the health check is green.");
    expect(reply1.provenance).toEqual(
      expect.objectContaining({
        environmentId: fixture.environmentId,
        threadId: fixture.taskAThreadId,
        label: "Deploy API",
      }),
    );

    // 5. Voice-prefixed Human utterance has only its VOICE_UTTERANCE_PREFIX stripped.
    const human2 = result.entries[5]!;
    expect(human2.speaker).toBe("human");
    expect(human2.text).toBe("Now check the migration task too.");

    // 6. Verify withheld raw/tool-bearing/commentary/system/non-Superbot messages.
    const withheldByReason = new Map(
      result.withheld.map((item) => [item.provenance.messageId, item.reason]),
    );
    expect(withheldByReason.get("msg-superbot-commentary-1" as MessageId)).toBe("commentary_phase");
    expect(
      withheldByReason.get(
        "message:superbot-delegation-return:thread-task-deploy:run-deploy-tools" as MessageId,
      ),
    ).toBe("system_or_notification_dump");
    expect(withheldByReason.get("msg-deploy-direct-user" as MessageId)).toBe("non_superbot_origin");
    expect(withheldByReason.get("msg-deploy-direct-reply" as MessageId)).toBe(
      "non_superbot_origin",
    );
    expect(withheldByReason.get("msg-deploy-raw-tool-report" as MessageId)).toBe(
      "tool_bearing_run",
    );
    expect(withheldByReason.get("msg-deploy-raw-diff" as MessageId)).toBe("raw_execution_output");

    // Raw tool/relay strings must never appear in the projected conversation transcript.
    const transcriptText = result.entries.map((entry) => entry.text).join("\n");
    expect(transcriptText).not.toContain("REPORT_ONLY");
    expect(transcriptText).not.toContain("Source thread:");
    expect(transcriptText).not.toContain("diff --git");
    expect(transcriptText).not.toContain("Smoke test passed after running pnpm test");
  });

  it("retains immutable captured provenance across task selection changes and renames", () => {
    const sequence = runSuperbotThreeSpeakerFixtureSequence();
    const { fixture, step2TaskB, step3None, step4TaskARenamed } = sequence;

    // Switching from Deploy API -> Fix migration preserves Deploy API entries and adds Fix migration entries.
    expect(step2TaskB.entries.map((entry) => entry.id)).toEqual(
      fixture.expectedAfterSwitchToTaskBIds,
    );

    const deployReplyAfterSwitch = step2TaskB.entries.find(
      (entry) =>
        entry.id === `t3bot:${fixture.environmentId}:${fixture.taskAThreadId}:msg-deploy-reply-1`,
    );
    expect(deployReplyAfterSwitch).toBeDefined();
    expect(deployReplyAfterSwitch?.speakerLabel).toBe("T3Bot · Deploy API");
    expect(deployReplyAfterSwitch?.provenance.threadId).toBe(fixture.taskAThreadId);
    expect(deployReplyAfterSwitch?.provenance.label).toBe("Deploy API");

    // Explicit protocol attribution (`superbotConversation`) on a tool-bearing run projects cleanly
    // with the purpose-built conversational text instead of the raw shell log.
    const migrationReply = step2TaskB.entries.find(
      (entry) =>
        entry.id ===
        `t3bot:${fixture.environmentId}:${fixture.taskBThreadId}:msg-migration-summary-1`,
    );
    expect(migrationReply).toBeDefined();
    expect(migrationReply?.speaker).toBe("t3bot");
    expect(migrationReply?.speakerLabel).toBe("T3Bot · Fix migration");
    expect(migrationReply?.text).toBe(
      "Migration dry run finished cleanly with zero pending lock conflicts.",
    );
    expect(migrationReply?.text).not.toContain("pnpm db:migrate");

    // Switching to None preserves all earlier attributed messages in stable order.
    expect(step3None.entries.map((entry) => entry.id)).toEqual(
      fixture.expectedAfterSwitchToTaskBIds,
    );

    // Switching back to Task A after its thread title was renamed must NOT relabel or duplicate earlier entries.
    expect(step4TaskARenamed.entries.map((entry) => entry.id)).toEqual(
      fixture.expectedAfterSwitchToTaskBIds,
    );
    const deployReplyAfterRename = step4TaskARenamed.entries.find(
      (entry) =>
        entry.id === `t3bot:${fixture.environmentId}:${fixture.taskAThreadId}:msg-deploy-reply-1`,
    );
    expect(deployReplyAfterRename?.speakerLabel).toBe("T3Bot · Deploy API");
    expect(deployReplyAfterRename?.provenance.label).toBe("Deploy API");
  });

  it("dedupes live voice turns cleanly against durable messages and across reconnects", () => {
    const fixture = createSuperbotThreeSpeakerFixture();
    const beforeReconnect = projectSuperbotThreeSpeakerConversation({
      superbotThread: fixture.superbotThread,
      taskThreads: [fixture.taskAThread],
      voiceTargetsSuperbot: true,
      liveVoiceTurns: fixture.liveVoiceTurnsBeforePersist,
      provisionalHeard: "Now check the migration task too.",
      heardFinal: false,
    });

    // User turn "Now check the migration task too." is already persisted in durable messages -> deduped!
    // Provisional heard with identical text -> deduped!
    // Assistant live turn "Checking the migration task now." -> appended once.
    const matchingUserCount = beforeReconnect.entries.filter(
      (entry) => entry.text === "Now check the migration task too.",
    ).length;
    expect(matchingUserCount).toBe(1);
    const liveAssistantTurns = beforeReconnect.entries.filter(
      (entry) => entry.source === "live_voice",
    );
    expect(liveAssistantTurns).toHaveLength(1);
    expect(liveAssistantTurns[0]?.text).toBe("Checking the migration task now.");
    expect(liveAssistantTurns[0]?.status).toBe("streaming");

    // Reconnect replays turns with fresh IDs; durable messages still dedupe user turn, and assistant finalizes cleanly.
    const afterReconnect = projectSuperbotThreeSpeakerConversation({
      superbotThread: fixture.superbotThread,
      taskThreads: [fixture.taskAThread],
      priorEntries: beforeReconnect.durableEntries,
      voiceTargetsSuperbot: true,
      liveVoiceTurns: fixture.liveVoiceTurnsAfterReconnect,
    });
    expect(
      afterReconnect.entries.filter((entry) => entry.text === "Now check the migration task too."),
    ).toHaveLength(1);
    expect(
      afterReconnect.entries.filter((entry) => entry.text === "Checking the migration task now."),
    ).toHaveLength(1);
  });

  it("toggles optional read-only task activity independently with deterministic streaming card keys", () => {
    const { fixture, activityVisible, activityHidden } = runSuperbotThreeSpeakerFixtureSequence();

    expect(activityVisible.visible).toBe(true);
    expect(activityVisible.threadId).toBe(fixture.taskAThreadId);
    expect(activityVisible.threadLabel).toBe("Deploy API");
    expect(activityVisible.totalCount).toBe(fixture.taskAThread.messages.length);
    expect(activityVisible.items).toHaveLength(fixture.taskAThread.messages.length);
    expect(activityVisible.items[0]?.id).toBe(
      `activity:${fixture.environmentId}:${fixture.taskAThreadId}:msg-deploy-direct-user`,
    );

    // Toggling hidden empties rendered items while preserving totalCount and selected thread metadata.
    expect(activityHidden.visible).toBe(false);
    expect(activityHidden.threadId).toBe(fixture.taskAThreadId);
    expect(activityHidden.totalCount).toBe(activityVisible.totalCount);
    expect(activityHidden.items).toHaveLength(0);

    // Streaming in-place update keeps the exact same deterministic card ID.
    const streamingMessageId = "msg-stream-1" as MessageId;
    const streamingTick1 = projectSuperbotReadOnlyTaskActivity({
      taskThread: {
        environmentId: "env-local" as EnvironmentId,
        threadId: "thread-task-stream" as ThreadId,
        label: "Stream task",
        messages: [
          {
            id: streamingMessageId,
            role: "assistant",
            text: "Working on step 1",
            streaming: true,
            createdAt: "2026-11-29T18:01:00.000Z",
          },
        ],
      },
      superbotThreadId: fixture.superbotThreadId,
      visible: true,
    });
    const streamingTick2 = projectSuperbotReadOnlyTaskActivity({
      taskThread: {
        environmentId: "env-local" as EnvironmentId,
        threadId: "thread-task-stream" as ThreadId,
        label: "Stream task",
        messages: [
          {
            id: streamingMessageId,
            role: "assistant",
            text: "Working on step 1... done!",
            streaming: false,
            createdAt: "2026-11-29T18:01:00.000Z",
          },
        ],
      },
      superbotThreadId: fixture.superbotThreadId,
      visible: true,
    });
    expect(streamingTick1.items[0]?.id).toBe(streamingTick2.items[0]?.id);
    expect(streamingTick1.items[0]?.streaming).toBe(true);
    expect(streamingTick2.items[0]?.streaming).toBe(false);
  });
});
