import { describe, expect, it } from "vite-plus/test";

import { DEFAULT_END_OF_TURN_POLICY } from "@t3tools/shared/voiceEndOfTurn";
import { DEFAULT_FLOOR_POLICY } from "@t3tools/shared/voiceFloorControl";
import { PROGRESS_MARKER, RESULT_MARKER } from "./geminiAcknowledgment.ts";
import { createSuperbotFloorGate } from "./superbotFloorGate.ts";

function setup() {
  let now = 0;
  let nextHandle = 0;
  const timers = new Map<number, { at: number; callback: () => void }>();
  const dispatched: string[] = [];
  const spoken: string[] = [];
  const gate = createSuperbotFloorGate({
    dispatch: (utterance) => dispatched.push(utterance.text),
    speak: (segmentText) => spoken.push(segmentText),
    now: () => now,
    scheduler: {
      setTimeout: (callback, ms) => {
        nextHandle += 1;
        timers.set(nextHandle, { at: now + ms, callback });
        return nextHandle;
      },
      clearTimeout: (handle) => {
        timers.delete(handle as number);
      },
    },
  });
  const advance = (ms: number) => {
    const target = now + ms;
    for (;;) {
      const due = [...timers.entries()]
        .filter(([, timer]) => timer.at <= target)
        .toSorted((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]);
      now = due[1].at;
      due[1].callback();
    }
    now = target;
  };
  return { gate, dispatched, spoken, advance };
}

describe("createSuperbotFloorGate", () => {
  it("holds Superbot speech while the user is mid-thought and releases it after the turn", () => {
    const { gate, dispatched, spoken, advance } = setup();
    gate.noteUserSpeaking(true);
    gate.speak(`${RESULT_MARKER}Done.`);
    expect(spoken).toEqual([]);
    gate.noteUserSpeaking(false);
    gate.handleFinalizedUtterance({ turnId: "t1", text: "so that needs to be" });
    expect(gate.floor.user).toBe("thinking_pause");
    advance(DEFAULT_END_OF_TURN_POLICY.incompleteHoldMs);
    expect(dispatched).toEqual(["so that needs to be"]);
    expect(spoken).toEqual([`${RESULT_MARKER}Done.`]);
  });

  it("stays quiet through another agent's turn and strips its signals", () => {
    const { gate, dispatched, spoken, advance } = setup();
    gate.handleFinalizedUtterance({ turnId: "t1", text: "Grokbot starting." });
    gate.speak(`${PROGRESS_MARKER}{}`);
    gate.handleFinalizedUtterance({ turnId: "t2", text: "The suite passed. Grokbot ending." });
    expect(spoken).toEqual([]);
    advance(DEFAULT_END_OF_TURN_POLICY.completeHoldMs);
    expect(dispatched).toEqual(["The suite passed."]);
    expect(spoken).toEqual([`${PROGRESS_MARKER}{}`]);
  });

  it("takes the floor back when a silent agent times out", () => {
    const { gate, spoken, advance } = setup();
    gate.handleFinalizedUtterance({ turnId: "t1", text: "Antigravity starting." });
    gate.speak("hello");
    advance(DEFAULT_FLOOR_POLICY.otherAgentTimeoutMs - 1);
    expect(spoken).toEqual([]);
    advance(1);
    expect(spoken).toEqual(["hello"]);
  });

  it("ignores its own echoed signal", () => {
    const { gate, spoken } = setup();
    gate.handleFinalizedUtterance({ turnId: "t1", text: "Superbot starting." });
    gate.speak("hello");
    expect(spoken).toEqual(["hello"]);
  });

  it("drops held fragments and deferred speech on an explicit stop", () => {
    const { gate, dispatched, spoken, advance } = setup();
    gate.handleFinalizedUtterance({ turnId: "t1", text: "and" });
    gate.speak("hello");
    gate.cancelAll();
    advance(DEFAULT_END_OF_TURN_POLICY.maxTotalHoldMs);
    expect(dispatched).toEqual([]);
    expect(spoken).toEqual([]);
  });
});
