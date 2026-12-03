// @effect-diagnostics nodeBuiltinImport:off -- node:sqlite and lstat read the native session log.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import type { OrchestrationV2ProviderFailure } from "@t3tools/contracts";
import { makeProviderFailure } from "@t3tools/provider-core/server/failure";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as EffectAcpSchema from "effect-acp/compat";

import { antigravityManagedPath, antigravityProfileRoot } from "./AntigravityProfilePaths.ts";

// CORTEX_STEP_TYPE_ERROR_MESSAGE in the native trajectory.
const ERROR_STEP_TYPE = 17;
// Stale RUNNING/WAITING async tasks make resumed sessions hang in STATE_WAITING_FOR_TASKS.
// Exclude CHECKPOINT (23): canceling a checkpoint breaks context summarization.
const STALE_TASK_STEP_TYPES = [21, 132] as const; // RUN_COMMAND, SCHEDULE
const STALE_TASK_STEP_STATUSES = [2, 6] as const; // RUNNING, WAITING
const CANCELED_STEP_STATUS = 7; // CORTEX_STEP_STATUS_CANCELED
const STEP_STATUS_PROTO_FIELD = 4;
// The harness error text leads the payload; a Go stack trace follows it.
const MAX_ERROR_PAYLOAD_BYTES = 16_384;
// The Go harness's rendering of a Google API error, as the agent's api_errors.py reads it.
const API_ERROR = /Error (\d{3}), Message: (.+?), Status: ([A-Z_]+)/s;
const QUOTA_EXHAUSTED = /\breason:QUOTA_EXHAUSTED\b/;
const RESET_TIMESTAMP = /\bquotaResetTimeStamp:([^\s\]]+)/;
const RESET_DELAY = /\bquotaResetDelay:((?:\d+(?:\.\d+)?(?:ns|us|µs|μs|ms|h|m|s))+)(?=[\s\]])/;
// google.rpc.RetryInfo, which plain rate limits carry instead of a quota reset.
const RETRY_DELAY = /\bretryDelay:((?:\d+(?:\.\d+)?(?:ns|us|µs|μs|ms|h|m|s))+)(?=[\s\]])/;
const GO_DURATION_PART = /(\d+(?:\.\d+)?)(ns|us|µs|μs|ms|h|m|s)/g;
const GO_DURATION_UNIT_MS: Record<string, number> = {
  ns: 1e-6,
  us: 1e-3,
  µs: 1e-3,
  μs: 1e-3,
  ms: 1,
  s: 1_000,
  m: 60_000,
  h: 3_600_000,
};
const NATIVE_SESSION_ID = /^[\w-]+$/;

interface LastStep {
  readonly type: number;
  readonly payload: Uint8Array | null;
}

class AntigravitySessionLogError extends Schema.TaggedError<AntigravitySessionLogError>()(
  "AntigravitySessionLogError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return "Could not read the Antigravity session log.";
  }
}

const sessionLogError = (cause: unknown) => new AntigravitySessionLogError({ cause });

const readSteps = <A>(file: string, read: (database: NodeSqlite.DatabaseSync) => A) =>
  Effect.try({
    try: () => {
      const database = new NodeSqlite.DatabaseSync(file, { readOnly: true });
      try {
        database.exec("PRAGMA busy_timeout = 100");
        const hasSteps =
          database
            .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'steps'")
            .get() !== undefined;
        return hasSteps ? read(database) : undefined;
      } finally {
        database.close();
      }
    },
    catch: sessionLogError,
  });

const lastStepIndex = (database: NodeSqlite.DatabaseSync) => {
  const index = database.prepare("SELECT max(idx) AS idx FROM steps").get()?.idx;
  return typeof index === "number" ? index : -1;
};

const lastStepAfter =
  (index: number) =>
  (database: NodeSqlite.DatabaseSync): LastStep | undefined => {
    const row = database
      .prepare(
        `SELECT step_type AS type, substr(step_payload, 1, ?) AS payload
         FROM steps WHERE idx > ? ORDER BY idx DESC LIMIT 1`,
      )
      .get(MAX_ERROR_PAYLOAD_BYTES, index);
    if (typeof row?.type !== "number") return undefined;
    return { type: row.type, payload: row.payload instanceof Uint8Array ? row.payload : null };
  };

function resetAtFrom(text: string, now: DateTime.Utc): string | undefined {
  // makeProviderFailure drops a timestamp that does not parse, so fall back to the delay.
  const timestamp = RESET_TIMESTAMP.exec(text)?.[1];
  if (timestamp !== undefined && Option.isSome(DateTime.make(timestamp))) return timestamp;
  const delay = RESET_DELAY.exec(text)?.[1] ?? RETRY_DELAY.exec(text)?.[1];
  if (delay === undefined) return undefined;
  let delayMs = 0;
  for (const [, amount, unit] of delay.matchAll(GO_DURATION_PART)) {
    delayMs += Number(amount) * (GO_DURATION_UNIT_MS[unit!] ?? 0);
  }
  return delayMs > 0 ? DateTime.formatIso(DateTime.add(now, { milliseconds: delayMs })) : undefined;
}

