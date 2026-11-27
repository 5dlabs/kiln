import { ThreadId } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const Key = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9:_-]{1,256}$/));
const phases = ["queued", "generated", "manual", "played"] as const;
const Phase = Schema.Literals(phases);
const isKey = Schema.is(Key);
const ResultId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2048));
const isResultId = Schema.is(ResultId);
const Operation = Schema.Struct({
  id: Key,
  phase: Phase,
  resultId: Schema.optionalKey(ResultId),
  threadId: Schema.optionalKey(ThreadId),
  /** When the turn was spoken. Each turn ages out by itself, however busy the record stays. */
  at: Schema.optionalKey(Schema.Finite),
  /** No reply can be fetched for it right now: its chat is archived, or reading it failed. */
  parked: Schema.optionalKey(Schema.Boolean),
});
const decode = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      expires: Schema.Finite,
      operations: Schema.Array(Operation).check(Schema.isMaxLength(24)),
    }),
  ),
);

export interface RealtimeConversationStorage {
  readonly getItem: (key: string) => string | null;
  readonly setItem: (key: string, value: string) => void;
}

export function createMemoryRealtimeConversationStorage(): RealtimeConversationStorage {
  const entries = new Map<string, string>();
  return {
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => {
      entries.set(key, value);
    },
  };
}

/** The spoken turns still owed an answer, kept so a reconnect can ask for their replies. */
export function openRealtimeConversationRecord(
  storage: RealtimeConversationStorage,
  key: string,
  now: () => number,
) {
  let operations: Array<typeof Operation.Type> = [];
  try {
    const value = decode(storage.getItem(key));
    if (value._tag === "Some" && value.value.expires > now())
      operations = value.value.operations.map((entry) => ({ at: now(), ...entry }));
  } catch {
    // Restricted storage contexts can disable persistence.
  }
  const fresh = (entry: typeof Operation.Type) => (entry.at ?? 0) + RETENTION_MS > now();
  operations = operations.filter(fresh);
  const save = () => {
    try {
      storage.setItem(key, JSON.stringify({ expires: now() + RETENTION_MS, operations }));
    } catch {
      // Keep the in-memory record available for the current conversation.
    }
  };
  return {
    pending: () => operations.filter((entry) => entry.phase === "queued").map(({ id }) => id),
    target: (id: string) => operations.find((entry) => entry.id === id)?.threadId,
    remember(id: string, threadId?: ThreadId) {
      if (!isKey(id)) return false;
      if (operations.some((entry) => entry.id === id)) return true;
      operations = operations.filter(fresh);
      if (operations.length >= 24) {
        // A heard turn goes first, then one that cannot be answered now; a turn still owed a
        // reply that can arrive is never pushed out by a new one.
        const spare =
          operations.find((entry) => entry.phase !== "queued") ??
          operations.find((entry) => entry.parked === true);
        if (!spare) return false;
        operations = operations.filter((entry) => entry !== spare);
      }
      operations.push({
        id,
        phase: "queued",
        at: now(),
        ...(threadId === undefined ? {} : { threadId }),
      });
      save();
      return true;
    },
    /** Drops a turn T3 has no record of, or whose chat is gone: no reply will ever come. */
    forget(id: string) {
      if (!operations.some((operation) => operation.id === id)) return;
      operations = operations.filter((operation) => operation.id !== id);
      save();
    },
    /** Marks a turn whose reply cannot be fetched now, so it gives way when the record is full. */
    park(id: string) {
      const index = operations.findIndex((entry) => entry.id === id);
      const entry = operations[index];
      if (!entry || entry.parked === true || entry.phase === "played") return;
      operations[index] = { ...entry, parked: true };
      save();
    },
    /** T3 answered for the turn again, so its reply can arrive and it keeps its place. */
    reachable(id: string) {
      const index = operations.findIndex((entry) => entry.id === id);
      const entry = operations[index];
      if (entry?.parked !== true) return;
      const { parked: _, ...rest } = entry;
      operations[index] = rest;
      save();
    },
    forgetUnsubmitted(id: string) {
      const entry = operations.find((operation) => operation.id === id);
      if (!entry || entry.phase !== "queued" || entry.resultId !== undefined) return;
      operations = operations.filter((operation) => operation !== entry);
      save();
    },
    /** Legacy generated replies may already have reached the speakers. */
    settledPhase: (resultId: string) =>
      operations.find((entry) => entry.resultId === resultId && entry.phase !== "queued")?.phase,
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
