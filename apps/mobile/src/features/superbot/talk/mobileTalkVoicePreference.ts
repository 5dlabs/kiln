import type { EnvironmentId, GeminiLiveVoiceSetting } from "@t3tools/contracts";
import { useSyncExternalStore } from "react";

type PendingVoice = {
  readonly value: GeminiLiveVoiceSetting;
  readonly apply: () => Promise<void>;
};

const pending = new Map<EnvironmentId, PendingVoice>();
const listeners = new Set<() => void>();

function publish() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function usePendingTalkVoice(environmentId: EnvironmentId) {
  return useSyncExternalStore(subscribe, () => pending.get(environmentId)?.value ?? null);
}

export function queueTalkVoice(environmentId: EnvironmentId, choice: PendingVoice | null) {
  if (choice) pending.set(environmentId, choice);
  else pending.delete(environmentId);
  publish();
}

export async function applyPendingTalkVoice(environmentId: EnvironmentId) {
  const choice = pending.get(environmentId);
  if (!choice) return;
  try {
    await choice.apply();
  } finally {
    if (pending.get(environmentId) === choice) queueTalkVoice(environmentId, null);
  }
}
