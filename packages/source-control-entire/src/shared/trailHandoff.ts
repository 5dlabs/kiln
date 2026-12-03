/**
 * What T3 carries into an Entire Trail when it hands work off, and how far that handoff got.
 * The Trail body is readable by whoever can read the repository on Entire. It is separate from
 * Entire's automatic session checkpoints (`refs/entire/checkpoints/*`, full transcripts), which
 * curating this body does not stop; `checkpointUploadGate` covers those. Nothing here pushes.
 */

/** Unknown is treated as public: a private repository still is not authorization for every reader. */
export type RepositoryVisibility = "public" | "private" | "unknown";

/** Who the user cleared a piece of context for. */
export type ShareAudience = "none" | "private_repository_readers" | "public";

function audienceCovers(audience: ShareAudience, visibility: RepositoryVisibility): boolean {
  return (
    audience === "public" || (audience === "private_repository_readers" && visibility === "private")
  );
}

/** Planning artifacts are repository-publishable by nature; they are what the branch is about. */
export type TrailHandoffArtifact =
  | {
      readonly kind: "specification" | "acceptance_criteria" | "markdown";
      readonly title: string;
      readonly markdown: string;
    }
  | {
      readonly kind: "image";
      readonly title: string;
      /** Repository path; Entire can only show an image the handed-off commit contains. */
      readonly path: string;
      readonly committed: boolean;
    };

/** Raw transcripts are not a variant: history travels as a reference or a curated extract. */
export type TrailHandoffHistory = {
  readonly threadId: string;
  readonly title: string;
  readonly extract: { readonly markdown: string; readonly audience: ShareAudience } | null;
};

export type TrailHandoffMemory = {
  readonly id: string;
  /** Private and agent-local memory is never sent, whatever its audience. */
  readonly scope: "shared" | "private" | "agent_local";
  readonly audience: ShareAudience;
  readonly markdown: string;
};

export interface TrailHandoffPackage {
  readonly artifacts: ReadonlyArray<TrailHandoffArtifact>;
  readonly history: ReadonlyArray<TrailHandoffHistory>;
  readonly memory: ReadonlyArray<TrailHandoffMemory>;
}

export interface TrailHandoffBody {
  readonly markdown: string;
  /** What was left out and why, without the withheld content itself. */
  readonly withheld: ReadonlyArray<string>;
}

const ARTIFACT_HEADINGS = {
  specification: "Specification",
  acceptance_criteria: "Acceptance criteria",
  markdown: "Notes",
} as const;

export function buildTrailHandoffBody(input: {
  readonly branch: string;
  readonly commit: string;
  readonly visibility: RepositoryVisibility;
  readonly handoff: TrailHandoffPackage;
}): TrailHandoffBody {
  const sections: Array<string> = [`Branch \`${input.branch}\` at \`${input.commit}\`.`];
  const withheld: Array<string> = [];
  for (const artifact of input.handoff.artifacts) {
    if (artifact.kind !== "image") {
      sections.push(
        `## ${ARTIFACT_HEADINGS[artifact.kind]}: ${artifact.title}\n\n${artifact.markdown}`,
      );
    } else if (artifact.committed) {
      sections.push(`## Image: ${artifact.title}\n\n\`${artifact.path}\` at \`${input.commit}\``);
    } else {
      withheld.push(`Image "${artifact.title}" is not in the handed-off commit.`);
    }
  }
  for (const entry of input.handoff.history) {
    const reference = `T3 thread \`${entry.threadId}\``;
    if (entry.extract && audienceCovers(entry.extract.audience, input.visibility)) {
      sections.push(
        `## Planning session: ${entry.title}\n\n${reference}\n\n${entry.extract.markdown}`,
      );
    } else {
      sections.push(`## Planning session\n\n${reference}`);
      if (entry.extract) {
        withheld.push(`Extract from ${reference} is not cleared for this repository's readers.`);
      }
    }
  }
  const shared = input.handoff.memory.filter(
    (memory) => memory.scope === "shared" && audienceCovers(memory.audience, input.visibility),
  );
  if (shared.length > 0)
    sections.push(`## Shared memory\n\n${shared.map((memory) => memory.markdown).join("\n\n")}`);
  const kept = input.handoff.memory.length - shared.length;
  if (kept > 0)
    withheld.push(
      `${kept} memory ${kept === 1 ? "entry is" : "entries are"} private, agent-local or not cleared for this repository's readers.`,
    );
  return { markdown: sections.join("\n\n"), withheld };
}

