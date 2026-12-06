import { describe, expect, it } from "vite-plus/test";

import {
  DEFAULT_END_OF_TURN_POLICY,
  endOfTurnHoldMs,
  UtteranceAssembler,
  type AssembledUtterance,
  type EndOfTurnCompleteness,
} from "./voiceEndOfTurn.ts";

describe("endOfTurnHoldMs", () => {
  const cases: ReadonlyArray<readonly [string, EndOfTurnCompleteness]> = [
    ["so that's something that needs to be", "incomplete"],
    ["So that's something that needs to be.", "incomplete"],
    ["um", "incomplete"],
    ["and then", "incomplete"],
    ["I want to check the logs and", "incomplete"],
    ["Run the tests for the", "incomplete"],
    ["Let me think,", "incomplete"],
    ["I was going to say...", "incomplete"],
    ["The build is kind of", "incomplete"],
    ["Then we", "incomplete"],
    ["run the tests.", "short_command"],
    ["Yes we can.", "short_command"],
    ["What's it for?", "short_command"],
    ["Stop!", "short_command"],
    ["Please check the production deployment and tell me what failed.", "complete"],
    ["check the deploy status", "uncertain"],
  ];

  it.each(cases)("%j is %s", (text, completeness) => {
    expect(endOfTurnHoldMs(text).completeness).toBe(completeness);
  });

  it("maps completeness to the policy hold", () => {
    expect(endOfTurnHoldMs("and").holdMs).toBe(DEFAULT_END_OF_TURN_POLICY.incompleteHoldMs);
    expect(
      endOfTurnHoldMs("run the tests.", { ...DEFAULT_END_OF_TURN_POLICY, shortCommandHoldMs: 7 })
        .holdMs,
    ).toBe(7);
  });
});

function setup() {
  let now = 0;
  let nextHandle = 0;
  const timers = new Map<number, { at: number; callback: () => void }>();
  const dispatched: AssembledUtterance[] = [];
  const pendingChanges: boolean[] = [];
  const assembler = new UtteranceAssembler({
    dispatch: (utterance) => dispatched.push(utterance),
    now: () => now,
    onPendingChange: (pending) => pendingChanges.push(pending),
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
  return { assembler, dispatched, pendingChanges, advance };
}

describe("UtteranceAssembler", () => {
  it("merges fragments that arrive inside the hold window", () => {
    const { assembler, dispatched, pendingChanges, advance } = setup();
    assembler.pushFinal({ turnId: "t1", text: "so that's something that needs to be" });
    advance(2_000);
    assembler.pushFinal({ turnId: "t2", text: "fixed before the release.", overSpeech: true });
    expect(dispatched).toEqual([]);
    advance(DEFAULT_END_OF_TURN_POLICY.completeHoldMs);
    expect(dispatched).toEqual([
      {
        turnId: "t1",
        text: "so that's something that needs to be fixed before the release.",
        overSpeech: true,
        fragmentCount: 2,
        reason: "hold_elapsed",
      },
    ]);
    expect(pendingChanges).toEqual([true, false]);
    expect(assembler.hasPending).toBe(false);
  });

  it("dispatches a short command after the short hold", () => {
    const { assembler, dispatched, advance } = setup();
    assembler.pushFinal({ turnId: "t1", text: "Run the tests." });
    advance(DEFAULT_END_OF_TURN_POLICY.shortCommandHoldMs - 1);
    expect(dispatched).toHaveLength(0);
    advance(1);
    expect(dispatched.map((u) => u.text)).toEqual(["Run the tests."]);
  });

  it("waits for the next final while the user is speaking again, up to the max hold", () => {
    const { assembler, dispatched, advance } = setup();
    assembler.pushFinal({ turnId: "t1", text: "Run the tests." });
    assembler.noteSpeechActivity();
    advance(5_000);
    expect(dispatched).toHaveLength(0);
    advance(DEFAULT_END_OF_TURN_POLICY.maxTotalHoldMs - 5_000);
    expect(dispatched).toEqual([
      expect.objectContaining({ text: "Run the tests.", reason: "max_hold" }),
    ]);
  });

  it("bounds the wait when speech stops without another final", () => {
    const { assembler, dispatched, advance } = setup();
    assembler.pushFinal({ turnId: "t1", text: "Run the tests." });
    assembler.noteSpeechActivity();
    advance(1_000);
    assembler.noteSpeechEnded();
    advance(DEFAULT_END_OF_TURN_POLICY.incompleteHoldMs);
    expect(dispatched).toEqual([
      expect.objectContaining({ text: "Run the tests.", reason: "speech_ended" }),
    ]);
  });

  it("caps the total hold for a turn that keeps dangling", () => {
    const { assembler, dispatched, advance } = setup();
    for (let index = 0; index < 4; index += 1) {
      assembler.pushFinal({ turnId: `t${index}`, text: "and" });
      advance(2_400);
    }
    expect(dispatched).toHaveLength(0);
    assembler.pushFinal({ turnId: "t5", text: "and" });
    advance(400);
    expect(dispatched).toEqual([
      expect.objectContaining({ turnId: "t0", fragmentCount: 5, reason: "hold_elapsed" }),
    ]);
  });

  it("dispatches a lone stop command immediately", () => {
    const { assembler, dispatched } = setup();
    assembler.pushFinal({ turnId: "t1", text: "Please stop." });
    expect(dispatched).toEqual([
      {
        turnId: "t1",
        text: "Please stop.",
        overSpeech: false,
        fragmentCount: 1,
        reason: "stop_command",
      },
    ]);
    expect(assembler.hasPending).toBe(false);
  });

  it("dispatches a stop command past a pending buffer and keeps the buffer", () => {
    const { assembler, dispatched, advance } = setup();
    assembler.pushFinal({ turnId: "t1", text: "I want to look at the" });
    assembler.pushFinal({ turnId: "t2", text: "be quiet", overSpeech: true });
    expect(dispatched.map((u) => u.text)).toEqual(["be quiet"]);
    expect(assembler.hasPending).toBe(true);
    advance(DEFAULT_END_OF_TURN_POLICY.incompleteHoldMs);
    expect(dispatched.map((u) => u.text)).toEqual(["be quiet", "I want to look at the"]);
  });

  it("drops the buffer on discard", () => {
    const { assembler, dispatched, pendingChanges, advance } = setup();
    assembler.pushFinal({ turnId: "t1", text: "and" });
    assembler.discard();
    advance(DEFAULT_END_OF_TURN_POLICY.maxTotalHoldMs);
    expect(dispatched).toHaveLength(0);
    expect(pendingChanges).toEqual([true, false]);
  });
});
