import { assert, it } from "@effect/vitest";
import { MessageId, ProjectId, RunId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import { bindVoiceThreadWork } from "./VoiceThreadWork.ts";

it.effect("sends a spoken turn to the authorized chat once across reconnects", () =>
  Effect.gen(function* () {
    const target = {
      projectId: ProjectId.make("project:work"),
      threadId: ThreadId.make("thread:work"),
    };
    const runId = RunId.make("run:work");
    const commands: ThreadManagement.ThreadManagementSendInput[] = [];
    const receipts = new Set<string>();
    const settled: string[] = [];
    const threads = yield* ThreadManagement.ThreadManagementService.pipe(
      Effect.provide(
        Layer.mock(ThreadManagement.ThreadManagementService)({
          sendToThread: (input) =>
            Effect.sync(() => {
              commands.push(input);
              receipts.add(input.commandId);
              return {
                message: { id: MessageId.make(input.messageId) },
                run: { id: runId, status: "running" },
                delivery: "steered",
              } as never;
            }),
          awaitSteerSettled: (commandId) => Effect.sync(() => void settled.push(commandId)),
          getProjectThreadRecords: (scope, _fields, filter) =>
            Effect.sync(() => {
              assert.deepEqual(scope, target);
              assert.deepEqual(filter?.runIds, [runId]);
              return { runs: [{ id: runId, status: "running" }] } as never;
            }),
        }),
      ),
    );

    const first = yield* bindVoiceThreadWork(threads, target).submit(
      "operation:1",
      "Check the build",
    );
    const reconnected = bindVoiceThreadWork(threads, target);
    assert.deepEqual(yield* reconnected.submit("operation:1", "Check the build"), first);
    assert.equal(receipts.size, 1);
    assert.equal(first.delivery, "steered");
    // Delivered as typing it would be: the user's message, joining a running turn when there is one.
    assert.deepInclude(commands[0], {
      threadId: target.threadId,
      mode: "auto",
      createdBy: "user",
      text: "[voice] Check the build",
    });
    assert.isTrue(commands[0]?.messageId.startsWith("voice-message:realtime:"));
    // The steer to wait for is found by the command that sent the turn, so the two must agree.
    yield* reconnected.steerSettled("operation:1");
    assert.deepEqual(settled, [commands[0]!.commandId]);
    assert.deepEqual(yield* reconnected.status(first.runId), {
      threadId: target.threadId,
      runId,
      status: "running",
    });
  }),
);
