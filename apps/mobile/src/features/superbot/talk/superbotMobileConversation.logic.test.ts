import {
  EnvironmentId,
  MessageId,
  RunId,
  ThreadId,
  VOICE_UTTERANCE_PREFIX,
} from "@t3tools/contracts";
import type {
  SuperbotConversationEntry,
  SuperbotProjectionSourceMessage,
  SuperbotProjectionTurnItemLike,
} from "@t3tools/shared/superbotConversationProjection";
import { describe, expect, it } from "vite-plus/test";

import {
  classifyNonHumanTranscriptBlockReason,
  normalizeHumanConversationText,
  projectMobileSuperbotConversation,
} from "./superbotMobileConversation.logic";

const ENV = EnvironmentId.make("env-synth-1");
const SUPERBOT_ID = ThreadId.make("thread-superbot-main");
const BUILD_THREAD_ID = ThreadId.make("thread-build-pipeline");
const MOBILE_THREAD_ID = ThreadId.make("thread-mobile-layout");

describe("superbotMobileConversation.logic (iPhone three-speaker clean transcript)", () => {
  it("withholds raw Markdown reports, private file:/// links, and server audit identifiers while preserving verbatim human text, ordinary Superbot turns (including inline code & router tool runs), and genuine named work-thread turns", () => {
    const superbotMessages: ReadonlyArray<SuperbotProjectionSourceMessage> = [
      // 1. Human typed message with local path and inline code -> MUST stay verbatim as "You"
      {
        id: MessageId.make("msg-human-1"),
        role: "user",
        text: "Check /Users/dev/app/src/config.ts and `const retries = 3` before shipping.",
        streaming: false,
        createdBy: "user",
        creationSource: "web",
        createdAt: "2026-12-01T10:00:00.000Z",
      },
      // 2. Superbot ordinary spoken/typed reply with casual inline backticks on a router tool run -> MUST stay verbatim as "Superbot"
      {
        id: MessageId.make("msg-sb-plain-1"),
        role: "assistant",
        text: "Retry count is already `3` in staging, and I asked Build pipeline to double-check the release checks.",
        streaming: false,
        runId: RunId.make("run-sb-router-1"),
        createdBy: "agent",
        creationSource: "web",
        createdAt: "2026-12-01T10:00:05.000Z",
      },
      // 3. Long raw Markdown + file:/// + server audit report persisted right on Superbot's main thread -> MUST be withheld
      {
        id: MessageId.make("msg-sb-raw-report"),
        role: "assistant",
        text: [
          "## Verification Report",
          "Audited [SuperbotScreen.tsx](file:///Users/dev/synth/apps/mobile/SuperbotScreen.tsx).",
          "- **Status:** Completed cleanly",
          "- **Audit:** environmentId: env-synth-1, runId: run:99887766, threadId: thread:abc12345",
          "```bash",
          "vp test run src/features/superbot/",
          "```",
        ].join("\n"),
        streaming: false,
        runId: RunId.make("run-sb-console-report"),
        createdBy: "agent",
        creationSource: "web",
        createdAt: "2026-12-01T10:00:10.000Z",
      },
      // 4. Console-style plain key-value audit dump on Superbot's main thread -> MUST be withheld
      {
        id: MessageId.make("msg-sb-kv-audit"),
        role: "assistant",
        text: [
          "Branch: synth-preview",
          "Worktree: clean",
          "Commit: 1a2b3c4d",
          "Checks: 189 passed",
        ].join("\n"),
        streaming: false,
        createdBy: "agent",
        creationSource: "web",
        createdAt: "2026-12-01T10:00:12.000Z",
      },
      // 5. Agent/MCP-injected watchdog report (role: user, createdBy: agent, creationSource: mcp, no known thread) -> MUST NOT appear as "You"!
      {
        id: MessageId.make("msg-watchdog-mcp"),
        role: "user",
        text: "Watchdog noticed thread:abc12345 idle for 120s; check runId=run:77665544.",
        streaming: false,
        createdBy: "agent",
        creationSource: "mcp",
        createdAt: "2026-12-01T10:00:15.000Z",
      },
      // 6. Voice-spoken human turn with system-appended t3-context:// footer -> clean spoken text as "You"
      {
        id: MessageId.make("msg-human-voice-2"),
        role: "user",
        text: `${VOICE_UTTERANCE_PREFIX} Did Build pipeline finish yet?\n\n[Build pipeline](t3-context://v1/thread/thread_superbot-task-build)`,
        streaming: false,
        createdBy: "user",
        creationSource: "web",
        createdAt: "2026-12-01T10:00:20.000Z",
      },
      // 7. Explicit plain-language work-thread reply attributed on Superbot thread -> MUST appear as actual named thread "Build pipeline"
      {
        id: MessageId.make("msg-explicit-build-reply"),
        role: "assistant",
        text: "Raw backend text ignored when superbotConversation is present",
        streaming: false,
        createdBy: "agent",
        creationSource: "web",
        createdAt: "2026-12-01T10:00:25.000Z",
        superbotConversation: {
          version: 1,
          kind: "t3bot_reply",
          text: "Release checks are green and the archive is ready.",
          source: {
            environmentId: ENV,
            threadId: BUILD_THREAD_ID,
            label: "Build pipeline",
            capturedAt: "2026-12-01T10:00:25.000Z",
          },
          executionMessageId: MessageId.make("exec-build-1"),
        },
      },
    ];

    const superbotTurnItems: ReadonlyArray<SuperbotProjectionTurnItemLike> = [
      // Proves a router tool call on Superbot's own run does NOT drop Superbot's plain spoken reply!
      {
        item: {
          type: "dynamic_tool",
          runId: RunId.make("run-sb-router-1"),
        },
      },
    ];

    const watchedThreadMessages: ReadonlyArray<SuperbotProjectionSourceMessage> = [
      // A. Legacy generic MCP message WITHOUT senderThreadId === superbotThreadId -> MUST NOT infer Superbot origin!
      {
        id: MessageId.make("msg-mcp-unattributed-user"),
        role: "user",
        text: "External automation triggered a check.",
        streaming: false,
        runId: RunId.make("run-other-mcp"),
        createdBy: "agent",
        creationSource: "mcp",
        createdAt: "2026-12-01T10:00:26.000Z",
      },
      {
        id: MessageId.make("msg-mcp-unattributed-reply"),
        role: "assistant",
        text: "External automation check finished.",
        streaming: false,
        runId: RunId.make("run-other-mcp"),
        createdBy: "agent",
        creationSource: "web",
        createdAt: "2026-12-01T10:00:27.000Z",
      },
      // B. Runless Superbot handoff + runless assistant message -> MUST NOT leak runless reply!
      {
        id: MessageId.make("msg-runless-handoff"),
        role: "user",
        text: "Please check layout metrics.",
        streaming: false,
        createdBy: "agent",
        creationSource: "mcp",
        senderThreadId: SUPERBOT_ID,
        createdAt: "2026-12-01T10:00:28.000Z",
      },
      {
        id: MessageId.make("msg-runless-assistant"),
        role: "assistant",
        text: "Unlinked runless message that could belong to another turn.",
        streaming: false,
        createdBy: "agent",
        creationSource: "web",
        createdAt: "2026-12-01T10:00:29.000Z",
      },
      // C. Genuine Superbot-originated run with matching runId, non-tool-bearing, plain reply -> MUST appear as "Mobile layout"!
      {
        id: MessageId.make("msg-genuine-handoff"),
        role: "user",
        text: "Can you verify bottom safe-area spacing?",
        streaming: false,
        runId: RunId.make("run-mobile-plain"),
        createdBy: "agent",
        creationSource: "mcp",
        senderThreadId: SUPERBOT_ID,
        createdAt: "2026-12-01T10:00:30.000Z",
      },
      {
        id: MessageId.make("msg-genuine-reply"),
        role: "assistant",
        text: "Safe-area spacing clears the home indicator cleanly.",
        streaming: false,
        runId: RunId.make("run-mobile-plain"),
        createdBy: "agent",
        creationSource: "web",
        createdAt: "2026-12-01T10:00:31.000Z",
      },
      // D. Genuine Superbot-originated run whose reply has file:/// link (even without tool items!) -> MUST be withheld!
      {
        id: MessageId.make("msg-genuine-raw-reply"),
        role: "assistant",
        text: "Updated [Screen.tsx](file:///Users/dev/synth/Screen.tsx) in thread:mobile-1234.",
        streaming: false,
        runId: RunId.make("run-mobile-plain"),
        createdBy: "agent",
        creationSource: "web",
        createdAt: "2026-12-01T10:00:32.000Z",
      },
    ];

    const result = projectMobileSuperbotConversation({
      superbotThread: {
        environmentId: ENV,
        threadId: SUPERBOT_ID,
        label: "Custom Internal Thread Title",
        messages: superbotMessages,
        visibleTurnItems: superbotTurnItems,
      },
      taskThreads: [
        {
          environmentId: ENV,
          threadId: MOBILE_THREAD_ID,
          label: "Mobile layout",
          messages: watchedThreadMessages,
          visibleTurnItems: [],
        },
      ],
      knownThreadTitlesById: new Map([
        [BUILD_THREAD_ID, "Build pipeline"],
        [MOBILE_THREAD_ID, "Mobile layout"],
      ]),
    });

    // Exactly the clean three-speaker turns appear with labels "You", "Superbot", and named threads.
    expect(
      result.entries.map((entry) => ({ speaker: entry.speakerLabel, text: entry.text })),
    ).toEqual([
      {
        speaker: "You",
        text: "Check /Users/dev/app/src/config.ts and `const retries = 3` before shipping.",
      },
      {
        speaker: "Lens-Rig",
        text: "Retry count is already `3` in staging, and I asked Build pipeline to double-check the release checks.",
      },
      {
        speaker: "You",
        text: "Did Build pipeline finish yet?",
      },
      {
        speaker: "Build pipeline",
        text: "Release checks are green and the archive is ready.",
      },
      {
        speaker: "Lens-Rig → Mobile layout",
        text: "Please check layout metrics.",
      },
      {
        speaker: "Lens-Rig → Mobile layout",
        text: "Can you verify bottom safe-area spacing?",
      },
      {
        speaker: "Mobile layout",
        text: "Safe-area spacing clears the home indicator cleanly.",
      },
    ]);

    const joined = result.entries.map((entry) => entry.text).join("\n");
    expect(joined).not.toContain("## Verification Report");
    expect(joined).not.toContain("file:///");
    expect(joined).not.toContain("run:99887766");
    expect(joined).not.toContain("t3-context://");
    expect(joined).not.toContain("Watchdog noticed");
    expect(joined).not.toContain("External automation");
    expect(joined).not.toContain("Unlinked runless");

    const withheldById = new Map(
      result.withheld.map((item) => [String(item.provenance.messageId), item.reason]),
    );
    expect(withheldById.get("msg-sb-raw-report")).toBe("private_file_link");
    expect(withheldById.get("msg-sb-kv-audit")).toBe("server_audit_identifier");
    expect(withheldById.get("msg-watchdog-mcp")).toBe("system_or_notification_dump");
    expect(withheldById.get("msg-mcp-unattributed-user")).toBe("non_superbot_origin");
    expect(withheldById.get("msg-mcp-unattributed-reply")).toBe("non_superbot_origin");
    expect(withheldById.get("msg-runless-assistant")).toBe("non_superbot_origin");
    expect(withheldById.get("msg-genuine-raw-reply")).toBe("private_file_link");
  });

  it("filters out earlier retained bad entries in priorEntries while keeping valid earlier named work-thread turns across switches and renames", () => {
    const earlierRetainedEntries: ReadonlyArray<SuperbotConversationEntry> = [
      // Valid earlier named work-thread turn (legacy "T3Bot · " prefix normalized to actual thread name)
      {
        id: `t3bot:${ENV}:${BUILD_THREAD_ID}:msg-valid-earlier`,
        speaker: "t3bot",
        kind: "t3bot_reply",
        speakerLabel: "T3Bot · Build pipeline",
        text: "Archive verification passed on the first try.",
        status: "final",
        source: "durable",
        createdAt: "2026-12-01T09:50:00.000Z",
        provenance: {
          environmentId: ENV,
          threadId: BUILD_THREAD_ID,
          label: "Build pipeline",
          messageId: MessageId.make("msg-valid-earlier"),
          capturedAt: "2026-12-01T09:50:00.000Z",
        },
      },
      // Earlier retained bad Superbot raw Markdown/file:/// report -> MUST be evicted!
      {
        id: `durable:${ENV}:${SUPERBOT_ID}:msg-old-bad-report`,
        speaker: "superbot",
        kind: "superbot",
        speakerLabel: "Lens-Rig",
        text: "## Earlier Cached Report\nChecked [App.tsx](file:///Users/dev/synth/App.tsx)\nrunId: run:old99999",
        status: "final",
        source: "durable",
        createdAt: "2026-12-01T09:51:00.000Z",
        provenance: {
          environmentId: ENV,
          threadId: SUPERBOT_ID,
          label: "Lens-Rig",
          messageId: MessageId.make("msg-old-bad-report"),
          capturedAt: "2026-12-01T09:51:00.000Z",
        },
      },
      // Earlier retained watched-thread message whose run turns out to be tool-bearing once turn items load -> MUST be evicted!
      {
        id: `t3bot:${ENV}:${MOBILE_THREAD_ID}:msg-became-tool-bearing`,
        speaker: "t3bot",
        kind: "t3bot_reply",
        speakerLabel: "Mobile layout",
        text: "Finished running the checks.",
        status: "final",
        source: "durable",
        createdAt: "2026-12-01T09:52:00.000Z",
        provenance: {
          environmentId: ENV,
          threadId: MOBILE_THREAD_ID,
          label: "Mobile layout",
          messageId: MessageId.make("msg-became-tool-bearing"),
          runId: RunId.make("run-now-tool-bearing"),
          capturedAt: "2026-12-01T09:52:00.000Z",
        },
      },
    ];

    const result = projectMobileSuperbotConversation({
      superbotThread: {
        environmentId: ENV,
        threadId: SUPERBOT_ID,
        label: "Lens-Rig",
        messages: [],
      },
      taskThreads: [
        {
          environmentId: ENV,
          threadId: MOBILE_THREAD_ID,
          label: "Mobile layout (Renamed)",
          messages: [
            {
              id: MessageId.make("msg-handoff-tool"),
              role: "user",
              text: "Check tests",
              streaming: false,
              runId: RunId.make("run-now-tool-bearing"),
              createdBy: "agent",
              creationSource: "mcp",
              senderThreadId: SUPERBOT_ID,
              createdAt: "2026-12-01T09:51:50.000Z",
            },
            {
              id: MessageId.make("msg-became-tool-bearing"),
              role: "assistant",
              text: "Finished running the checks.",
              streaming: false,
              runId: RunId.make("run-now-tool-bearing"),
              createdBy: "agent",
              creationSource: "web",
              createdAt: "2026-12-01T09:52:00.000Z",
            },
          ],
          visibleTurnItems: [
            {
              item: {
                type: "command_execution",
                runId: RunId.make("run-now-tool-bearing"),
              },
            },
          ],
        },
      ],
      priorEntries: earlierRetainedEntries,
    });

    // Valid earlier Build pipeline turn survives with immutable original label!
    // Both bad retained entries (raw Markdown/file:/// report AND newly tool-bearing turn) are evicted!
    expect(
      result.entries.map((entry) => ({ speaker: entry.speakerLabel, text: entry.text })),
    ).toEqual([
      {
        speaker: "Build pipeline",
        text: "Archive verification passed on the first try.",
      },
      {
        speaker: "Lens-Rig → Mobile layout (Renamed)",
        text: "Check tests",
      },
    ]);
    expect(result.entries.some((entry) => entry.text.includes("Earlier Cached Report"))).toBe(
      false,
    );
    expect(
      result.entries.some((entry) => entry.text.includes("Finished running the checks.")),
    ).toBe(false);
  });

  it("keeps normalizeHumanConversationText and classifyNonHumanTranscriptBlockReason surgical", () => {
    expect(
      normalizeHumanConversationText(
        `${VOICE_UTTERANCE_PREFIX} Check /Users/dev/app.ts and \`retries = 3\`\n\n[Mobile](t3-context://v1/thread/t1)`,
      ),
    ).toBe("Check /Users/dev/app.ts and `retries = 3`");

    expect(
      classifyNonHumanTranscriptBlockReason("Short answer with inline `retries = 3` stays clean."),
    ).toBeNull();
    expect(
      classifyNonHumanTranscriptBlockReason("See [file.ts](file:///Users/dev/file.ts) for more."),
    ).toBe("private_file_link");
    expect(classifyNonHumanTranscriptBlockReason("Done for threadId=thread:123456.")).toBe(
      "server_audit_identifier",
    );
    expect(classifyNonHumanTranscriptBlockReason("## Summary\nEverything passed cleanly.")).toBe(
      "raw_report_or_markdown",
    );
  });

  it("matches desktop 5ae4666 parity for delegated work-thread returns and unabridged three-speaker text", () => {
    const longHuman = `Please inspect every detail of the audio handoff flow across desktop and iPhone. ${"We need full continuity without truncation. ".repeat(8)}End of request.`;
    const longSuperbot = `I checked the shared room binding and kept your full conversation intact across both surfaces. ${"Everything stays audible and synchronized. ".repeat(8)}Ready when you are.`;
    const longNamedThread = `Verified safe-area insets, voice selector state, and collapsed updates drawer behavior. ${"All regression assertions passed cleanly. ".repeat(8)}Nothing dropped.`;

    const result = projectMobileSuperbotConversation({
      superbotThread: {
        environmentId: ENV,
        threadId: SUPERBOT_ID,
        messages: [
          {
            id: MessageId.make("m-long-human"),
            role: "user",
            text: `${VOICE_UTTERANCE_PREFIX} ${longHuman}`,
            streaming: false,
            createdAt: "2026-12-01T16:41:00.000Z",
          },
          {
            id: MessageId.make("m-long-superbot"),
            role: "assistant",
            text: longSuperbot,
            streaming: false,
            createdAt: "2026-12-01T16:41:05.000Z",
          },
          {
            id: MessageId.make("m-delegated-clean"),
            role: "user",
            text: `Delegated task [completed]: ${longNamedThread}`,
            streaming: false,
            createdBy: "agent",
            creationSource: "server",
            senderThreadId: MOBILE_THREAD_ID,
            notification: { summary: 'Delegated task "Mobile layout" completed' },
            createdAt: "2026-12-01T16:41:20.000Z",
          },
          {
            id: MessageId.make("m-delegated-raw-report"),
            role: "user",
            text: "Delegated task [completed]: ## Report\nSee [file](file:///Users/dev/app.ts)\nrunId: run:554433",
            streaming: false,
            createdBy: "agent",
            creationSource: "server",
            senderThreadId: MOBILE_THREAD_ID,
            notification: { summary: 'Delegated task "Mobile layout" completed' },
            createdAt: "2026-12-01T16:41:25.000Z",
          },
          {
            id: MessageId.make("m-unattributed-notification"),
            role: "user",
            text: "Delegated task [completed]: Unknown provenance",
            streaming: false,
            createdBy: "agent",
            creationSource: "server",
            notification: { summary: "Done" },
            createdAt: "2026-12-01T16:41:30.000Z",
          },
        ],
        visibleTurnItems: [],
      },
      knownThreadTitlesById: new Map([[MOBILE_THREAD_ID, "Mobile layout"]]),
    });

    expect(result.entries.map((entry) => [entry.speakerLabel, entry.text])).toEqual([
      ["You", longHuman],
      ["Lens-Rig", longSuperbot],
      ["Mobile layout", longNamedThread],
    ]);
  });
});
