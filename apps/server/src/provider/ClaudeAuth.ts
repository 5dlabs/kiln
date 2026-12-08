import {
  ProviderSetupError,
  type ProviderAuthMethod,
  type ProviderInstanceId,
} from "@t3tools/contracts";
import * as ProviderAuthFlow from "@t3tools/provider-core/server/providerAuthFlow";
import * as PtyAdapter from "@t3tools/shared/PtyAdapter";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

const CLAUDE_AUTH_METHODS: ReadonlyArray<ProviderAuthMethod> = [
  {
    id: "claudeai",
    name: "Claude account",
    description: "Sign in with your Claude subscription (Pro, Max, or Team).",
    type: "terminal",
  },
  {
    id: "console",
    name: "Anthropic Console",
    description: "Sign in with Anthropic Console API billing.",
    type: "terminal",
  },
];

const MAX_TRANSCRIPT_CHARS = 16_384;

export interface ClaudeAuthOptions {
  readonly instanceId: ProviderInstanceId;
  readonly continuationGroupKey: string;
  readonly binaryPath: string;
  readonly enabled: boolean;
  readonly cwd: string;
  readonly environment: NodeJS.ProcessEnv;
  readonly onChanged: Effect.Effect<void>;
}

export const makeClaudeAuth = Effect.fn("makeClaudeAuth")(function* (options: ClaudeAuthOptions) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const pty = yield* Effect.serviceOption(PtyAdapter.PtyAdapter);

  const failure = (operation: "start" | "respond" | "logout", detail: string, cause?: unknown) =>
    new ProviderSetupError({
      instanceId: options.instanceId,
      operation,
      detail,
      ...(cause !== undefined ? { cause } : {}),
    });

  const authenticate = Effect.fn("ClaudeAuth.authenticate")(function* (
    methodId: string,
    context: ProviderAuthFlow.ProviderAuthFlowContext,
  ) {
    if (!options.enabled) {
      return yield* failure("start", "Enable Claude before signing in.");
    }
    if (Option.isNone(pty)) {
      return yield* failure(
        "start",
        "Interactive Claude sign-in is unavailable on this environment.",
      );
    }

    const flag = methodId === "console" ? "--console" : "--claudeai";
    const exited = yield* Deferred.make<number>();
    const output = yield* Queue.sliding<string>(64);
    const process = yield* pty.value
      .spawn({
        shell: options.binaryPath,
        args: ["auth", "login", flag],
        cwd: options.cwd,
        cols: 80,
        rows: 24,
        env: options.environment,
      })
      .pipe(
        Effect.mapError((cause) =>
          failure("start", "Could not start the Claude sign-in terminal.", cause),
        ),
      );

    const detachData = process.onData((data) => {
      Queue.offerUnsafe(output, data.slice(-MAX_TRANSCRIPT_CHARS));
    });
    const detachExit = process.onExit(({ exitCode }) => {
      Deferred.doneUnsafe(exited, Effect.succeed(exitCode));
    });
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        detachData();
        detachExit();
        try {
          process.kill();
        } catch {}
      }),
    );

    let transcript = "";
    let outputOffset = 0;
    const update = () =>
      context.setInteraction(
        { type: "terminal", id: "terminal", output: transcript, outputOffset },
        (response) =>
          response.type === "terminal"
            ? Effect.try({
                try: () => {
                  if (response.size) process.resize(response.size.cols, response.size.rows);
                  if (response.data) process.write(response.data);
                },
                catch: () =>
                  failure("respond", "The Claude sign-in terminal is no longer available."),
              })
            : Effect.void,
      );

    yield* update();
    yield* Queue.take(output).pipe(
      Effect.flatMap((data) => {
        outputOffset += data.length;
        transcript = (transcript + data).slice(-MAX_TRANSCRIPT_CHARS);
        return update();
      }),
      Effect.forever,
      Effect.forkScoped,
    );

    const exitCode = yield* Deferred.await(exited);
    if (exitCode !== 0) {
      return yield* failure("start", "Claude sign-in did not finish successfully.");
    }

    yield* context.verifying;
    yield* options.onChanged;
  });

  const logout = Effect.scoped(
    Effect.gen(function* () {
      const command = ChildProcess.make(options.binaryPath, ["auth", "logout"], {
        cwd: options.cwd,
        env: options.environment,
        stdin: "ignore",
        stdout: "ignore",
        stderr: "ignore",
      });
      const child = yield* spawner
        .spawn(command)
        .pipe(
          Effect.mapError((cause) => failure("logout", "Could not start Claude sign-out.", cause)),
        );
      const exitCode = yield* child.exitCode.pipe(
        Effect.mapError((cause) => failure("logout", "Claude sign-out failed.", cause)),
      );
      if (exitCode !== 0) {
        return yield* failure("logout", "Claude sign-out did not finish successfully.");
      }
    }),
  ).pipe(
    Effect.timeoutOrElse({
      duration: "30 seconds",
      orElse: () => Effect.fail(failure("logout", "Claude did not finish signing out in time.")),
    }),
    Effect.andThen(options.onChanged),
  );

  return yield* ProviderAuthFlow.make({
    instanceId: options.instanceId,
    credentialBinding: { owner: "provider", key: `claude:${options.continuationGroupKey}` },
    methods: Effect.succeed(CLAUDE_AUTH_METHODS),
    defaultMethodId: "claudeai",
    authenticate,
    logout,
  });
});
