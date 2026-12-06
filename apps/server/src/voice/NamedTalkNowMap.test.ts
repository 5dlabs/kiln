import {
  MessageId,
  ProjectId,
  ProviderInstanceId,
  RunId,
  ThreadId,
  type OrchestrationV2DomainEvent,
} from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import type { ThreadManagementService } from "../orchestration-v2/ThreadManagementService.ts";
import { makeNamedTalkNowMap } from "./NamedTalkNowMap.ts";
import type { NowMapPayload } from "./NowMap.ts";

const projectId = ProjectId.make("project-now");
const superbotId = ThreadId.make("thread-superbot");
const taskId = ThreadId.make("thread-task");
const at = DateTime.makeUnsafe(0);
const shell = (fields: Record<string, unknown>) => ({
  projectId,
  archivedAt: null,
  deletedAt: null,
  lineage: {},
  creationSource: "user",
  branch: null,
  worktreePath: null,
  pendingRuntimeRequest: null,
  latestRunId: null,
  activeRunId: null,
  updatedAt: at,
  modelSelection: { instanceId: ProviderInstanceId.make("claudeAgent"), model: "claude-haiku" },
  ...fields,
});

describe("makeNamedTalkNowMap", () => {
  it.effect("publishes one coalesced map per burst of events and local turns", () =>
    Effect.gen(function* () {
      const events = yield* Queue.unbounded<OrchestrationV2DomainEvent>();
      const published = yield* Queue.unbounded<NowMapPayload>();
      const threads = {
        streamDomainEvents: Stream.fromQueue(events),
        getThreadShell: () =>
          Effect.succeed(
            shell({
              id: superbotId,
              title: "Superbot",
              status: "running",
              branch: "main",
              latestRunId: RunId.make("run-superbot"),
            }),
          ),
        getShellSnapshot: () =>
          Effect.succeed({
            threads: [
              shell({ id: superbotId, title: "Superbot", status: "running" }),
              shell({
                id: taskId,
                title: "Fix login",
                status: "running",
                activeRunId: RunId.make("run-task"),
                latestRunId: RunId.make("run-task"),
              }),
            ],
          }),
      } as unknown as ThreadManagementService["Service"];
      const nowMap = yield* makeNamedTalkNowMap({
        threads,
        target: { projectId, threadId: superbotId },
        scopedProjectId: null,
        environmentLabel: "Studio Mac",
        project: { title: "t3code", workspaceRoot: "/code/t3code" },
        superbot: {
          title: "Superbot",
          modelSelection: { instanceId: ProviderInstanceId.make("antigravity"), model: "neon" },
        },
      });
      yield* nowMap.run((map) => Queue.offerUnsafe(published, map)).pipe(Effect.forkScoped);

      yield* TestClock.adjust("250 millis");
      const first = yield* Queue.take(published);
      expect(first.sections.map((section) => section.name)).toEqual([
        "where",
        "who",
        "capabilities",
        "problem",
        "work",
      ]);
      expect(first.tasks).toEqual([
        { threadId: taskId, title: "Fix login", status: "running", runId: "run-task" },
      ]);
      expect(first.text).toContain("- branch: main");
      expect(first.text).toContain('- worker "Fix login": claudeAgent/claude-haiku');
      expect(first.where).toEqual({
        environment: "Studio Mac",
        project: "t3code",
        thread: "Superbot",
        branch: "main",
        worktree: null,
      });
      expect(first.who.workers).toEqual([
        { threadId: taskId, title: "Fix login", provider: "claudeAgent", model: "claude-haiku" },
      ]);
      expect(first.text).toContain("- state: in progress");

      yield* Queue.offer(events, {
        type: "turn-item.updated",
        threadId: taskId,
        payload: { runId: "run-task", type: "file_change", status: "running" },
      } as unknown as OrchestrationV2DomainEvent);
      yield* Queue.offer(events, {
        type: "message.updated",
        threadId: superbotId,
        payload: {
          id: MessageId.make("message-1"),
          threadId: superbotId,
          role: "user",
          text: "[voice] Fix the login bug",
          streaming: false,
          updatedAt: at,
        },
      } as unknown as OrchestrationV2DomainEvent);
      yield* nowMap.noteLocalTurn({
        turnId: "local-1",
        route: "answer",
        text: "Which branch?",
        answer: "Main.",
      });
      yield* TestClock.adjust("250 millis");
      const second = yield* Queue.take(published);
      expect(second.text).toContain("Fix login: Running · editing files");
      expect(second.text).toContain("user: Fix the login bug");
      expect(second.text).toContain("superbot: Main.");
      expect(yield* Queue.size(published)).toBe(0);
    }),
  );

  it.effect(
    "normalizes live task statuses to running for the worker and hydrates recent thread history",
    () =>
      Effect.gen(function* () {
        const events = yield* Queue.unbounded<OrchestrationV2DomainEvent>();
        const published = yield* Queue.unbounded<NowMapPayload>();
        const startingId = ThreadId.make("thread-starting");
        const waitingId = ThreadId.make("thread-waiting");
        const doneId = ThreadId.make("thread-done");
        const threads = {
          streamDomainEvents: Stream.fromQueue(events),
          getThreadShell: () =>
            Effect.succeed(shell({ id: superbotId, title: "Superbot", status: "idle" })),
          getProjectThreadRecords: () =>
            Effect.succeed({
              messages: [
                {
                  id: MessageId.make("m-0"),
                  role: "user",
                  text: "[voice] Are tests green?",
                  streaming: false,
                  updatedAt: at,
                },
                {
                  id: MessageId.make("m-1"),
                  role: "assistant",
                  text: "Yes, all green.",
                  streaming: false,
                  updatedAt: at,
                },
              ],
            }),
          getShellSnapshot: () =>
            Effect.succeed({
              threads: [
                shell({
                  id: startingId,
                  title: "Warm cache",
                  status: "starting",
                  activeRunId: RunId.make("run-starting"),
                }),
                shell({
                  id: waitingId,
                  title: "Deploy fix",
                  status: "waiting",
                  activeRunId: RunId.make("run-waiting"),
                  pendingRuntimeRequest: { kind: "command_approval" },
                }),
                shell({
                  id: doneId,
                  title: "Lint pass",
                  status: "completed",
                  latestRunId: RunId.make("run-done"),
                }),
              ],
            }),
        } as unknown as ThreadManagementService["Service"];
        const nowMap = yield* makeNamedTalkNowMap({
          threads,
          target: { projectId, threadId: superbotId },
          scopedProjectId: null,
          environmentLabel: "Studio Mac",
          project: { title: "t3code", workspaceRoot: "/code/t3code" },
          superbot: {
            title: "Superbot",
            modelSelection: { instanceId: ProviderInstanceId.make("antigravity"), model: "neon" },
          },
        });
        yield* nowMap.run((map) => Queue.offerUnsafe(published, map)).pipe(Effect.forkScoped);

        yield* TestClock.adjust("250 millis");
        const first = yield* Queue.take(published);
        expect(first.tasks).toEqual([
          { threadId: waitingId, title: "Deploy fix", status: "running", runId: "run-waiting" },
          { threadId: startingId, title: "Warm cache", status: "running", runId: "run-starting" },
          { threadId: doneId, title: "Lint pass", status: "completed", runId: "run-done" },
        ]);
        expect(first.text).toContain("Deploy fix: waiting on you (Needs approval)");
        expect(first.text).toContain("Warm cache: Starting");
        expect(first.text).toContain("user: Are tests green?");
        expect(first.text).toContain("superbot: Yes, all green.");
      }),
  );
});