function turnFailure(
  stopReason: EffectAcpSchema.StopReason,
  step: LastStep | undefined,
  now: DateTime.Utc,
): OrchestrationV2ProviderFailure | undefined {
  const errorText =
    step?.type === ERROR_STEP_TYPE
      ? new TextDecoder().decode(step.payload ?? new Uint8Array())
      : undefined;
  // The agent maps only the SDK's QUOTA_EXHAUSTED stop reason to `refusal`.
  if (errorText === undefined && stopReason !== "refusal") return undefined;
  const text = errorText ?? "";
  const apiError = API_ERROR.exec(text);
  if (stopReason === "refusal" || QUOTA_EXHAUSTED.test(text)) {
    return makeProviderFailure({
      class: "usage_limit",
      message: "You have reached your Antigravity quota for this period.",
      code: apiError?.[3] ?? "QUOTA_EXHAUSTED",
      retryable: true,
      resetAt: resetAtFrom(text, now) ?? null,
    });
  }
  if (apiError === null) {
    return makeProviderFailure({
      class: "provider_error",
      message: "Antigravity stopped this turn because of an error.",
    });
  }
  const [, httpStatus, message, status] = apiError;
  const rateLimited = httpStatus === "429" || status === "RESOURCE_EXHAUSTED";
  return makeProviderFailure({
    class: rateLimited ? "usage_limit" : "provider_error",
    message: message!.trim(),
    code: status ?? null,
    retryable: rateLimited || Number(httpStatus) >= 500,
    resetAt: resetAtFrom(text, now) ?? null,
  });
}

const conversationSegments = ["antigravity-acp", "conversations"];

/**
 * Antigravity reports an upstream API failure as a chat message and `end_turn`. Its
 * session log ends that turn with an error step, so the check reads only steps the
 * current prompt added, read-only, from this session's own unlinked database. Without
 * that evidence a typed `refusal` still fails the turn.
 */
export const watchAntigravityPromptOutcome = Effect.fn("AntigravityTurnOutcome.watch")(function* (
  profileDirectory: string,
  sessionId: string,
) {
  const typedOnly = (result: EffectAcpSchema.PromptResponse) =>
    DateTime.now.pipe(Effect.map((now) => turnFailure(result.stopReason, undefined, now)));
  if (!NATIVE_SESSION_ID.test(sessionId)) return typedOnly;
  const segments = [...conversationSegments, `${sessionId}.db`];
  const before = yield* Effect.tryPromise({
    try: async () => {
      const root = await antigravityProfileRoot(profileDirectory);
      if (root === undefined) return undefined;
      if ((await antigravityManagedPath(root, conversationSegments, "directory")) === undefined) {
        return undefined;
      }
      const database = await antigravityManagedPath(root, segments, "file");
      // A path that exists but fails the proof is a link or other foreign entry.
      if (database === undefined) {
        const present = await NodeFSP.lstat(NodePath.join(root, ...segments)).then(
          () => true,
          () => false,
        );
        return present ? undefined : { root, identity: undefined, startIndex: -1 };
      }
      return { root, identity: database.info, startIndex: undefined };
    },
    catch: sessionLogError,
  }).pipe(Effect.orElseSucceed(() => undefined));
  if (before === undefined) {
    yield* Effect.logWarning("The Antigravity session log is not this session's own file.");
    return typedOnly;
  }
  const startIndex =
    before.startIndex ??
    (yield* readSteps(NodePath.join(before.root, ...segments), lastStepIndex).pipe(
      Effect.map((index) => index ?? -1),
      Effect.orElseSucceed(() => undefined),
    ));
  if (startIndex === undefined) {
    yield* Effect.logWarning("Could not read the Antigravity session log before the prompt.");
    return typedOnly;
  }
  return Effect.fn("AntigravityTurnOutcome.check")(function* (
    result: EffectAcpSchema.PromptResponse,
  ) {
    // The same file as before the prompt, or one this prompt created, still unlinked.
    const after = yield* Effect.tryPromise({
      try: () => antigravityManagedPath(before.root, segments, "file"),
      catch: sessionLogError,
    }).pipe(Effect.orElseSucceed(() => undefined));
    const sameFile =
      after !== undefined &&
      (before.identity === undefined ||
        (after.info.dev === before.identity.dev && after.info.ino === before.identity.ino));
    const step = sameFile
      ? yield* readSteps(after.path, lastStepAfter(startIndex)).pipe(
          Effect.tapError(() =>
            Effect.logWarning("Could not read the Antigravity session log after the prompt."),
          ),
          Effect.orElseSucceed(() => undefined),
        )
      : undefined;
    return turnFailure(result.stopReason, step, yield* DateTime.now);
  });
});

