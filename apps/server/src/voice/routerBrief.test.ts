import { MessageId } from "@t3tools/contracts";
import { expect, it } from "@effect/vitest";

import { withVoiceRouterBrief } from "./routerBrief.ts";

const message = (id: string, text: string) => ({
  messageId: MessageId.make(id),
  text,
  attachments: [],
  createdBy: "user" as const,
  creationSource: "web" as const,
});

it("gives the router brief to spoken turns only, ahead of the user's words", () => {
  const spoken = withVoiceRouterBrief(message("voice-message:1", "[voice] Fix the login bug."));
  expect(spoken.text).toMatch(
    /^<voice_router_instructions>\n[\s\S]+`delegate_task`[\s\S]+\n<\/voice_router_instructions>\n\n\[voice\] Fix the login bug\.$/,
  );
  // A Realtime turn can land in any chat, so it keeps that chat's role and gets no router duties.
  const realtime = withVoiceRouterBrief(
    message("voice-message:realtime:voice-work:t:1", "[voice] Fix the login bug."),
  );
  expect(realtime.text).toMatch(
    /^<voice_turn_instructions>\n[\s\S]+read aloud[\s\S]+\n<\/voice_turn_instructions>\n\n\[voice\] Fix the login bug\.$/,
  );
  expect(spoken.text).toContain("You are Superbot, the user's one unified voice assistant");
  expect(spoken.text).toContain(
    "without distinguishing yourself from Gemini, T3, another model, a processing harness, a backend, or a separate collaborator unless explicitly asked",
  );
  expect(realtime.text).toContain("You are Superbot, one unified voice assistant.");
  expect(realtime.text).toContain("Speak directly in first person (I, my) as one assistant");
  expect(realtime.text).toContain(
    "without distinguishing yourself from or narrating internal handoffs to or from Gemini, T3, another model, a processing harness, a backend, or a separate collaborator unless explicitly asked",
  );
  expect(realtime.text).toContain("do NOT call `voice_say`");
  expect(realtime.text).not.toContain("delegate_task");
  // Typed text on non-Superbot threads is passed on untouched, so `/compact` and worker reports keep their meaning.
  for (const typed of [message("message:1", "/compact"), message("message:2", "[voice] typed")])
    expect(withVoiceRouterBrief(typed)).toBe(typed);
});

it("gives the durable Superbot thread routing rules and prohibits legacy voice_say on Realtime turns", () => {
  const superbotRealtime = withVoiceRouterBrief(
    message("voice-message:realtime:voice-work:super:1", "[voice] Check staging health."),
    { isSuperbotThread: true },
  );
  expect(superbotRealtime.text).toMatch(
    /^<voice_turn_instructions>\n[\s\S]+\n<\/voice_turn_instructions>\n\n\[voice\] Check staging health\.$/,
  );
  expect(superbotRealtime.text).toContain("Do NOT call `voice_say`");
  expect(superbotRealtime.text).toContain("Gemini Live");
  expect(superbotRealtime.text).toContain("Superbot starting.");
  expect(superbotRealtime.text).toContain("Superbot ending.");
  expect(superbotRealtime.text).toContain("claude-opus-5-5");
  expect(superbotRealtime.text).toContain("gemini-4-neon");
  expect(superbotRealtime.text).toContain("run_workflow");
  expect(superbotRealtime.text).toContain("multiple subagents per thread");
  expect(superbotRealtime.text).toContain("`t3_thread_send`");
  expect(superbotRealtime.text).toContain("mode: 'queue'");
  expect(superbotRealtime.text).toContain("`t3_thread_launch`");
  expect(superbotRealtime.text).toContain("do not ask merely to disambiguate a task target");
  expect(superbotRealtime.text).toContain("NOT permission to invent missing task scope");
  expect(superbotRealtime.text).toContain("never mirror raw `[voice]` transcripts");

  const superbotTyped = withVoiceRouterBrief(
    message("message:super-typed-1", "Check staging health."),
    { isSuperbotThread: true },
  );
  expect(superbotTyped.text).toMatch(
    /^<superbot_routing_instructions>\n[\s\S]+\n<\/superbot_routing_instructions>\n\nCheck staging health\.$/,
  );
  expect(superbotTyped.text).toContain("`t3_thread_launch`");

  // `/compact` and server/agent system reports stay untouched even on the durable Superbot thread.
  const compact = message("message:super-compact", "/compact");
  expect(withVoiceRouterBrief(compact, { isSuperbotThread: true })).toBe(compact);
  const systemReport = {
    ...message("message:superbot-delegation-return:t:r", "Delegated task [completed]: ..."),
    createdBy: "agent" as const,
    creationSource: "server" as const,
  };
  expect(withVoiceRouterBrief(systemReport, { isSuperbotThread: true })).toBe(systemReport);
});
