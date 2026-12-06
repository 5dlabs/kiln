/**
 * Who may speak in a live voice room. Source of truth for voice agent flow control:
 * the user always wins, another agent keeps the floor from "<Name> starting." until
 * "<Name> ending." (or silence times out), and background work only allows replies and milestones.
 */

export type UserFloor = "idle" | "speaking" | "thinking_pause";

export interface OtherAgentFloor {
  readonly name: string;
  readonly since: number;
  readonly lastHeardAt: number;
}

export interface FloorState {
  readonly user: UserFloor;
  readonly agentSpeaking: boolean;
  readonly otherAgent: OtherAgentFloor | null;
  readonly backgroundWork: boolean;
}

export const INITIAL_FLOOR_STATE: FloorState = {
  user: "idle",
  agentSpeaking: false,
  otherAgent: null,
  backgroundWork: false,
};

export interface FloorPolicy {
  /** Another agent that went silent without "<Name> ending." loses the floor after this long. */
  readonly otherAgentTimeoutMs: number;
}

export const DEFAULT_FLOOR_POLICY: FloorPolicy = {
  otherAgentTimeoutMs: 20_000,
};

export type FloorEvent =
  | { readonly type: "user_speech_started" }
  | { readonly type: "user_speech_ended" }
  | { readonly type: "user_paused" }
  | { readonly type: "user_turn_committed" }
  | { readonly type: "agent_speech_started" }
  | { readonly type: "agent_speech_ended" }
  | { readonly type: "other_agent_started"; readonly name: string }
  | { readonly type: "other_agent_heard" }
  | { readonly type: "other_agent_ended"; readonly name: string }
  | { readonly type: "background_work_started" }
  | { readonly type: "background_work_ended" };

export type FloorEffect = "interrupt_agent";

export function reduceFloor(
  state: FloorState,
  event: FloorEvent,
  now: number,
): { readonly state: FloorState; readonly effects: ReadonlyArray<FloorEffect> } {
  const next = (patch: Partial<FloorState>, effects: ReadonlyArray<FloorEffect> = []) => ({
    state: { ...state, ...patch },
    effects,
  });
  switch (event.type) {
    case "user_speech_started":
      return next({ user: "speaking" }, state.agentSpeaking ? ["interrupt_agent"] : []);
    case "user_speech_ended":
      return next({ user: state.user === "speaking" ? "idle" : state.user });
    case "user_paused":
      return next({ user: "thinking_pause" });
    case "user_turn_committed":
      return next({ user: state.user === "thinking_pause" ? "idle" : state.user });
    case "agent_speech_started":
      return next({ agentSpeaking: true });
    case "agent_speech_ended":
      return next({ agentSpeaking: false });
    case "other_agent_started":
      return next({ otherAgent: { name: event.name, since: now, lastHeardAt: now } });
    case "other_agent_heard":
      return next({ otherAgent: state.otherAgent && { ...state.otherAgent, lastHeardAt: now } });
    case "other_agent_ended":
      return state.otherAgent?.name.toLowerCase() === event.name.toLowerCase()
        ? next({ otherAgent: null })
        : next({});
    case "background_work_started":
      return next({ backgroundWork: true });
    case "background_work_ended":
      return next({ backgroundWork: false });
  }
}

export type AgentSpeechKind = "reply" | "milestone" | "unsolicited";

export type FloorDecision =
  | { readonly allowed: true }
  | {
      readonly allowed: false;
      readonly reason: "user_speaking" | "user_thinking" | "other_agent" | "background_work";
      /** Set when the denial lapses on its own; otherwise retry on the next floor change. */
      readonly retryAtMs?: number;
    };

export function mayAgentSpeak(
  state: FloorState,
  kind: AgentSpeechKind,
  now: number,
  policy: FloorPolicy = DEFAULT_FLOOR_POLICY,
): FloorDecision {
  if (state.user === "speaking") return { allowed: false, reason: "user_speaking" };
  if (state.user === "thinking_pause") return { allowed: false, reason: "user_thinking" };
  if (state.otherAgent) {
    const releaseAt = state.otherAgent.lastHeardAt + policy.otherAgentTimeoutMs;
    if (now < releaseAt) return { allowed: false, reason: "other_agent", retryAtMs: releaseAt };
  }
  if (state.backgroundWork && kind === "unsolicited") {
    return { allowed: false, reason: "background_work" };
  }
  return { allowed: true };
}

export interface FloorSignal {
  readonly name: string;
  readonly signal: "starting" | "ending";
}

/** Voice agents that share a room. Only these names claim the floor, so "Build starting." cannot. */
export const VOICE_AGENT_NAMES = ["Superbot", "Grokbot", "Antigravity"] as const;

const FLOOR_SIGNAL_PATTERN = new RegExp(
  `(?<=^|[.!?]\\s*)\\s*(${VOICE_AGENT_NAMES.join("|")})\\s+(starting|ending)\\s*(?:[.!?,;:]+|$)`,
  "gi",
);

/** Finds spoken "<Name> starting." / "<Name> ending." sentences and strips them from the text. */
export function parseFloorSignal(text: string): {
  readonly signals: ReadonlyArray<FloorSignal>;
  readonly text: string;
} {
  const signals: FloorSignal[] = [];
  const stripped = text.replace(FLOOR_SIGNAL_PATTERN, (_match, name: string, signal: string) => {
    signals.push({
      name: VOICE_AGENT_NAMES.find((known) => known.toLowerCase() === name.toLowerCase()) ?? name,
      signal: signal.toLowerCase() === "starting" ? "starting" : "ending",
    });
    return " ";
  });
  return { signals, text: stripped.replace(/\s+/g, " ").trim() };
}