function patchStepStatusPayload(
  payload: Uint8Array,
  expectedStatus: number,
  nextStatus: number,
): Uint8Array {
  let offset = 0;
  while (offset < payload.length) {
    let tag = 0;
    let shift = 0;
    while (offset < payload.length) {
      const byte = payload[offset++]!;
      tag |= (byte & 0x7f) << shift;
      if ((byte & 0x80) === 0) break;
      shift += 7;
      if (shift > 35) return payload;
    }
    const field = tag >>> 3;
    const wire = tag & 7;
    if (wire === 0) {
      const valueStart = offset;
      let value = 0;
      shift = 0;
      while (offset < payload.length) {
        const byte = payload[offset++]!;
        value |= (byte & 0x7f) << shift;
        if ((byte & 0x80) === 0) break;
        shift += 7;
        if (shift > 63) return payload;
      }
      if (
        field === STEP_STATUS_PROTO_FIELD &&
        value === expectedStatus &&
        offset - valueStart === 1 &&
        nextStatus >= 0 &&
        nextStatus < 128
      ) {
        const patched = payload.slice();
        patched[valueStart] = nextStatus;
        return patched;
      }
    } else if (wire === 1) {
      offset += 8;
    } else if (wire === 2) {
      let length = 0;
      shift = 0;
      while (offset < payload.length) {
        const byte = payload[offset++]!;
        length |= (byte & 0x7f) << shift;
        if ((byte & 0x80) === 0) break;
        shift += 7;
        if (shift > 35) return payload;
      }
      offset += length;
    } else if (wire === 5) {
      offset += 4;
    } else {
      return payload;
    }
  }
  return payload;
}

/**
 * Marks orphaned RUNNING/WAITING background task steps (run_command, schedule) as CANCELED
 * before a cold Antigravity ACP resume/load. Without this, localharness_external transitions
 * to STATE_WAITING_FOR_TASKS after every subsequent reply and never settles `session/prompt`.
 */
export const repairAntigravityStaleTaskSteps = Effect.fn("AntigravityTurnOutcome.repairStaleTasks")(
  function* (profileDirectory: string, sessionId: string): Effect.fn.Return<number> {
    if (!NATIVE_SESSION_ID.test(sessionId)) return 0;
    const segments = [...conversationSegments, `${sessionId}.db`];
    const target = yield* Effect.tryPromise({
      try: async () => {
        const root = await antigravityProfileRoot(profileDirectory);
        if (root === undefined) return undefined;
        return await antigravityManagedPath(root, segments, "file");
      },
      catch: sessionLogError,
    }).pipe(Effect.orElseSucceed(() => undefined));
    if (target === undefined) return 0;

    const repairedCount = yield* Effect.try({
      try: () => {
        const database = new NodeSqlite.DatabaseSync(target.path);
        try {
          database.exec("PRAGMA busy_timeout = 100");
          const columns = database.prepare("PRAGMA table_info(steps)").all() as Array<{
            readonly name?: unknown;
          }>;
          const columnNames = new Set(
            columns.map((column) => (typeof column.name === "string" ? column.name : "")),
          );
          if (
            !columnNames.has("idx") ||
            !columnNames.has("step_type") ||
            !columnNames.has("status") ||
            !columnNames.has("step_payload")
          ) {
            return 0;
          }
          const staleRows = database
            .prepare(
              `SELECT idx, status, step_payload
               FROM steps
               WHERE status IN (${STALE_TASK_STEP_STATUSES.join(", ")})
                 AND step_type IN (${STALE_TASK_STEP_TYPES.join(", ")})`,
            )
            .all() as Array<{
            readonly idx: number;
            readonly status: number;
            readonly step_payload: Uint8Array | null;
          }>;
          if (staleRows.length === 0) return 0;
          database.exec("BEGIN IMMEDIATE");
          try {
            const update = database.prepare(
              "UPDATE steps SET status = ?, step_payload = ? WHERE idx = ?",
            );
            for (const row of staleRows) {
              const payload =
                row.step_payload instanceof Uint8Array
                  ? patchStepStatusPayload(row.step_payload, row.status, CANCELED_STEP_STATUS)
                  : row.step_payload;
              update.run(CANCELED_STEP_STATUS, payload, row.idx);
            }
            database.exec("COMMIT");
            return staleRows.length;
          } catch (cause) {
            database.exec("ROLLBACK");
            throw cause;
          }
        } finally {
          database.close();
        }
      },
      catch: sessionLogError,
    }).pipe(
      Effect.tapError((cause) =>
        Effect.logWarning("Could not repair stale Antigravity task steps before resume.", {
          sessionId,
          cause,
        }),
      ),
      Effect.orElseSucceed(() => 0),
    );
    if (repairedCount > 0) {
      yield* Effect.logInfo("Repaired stale Antigravity task steps before session resume.", {
        sessionId,
        repairedCount,
      });
    }
    return repairedCount;
  },
);
