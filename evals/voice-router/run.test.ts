import { describe, expect, it } from "vite-plus/test";
import { grade } from "./grade.ts";

const answer = (text: string) =>
  ({
    route: "answer",
    answer: text,
    cites: ["who"],
    confidence: 0.9,
    reason: "map_answer",
    narrate: false,
  }) as const;
const handoff = {
  route: "handoff",
  effort: "light",
  narrate: false,
  confidence: 1,
  reason: "model_handoff",
} as const;

describe("grade", () => {
  it.each([
    [
      "answer naming the fact",
      { route: "answer", mentions: ["luna"] },
      answer("I use gpt-6-luna."),
      true,
    ],
    [
      "answer missing the fact",
      { route: "answer", mentions: ["luna"] },
      answer("I use a model."),
      false,
    ],
    ["handoff when an answer was due", { route: "answer", mentions: ["luna"] }, handoff, false],
    ["handoff when due", { route: "handoff" }, handoff, true],
    ["a guess when a handoff was due", { route: "handoff" }, answer("The build passed."), false],
  ] as const)("%s", (_name, expected, decision, pass) => {
    expect(grade(expected, decision).pass).toBe(pass);
  });
});
