import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { ProviderInstanceId } from "@t3tools/contracts";
import * as PtyAdapter from "@t3tools/shared/PtyAdapter";
import { assert, describe, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { ChildProcessSpawner } from "effect/process";

import { makeClaudeAuth } from "./ClaudeAuth.ts";

class FakePtyProcess implements PtyAdapter.PtyProcess {
  readonly pid = 4242;
  readonly writes: string[] = [];
  readonly resizes: Array<{ cols: number; rows: number }> = [];
  killed = false;
  private readonly dataListeners = new Set<(data: string) => void>();
  private readonly exitListeners = new Set<(event: PtyAdapter.PtyExitEvent) => void>();

  write(data: string): void {
    this.writes.push(data);
  }

  resize(cols: number, rows: number): void {
    this.resizes.push({ cols, rows });
  }

  kill(): void {
    this.killed = true;
  }

  onData(callback: (data: string) => void): () => void {
    this.dataListeners.add(callback);
    return () => this.dataListeners.delete(callback);
  }

  onExit(callback: (event: PtyAdapter.PtyExitEvent) => void): () => void {
    this.exitListeners.add(callback);
    return () => this.exitListeners.delete(callback);
  }

  emitData(data: string): void {
    for (const listener of this.dataListeners) listener(data);
  }

  emitExit(exitCode: number): void {
    for (const listener of this.exitListeners) listener({ exitCode, signal: null });
  }
}

const makeFakeSpawner = (exitCode = 0) => {
  const commands: Array<{ command: string; args: ReadonlyArray<string> }> = [];
  const layer = Layer.succeed(
    ChildProcessSpawner.ChildProcessSpawner,
    ChildProcessSpawner.make((command) => {
      if (command._tag === "StandardCommand") {
        commands.push({ command: command.command, args: command.args.map(String) });
      }
      return Effect.succeed({
        pid: 1001 as never,
        exitCode: Effect.succeed(exitCode as never),
        isRunning: Effect.succeed(false),
        kill: () => Effect.void,
        stdin: undefined as never,
        stdout: Stream.empty,
        stderr: Stream.empty,
        all: Stream.empty,
        getInputFd: () => undefined as never,
        getOutputFd: () => Stream.empty,
      } as never);
    }),
  );
  return { commands, layer };
};

describe("ClaudeAuth", () => {
  it.effect(
    "runs claude auth login in a PTY, forwards input/output, and refreshes on success",
    () =>
      Effect.gen(function* () {
        const scope = yield* Scope.make();
        const spawned: PtyAdapter.PtySpawnInput[] = [];
        const proc = new FakePtyProcess();
        const ptyLayer = Layer.succeed(PtyAdapter.PtyAdapter, {
          spawn: (input) => {
            spawned.push(input);
            return Effect.succeed(proc);
          },
        });
        const spawner = makeFakeSpawner(0);
        const changed = yield* Deferred.make<void>();

        const controller = yield* makeClaudeAuth({
          instanceId: ProviderInstanceId.make("claudeAgent"),
          continuationGroupKey: "default",
          binaryPath: "/usr/local/bin/claude",
          enabled: true,
          cwd: "/tmp",
          environment: { CLAUDE_CONFIG_DIR: "/tmp/claude-home" },
          onChanged: Deferred.succeed(changed, undefined).pipe(Effect.asVoid),
        }).pipe(
          Effect.provide(Layer.mergeAll(ptyLayer, spawner.layer, NodeCrypto.layerSecureRandom)),
          Scope.provide(scope),
        );

        const started = yield* controller.start("session-1", undefined, "claudeai");
        assert.isNotNull(started.flowId);

        yield* controller.subscribe("session-1").pipe(
          Stream.filter((state) => state.interaction?.type === "terminal"),
          Stream.runHead,
        );

        assert.strictEqual(spawned.length, 1);
        assert.strictEqual(spawned[0]?.shell, "/usr/local/bin/claude");
        assert.deepStrictEqual(spawned[0]?.args, ["auth", "login", "--claudeai"]);
        assert.strictEqual(spawned[0]?.env.CLAUDE_CONFIG_DIR, "/tmp/claude-home");

        const waitingForOutput = yield* controller.subscribe("session-1").pipe(
          Stream.filter(
            (state) =>
              state.interaction?.type === "terminal" &&
              state.interaction.output.includes("https://claude.ai/oauth"),
          ),
          Stream.runHead,
          Effect.forkChild,
        );

        proc.emitData("Open https://claude.ai/oauth\r\nPaste code: ");
        yield* Fiber.join(waitingForOutput);

        yield* controller.respond!("session-1", {
          instanceId: ProviderInstanceId.make("claudeAgent"),
          flowId: started.flowId!,
          interactionId: "terminal",
          response: { type: "terminal", data: "abc123\r", size: { cols: 100, rows: 30 } },
        });
        assert.deepStrictEqual(proc.writes, ["abc123\r"]);
        assert.deepStrictEqual(proc.resizes, [{ cols: 100, rows: 30 }]);

        const waitingForDone = yield* controller.subscribe("session-1").pipe(
          Stream.filter((state) => state.phase === "succeeded"),
          Stream.runHead,
          Effect.forkChild,
        );
        proc.emitExit(0);
        yield* Fiber.join(waitingForDone);
        yield* Deferred.await(changed);
        yield* Scope.close(scope, Exit.void);
      }),
  );

  it.effect("runs claude auth logout and refreshes state", () =>
    Effect.gen(function* () {
      const scope = yield* Scope.make();
      const spawner = makeFakeSpawner(0);
      let changedCount = 0;

      const controller = yield* makeClaudeAuth({
        instanceId: ProviderInstanceId.make("claudeAgent"),
        continuationGroupKey: "default",
        binaryPath: "claude",
        enabled: true,
        cwd: "/tmp",
        environment: {},
        onChanged: Effect.sync(() => {
          changedCount += 1;
        }),
      }).pipe(
        Effect.provide(Layer.mergeAll(spawner.layer, NodeCrypto.layerSecureRandom)),
        Scope.provide(scope),
      );

      yield* controller.logout(Effect.void);
      assert.deepStrictEqual(spawner.commands, [{ command: "claude", args: ["auth", "logout"] }]);
      assert.strictEqual(changedCount, 1);
      yield* Scope.close(scope, Exit.void);
    }),
  );
});