/** Fields of `entire status --json` (CLI 0.13.1) run in the checkout that will push. */
export interface EntireCheckpointPosture {
  /** False when Entire reports "not set up" for that checkout; worktrees do not inherit the main clone's setup. */
  readonly enabled: boolean;
  readonly checkpointPushDisabled: boolean | undefined;
  readonly checkpointPushPolicy: "manual" | "automatic" | undefined;
  readonly checkpointSyncRemote: string | undefined;
}

export type CheckpointUploadGate =
  | { readonly allowed: true; readonly reason: string }
  | { readonly allowed: false; readonly reason: string };

/**
 * Pushing the handoff branch must not upload session checkpoints. Repository visibility never
 * relaxes this: transcripts stay local unless the user runs `entire checkpoint push` themselves.
 */
export function checkpointUploadGate(input: {
  readonly posture: EntireCheckpointPosture | null;
  /** The remote the handoff branch is pushed to. */
  readonly pushRemote: string;
}): CheckpointUploadGate {
  const posture = input.posture;
  if (posture === null)
    return { allowed: false, reason: "Entire checkpoint settings for this checkout are unknown." };
  if (!posture.enabled)
    return {
      allowed: true,
      reason: "Entire is not set up in this checkout, so it captures no checkpoints.",
    };
  if (posture.checkpointPushDisabled !== true || posture.checkpointPushPolicy !== "manual")
    return {
      allowed: false,
      reason: `Pushing could upload session checkpoints (push ${posture.checkpointPushDisabled === true ? "disabled" : "not disabled"}, policy ${posture.checkpointPushPolicy ?? "unknown"}).`,
    };
  if (posture.checkpointSyncRemote === undefined)
    return { allowed: false, reason: "Entire does not report where checkpoints would go." };
  return {
    allowed: true,
    reason:
      posture.checkpointSyncRemote === input.pushRemote
        ? `Checkpoints stay local; a manual push would send them to ${posture.checkpointSyncRemote}.`
        : `Checkpoints stay local; a manual push would send them to ${posture.checkpointSyncRemote}, not ${input.pushRemote}.`,
  };
}

export type TrailHandoffState =
  | { readonly status: "requested"; readonly branch: string; readonly commit: string }
  | { readonly status: "started"; readonly branch: string; readonly commit: string }
  | {
      readonly status: "verified";
      readonly branch: string;
      readonly commit: string;
      readonly trailId: string;
      readonly trailNumber: number;
    }
  | {
      readonly status: "failed";
      readonly branch: string;
      readonly commit: string;
      readonly reason: string;
    };

/** One repository's change as Entire's API reports it after `entire trail create`. */
export interface TrailReadBack {
  readonly branch: string | undefined;
  readonly headSha: string | undefined;
  readonly trail: { readonly id: string; readonly number: number } | undefined;
}

/**
 * The CLI exiting cleanly only starts a handoff; it is verified once Entire's API reports a
 * Trail whose change holds exactly the requested branch and commit.
 */
export function trailHandoffState(input: {
  readonly branch: string;
  readonly commit: string;
  readonly cli: { readonly ok: true } | { readonly ok: false; readonly detail: string } | null;
  readonly readBack: TrailReadBack | null;
}): TrailHandoffState {
  const { branch, commit } = input;
  if (input.cli === null) return { status: "requested", branch, commit };
  if (!input.cli.ok) return { status: "failed", branch, commit, reason: input.cli.detail };
  const readBack = input.readBack;
  if (readBack === null) return { status: "started", branch, commit };
  const trail = readBack.trail;
  const reason = !trail
    ? "Entire reports no Trail for this change."
    : readBack.branch !== branch
      ? `Entire reports branch ${readBack.branch ?? "none"}, not ${branch}.`
      : readBack.headSha !== commit
        ? `Entire reports commit ${readBack.headSha ?? "unknown"}, not ${commit}.`
        : null;
  if (reason !== null || !trail) return { status: "failed", branch, commit, reason: reason ?? "" };
  return { status: "verified", branch, commit, trailId: trail.id, trailNumber: trail.number };
}

/** Mirrors the thread hover card's "Handed off from <provider>" row; Entire is the Trail, not a harness. */
export function trailHandoffLabel(state: TrailHandoffState): string {
  switch (state.status) {
    case "requested":
      return `Handing off ${state.branch} to an Entire Trail`;
    case "started":
      return `Handed off ${state.branch} to Entire; Trail not yet confirmed`;
    case "verified":
      return `Handed off to Entire Trail #${state.trailNumber}`;
    case "failed":
      return `Entire handoff failed: ${state.reason}`;
  }
}
