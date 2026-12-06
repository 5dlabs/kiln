import { describe, expect, it } from "vite-plus/test";
import { isLikelyEchoOf, RecentSpeech } from "./voiceEcho.ts";

const REPLY =
  "To prevent context delays, we can implement a shared short-term memory layer that the voice side reads directly.";

describe("voice echo detection", () => {
  it.each([
    ["exact replay", REPLY, true],
    [
      "partial replay with transcription slips",
      "prevent context delay we can implement a shared short term memory",
      true,
    ],
    [
      "user question reusing a few words",
      "what is the short-term memory layer you mentioned",
      false,
    ],
    ["unrelated speech", "can you hear me now", false],
    ["too short to judge", "memory layer", false],
  ])("%s", (_name, heard, expected) => {
    expect(isLikelyEchoOf(heard, REPLY)).toBe(expected);
  });

  it("forgets what was said once the window passes", () => {
    let now = 0;
    const recent = new RecentSpeech(() => now, 15_000);
    recent.note("Since you've invited Superbot to answer, I will yield the floor.");
    now = 14_000;
    expect(recent.isEcho("since you invited superbot to answer i will yield the floor")).toBe(true);
    now = 30_000;
    expect(recent.isEcho("since you invited superbot to answer i will yield the floor")).toBe(
      false,
    );
  });
});
