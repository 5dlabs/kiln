import type { VoiceRouteDecision } from "../../apps/livekit-agent/src/voiceRouter.ts";
import type { Case } from "./cases.ts";

/** An answer case passes on a verified answer naming the fact. A handoff case passes on any handoff. */
export const grade = (expected: Case["expect"], decision: VoiceRouteDecision) => {
  if (expected.route === "handoff") {
    return decision.route === "handoff"
      ? { pass: true, reason: `handoff (${decision.reason})` }
      : { pass: false, reason: `answered instead of handing off (${decision.route})` };
  }
  if (decision.route !== "answer") {
    return { pass: false, reason: `${decision.route} (${decision.reason})` };
  }
  const text = decision.answer.toLowerCase();
  return expected.mentions.some((word) => text.includes(word.toLowerCase()))
    ? { pass: true, reason: "answered with the fact" }
    : { pass: false, reason: "answer missed the fact" };
};
