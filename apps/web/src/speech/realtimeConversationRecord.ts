import { ThreadId } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const Key = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9:_-]{1,256}$/));
const phases = ["queued", "generated", "played"] as const;
const Phase = Schema.Literals(phases);
const isKey = Schema.is(Key);
const ResultId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2048));
const isResultId = Schema.is(ResultId);
const Operation = Schema.Struct({
  id: Key,
  phase: Phase,
  resultId: Schema.optionalKey(ResultId),
  threadId: Schema.optionalKey(ThreadId),
});
const decode = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      expires: Schema.Finite,
      operations: Schema.Array(Operation).check(Schema.isMaxLength(24)),
    }),
  ),
);

/** The spoken turns still owed an answer, kept so a reconnect can ask for their replies. */
export function openRealtimeConversationRecord(
  storage: Pick<Storage, "getItem" | "setItem">,
  key: string,
  now: () => number,
) {
  let operations: Array<typeof Operation.Type> = [];
  try {
    const value = decode(storage.getItem(key));
    if (value._tag === "Some" && value.value.expires > now())
      operations = [...value.value.operations];
  } catch {
    // Private browser contexts can disable persistent storage.
  }
  const save = () => {
    try {
      storage.setItem(key, JSON.stringify({ expires: now() + RETENTION_MS, operations }));
    } catch {
      // Keep the in-memory record available for the current conversation.
    }
  };
  return {
    pending: () => operations.filter((entry) => entry.phase !== "played").map(({ id }) => id),
    target: (id: string) => operations.find((entry) => entry.id === id)?.threadId,
    remember(id: string, threadId?: ThreadId) {
      if (!isKey(id)) return false;
      if (operations.some((entry) => entry.id === id)) return true;
      if (operations.length >= 24) {
        const played = operations.find((entry) => entry.phase === "played");
        if (!played) return false;
        operations = operations.filter((entry) => entry !== played);
      }
      operations.push({ id, phase: "queued", ...(threadId === undefined ? {} : { threadId }) });
      save();
      return true;
    },
    /** Drops a turn T3 has no record of, or whose chat is gone: no reply will ever come. */
    forget(id: string) {
      if (!operations.some((operation) => operation.id === id)) return;
      operations = operations.filter((operation) => operation.id !== id);
      save();
    },
    forgetUnsubmitted(id: string) {
      const entry = operations.find((operation) => operation.id === id);
      if (!entry || entry.phase !== "queued" || entry.resultId !== undefined) return;
      operations = operations.filter((operation) => operation !== entry);
      save();
    },
    /** Whether this reply was already heard, for whichever turn it was first said. */
    wasPlayed: (resultId: string) =>
      operations.some((entry) => entry.resultId === resultId && entry.phase === "played"),
    /** Ties a turn to the reply it is owed. Turns steered into one run are owed the same reply. */
    result(id: string, resultId: string, phase: typeof Phase.Type) {
      if (!isResultId(resultId)) return;
      const index = operations.findIndex((entry) => entry.id === id);
      const previous = operations[index];
      if (
        !previous ||
        (previous.resultId === resultId && phases.indexOf(previous.phase) >= phases.indexOf(phase))
      )
        return;
      operations[index] = { ...previous, resultId, phase };
      save();
    },
    /** Moves every turn owed this reply forward together, so none is left waiting for it. */
    advance(resultId: string, phase: typeof Phase.Type) {
      const next = operations.map((entry) =>
        entry.resultId === resultId && phases.indexOf(entry.phase) < phases.indexOf(phase)
          ? { ...entry, phase }
          : entry,
      );
      if (next.every((entry, index) => entry === operations[index])) return;
      operations = next;
      save();
    },
  };
}

export type RealtimeConversationRecord = ReturnType<typeof openRealtimeConversationRecord>;
