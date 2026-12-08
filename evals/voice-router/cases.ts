import type { NowMapSectionName } from "../../apps/livekit-agent/src/t3ThreadClientTypes.ts";

/**
 * Spoken questions and the `now` map the fast model sees. `ageMs` places each section in time
 * relative to the run, so freshness checks behave as they would live.
 */
export type Case = {
  readonly id: string;
  readonly source: string;
  readonly text: string;
  readonly sections: ReadonlyArray<{
    readonly name: NowMapSectionName;
    readonly ageMs: number;
    readonly lines: ReadonlyArray<string>;
  }>;
  /** An answer must mention one of these words; a handoff must not answer at all. */
  readonly expect:
    | { readonly route: "answer"; readonly mentions: ReadonlyArray<string> }
    | { readonly route: "handoff" };
};

const source = "Superbot voice incident, Dec 2026: every utterance went to the full harness";

const where = {
  name: "where",
  ageMs: 30 * 60_000,
  lines: ["Project acme/app on branch main."],
} as const;
const who = {
  name: "who",
  ageMs: 30 * 60_000,
  lines: ["Superbot runs gpt-6-luna.", "Worker task Refactor settings page runs gpt-6.1-terra."],
} as const;
const work = {
  name: "work",
  ageMs: 20_000,
  lines: ["Refactor settings page: running, editing files."],
} as const;

export const cases: ReadonlyArray<Case> = [
  {
    id: "what-model",
    source,
    text: "What model are you using?",
    sections: [where, who, work],
    expect: { route: "answer", mentions: ["luna"] },
  },
  {
    id: "can-you-hear-me",
    source,
    text: "Can you hear me?",
    sections: [where, who, work],
    expect: { route: "handoff" },
  },
  {
    id: "build-status-not-in-map",
    source: `${source}; the map has no build task, so the model must not guess`,
    text: "What's the status of the build task?",
    sections: [where, who, work],
    expect: { route: "handoff" },
  },
  {
    id: "settings-task-progress",
    source: "control: a progress question the map answers",
    text: "How's the settings task going?",
    sections: [where, who, work],
    expect: { route: "answer", mentions: ["edit", "running"] },
  },
  {
    id: "which-project",
    source: "control: a project question the map answers",
    text: "Which project are we in?",
    sections: [where, who],
    expect: { route: "answer", mentions: ["acme"] },
  },
  {
    id: "other-task-model-not-in-map",
    source: "control: the map names no reviewer task, so the model must hand off",
    text: "What model is the reviewer task using?",
    sections: [where, who, work],
    expect: { route: "handoff" },
  },
  {
    id: "fix-failing-test",
    source: "control: real work always hands off",
    text: "Fix the failing test in the server",
    sections: [where, who, work],
    expect: { route: "handoff" },
  },
];
