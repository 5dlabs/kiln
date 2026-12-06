import { describe, expect, it } from "vite-plus/test";

import {
  DEFAULT_FLOOR_POLICY,
  INITIAL_FLOOR_STATE,
  mayAgentSpeak,
  parseFloorSignal,
  reduceFloor,
  type FloorEvent,
  type FloorState,
} from "./voiceFloorControl.ts";

const run = (events: ReadonlyArray<FloorEvent>, at = 0): FloorState =>
  events.reduce((state, event) => reduceFloor(state, event, at).state, INITIAL_FLOOR_STATE);

describe("mayAgentSpeak", () => {
  const cases: ReadonlyArray<
    readonly [
      string,
      ReadonlyArray<FloorEvent>,
      "reply" | "milestone" | "unsolicited",
      string | null,
    ]
  > = [
    ["idle floor", [], "unsolicited", null],
    ["user speaking", [{ type: "user_speech_started" }], "reply", "user_speaking"],
    ["user thinking pause", [{ type: "user_paused" }], "reply", "user_thinking"],
    [
      "user resumed and stopped inside a pause",
      [{ type: "user_paused" }, { type: "user_speech_started" }, { type: "user_speech_ended" }],
      "reply",
      null,
    ],
    [
      "user turn committed",
      [{ type: "user_paused" }, { type: "user_turn_committed" }],
      "reply",
      null,
    ],
    [
      "other agent holds the floor",
      [{ type: "other_agent_started", name: "Grokbot" }],
      "reply",
      "other_agent",
    ],
    [
      "other agent ended",
      [
        { type: "other_agent_started", name: "Grokbot" },
        { type: "other_agent_ended", name: "grokbot" },
      ],
      "reply",
      null,
    ],
    [
      "a different agent's end does not release the floor",
      [
        { type: "other_agent_started", name: "Grokbot" },
        { type: "other_agent_ended", name: "Antigravity" },
      ],
      "reply",
      "other_agent",
    ],
    ["background work allows replies", [{ type: "background_work_started" }], "reply", null],
    ["background work allows milestones", [{ type: "background_work_started" }], "milestone", null],
    [
      "background work denies unsolicited speech",
      [{ type: "background_work_started" }],
      "unsolicited",
      "background_work",
    ],
    [
      "background work ended",
      [{ type: "background_work_started" }, { type: "background_work_ended" }],
      "unsolicited",
      null,
    ],
  ];

  it.each(cases)("%s", (_name, events, kind, reason) => {
    const decision = mayAgentSpeak(run(events), kind, 0);
    expect(decision.allowed ? null : decision.reason).toBe(reason);
  });

  it("releases a silent other agent after the timeout, measured from when it was last heard", () => {
    const started = reduceFloor(
      INITIAL_FLOOR_STATE,
      { type: "other_agent_started", name: "Grokbot" },
      1_000,
    ).state;
    const heard = reduceFloor(started, { type: "other_agent_heard" }, 5_000).state;
    const releaseAt = 5_000 + DEFAULT_FLOOR_POLICY.otherAgentTimeoutMs;
    expect(mayAgentSpeak(heard, "reply", releaseAt - 1)).toEqual({
      allowed: false,
      reason: "other_agent",
      retryAtMs: releaseAt,
    });
    expect(mayAgentSpeak(heard, "reply", releaseAt)).toEqual({ allowed: true });
  });
});

describe("reduceFloor", () => {
  it("tells a speaking agent to yield when the user starts talking", () => {
    const speaking = run([{ type: "agent_speech_started" }]);
    expect(reduceFloor(speaking, { type: "user_speech_started" }, 0).effects).toEqual([
      "interrupt_agent",
    ]);
    expect(reduceFloor(INITIAL_FLOOR_STATE, { type: "user_speech_started" }, 0).effects).toEqual(
      [],
    );
  });
});

describe("parseFloorSignal", () => {
  it.each([
    ["Grokbot starting.", [{ name: "Grokbot", signal: "starting" }], ""],
    ["grokbot ending", [{ name: "Grokbot", signal: "ending" }], ""],
    [
      "Antigravity starting. The tests pass. Antigravity ending.",
      [
        { name: "Antigravity", signal: "starting" },
        { name: "Antigravity", signal: "ending" },
      ],
      "The tests pass.",
    ],
    [
      "Grokbot starting. Grokbot ending.",
      [
        { name: "Grokbot", signal: "starting" },
        { name: "Grokbot", signal: "ending" },
      ],
      "",
    ],
    ["Superbot starting. Hello there.", [{ name: "Superbot", signal: "starting" }], "Hello there."],
    ["Grokbot is starting the build.", [], "Grokbot is starting the build."],
    ["The deploy is ending.", [], "The deploy is ending."],
    ["So starting.", [], "So starting."],
    ["Process starting. Build ending.", [], "Process starting. Build ending."],
  ])("%j", (text, signals, stripped) => {
    expect(parseFloorSignal(text)).toEqual({ signals, text: stripped });
  });
});
