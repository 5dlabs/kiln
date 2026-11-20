***

## Detailed Implementation Plan

Nothing in this section has been implemented. This is the list of files to create, modify or delete once the open decisions are settled.

The list is written against the drafting baselines named in the decision blocks. If Simon chooses a different option for a decision, the files tied to that decision change as that block's "Cost of switching" line describes. Files that depend on a baseline say which decision they depend on.

Two source trees are involved:

- **`agent-operator/`**: the operator repository. Its location is Decision 11; paths are written relative to its root.
- **The T3 Code fork** at `/Users/edge/t3code`: paths are written relative to the fork root (for example `apps/server/src/voice/VoiceSpeechProvider.ts`).

Paths marked "(path unverified)" were not confirmed to exist in the fork. Files marked "(generated)" are produced by a tool (`controller-gen`, `make manifests`) and are listed so that reviewers expect them in the diff.

### Target Files to Create/Modify
